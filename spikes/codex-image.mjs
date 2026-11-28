#!/usr/bin/env node
// Node 20+ M0 spike, not an adapter. --live requires approval for this one
// signed-in ChatGPT invocation and both images. No login, API fallback or retry.
import { spawn } from 'node:child_process';
import { constants, lstatSync } from 'node:fs';
import { access, lstat, mkdir, mkdtemp, open, opendir, realpath, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

const USAGE = 'node spikes/codex-image.mjs --product <file> --reference <file> --out <new.png> [--prompt-file <utf8.txt>] [--live]';
const TIMEOUT_MS = 180_000;
const CLEANUP_MS = 5_000;
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_PROMPT_BYTES = 64 * 1024;
const REQUIRED_PROMPT_CLAUSES = [
  'Preserve its shape, proportions, stone count, stone cuts and colors, setting, chain/link type, metal color, and every visible product detail exactly. Do not invent hidden details or add, remove, duplicate, redesign, or recolor jewelry.',
  'Do not render any text, letters, numbers, logos, signatures, watermarks or extra jewelry anywhere.',
];
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const started = performance.now();
const timings = {};
let phase = 'arguments';
let cliStarted = false;
let destinationCreated = false;
const signals = {
  threadStarted: false, threadId: null, turnStarted: false, turnCompleted: false,
  turnFailed: false, streamError: false, protocolInvalid: false,
  finalStatus: 'NOT_REPORTED', cliExitCode: null,
};
const FINAL_STATUSES = new Set(['IMAGE_GENERATED', 'TOOL_UNAVAILABLE', 'TOOL_DENIED', 'AUTH_REQUIRED', 'RATE_LIMITED', 'GENERATION_FAILED']);

class SpikeError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    Object.assign(this, { code, details });
  }
}

function requireCondition(condition, code, message) {
  if (!condition) throw new SpikeError(code, message);
}

function parseArgs(argv) {
  const options = { live: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--live' && !options.live) options.live = true;
    else if (['--product', '--reference', '--out', '--prompt-file'].includes(flag) && !options[flag.slice(2)]) {
      const value = argv[++index];
      requireCondition(value && !value.startsWith('--'), 'ARGUMENTS', USAGE);
      options[flag.slice(2)] = value;
    } else throw new SpikeError('ARGUMENTS', USAGE);
  }
  requireCondition(options.product && options.reference && options.out, 'ARGUMENTS', USAGE);
  requireCondition(extname(options.out).toLowerCase() === '.png', 'ARGUMENTS', 'The new destination must end in .png.');
  return options;
}

