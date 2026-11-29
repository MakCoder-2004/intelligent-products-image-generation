import { lstat, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { codexRunner, needsCodexLogin, type CodexSpawn } from "./codex-process.ts";
import { prepareEditPng, preparePortraitPng } from "./image-output.ts";
import {
  BillingError,
  generateInputSchema,
  generatedImageSchema,
  InvalidOutput,
  QuotaExceeded,
  RateLimited,
  Transient,
  visionInputSchema,
  type ProviderAdapter,
  type ProviderCallContext,
  type ProviderImage,
  type ProviderSettings,
} from "./types.ts";

const threadEventSchema = z.object({ type: z.literal("thread.started"), thread_id: z.uuid() });
const errorEventSchema = z.object({
  type: z.enum(["error", "turn.failed"]),
  error: z.json().optional(),
  message: z.string().optional(),
});
const imageLimitBytes = 32 * 1024 * 1024;
const textLimitBytes = 256 * 1024;

async function readOutput(path: string, limit: number) {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > limit) {
      throw new InvalidOutput("Codex CLI wrote an invalid output file");
    }
    return await readFile(path);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return;
    if (error instanceof InvalidOutput) throw error;
    throw new InvalidOutput("Could not read the Codex CLI output file", { cause: error });
  }
}

function threadId(stdout: string) {
  for (const line of stdout.split("\n")) {
    if (!line.includes('"thread.started"')) continue;
    try {
      const result = threadEventSchema.safeParse(JSON.parse(line));
      if (result.success) return result.data.thread_id;
    } catch {
      // Standard output can contain non-event lines.
    }
  }
}

function errorEvents(stdout: string) {
  const messages: string[] = [];
  for (const line of stdout.split("\n")) {
    try {
      const result = errorEventSchema.safeParse(JSON.parse(line));
      if (result.success) {
        messages.push(result.data.message ?? "", JSON.stringify(result.data.error) ?? "");
      }
    } catch {
      // Standard output can contain non-event lines.
    }
  }
  return messages.join("\n");
}

async function readNativeImage(codexHome: string, stdout: string) {
  // The built-in tool stores its PNG in the current thread's artifact directory.
  const id = threadId(stdout);
  if (!id) return;
  const root = join(codexHome, "generated_images");
  const directory = join(root, id);
  try {
    if (!(await lstat(root)).isDirectory() || !(await lstat(directory)).isDirectory()) return;
    const files = await readdir(directory);
    if (files.length !== 1 || !files[0].endsWith(".png")) return;
    return await readOutput(join(directory, files[0]), imageLimitBytes);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return;
    if (error instanceof InvalidOutput) throw error;
    throw new InvalidOutput("Could not read the Codex CLI image artifact", { cause: error });
  }
}

