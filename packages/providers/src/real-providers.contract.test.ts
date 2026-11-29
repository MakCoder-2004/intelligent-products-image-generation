import { ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtemp, readFile, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createCodexProvider } from "./codex.ts";
import { getCodexStatus, type CodexSpawn } from "./codex-process.ts";
import { providerContract } from "./contract.ts";
import { readDevProviderInputs } from "./fixtures/dev-inputs.ts";
import fixtures from "./fixtures/openai-responses.json" with { type: "json" };
import { createOpenAIProvider } from "./openai.ts";
import {
  BillingError,
  InvalidOutput,
  QuotaExceeded,
  RateLimited,
  Transient,
  type ProviderSettings,
} from "./types.ts";

const inputImages = await readDevProviderInputs();
const outputPng = Buffer.from(fixtures.image.data[0].b64_json, "base64");
const generationPrompt = "Re-stage the product using the reference";
const visionPrompt = "Describe the product in the supplied images";
const visionSchema = z.object({ description: z.string() });
const expectedVision = { description: "Ring" };
const imageInput = { inputImages, prompt: generationPrompt, size: "4:5" as const };
const visionInput = { images: inputImages, prompt: visionPrompt, schema: visionSchema };
const context = { idempotencyKey: "contract-call:1", attempt: 1 };
const openAISettings: ProviderSettings = {
  id: "openai",
  enabled: true,
  imageModel: "gpt-image-2.6-sunburst",
  visionModel: "gpt-6.1-terra",
  estimatedImageCostUsd: "0.189000",
  estimatedVisionCostUsd: "0.006000",
  concurrencyLimit: 1,
};
const codexSettings: ProviderSettings = {
  ...openAISettings,
  id: "codex",
  imageModel: "gpt-image-2",
  estimatedImageCostUsd: "0.000000",
  estimatedVisionCostUsd: "0.000000",
};

function fakeChild() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const stdio: ChildProcessWithoutNullStreams["stdio"] = [stdin, stdout, stderr, null, null];
  return Object.assign(new ChildProcess(), {
    pid: 98765,
    stdin,
    stdout,
    stderr,
    stdio,
  });
}

function mockProcess(
  run: (
    process: ReturnType<typeof fakeChild>,
    argv: string[],
    cwd: string,
    prompt: string,
  ) => void | Promise<void>,
): CodexSpawn {
  return (_command, argv, options) => {
    const process = fakeChild();
    const chunks: Buffer[] = [];
    process.stdin.on("data", (chunk: Buffer) => chunks.push(chunk));
    process.stdin.once("finish", () => {
      Promise.resolve()
        .then(() => run(process, argv, String(options.cwd), Buffer.concat(chunks).toString()))
        .catch((error: unknown) => {
          process.emit("error", error);
        });
    });
    return process;
  };
}

afterEach(() => vi.restoreAllMocks());

const contract = {
  inputImage: inputImages[0],
  referenceImage: inputImages[1],
  generationPrompt,
  visionPrompt,
  visionSchema,
  expectedVision,
};

providerContract("OpenAI", {
  ...contract,
  provider: "openai",
  imageMetadata: {
    model: openAISettings.imageModel,
    estimatedCostUsd: 0.189,
    metadata: { nativeWidth: 80, nativeHeight: 120, requestedSize: "1024x1536" },
  },
  create: () =>
    createOpenAIProvider(openAISettings, { OPENAI_IMAGE_SIZE: "1024x1536" }, async (url, init) => {
      expect(init?.method).toBe("POST");
      expect(new Headers(init?.headers).get("Idempotency-Key")).toMatch(/:1$/);
      expect(new Headers(init?.headers).has("Authorization")).toBe(false);
      if (String(url).endsWith("/images/edits")) {
        const body = init?.body;
        if (!(body instanceof FormData)) throw new Error("Expected multipart images");
        expect(body.get("model")).toBe(openAISettings.imageModel);
        expect(body.get("size")).toBe("1024x1536");
        const images = await Promise.all(
          body.getAll("image[]").map(async (file) => {
            if (!(file instanceof File)) throw new Error("Expected a file");
            return Buffer.from(await file.arrayBuffer());
          }),
        );
        expect(images).toEqual(inputImages.map(({ bytes }) => bytes));
        return Response.json(fixtures.image);
      }
      expect(String(url)).toMatch(/\/responses$/);
      const request = JSON.parse(String(init?.body));
      expect(request).toMatchObject({
        model: openAISettings.visionModel,
        input: [
          {
            content: [
              { type: "input_text", text: visionPrompt },
              ...inputImages.map(({ bytes }) => ({
                type: "input_image",
                image_url: `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`,
              })),
            ],
          },
        ],
        text: { format: { type: "json_schema", schema: expect.any(Object) } },
      });
      return Response.json(fixtures.vision);
    }),
});

