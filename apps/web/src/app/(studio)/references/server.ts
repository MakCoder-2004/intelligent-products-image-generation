import { envSchema } from "@ipig/core";
import { createBoss, createJobQueues } from "@ipig/db/jobs";

export async function withReferenceQueue<T>(
  operation: (boss: ReturnType<typeof createBoss>) => Promise<T>,
) {
  const databaseUrl = envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL);
  const boss = createBoss(databaseUrl, { consumer: false });
  try {
    await boss.start();
    if (!(await boss.getQueue("extract-recipe"))) await createJobQueues(boss);
    return await operation(boss);
  } finally {
    await boss
      .stop()
      .catch((error: unknown) =>
        console.error("Could not close the reference queue producer", error),
      );
  }
}