async function readBoundedFile(path, singleLink = false, maxBytes = MAX_BYTES) {
  const before = await lstat(path);
  requireCondition(before.isFile() && before.size > 0 && before.size <= maxBytes, 'INVALID_FILE', 'Expected a nonempty regular file, not a link, within the allowed byte limit.');
  requireCondition(!singleLink || before.nlink === 1, 'INVALID_FILE', 'A generated artifact must not be a hardlink to another file.');
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    requireCondition(info.dev === before.dev && info.ino === before.ino && info.size === before.size, 'INVALID_FILE', 'The image changed while opening it.');
    const bytes = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    requireCondition(offset === info.size, 'INVALID_FILE', 'The image changed while reading it.');
    return bytes.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

function imageExtension(bytes) {
  if (bytes.subarray(0, 8).equals(PNG)) return '.png';
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return '.jpg';
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  throw new SpikeError('INVALID_INPUT', 'Inputs must have PNG, JPEG or WebP signatures.');
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function readPrompt(path) {
  const bytes = await readBoundedFile(resolve(path), false, MAX_PROMPT_BYTES);
  requireCondition(!bytes.subarray(0, 3).equals(Buffer.from([239, 187, 191])), 'INVALID_PROMPT', 'The frozen prompt must be UTF-8 without a byte-order mark.');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new SpikeError('INVALID_PROMPT', 'The frozen prompt must be valid UTF-8.'); }
  requireCondition(text.trim().length > 0 && !text.includes('\0'), 'INVALID_PROMPT', 'The frozen prompt must contain non-whitespace text and no NUL characters.');
  const folded = text.replace(/\s+/gu, ' ');
  requireCondition(REQUIRED_PROMPT_CLAUSES.every((clause) => folded.includes(clause)), 'INVALID_PROMPT', 'The frozen prompt must include the protocol v1 product-preservation and no-text/logo clauses verbatim; line wrapping may vary.');
  return { text, sha256: sha256(bytes), bytes: bytes.length };
}

function pngHeader(bytes) {
  requireCondition(bytes.length >= 33 && bytes.subarray(0, 8).equals(PNG) && bytes.readUInt32BE(8) === 13 && bytes.toString('ascii', 12, 16) === 'IHDR', 'INVALID_OUTPUT', 'The candidate lacks a PNG signature and IHDR.');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  requireCondition(width > 0 && height > 0 && width * height <= 16_777_216, 'INVALID_OUTPUT', 'The candidate must have bounded PNG dimensions.');
  return { width, height, meets4to5: width * 5 === height * 4, meetsRequestedSize: width === 1024 && height === 1280, bytes: bytes.length, sha256: sha256(bytes) };
}

async function destinationPath(path) {
  const absolute = resolve(path);
  const destination = join(await realpath(dirname(absolute)), basename(absolute));
  try {
    await lstat(destination);
  } catch (error) {
    if (error.code === 'ENOENT') return destination;
    throw error;
  }
  throw new SpikeError('DESTINATION_EXISTS', 'The destination exists; nothing will be overwritten.');
}

async function resolveCodex() {
  // The installed Windows CLI is a native codex.exe. Never invoke .cmd/.ps1
  // shims or interpolate image paths into a shell command.
  for (const entry of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const path = join(entry.replace(/^"|"$/g, ''), process.platform === 'win32' ? 'codex.exe' : 'codex');
    try {
      await access(path, constants.X_OK);
      if ((await lstat(await realpath(path))).isFile()) return await realpath(path);
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error;
    }
  }
  throw new SpikeError('CLI_NOT_FOUND', 'Put the native Codex CLI on PATH. No shell shim, login or alternative provider was attempted.');
}

function childEnvironment() {
  // Preserve OS necessities and the existing signed-in auth location only.
  // API keys/base URLs, NODE_OPTIONS, provider overrides and injected config
  // are excluded, including differently cased Windows environment names.
  const allowed = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|TMP|TEMP|TMPDIR|LANG|LC_[A-Z_]+|TERM|CODEX_HOME)$/i;
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key)));
}

function invocation(product, reference) {
  return ['exec', '--ignore-user-config', '--json', '--enable', 'image_generation',
    '-c', 'forced_login_method="chatgpt"', '-c', 'model_provider="openai"',
    '-c', 'mcp_servers={}', '-c', 'features.plugins=false',
    '--skip-git-repo-check', '--sandbox', 'workspace-write', '--ephemeral', '--color', 'never',
    '--image', product, '--image', reference, '-'];
}

function prompt(product, reference, frozenPrompt) {
  return `Use $imagegen for this one authorized signed-in ChatGPT jewelry experiment.
Make exactly ONE actual image_gen.imagegen tool call. Set referenced_image_paths to exactly
${JSON.stringify([product, reference])}
These are absolute staged filenames in product-first, reference-second order. Do not use
num_last_images_to_include. If the image tool is unavailable or denied, make no substitute call.
${frozenPrompt ?? `Image 1 is the product and sole source of truth; image 2 controls pose, framing, composition,
lighting and mood only. Re-stage the exact product from image 1 in the style of image 2.
Preserve stones (count, cut, color, placement), shape, proportions, setting, chain type,
clasp and metal color exactly. Do not redesign, substitute or add jewelry.
Ask for a 1024x1280 portrait 4:5 PNG with the full jewelry in frame. Render no text, letters,
numbers, logos, signatures or watermarks, including those present in the reference.`}
Leave the native generated image at the tool-provided save location. Do not copy, crop,
resize, redraw, or replace it; the caller collects the native artifact independently.
Do not search old images, copy inputs as output, draw placeholders, use another provider/API,
install tools, run shell commands, access credentials, change config, modify inputs or retry.
Finish with exactly ONE status token and no other final text:
IMAGE_GENERATED, TOOL_UNAVAILABLE, TOOL_DENIED, AUTH_REQUIRED, RATE_LIMITED, or GENERATION_FAILED.
Report IMAGE_GENERATED only after the one actual tool call returned an image.
Independent decoding, aspect evaluation and human jewelry/text/logo review happen separately.`;
}

