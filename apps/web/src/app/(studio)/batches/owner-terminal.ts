import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { envSchema } from "@ipig/core";
import { z } from "zod";

const loopbackHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;
const loopbackAddress = /^(?:127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/i;
const execute = promisify(execFile);
const runner = "apps/worker/scripts/run-owner-batch.ts";

export function canOpenOwnerTerminal(headers: Pick<Headers, "get">) {
  const database = envSchema.shape.DATABASE_URL.safeParse(process.env.DATABASE_URL);
  if (process.platform !== "win32" || process.env.CI || !database.success ||
      !loopbackHost.test(new URL(database.data).hostname)) return false;

  const host = headers.get("host") ?? "";
  const forwardedHost = headers.get("x-forwarded-host");
  const forwardedFor = headers.get("x-forwarded-for");
  return loopbackHost.test(host)
    && (!forwardedHost || forwardedHost.toLowerCase() === host.toLowerCase())
    && (!forwardedFor || forwardedFor.split(",").every((ip) => loopbackAddress.test(ip.trim())));
}

function powershellLiteral(value: string) {
  return "'" + value.replaceAll("'", "''") + "'";
}

function encodedCommand(command: string) {
  return Buffer.from(command, "utf16le").toString("base64");
}

export async function openOwnerTerminal(batchId: string) {
  const id = z.uuid().parse(batchId);
  const root = [process.cwd(), resolve(process.cwd(), "../..")]
    .find((dir) => existsSync(join(dir, runner)));
  if (!root) throw new Error("The batch runner is missing from the studio project.");

  const powershell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const ownerCommand = encodedCommand(
    `& ${powershellLiteral(process.execPath)} --import tsx --env-file-if-exists=.env ${powershellLiteral(runner)} --batch ${powershellLiteral(id)}`,
  );
  const launch = [
    "$ErrorActionPreference = 'Stop'",
    `Start-Process -FilePath ${powershellLiteral(powershell)} -WorkingDirectory ${powershellLiteral(root)} -WindowStyle Normal` +
      ` -ArgumentList @('-NoLogo','-NoProfile','-NoExit','-EncodedCommand','${ownerCommand}')`,
  ].join("\n");
  await execute(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encodedCommand(launch)], {
    windowsHide: true,
    timeout: 10_000,
  });
}
