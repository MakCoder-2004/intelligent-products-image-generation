import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { envSchema } from "@ipig/core";
import { createDatabaseClient } from "@ipig/db";
import { getTranslations } from "next-intl/server";

export const dynamic = "force-dynamic";

const databaseEnv = envSchema.pick({ DATABASE_URL: true });
const storageEnv = envSchema.pick({
  S3_ENDPOINT: true,
  S3_ACCESS_KEY: true,
  S3_SECRET_KEY: true,
  S3_BUCKET: true,
});

async function checkDatabase() {
  const { DATABASE_URL } = databaseEnv.parse(process.env);
  const client = createDatabaseClient(DATABASE_URL);
  try {
    await client.connect();
    await client.query("select 1");
  } finally {
    await client.end();
  }
}

async function checkStorage() {
  const env = storageEnv.parse(process.env);
  const client = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: "us-east-1",
    forcePathStyle: true,
    maxAttempts: 1,
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY,
      secretAccessKey: env.S3_SECRET_KEY,
    },
  });
  try {
    await client.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET }), {
      abortSignal: AbortSignal.timeout(5000),
    });
  } finally {
    client.destroy();
  }
}

async function getStatus(check: () => Promise<void>) {
  try {
    await check();
    return "ok" as const;
  } catch {
    return "error" as const;
  }
}

export default async function HealthPage() {
  const t = await getTranslations("DevHealth");
  const [database, storage] = await Promise.all([getStatus(checkDatabase), getStatus(checkStorage)]);

  return (
    <main>
      <h1>{t("healthTitle")}</h1>
      <dl>
        <dt>{t("database")}</dt>
        <dd>{t(`status.${database}`)}</dd>
        <dt>{t("storage")}</dt>
        <dd>{t(`status.${storage}`)}</dd>
      </dl>
    </main>
  );
}
