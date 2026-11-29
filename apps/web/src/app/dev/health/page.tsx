import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { envSchema } from "@ipig/core";
import { createDatabaseClient } from "@ipig/db";
import { copy } from "../../copy";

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
    return copy.status.ok;
  } catch {
    return copy.status.error;
  }
}

export default async function HealthPage() {
  const [database, storage] = await Promise.all([getStatus(checkDatabase), getStatus(checkStorage)]);

  return (
    <main>
      <h1>{copy.healthTitle}</h1>
      <dl>
        <dt>{copy.database}</dt>
        <dd>{database}</dd>
        <dt>{copy.storage}</dt>
        <dd>{storage}</dd>
      </dl>
    </main>
  );
}