providerContract("Codex CLI", {
  ...contract,
  provider: "codex",
  imageMetadata: {
    model: codexSettings.imageModel,
    estimatedCostUsd: 0,
    metadata: { nativeWidth: 80, nativeHeight: 120, requestedSize: "1024x1280" },
  },
  create: () =>
    createCodexProvider(
      codexSettings,
      {},
      mockProcess(async (process, argv, cwd, prompt) => {
        expect(argv[0]).toBe("exec");
        expect(argv.at(-1)).toBe("-");
        expect(argv).not.toContain("--ignore-user-config");
        expect(argv.join(" ")).not.toMatch(/forced_login_method|model_provider/);
        const paths = argv.flatMap((arg, index) => (arg === "-i" ? [argv[index + 1]] : []));
        expect(await Promise.all(paths.map((path) => readFile(path)))).toEqual(
          inputImages.map(({ bytes }) => bytes),
        );
        if (argv.includes("image_generation")) {
          expect(prompt).toContain("1024x1280");
          expect(prompt).toContain(generationPrompt);
          await writeFile(join(cwd, "output.png"), outputPng);
        } else {
          expect(argv).toContain(codexSettings.visionModel);
          expect(prompt).toContain(visionPrompt);
          await writeFile(join(cwd, "vision.json"), JSON.stringify(expectedVision));
        }
        process.emit("close", 0);
      }),
    ),
});

describe("OpenAI request failures", () => {
  it.each([
    [429, fixtures.errors.quota, QuotaExceeded],
    [402, fixtures.errors.billing, BillingError],
    [400, fixtures.errors.billing, BillingError],
    [429, fixtures.errors.rate, RateLimited],
    [503, fixtures.errors.upstream, Transient],
    [200, { output: [] }, InvalidOutput],
  ] as const)("maps HTTP %s and the response body", async (status, body, error) => {
    const adapter = createOpenAIProvider(openAISettings, {}, async (_url, init) => {
      expect(new Headers(init?.headers).get("Idempotency-Key")).toBe(context.idempotencyKey);
      return Response.json(body, { status });
    });
    await expect(adapter.analyze(visionInput, context)).rejects.toBeInstanceOf(error);
  });

  it("maps network failures and malformed image responses", async () => {
    const unreachable = createOpenAIProvider(openAISettings, {}, async () => {
      throw new TypeError("fetch failed");
    });
    await expect(unreachable.generate(imageInput, context)).rejects.toBeInstanceOf(Transient);
    const malformed = createOpenAIProvider(openAISettings, {}, async () => new Response("{"));
    await expect(malformed.generate(imageInput, context)).rejects.toBeInstanceOf(InvalidOutput);
  });

  it("uses Images generations for a prompt-only request", async () => {
    const adapter = createOpenAIProvider(openAISettings, {}, async (url, init) => {
      expect(String(url)).toMatch(/\/images\/generations$/);
      expect(JSON.parse(String(init?.body))).toMatchObject({ size: "1024x1280", n: 1 });
      return Response.json(fixtures.image);
    });
    await expect(
      adapter.generate({ ...imageInput, inputImages: [] }, context),
    ).resolves.toMatchObject({
      metadata: { requestedSize: "1024x1280" },
    });
  });
});

