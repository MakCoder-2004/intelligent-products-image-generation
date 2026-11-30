import { envSchema, productAnalysisJobSchema, providerIdSchema } from "@ipig/core";
import { sql } from "drizzle-orm";
import pg from "pg";
import { PgBoss } from "pg-boss";
import { z } from "zod";
import { createDatabase, type Database } from "./index.ts";
import { regenerationRequestSchema } from "./review-input.ts";

export const jobNameSchema = z.enum([
  "extract-recipe",
  "suggest-category",
  "analyze-product",
  "generate-variant",
  "qc-variant",
]);
export const workerJobNameSchema = z.enum([...jobNameSchema.options, "canvas-ai-edit", "export-zip", "apply-template"]);
export type JobName = z.infer<typeof workerJobNameSchema>;

const fakeJobPayloadSchema = z.object({
  source: z.literal("dev"),
  provider: providerIdSchema,
});
export const referenceJobPayloadSchema = z.object({
  source: z.literal("reference"),
  brandId: z.uuid(),
  referenceId: z.uuid(),
  provider: providerIdSchema,
});
export const batchJobPayloadSchema = z.object({
  source: z.literal("batch"),
  batchId: z.uuid(),
  variantId: z.uuid(),
  regeneration: regenerationRequestSchema.optional(),
});
export type BatchJobPayload = z.infer<typeof batchJobPayloadSchema>;
export const canvasEditJobPayloadSchema = z.strictObject({
  source: z.literal("canvas"),
  designId: z.uuid(),
});
export const exportZipJobPayloadSchema = z.strictObject({ exportId: z.uuid() });
export const templateJobPayloadSchema = z.strictObject({
  source: z.literal("template"),
  applicationId: z.uuid(),
});
export const jobPayloadSchemas = {
  "extract-recipe": z.union([fakeJobPayloadSchema, referenceJobPayloadSchema]),
  "suggest-category": fakeJobPayloadSchema,
  "analyze-product": z.union([fakeJobPayloadSchema, productAnalysisJobSchema]),
  "generate-variant": z.union([batchJobPayloadSchema, fakeJobPayloadSchema]),
  "qc-variant": z.union([batchJobPayloadSchema, fakeJobPayloadSchema]),
  "canvas-ai-edit": canvasEditJobPayloadSchema,
  "export-zip": exportZipJobPayloadSchema,
  "apply-template": templateJobPayloadSchema,
} satisfies Record<JobName, z.ZodType>;

export const jobConcurrency = {
  "extract-recipe": 2,
  "suggest-category": 2,
  "analyze-product": 2,
  "generate-variant": 1,
  "qc-variant": 2,
  "canvas-ai-edit": 1,
  "export-zip": 1,
  "apply-template": 2,
} satisfies Record<JobName, number>;

export const jobRetryLimit = 5;
export const terminalJobQueue = "release-job-reservations";
export const devJobFormSchema = z.object({ name: jobNameSchema, provider: providerIdSchema });
export const devJobStorageScope = "f48aacec-cc0e-4c46-9ab6-e24f9667eab4";

export function createBoss(databaseUrl: string, { consumer = true } = {}) {
  const connectionString = envSchema.shape.DATABASE_URL.parse(databaseUrl);
  const boss = new PgBoss({
    connectionString,
    schedule: false,
    supervise: consumer,
    registerInstance: consumer,
    superviseIntervalSeconds: 10,
    monitorIntervalSeconds: 10,
  });
  boss.on("error", (error: Error) => console.error("Job queue error:", error));
  return boss;
}

export function openJobDatabase(connectionString: string) {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 5000 });
  pool.on("error", (error) => console.error("Job database connection error:", error));
  return { db: createDatabase(pool), close: () => pool.end() };
}

export const batchQueueSchema = z.enum(["generate-variant", "qc-variant"]);
export type BatchQueue = z.infer<typeof batchQueueSchema>;

export function ownerBatchQueue(name: BatchQueue, batchId: string) {
  return `owner-${name}-${z.uuid().parse(batchId)}`;
}

export function batchQueueFromName(name: string | null | undefined) {
  const parsed = batchQueueSchema.safeParse(name);
  if (parsed.success) return parsed.data;
  if (!name?.startsWith("owner-")) return;
  const batchId = name.slice(-36);
  const queue = batchQueueSchema.safeParse(name.slice(6, -37));
  if (queue.success && z.uuid().safeParse(batchId).success && name === ownerBatchQueue(queue.data, batchId)) {
    return queue.data;
  }
}

export async function createOwnerBatchQueues(boss: PgBoss, batchId: string) {
  for (const queue of batchQueueSchema.options) {
    await boss.createQueue(ownerBatchQueue(queue, batchId), {
      retryLimit: jobRetryLimit,
      retryDelay: 2,
      retryBackoff: true,
      retryDelayMax: 30,
      heartbeatSeconds: 30,
      deadLetter: terminalJobQueue,
    });
  }
}

export async function hasOwnerBatchQueues(db: Database, batchId: string) {
  const { rows: [table] } = await db.execute(sql`select to_regclass('pgboss.queue') as name`);
  if (!table?.name) return false;
  const names = batchQueueSchema.options.map((queue) => sql`${ownerBatchQueue(queue, batchId)}`);
  const { rows } = await db.execute(sql`select name from pgboss.queue where name in (${sql.join(names, sql`, `)})`);
  return rows.length === names.length;
}

export async function createJobQueues(boss: PgBoss) {
  await boss.createQueue(terminalJobQueue);
  await Promise.all(
    workerJobNameSchema.options.map(async (name) => {
      await boss.createQueue(name, {
        retryLimit: jobRetryLimit,
        retryDelay: 2,
        retryBackoff: true,
        retryDelayMax: 30,
        heartbeatSeconds: 15,
        deadLetter: terminalJobQueue,
      });
      const queue = await boss.getQueue(name);
      if (queue?.deadLetter !== terminalJobQueue) {
        await boss.updateQueue(name, { deadLetter: terminalJobQueue });
      }
    }),
  );
}

export async function enqueueJob(boss: PgBoss, name: JobName, input: unknown, options?: Parameters<PgBoss["send"]>[2]) {
  const id = await boss.send(name, jobPayloadSchemas[name].parse(input), options);
  if (!id) throw new Error("The job could not be enqueued");
  return id;
}

const recentJobSchema = z.object({
  id: z.uuid(),
  name: jobNameSchema,
  provider: providerIdSchema,
  state: z.enum(["created", "retry", "active", "completed", "cancelled", "failed"]),
  errorKind: z.string().nullable(),
  imageResult: z.object({
    model: z.string(),
    estimatedCostUsd: z.number(),
    metadata: z.object({ nativeWidth: z.int(), nativeHeight: z.int() }).optional(),
    previewKey: z.string().optional(),
  }).nullable().catch(null),
});

export async function listRecentDevJobs(db: Database) {
  const {
    rows: [queue],
  } = await db.execute(sql`select to_regclass('pgboss.job') as table_name`);
  if (!queue?.table_name) return [];

  const { rows } = await db.execute(sql`
    select id, name, state, data ->> 'provider' as provider, output ->> 'kind' as "errorKind",
      case when name = 'generate-variant' and state = 'completed' then output end as "imageResult"
    from pgboss.job
    where data @> '{"source":"dev"}'::jsonb
      and name in (${sql.join(jobNameSchema.options.map((name) => sql`${name}`), sql`, `)})
    order by created_on desc, id desc
    limit 20
  `);
  return z.array(recentJobSchema).parse(rows);
}