// Pinned 0.171.0: exec emits thread.started but no image-completed JSONL item.
// https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/exec/src/exec_events.rs
// Its embedded app-server supplies Some(config.codex_home) even when ephemeral.
// https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/app-server/src/extensions.rs
// The tool saves generated_images/<thread UUID>/<sanitized call ID>.png there.
// https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/ext/image-generation/src/artifact.rs
function recordThread(id, codexHome) {
  requireCondition(!signals.threadStarted && typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id), 'INVALID_THREAD', 'Expected exactly one canonical thread UUID from this invocation.');
  const root = join(codexHome, 'generated_images');
  try {
    requireCondition(lstatSync(root).isDirectory(), 'UNSAFE_ARTIFACT_DIRECTORY', 'The generated-image root must be a real directory, not a symlink.');
    try {
      lstatSync(join(root, id));
      throw new SpikeError('PREEXISTING_ARTIFACTS', 'The current thread artifact directory already exists; refusing old artifacts.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  signals.threadStarted = true;
  signals.threadId = id;
}

async function collectArtifact(codexHome) {
  requireCondition(signals.threadStarted && !signals.protocolInvalid, 'NO_VALID_THREAD', 'No valid current thread was established; raw diagnostics are suppressed and no retry is allowed.');
  const root = join(codexHome, 'generated_images');
  const directory = join(root, signals.threadId);
  let candidate;
  try {
    for (const path of [root, directory]) {
      requireCondition((await lstat(path)).isDirectory(), 'UNSAFE_ARTIFACT_DIRECTORY', 'Artifact directories must be real directories, not symlinks.');
    }
    // Enumerate this new thread directory ONLY, never the root or other sessions.
    for await (const entry of await opendir(directory)) {
      requireCondition(!candidate && entry.isFile() && /^[A-Za-z0-9_-]+\.png$/.test(entry.name), 'AMBIGUOUS_ARTIFACTS', 'Expected exactly one native regular PNG artifact and no other entries.');
      candidate = join(directory, entry.name);
    }
  } catch (error) {
    if (error.code === 'ENOENT') throw new SpikeError('NO_GENERATED_IMAGE', 'No native image artifact exists for this thread. Review the structured final status; no retry or substitute was made.');
    throw error;
  }
  requireCondition(candidate, 'NO_GENERATED_IMAGE', 'The current thread contains no native PNG artifact.');
  return await readBoundedFile(candidate, true);
}

async function terminate(child) {
  let killer;
  try {
    await new Promise((resolveKill, rejectKill) => {
      const timer = setTimeout(() => rejectKill(new SpikeError('CLEANUP_FAILED', 'Process-tree cleanup exceeded five seconds; verify no Codex processes remain.')), CLEANUP_MS);
      const done = (error) => {
        clearTimeout(timer);
        if (error) rejectKill(error);
        else resolveKill();
      };
      if (process.platform === 'win32') {
        killer = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
          ['/PID', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' });
        killer.once('error', () => done(new SpikeError('CLEANUP_FAILED', 'Could not launch Windows tree cleanup; verify no Codex processes remain.')));
        killer.once('close', (code) => done(code === 0 || child.exitCode !== null || child.signalCode !== null ? null : new SpikeError('CLEANUP_FAILED', 'Windows process-tree cleanup failed; verify no Codex processes remain.')));
      } else {
        try {
          process.kill(-child.pid, 'SIGKILL');
          if (child.exitCode !== null || child.signalCode !== null) done();
          else child.once('close', () => done());
        } catch (error) {
          done(error.code === 'ESRCH' ? null : new SpikeError('CLEANUP_FAILED', 'Could not terminate the process group; verify no Codex processes remain.'));
        }
      }
    });
  } finally {
    killer?.kill('SIGKILL');
    killer?.unref();
    child.kill('SIGKILL');
    for (const stream of [child.stdin, child.stdout, child.stderr]) stream.destroy();
    child.unref();
  }
}

async function runCodex(command, argv, cwd, codexHome, text) {
  const start = performance.now();
  let pending = '';
  let dropping = false;
  try {
    await new Promise((resolveRun, rejectRun) => {
      const child = spawn(command, argv, { cwd, env: { ...childEnvironment(), CODEX_HOME: codexHome },
        shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
      let settled = false;
      let stopping = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        process.off('SIGINT', cancel);
        process.off('SIGTERM', cancel);
        if (error) rejectRun(error);
        else resolveRun();
      };
      const stop = async (reason) => {
        if (settled || stopping) return;
        stopping = true;
        try {
          await terminate(child);
          finish(reason);
        } catch (error) {
          finish(error);
        }
      };
      const cancel = () => { void stop(new SpikeError('CANCELLED', 'The one invocation was cancelled; usage may already have occurred. Do not retry.')); };
      const timer = setTimeout(() => { void stop(new SpikeError('TIMEOUT', 'The 180-second deadline expired; usage may already have occurred. Do not retry.')); }, TIMEOUT_MS);
      const accept = (line) => {
        let event;
        try { event = JSON.parse(line); }
        catch { signals.protocolInvalid = true; return; }
        if (event?.type === 'thread.started') {
          try { recordThread(event.thread_id, codexHome); }
          catch (error) {
            void stop(error instanceof SpikeError ? error : new SpikeError('UNSAFE_ARTIFACT_DIRECTORY', 'Could not establish a fresh, safe current-thread artifact scope.'));
          }
        } else if (event?.type === 'turn.started') signals.turnStarted = true;
        else if (event?.type === 'turn.completed') signals.turnCompleted = true;
        else if (event?.type === 'turn.failed') signals.turnFailed = true;
        else if (event?.type === 'error') signals.streamError = true;
        else if (event?.type === 'item.completed' && event.item?.type === 'agent_message') {
          const status = typeof event.item.text === 'string' ? event.item.text.trim() : '';
          signals.finalStatus = FINAL_STATUSES.has(status) ? status : 'UNRECOGNIZED';
        }
      };
      process.once('SIGINT', cancel);
      process.once('SIGTERM', cancel);
      child.once('spawn', () => { cliStarted = true; });
      child.once('error', () => finish(new SpikeError('CLI_LAUNCH_FAILED', 'Could not launch the native Codex CLI.')));
      child.once('close', (exitCode) => {
        signals.cliExitCode = exitCode;
        if (pending && !dropping) accept(pending);
        if (!stopping) finish();
      });
      // Bound JSONL buffering; ignore every field except the allowlist above.
      // Neither reasoning, free text, tool output nor raw stderr is retained.
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        pending += chunk;
        let newline;
        while ((newline = pending.indexOf('\n')) >= 0) {
          const line = pending.slice(0, newline);
          pending = pending.slice(newline + 1);
          if (!dropping && line.length <= 65_536) accept(line);
          else signals.protocolInvalid = true;
          dropping = false;
        }
        if (pending.length > 65_536) {
          pending = '';
          dropping = true;
          signals.protocolInvalid = true;
        }
      });
      child.stderr.resume();
      child.stdin.on('error', () => { /* Early exits are reported by close/error. */ });
      child.stdin.end(text);
    });
  } finally {
    timings.cliMs = Math.round(performance.now() - start);
  }
}

async function outsideCheckout(parent) {
  // Fail closed if OS temporary storage is inside a checkout. The operator can
  // choose an outside location through the OS TMPDIR/TEMP setting before use.
  for (let directory = parent; ; directory = dirname(directory)) {
    try {
      await lstat(join(directory, '.git'));
      throw new SpikeError('TEMP_IN_CHECKOUT', 'Choose OS temporary storage outside all git checkouts before the approved attempt.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (directory === dirname(directory)) return;
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  phase = 'prompt_validation';
  const frozenPrompt = options['prompt-file'] ? await readPrompt(options['prompt-file']) : null;
  phase = 'input_validation';
  const product = await readBoundedFile(await realpath(resolve(options.product)));
  const reference = await readBoundedFile(await realpath(resolve(options.reference)));
  const productExt = imageExtension(product);
  const referenceExt = imageExtension(reference);
  const destination = await destinationPath(options.out);
  timings.preflightMs = Math.round(performance.now() - started);
  if (!options.live) return {
    status: 'offline_preview', cliStarted: false, providerCalls: 0,
    argv: invocation(`<isolated-run>/inputs/product${productExt}`, `<isolated-run>/inputs/reference${referenceExt}`),
    stdin: prompt(`<isolated-run>/inputs/product${productExt}`, `<isolated-run>/inputs/reference${referenceExt}`, frozenPrompt?.text),
    ...(frozenPrompt ? { frozenPrompt: { sha256: frozenPrompt.sha256, bytes: frozenPrompt.bytes } } : {}),
    timeoutMs: TIMEOUT_MS, cleanupTimeoutMs: CLEANUP_MS,
    notice: 'No CLI launch, upload or output creation. --live requires prior authorization for this one ChatGPT invocation. Native artifacts persist under CODEX_HOME even with --ephemeral; API credentials and alternate providers are excluded.',
  };
  phase = 'cli_resolution';
  const command = await resolveCodex();
  // Match the documented CODEX_HOME override / ~/.codex default without reading
  // authentication files. Pin the canonical location in the child environment.
  // https://github.com/openai/codex/blob/rust-v0.171.0/codex-rs/utils/home-dir/src/lib.rs
  const codexHome = await realpath(process.env.CODEX_HOME ? resolve(process.env.CODEX_HOME) : join(homedir(), '.codex'));
  requireCondition((await lstat(codexHome)).isDirectory(), 'INVALID_CODEX_HOME', 'The signed-in Codex home must be an existing directory.');
  let runDirectory;
  let primaryError;
  try {
    phase = 'staging';
    const parent = await realpath(tmpdir());
    await outsideCheckout(parent);
    runDirectory = await mkdtemp(join(parent, 'codex-image-'));
    await mkdir(join(runDirectory, 'inputs'), { mode: 0o700 });
    const stagedProduct = join(runDirectory, 'inputs', `product${productExt}`);
    const stagedReference = join(runDirectory, 'inputs', `reference${referenceExt}`);
    await writeFile(stagedProduct, product, { flag: 'wx', mode: 0o400 });
    await writeFile(stagedReference, reference, { flag: 'wx', mode: 0o400 });
    phase = 'cli';
    await runCodex(command, invocation(stagedProduct, stagedReference), runDirectory, codexHome, prompt(stagedProduct, stagedReference, frozenPrompt?.text));
    phase = 'artifact_collection';
    const validationStart = performance.now();
    const generated = await collectArtifact(codexHome);
    const image = pngHeader(generated);
    requireCondition(image.sha256 !== sha256(product) && image.sha256 !== sha256(reference), 'UNCHANGED_INPUT', 'The result is an unchanged input image.');
    timings.validationMs = Math.round(performance.now() - validationStart);
    phase = 'publishing';
    const target = await open(destination, 'wx', 0o600);
    destinationCreated = true;
    try { await target.writeFile(generated); } finally { await target.close(); }
    return {
      status: 'native_artifact_pending_independent_decode', cliStarted, cliInvocations: 1, image,
      independentDecodeVerified: false, humanReviewRequired: true, nativeArtifactRetained: true,
      runCompleted: signals.cliExitCode === 0 && signals.turnCompleted && !signals.turnFailed && !signals.streamError,
      imageToolCallCount: null,
      ...(frozenPrompt ? { frozenPrompt: { sha256: frozenPrompt.sha256, bytes: frozenPrompt.bytes } } : {}),
      notice: 'Native PNG bytes were preserved without crop/resize, even when aspect differs. Only bounded file/signature/IHDR and input-byte inequality were checked. Decode and review fidelity/text/logos independently. Final status is agent-reported; exec JSONL does not expose image-tool completion or call count. Original artifacts remain in CODEX_HOME despite --ephemeral.',
    };
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    if (runDirectory) {
      const cleanupStart = performance.now();
      try { await rm(runDirectory, { recursive: true, force: true, maxRetries: 0 }); }
      catch {
        if (primaryError) primaryError.cleanupFailed = true;
        else throw new SpikeError('CLEANUP_FAILED', 'Could not remove private codex-image-* files from OS temporary storage.');
      } finally { timings.cleanupMs = Math.round(performance.now() - cleanupStart); }
    }
  }
}

try {
  const result = await main();
  if (result.runCompleted === false) process.exitCode = 1;
  console.log(JSON.stringify({ ...result, signals, timings: { ...timings, totalMs: Math.round(performance.now() - started) } }, null, 2));
} catch (error) {
  const known = error instanceof SpikeError;
  const osCode = ['ENOENT', 'EEXIST', 'EACCES', 'EPERM', 'ENOSPC', 'ENOTDIR', 'EISDIR', 'ELOOP'].includes(error.code) ? error.code : 'LOCAL_FAILURE';
  console.error(JSON.stringify({
    status: 'failed', phase, cliStarted, destinationCreated,
    code: known ? error.code : osCode,
    message: known ? error.message : 'A local operation failed. Raw details are suppressed. If destinationCreated is true, the new output may be incomplete; no existing file was overwritten.',
    ...(known ? error.details : {}), ...(error.cleanupFailed ? { cleanupFailed: true } : {}),
    signals, timings: { ...timings, totalMs: Math.round(performance.now() - started) },
  }, null, 2));
  process.exitCode = 1;
}
