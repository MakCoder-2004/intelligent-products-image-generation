import { envSchema } from "@ipig/core";
import { createBoss, createJobQueues } from "@ipig/db/jobs";

let producer: Promise<ReturnType<typeof createBoss>> | undefined;

export function getAnalysisProducer() {
  producer ??= (async () => {
    const boss = createBoss(envSchema.shape.DATABASE_URL.parse(process.env.DATABASE_URL), {
      consumer: false,
    });
    try {
      await boss.start();
      await createJobQueues(boss);
      return boss;
    } catch (error) {
      await boss.stop();
      throw error;
    }
  })().catch((error: unknown) => {
    producer = undefined;
    throw error;
  });
  return producer;
}
