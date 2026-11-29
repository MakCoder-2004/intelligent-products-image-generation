import {
  spawn,
  type ChildProcessWithoutNullStreams,
  type SpawnOptionsWithoutStdio,
} from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { BillingError, Transient } from "./types.ts";

export type CodexSpawn = (
  command: string,
  args: string[],
  options: SpawnOptionsWithoutStdio,
) => ChildProcessWithoutNullStreams;

const codexEnvSchema = z.object({
  CODEX_BIN: z.string().trim().min(1).optional(),
  CODEX_TIMEOUT_MS: z.coerce.number().int().positive().max(2_147_483_647).default(300_000),
  CODEX_CONCURRENCY: z.coerce.number().int().positive().optional(),
});

const authLocation =
  /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|TMP|TEMP|TMPDIR|LANG|LC_[A-Z_]+|TERM|CODEX_HOME)$/i;
const loginRequired =
  /not logged in|not authenticated|auth_required|authentication required|missing (?:authentication|credentials)|(?:run|use) .{0,3}codex login|(?:401|403).{0,40}(?:unauthorized|forbidden)|(?:unauthorized|forbidden).{0,40}(?:401|403)|invalid (?:authentication|credentials)|access token (?:has )?expired/i;
const killGraceMs = 5_000;

export function codexConfig(env: NodeJS.ProcessEnv) {
  return codexEnvSchema.parse(env);
}

export function needsCodexLogin(message: string) {
  return loginRequired.test(message);
}

export function codexRunner(env: NodeJS.ProcessEnv, spawnProcess: CodexSpawn = spawn) {
  const config = codexConfig(env);
  const binary = config.CODEX_BIN ?? (process.platform === "win32" ? "codex.exe" : "codex");
  const command = /[\\/]/.test(binary) ? resolve(binary) : binary;
  const childEnv: NodeJS.ProcessEnv = {
    ...Object.fromEntries(
      Object.entries(env)
        .filter(([key]) => authLocation.test(key))
        .map(([key, value]) => [
          key,
          key.toUpperCase() === "CODEX_HOME" && value ? resolve(value) : value,
        ]),
    ),
    NODE_ENV: env.NODE_ENV ?? "production",
  };

  function killTree(child: ChildProcessWithoutNullStreams) {
    if (!child.pid) return;
    if (process.platform === "win32") {
      try {
        const systemRoot = childEnv.SystemRoot ?? childEnv.SYSTEMROOT ?? "C:\\Windows";
        const killer = spawnProcess(
          join(systemRoot, "System32", "taskkill.exe"),
          ["/PID", String(child.pid), "/T", "/F"],
          { windowsHide: true },
        );
        killer.once("error", () => child.kill("SIGKILL"));
        killer.once("exit", (code) => {
          if (code !== 0 && child.exitCode === null) child.kill("SIGKILL");
        });
        const timer = setTimeout(() => {
          killer.kill("SIGKILL");
          child.kill("SIGKILL");
        }, killGraceMs);
        timer.unref();
        killer.once("close", () => clearTimeout(timer));
      } catch {
        child.kill("SIGKILL");
      }
      return;
    }

    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }

  function spawnError(cause: unknown) {
    if (cause && typeof cause === "object" && "code" in cause && cause.code === "ENOENT") {
      return new BillingError("Codex CLI not installed");
    }
    return new Transient("Could not start Codex CLI", { cause });
  }

  return function run(
    args: string[],
    {
      cwd,
      prompt,
      signal,
      timeoutMs = config.CODEX_TIMEOUT_MS,
    }: {
      cwd: string;
      prompt?: string;
      signal?: AbortSignal;
      timeoutMs?: number;
    },
  ) {
    signal?.throwIfAborted();
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawnProcess(command, args, {
        cwd,
        env: childEnv,
        shell: false,
        windowsHide: true,
        detached: process.platform !== "win32",
      });
    } catch (cause) {
      throw spawnError(cause);
    }

    return new Promise<{ code: number | null; stdout: string; stderr: string }>(
      (resolve, reject) => {
        let stdout = "";
        let stderr = "";
        let stopping = false;
        let grace: ReturnType<typeof setTimeout> | undefined;

        const cleanup = () => {
          clearTimeout(timer);
          clearTimeout(grace);
          signal?.removeEventListener("abort", abort);
        };
        const stop = (reason: unknown) => {
          if (stopping) return;
          stopping = true;
          const finish = () => {
            cleanup();
            reject(reason);
          };
          child.once("close", finish);
          grace = setTimeout(() => {
            child.stdout.destroy();
            child.stderr.destroy();
            child.unref();
            finish();
          }, killGraceMs);
          killTree(child);
        };
        const abort = () => stop(signal?.reason);
        const timer = setTimeout(() => stop(new Transient("Codex CLI timed out")), timeoutMs);
        child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
          stdout += chunk.slice(0, Math.max(0, 256_000 - stdout.length));
        });
        child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
          stderr = (stderr + chunk).slice(-16_000);
        });
        child.once("error", (cause) => {
          if (stopping) return;
          cleanup();
          reject(spawnError(cause));
        });
        child.once("close", (code) => {
          if (stopping) return;
          cleanup();
          resolve({ code, stdout, stderr });
        });
        child.stdin.on("error", () => {
          // The CLI can exit before reading stdin, for example when login is missing.
        });
        signal?.addEventListener("abort", abort, { once: true });
        if (signal?.aborted) abort();
        else child.stdin.end(prompt);
      },
    );
  };
}

export async function getCodexStatus(
  env: NodeJS.ProcessEnv = process.env,
  spawnProcess?: CodexSpawn,
) {
  try {
    const result = await codexRunner(env, spawnProcess)(["login", "status"], {
      cwd: tmpdir(),
      timeoutMs: 2_000,
    });
    const status = `${result.stdout}\n${result.stderr}`.trim();
    if (result.code === 0) return "loggedIn";
    if (needsCodexLogin(status)) return "installed";
    return "unavailable";
  } catch (error) {
    if (error instanceof BillingError) return "missing";
    return "unavailable";
  }
}
