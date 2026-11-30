"use server";

import { createTemplate, placeholderBindingSchema } from "@ipig/canvas/templates";
import { availableFormats } from "@ipig/canvas/formats";
import { renderPng } from "@ipig/canvas/node";
import { canvasFormatId, documentFontKeys, formatImageKeys } from "@ipig/canvas/schema";
import { getCanvasDesign } from "@ipig/db/canvas-queries";
import {
  addTemplate,
  deleteTemplate,
  enqueueTemplateApplication,
  getTemplate,
  getTemplateApplication,
  renameTemplate,
  templateNameSchema,
  templateScopeSchema,
  undoTemplateApplication,
} from "@ipig/db/template-queries";
import { createStorage, objectKey } from "@ipig/db/storage";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import sharp from "sharp";
import { z } from "zod";
import { getSelectedBrandId, withDatabase } from "../brand/selection";
import { getAnalysisProducer as getJobProducer } from "../app/(studio)/products/analysis-queue";
import { readCanvasFont } from "./font-server";
import { isSafeStickerSvg } from "./sticker-files";

const saveInput = z.strictObject({
  designId: z.uuid(),
  revision: z.uuid(),
  name: templateNameSchema,
  bindings: z.record(
    z.string().regex(/^\d{1,4}x\d{1,4}$/),
    z.array(placeholderBindingSchema).max(100),
  ),
});
const templateIdentity = { id: z.uuid(), designId: z.uuid() };
const libraryInput = z.discriminatedUnion("action", [
  z.strictObject({ ...templateIdentity, action: z.literal("rename"), name: templateNameSchema }),
  z.strictObject({ ...templateIdentity, action: z.literal("duplicate"), name: templateNameSchema }),
  z.strictObject({ ...templateIdentity, action: z.literal("delete") }),
]);
const queueInput = z.strictObject({
  id: z.uuid(),
  templateId: z.uuid(),
  scope: templateScopeSchema,
});
const duplicateName = z.object({ cause: z.object({ code: z.literal("23505") }) });

async function templateBrand(designId: string) {
  const brandId = await getSelectedBrandId();
  if (!brandId) return;
  const design = await withDatabase((db) => getCanvasDesign(db, designId));
  if (design?.sourceKey.startsWith(`${brandId}/`)) return { brandId, design };
}

export async function saveCanvasTemplate(raw: unknown) {
  const parsed = saveInput.safeParse(raw);
  if (!parsed.success) return { error: "invalid" } as const;
  const { designId, revision, name, bindings } = parsed.data;
  const context = await templateBrand(designId);
  if (!context || context.design.revision !== revision) return { error: "conflict" } as const;
  const { brandId, design } = context;
  const sizes = new Set(availableFormats(design.document).map(({ size }) => canvasFormatId(size)));
  if (Object.keys(bindings).some((format) => !sizes.has(format)))
    return { error: "invalid" } as const;
  const document = (() => {
    try {
      return createTemplate(design.document, bindings);
    } catch {
      return undefined;
    }
  })();
  if (!document) return { error: "invalid" } as const;
  const prefix = `${brandId}/`;
  const fonts = availableFormats(design.document).flatMap(documentFontKeys);
  const assets = new Set(formatImageKeys(design.document));
  if ([...assets, ...fonts].some((key) => !key.startsWith(prefix)))
    return { error: "invalid" } as const;

  const id = randomUUID();
  const previewKey = objectKey(brandId, "canvas-templates", id, "preview.webp");
  const storage = createStorage(brandId);
  try {
    const neutral = await sharp({
      create: { ...design.document.size, channels: 3, background: design.document.background },
    })
      .png()
      .toBuffer();
    const preview = await renderPng(
      {
        ...design.document,
        baseImage: { ...design.document.baseImage, key: previewKey },
        formats: [],
      },
      async (key) => {
        if (key === previewKey) return neutral;
        const file = await storage.get(key);
        if (
          !file.contentType?.startsWith("image/") ||
          (file.contentType === "image/svg+xml" && !isSafeStickerSvg(file.bytes))
        ) {
          throw new Error("Invalid canvas image");
        }
        return Buffer.from(file.bytes);
      },
      async (key) => {
        const font = await readCanvasFont(design.sourceKey, design.document, key);
        if (!font) throw new Error("Missing canvas font");
        return Buffer.from(font.bytes);
      },
    );
    const thumbnail = await sharp(preview)
      .resize({ width: 240, height: 240, fit: "inside" })
      .webp()
      .toBuffer();
    await storage.put(previewKey, thumbnail, "image/webp");
    const created = await withDatabase((db) =>
      addTemplate(db, brandId, { id, name, document, previewKey }),
    );
    if (!created) {
      await storage.delete(previewKey);
      return { error: "duplicateName" } as const;
    }
    const url = await storage.signedUrl(previewKey);
    return { template: { id, name, url } };
  } catch (error) {
    const saved = await withDatabase((db) => getTemplate(db, brandId, id)).catch(() => true);
    if (!saved) await storage.delete(previewKey).catch(() => {});
    console.error("Could not save canvas template", error);
    return { error: "failed" } as const;
  } finally {
    storage.close();
  }
}