export function createCodexProvider(
  settings: ProviderSettings,
  env: NodeJS.ProcessEnv = process.env,
  spawnProcess?: CodexSpawn,
): ProviderAdapter {
  const run = codexRunner(env, spawnProcess);
  const codexHome = resolve(env.CODEX_HOME ?? join(homedir(), ".codex"));

  async function execute<T>(
    images: ProviderImage[],
    context: ProviderCallContext,
    task: (cwd: string, paths: string[]) => { prompt: string; args: string[] },
    collect: (cwd: string, stdout: string) => Promise<T>,
  ) {
    context.signal?.throwIfAborted();
    let cwd: string | undefined;
    try {
      cwd = await mkdtemp(join(tmpdir(), "ipig-codex-"));
      const paths: string[] = [];
      for (const [index, { contentType, bytes }] of images.entries()) {
        const file = join(cwd, `input-${index + 1}.${contentType.split("/")[1]}`);
        await writeFile(file, bytes);
        paths.push(file);
      }
      const { prompt, args } = task(cwd, paths);
      const result = await run(
        [
          "exec",
          "--json",
          "-c",
          "mcp_servers={}",
          "-c",
          "features.plugins=false",
          "--skip-git-repo-check",
          "--sandbox",
          "workspace-write",
          "--ephemeral",
          "--color",
          "never",
          ...args,
          ...paths.flatMap((path) => ["-i", path]),
          "-",
        ],
        { cwd, prompt, signal: context.signal },
      );
      if (result.code !== 0) {
        const diagnostic = `${result.stderr}\n${errorEvents(result.stdout)}`;
        if (needsCodexLogin(diagnostic)) {
          throw new BillingError("Codex CLI not logged in. Run codex login in your terminal.");
        }
        if (/usage limit|quota exceeded/i.test(diagnostic))
          throw new QuotaExceeded("Codex CLI usage limit reached");
        if (/rate.limit|too many requests/i.test(diagnostic))
          throw new RateLimited("Codex CLI is rate limited");
        throw new Transient("Codex CLI execution failed");
      }
      return await collect(cwd, result.stdout);
    } catch (cause) {
      context.signal?.throwIfAborted();
      if (cause instanceof Error && "kind" in cause) throw cause;
      throw new Transient("Could not prepare or run Codex CLI", { cause });
    } finally {
      if (cwd) {
        await rm(cwd, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch((cause: unknown) => {
          throw new Transient("Could not clean the Codex CLI temporary directory", { cause });
        });
      }
    }
  }

  return {
    id: "codex",
    supportsMask: false,
    async generate(input, context) {
      const started = performance.now();
      const { inputImages, prompt, size, edit } = generateInputSchema.parse(input);
      const requestedSize = size === "4:5" ? "1024x1280" : `${size.width}x${size.height}`;
      const result = await execute(
        inputImages,
        context,
        (cwd, paths) => ({
          args: ["--enable", "image_generation"],
          prompt: [
            "$imagegen",
            prompt,
            edit
              ? "Use the built-in image generation tool exactly once to edit the first image."
              : "Use the built-in image generation tool exactly once. Use the first image as the product and any subsequent images as style references.",
            `Use these referenced_image_paths in order: ${JSON.stringify(paths)}.`,
            size === "4:5"
              ? "Request portrait 4:5 (1024x1280) with room around the product for a center crop."
              : `Request ${requestedSize} with room around the product for a center crop.`,
            "Preserve the product's stones, shape, setting, chain type and metal color. Do not render text or logos.",
            `Copy the generated PNG unchanged to ${JSON.stringify(join(cwd, "output.png"))}.`,
          ].join("\n"),
        }),
        async (cwd, stdout) => {
          const bytes =
            (await readOutput(join(cwd, "output.png"), imageLimitBytes)) ??
            (await readNativeImage(codexHome, stdout));
          if (!bytes || inputImages.some((image) => bytes.equals(image.bytes))) {
            throw new InvalidOutput("Codex CLI did not produce a new image");
          }
          return size === "4:5" ? preparePortraitPng(bytes) : prepareEditPng(bytes, size);
        },
      );
      return generatedImageSchema.parse({
        ...result,
        metadata: { ...result.metadata, requestedSize },
        model: settings.imageModel,
        estimatedCostUsd: 0,
        durationMs: Math.round(performance.now() - started),
      });
    },
    async analyze({ schema, ...input }, context) {
      const { images, prompt } = visionInputSchema.parse(input);
      const shape = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
      return execute(
        images,
        context,
        (cwd) => ({
          args: [
            "--model",
            settings.visionModel,
            "--output-last-message",
            join(cwd, "vision.json"),
          ],
          prompt: `${prompt}\nReturn only a JSON value matching this schema, without Markdown.\n${JSON.stringify(shape)}`,
        }),
        async (cwd) => {
          const bytes = await readOutput(join(cwd, "vision.json"), textLimitBytes);
          if (!bytes) throw new InvalidOutput("Codex CLI did not write a vision output file");
          let data: unknown;
          try {
            data = JSON.parse(bytes.toString("utf8"));
          } catch (cause) {
            throw new InvalidOutput("Codex CLI returned malformed vision JSON", { cause });
          }
          const result = schema.safeParse(data);
          if (!result.success)
            throw new InvalidOutput("Codex CLI vision JSON did not match the requested schema");
          return result.data;
        },
      );
    },
  };
}
