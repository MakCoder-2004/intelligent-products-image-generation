#!/usr/bin/env node
// Node 20+ M0 spike, not an adapter. --live requires approval for this one
// signed-in ChatGPT invocation and both images. No login, API fallback or retry.
import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, mkdir, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

const USAGE = 'node spikes/codex-image.mjs --product <file> --reference <file> --out <new.png> [--live]';
const TIMEOUT_MS = 180_000;
const CLEANUP_MS = 5_000;
const MAX_BYTES = 32 * 1024 * 1024;
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const started = performance.now();
const timings = {};
let phase = 'arguments';
let cliStarted = false;
let destinationCreated = false;
let diagnostics = [];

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
    else if (['--product', '--reference', '--out'].includes(flag) && !options[flag.slice(2)]) {
      const value = argv[++index];
      requireCondition(value && !value.startsWith('--'), 'ARGUMENTS', USAGE);
      options[flag.slice(2)] = value;
    } else throw new SpikeError('ARGUMENTS', USAGE);
  }
  requireCondition(options.product && options.reference && options.out, 'ARGUMENTS', USAGE);
  requireCondition(extname(options.out).toLowerCase() === '.png', 'ARGUMENTS', 'The new destination must end in .png.');
  return options;
}

async function readImage(path) {
  const before = await lstat(path);
  requireCondition(before.isFile() && before.size > 0 && before.size <= MAX_BYTES, 'INVALID_FILE', 'Expected a nonempty regular image file, not a link, of at most 32 MiB.');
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

function pngHeader(bytes) {
  requireCondition(bytes.length >= 33 && bytes.subarray(0, 8).equals(PNG) && bytes.readUInt32BE(8) === 13 && bytes.toString('ascii', 12, 16) === 'IHDR', 'INVALID_OUTPUT', 'The candidate lacks a PNG signature and IHDR.');
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  requireCondition(width > 0 && height > 0 && width * height <= 16_777_216 && width * 5 === height * 4, 'INVALID_OUTPUT', 'The candidate must have bounded, portrait 4:5 PNG dimensions.');
  return { width, height, bytes: bytes.length, sha256: sha256(bytes) };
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
  return ['exec', '--ignore-user-config', '-c', 'forced_login_method="chatgpt"', '-c', 'model_provider="openai"',
    '-c', 'mcp_servers={}', '-c', 'features.plugins=false',
    '--skip-git-repo-check', '--sandbox', 'workspace-write', '--ephemeral', '--color', 'never',
    '--image', product, '--image', reference, '-'];
}

const PROMPT = `One authorized jewelry image-generation experiment using signed-in ChatGPT only.
Image 1 is the product and sole source of truth; image 2 controls pose, framing, composition,
lighting and mood only. Re-stage the exact product from image 1 in the style of image 2.
Preserve stones (count, cut, color, placement), shape, proportions, setting, chain type,
clasp and metal color exactly. Do not redesign, substitute or add jewelry.
Generate one portrait 4:5 PNG, with the full jewelry in frame. Render no text, letters,
numbers, logos, signatures or watermarks, including those present in the reference.
Use an available built-in image-generation tool for exactly one generation request.
Save its new artifact as output/generated.png relative to this working directory.
If that tool saves elsewhere, copy only that specific new artifact to this exact path.
Do not search old images, copy inputs as output, draw placeholders, use another provider/API,
install tools, access credentials, change config, modify inputs or retry generation.
If the image tool is unavailable or fails, stop and explain the failure.
Independent decoding and human jewelry/text/logo review happen separately; claim no verification.`;

function classifyDiagnostics(text) {
  const rules = [
    ['unsupported', /unexpected argument|unrecognized (?:option|argument)|unknown (?:option|flag)|unsupported.*(?:option|feature)/i, 'Review CLI compatibility before any newly authorized attempt.'],
    ['auth', /not logged in|log.?in required|authentication|unauthorized|sign.?in|401|forced_login_method/i, 'Signed-in ChatGPT authentication is required; no API fallback is allowed.'],
    ['sandbox', /sandbox|permission denied|operation not permitted|landlock|seccomp|bwrap/i, 'Review sandbox and filesystem permissions without weakening the approved policy.'],
    ['rate', /rate.?limit|quota|usage limit|too many requests|429|credits/i, 'Subscription limits may be exhausted; do not retry this authorized attempt.'],
    ['tool', /image.?gen|image generation|tool.*(?:unavailable|disabled|failed)|cannot generate/i, 'The required image-generation tool may be unavailable or failed; no substitute is allowed.'],
  ];
  return rules.filter(([, pattern]) => pattern.test(text)).map(([category, , action]) => ({ category, action }));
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

async function runCodex(command, argv, cwd) {
  const start = performance.now();
  let captured = '';
  try {
    await new Promise((resolveRun, rejectRun) => {
      const child = spawn(command, argv, { cwd, env: childEnvironment(), shell: false, windowsHide: true,
        detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
      let settled = false;
      let stopping = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        process.off('SIGINT', cancel);
        process.off('SIGTERM', cancel);
        diagnostics = classifyDiagnostics(captured);
        if (error) rejectRun(error);
        else resolveRun();
      };
      const stop = async (code) => {
        if (settled || stopping) return;
        stopping = true;
        try {
          await terminate(child);
          finish(new SpikeError(code, 'The single CLI invocation was terminated. Subscription usage may already have occurred; do not retry.'));
        } catch (error) {
          finish(error);
        }
      };
      const cancel = () => { void stop('CANCELLED'); };
      const timer = setTimeout(() => { void stop('TIMEOUT'); }, TIMEOUT_MS);
      process.once('SIGINT', cancel);
      process.once('SIGTERM', cancel);
      child.once('spawn', () => { cliStarted = true; });
      child.once('error', () => finish(new SpikeError('CLI_LAUNCH_FAILED', 'Could not launch the native Codex CLI.')));
      child.once('close', (exitCode) => {
        if (!stopping) finish(exitCode === 0 ? null : new SpikeError('CLI_FAILED', 'Codex failed; review the diagnostic categories. Raw output is suppressed; no retry or fallback was made.', { exitCode }));
      });
      const capture = (chunk) => { captured = (captured + chunk.toString('utf8')).slice(-32_768); };
      child.stdout.on('data', capture);
      child.stderr.on('data', capture);
      child.stdin.on('error', () => { /* Early exits are reported by close/error. */ });
      child.stdin.end(PROMPT);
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
  phase = 'input_validation';
  const product = await readImage(await realpath(resolve(options.product)));
  const reference = await readImage(await realpath(resolve(options.reference)));
  const productExt = imageExtension(product);
  const referenceExt = imageExtension(reference);
  const destination = await destinationPath(options.out);
  timings.preflightMs = Math.round(performance.now() - started);
  if (!options.live) return {
    status: 'offline_preview', cliStarted: false, providerCalls: 0,
    argv: invocation(`<isolated-run>/inputs/product${productExt}`, `<isolated-run>/inputs/reference${referenceExt}`),
    stdin: PROMPT, timeoutMs: TIMEOUT_MS, cleanupTimeoutMs: CLEANUP_MS,
    notice: 'No CLI launch, upload or output creation. --live requires prior authorization for one signed-in ChatGPT invocation and both images. API credentials and alternate providers are excluded.',
  };
  phase = 'cli_resolution';
  const command = await resolveCodex();
  let runDirectory;
  let primaryError;
  try {
    phase = 'staging';
    const parent = await realpath(tmpdir());
    await outsideCheckout(parent);
    runDirectory = await mkdtemp(join(parent, 'codex-image-'));
    await mkdir(join(runDirectory, 'inputs'), { mode: 0o700 });
    await mkdir(join(runDirectory, 'output'), { mode: 0o700 });
    const stagedProduct = join(runDirectory, 'inputs', `product${productExt}`);
    const stagedReference = join(runDirectory, 'inputs', `reference${referenceExt}`);
    await writeFile(stagedProduct, product, { flag: 'wx', mode: 0o400 });
    await writeFile(stagedReference, reference, { flag: 'wx', mode: 0o400 });
    phase = 'cli';
    await runCodex(command, invocation(stagedProduct, stagedReference), runDirectory);
    phase = 'output_validation';
    const validationStart = performance.now();
    requireCondition((await lstat(join(runDirectory, 'output'))).isDirectory(), 'INVALID_OUTPUT', 'The isolated output directory was replaced.');
    // Only this exact fresh artifact is eligible, never inputs, caches or logs.
    const generated = await readImage(join(runDirectory, 'output', 'generated.png'));
    const image = pngHeader(generated);
    requireCondition(image.sha256 !== sha256(product) && image.sha256 !== sha256(reference), 'UNCHANGED_INPUT', 'The result is an unchanged input image.');
    timings.validationMs = Math.round(performance.now() - validationStart);
    phase = 'publishing';
    const target = await open(destination, 'wx', 0o600);
    destinationCreated = true;
    try { await target.writeFile(generated); } finally { await target.close(); }
    return {
      status: 'candidate_pending_independent_decode', cliStarted, cliInvocations: 1, image,
      independentDecodeVerified: false, humanReviewRequired: true,
      notice: 'Only file bounds, PNG signature/IHDR, ratio and input-byte inequality were checked. Independently decode the candidate and review exact jewelry fidelity and absence of text/logos before reporting success. One CLI invocation does not guarantee one billable operation.',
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
  console.log(JSON.stringify({ ...result, diagnostics, timings: { ...timings, totalMs: Math.round(performance.now() - started) } }, null, 2));
} catch (error) {
  const known = error instanceof SpikeError;
  const osCode = ['ENOENT', 'EEXIST', 'EACCES', 'EPERM', 'ENOSPC', 'ENOTDIR', 'EISDIR', 'ELOOP'].includes(error.code) ? error.code : 'LOCAL_FAILURE';
  console.error(JSON.stringify({
    status: 'failed', phase, cliStarted, destinationCreated,
    code: known ? error.code : osCode,
    message: known ? error.message : 'A local operation failed. Raw details are suppressed. If destinationCreated is true, the new output may be incomplete; no existing file was overwritten.',
    ...(known ? error.details : {}), ...(error.cleanupFailed ? { cleanupFailed: true } : {}),
    diagnostics, timings: { ...timings, totalMs: Math.round(performance.now() - started) },
  }, null, 2));
  process.exitCode = 1;
}