export async function changeCanvasTemplate(raw: unknown) {
  const parsed = libraryInput.safeParse(raw);
  if (!parsed.success) return { error: "invalid" } as const;
  const input = parsed.data;
  const context = await templateBrand(input.designId);
  if (!context) return { error: "failed" } as const;
  const { brandId } = context;
  try {
    if (input.action === "rename") {
      const renamed = await withDatabase((db) => renameTemplate(db, brandId, input.id, input.name));
      return renamed ? { name: input.name } : ({ error: "failed" } as const);
    }
    if (input.action === "delete") {
      const deleted = await withDatabase((db) => deleteTemplate(db, brandId, input.id));
      if (!deleted) return { error: "failed" } as const;
      if (deleted.previewKey) {
        const storage = createStorage(brandId);
        try {
          await storage.delete(deleted.previewKey);
        } catch (error) {
          console.error("Could not remove canvas template preview", error);
        } finally {
          storage.close();
        }
      }
      return { deleted: true };
    }
    const template = await withDatabase((db) => getTemplate(db, brandId, input.id));
    if (!template?.previewKey) return { error: "failed" } as const;
    const id = randomUUID();
    const previewKey = objectKey(brandId, "canvas-templates", id, "preview.webp");
    const storage = createStorage(brandId);
    try {
      const file = await storage.get(template.previewKey);
      await storage.put(previewKey, file.bytes, "image/webp");
      const copy = await withDatabase((db) =>
        addTemplate(db, brandId, {
          id,
          name: input.name,
          document: template.document,
          previewKey,
        }),
      );
      if (!copy) {
        await storage.delete(previewKey);
        return { error: "duplicateName" } as const;
      }
      return { template: { id, name: input.name, url: await storage.signedUrl(previewKey) } };
    } catch (error) {
      const saved = await withDatabase((db) => getTemplate(db, brandId, id)).catch(() => true);
      if (!saved) await storage.delete(previewKey).catch(() => {});
      throw error;
    } finally {
      storage.close();
    }
  } catch (error) {
    if (duplicateName.safeParse(error).success) return { error: "duplicateName" } as const;
    console.error("Could not update canvas template", error);
    return { error: "failed" } as const;
  }
}

export async function queueCanvasTemplate(raw: unknown) {
  const input = queueInput.safeParse(raw);
  const brandId = await getSelectedBrandId();
  if (!input.success || !brandId) return { error: "invalid" } as const;
  try {
    const boss = await getJobProducer();
    const id = await withDatabase((db) =>
      enqueueTemplateApplication(db, boss, { ...input.data, brandId }),
    );
    return id ? { id } : ({ error: "noTargets" } as const);
  } catch (error) {
    console.error("Could not queue canvas template", error);
    return { error: "failed" } as const;
  }
}

export async function singleTemplateStatus(appId: string, designId: string) {
  const brandId = await getSelectedBrandId();
  if (!brandId || !z.uuid().safeParse(appId).success || !z.uuid().safeParse(designId).success)
    return;
  const app = await withDatabase((db) => getTemplateApplication(db, brandId, appId));
  if (app?.scope.type === "single" && app.scope.designId === designId)
    return { status: app.status, failed: app.failed };
}

export async function undoCanvasTemplate(appId: string) {
  const brandId = await getSelectedBrandId();
  if (!brandId || !z.uuid().safeParse(appId).success) return false;
  try {
    if (!(await withDatabase((db) => undoTemplateApplication(db, brandId, appId)))) return false;
    revalidatePath(`/batches/templates/${appId}`);
    return true;
  } catch (error) {
    console.error("Could not undo canvas template", error);
    return false;
  }
}