describe("Codex CLI failures and artifacts", () => {
  it.each(["install", "login via stderr", "login via event"] as const)(
    "reports missing %s and removes staged images",
    async (missing) => {
      let cwd = "";
      const adapter = createCodexProvider(
        codexSettings,
        {},
        mockProcess((process, _argv, dir) => {
          cwd = dir;
          if (missing === "install")
            process.emit("error", Object.assign(new Error("spawn"), { code: "ENOENT" }));
          else {
            if (missing === "login via stderr") process.stderr.write("Not logged in");
            else process.stdout.write('{"type":"turn.failed","error":{"message":"Not logged in"}}\n');
            process.emit("close", 1);
          }
        }),
      );
      const result = adapter.generate(imageInput, context);
      await expect(result).rejects.toBeInstanceOf(BillingError);
      await expect(result).rejects.toThrow(
        missing === "install" ? "Codex CLI not installed" : "Codex CLI not logged in",
      );
      await expect(stat(cwd)).rejects.toMatchObject({ code: "ENOENT" });
    },
  );

  it("validates vision output even when it contains login-related text", async () => {
    const vision = { description: "The engraving reads ‘not logged in’." };
    const adapter = createCodexProvider(codexSettings, {}, mockProcess(async (process, _args, cwd) => {
      await writeFile(join(cwd, "vision.json"), JSON.stringify(vision));
      process.stdout.write(JSON.stringify({ type: "item.completed", item: { text: vision.description } }));
      process.stderr.write("Previously not logged in");
      process.emit("close", 0);
    }));
    await expect(adapter.analyze(visionInput, context)).resolves.toEqual(vision);
  });

  it("ignores generated text when classifying an unsuccessful exit", async () => {
    const adapter = createCodexProvider(codexSettings, {}, mockProcess((process) => {
      process.stdout.write('{"type":"item.completed","item":{"text":"not logged in"}}\n');
      process.emit("close", 1);
    }));
    await expect(adapter.analyze(visionInput, context)).rejects.toBeInstanceOf(Transient);
  });

  it("terminates a hung process tree and removes its temporary workspace", async () => {
    const child = fakeChild();
    let cwd = "";
    const terminated = vi.fn(() => child.emit("close", null));
    if (process.platform !== "win32") {
      vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
        expect(pid).toBe(-child.pid);
        expect(signal).toBe("SIGKILL");
        terminated();
        return true;
      });
    }
    const adapter = createCodexProvider(
      codexSettings,
      { CODEX_TIMEOUT_MS: "50" },
      (command, args, options) => {
        if (command.endsWith("taskkill.exe")) {
          expect(args).toEqual(["/PID", String(child.pid), "/T", "/F"]);
          const killer = fakeChild();
          queueMicrotask(() => {
            terminated();
            killer.emit("close", 0);
          });
          return killer;
        }
        cwd = String(options.cwd);
        return child;
      },
    );
    await expect(adapter.generate(imageInput, context)).rejects.toBeInstanceOf(Transient);
    expect(terminated).toHaveBeenCalledOnce();
    await expect(stat(cwd)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("collects the native PNG from the reported thread when no copy was written", async () => {
    const codexHome = await mkdtemp(join(tmpdir(), "ipig-codex-fixture-"));
    try {
      const id = "a66f4df7-6726-4652-8b0d-09f4019df637";
      const directory = join(codexHome, "generated_images", id);
      await mkdir(directory, { recursive: true });
      await writeFile(join(directory, "native.png"), outputPng);
      const adapter = createCodexProvider(
        codexSettings,
        { CODEX_HOME: codexHome },
        mockProcess((process) => {
          process.stdout.write(JSON.stringify({ type: "thread.started", thread_id: id }) + "\n");
          process.emit("close", 0);
        }),
      );
      await expect(adapter.generate(imageInput, context)).resolves.toMatchObject({
        metadata: { nativeWidth: 80, nativeHeight: 120 },
      });
    } finally {
      await rm(codexHome, { recursive: true, force: true });
    }
  });

  it.each([
    ["Not logged in", 1, "installed"],
    ["Logged in using ChatGPT", 0, "loggedIn"],
    ["Logged in using an API key", 0, "loggedIn"],
  ] as const)("reports local login status for %s", async (text, code, status) => {
    await expect(
      getCodexStatus(
        {},
        mockProcess((process, argv) => {
          expect(argv).toEqual(["login", "status"]);
          process.stdout.write(text);
          process.emit("close", code);
        }),
      ),
    ).resolves.toBe(status);
  });
});
