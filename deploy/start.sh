set -eu
curl -fsS --max-time 5 "$S3_ENDPOINT/minio/health/ready" >/dev/null
(cd apps/worker && node --import tsx --input-type=module -e '
  import {createDatabaseClient} from "@ipig/db";
  const client = createDatabaseClient(process.env.DATABASE_URL);
  await client.connect();
  try { await client.query("SELECT 1 FROM batches LIMIT 1"); }
  finally { await client.end(); }
')
case "$1" in
  web) cd apps/web; exec node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3000 ;;
  worker) test "$PROVIDER_MODE" = real; cd apps/worker; exec node --import tsx src/index.ts ;;
  batch)
    test "$PROVIDER_MODE" = real
    unset OPENAI_API_KEY
    codex login status
    exec node --import tsx apps/worker/scripts/run-owner-batch.ts --batch "${SERVER_CODEX_BATCH_ID:?}" --serve
    ;;
  *) exit 2 ;;
esac
