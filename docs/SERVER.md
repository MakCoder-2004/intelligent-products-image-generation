# Move the private studio to Linux

Use one dedicated x86-64 Linux host with systemd, persistent SSD, SSH keys and outbound HTTPS. A practical starting point is 4 vCPU, 8 GB RAM and 80 GB SSD. Allow space for backups, new images and Codex's retained originals. Monitor disk growth. Provider latency and quotas still limit throughput.

The example source is **ipig_eval_94** in **ipig-77-postgres-1**, with bucket **ipig** in **ipig-77-minio-1**. Verify these names against your local .env and Docker inventory before stopping anything. The transfer includes every application table, migration history, pg-boss queues, reviews, versions, budgets and ledger, plus the entire MinIO volume including hidden metadata and any other buckets. Other development databases, browser preferences, local scratch files and CLI credentials stay local. Keep the original machine intact. A live provider request cannot move between machines.

## Prepare before downtime

Allow only SSH inbound. The app has no public login. Use a dedicated unprivileged Linux user named studio with home /home/studio. Install Docker Engine with Compose, system-wide Node 24, Corepack, curl, openssl, util-linux, Git, build tools and Cairo/Pango/JPEG/GIF/SVG development packages for native canvas. Enable Docker on boot. Run Docker and systemctl commands with administrative privileges as needed. Do not grant the app Docker socket access.

Check out the reviewed revision at /srv/studio owned by studio. Run the following as studio from that folder. Use a system-wide Codex installation accessible to systemd. Match the locally inspected version first.

```sh
# Administrator installs the CLI once with npm install -g @openai/codex@0.171.0
bash deploy/init-env.sh
chmod 700 deploy/serial-codex
corepack pnpm install --frozen-lockfile
corepack pnpm --filter @ipig/web build
codex login --device-auth
codex login status
```

Use [OpenAI's headless login instructions](https://developers.openai.com/codex/auth) if device login is unavailable. Keep credentials on the host. Edit the generated mode-600 .env privately to add OPENAI_API_KEY if desired. Check model names, costs and provider settings against the source before enabling paid operations. The key is available to supported API workflows. Existing batches stay Codex-only. Never seed, reset, run tests against the restored data or start a fake worker on it.

Prepare empty storage and install the service template as administrator from /srv/studio. Leave all app services off.

```sh
docker compose --env-file .env -f deploy/compose.yaml up -d --wait postgres
docker compose --env-file .env -f deploy/compose.yaml create minio
install -m 644 deploy/studio@.service /etc/systemd/system/
systemctl daemon-reload
```

The images match the source digests. If unavailable in the registry, transfer those exact images via docker save/load and verify image IDs before proceeding. Check port availability on both machines. The build needs access to Google Fonts.

## Optional fresh installation for another owner

Skip this section when transferring a studio. For a new independent studio only, initialize the empty storage volume and database instead of restoring. The example database name can stay unchanged. Run the Docker commands as administrator. The first command sets ownership only on an empty volume.

```sh
docker run --rm --volumes-from studio-minio-1 postgres:17 sh -ec 'test -z "$(ls -A /data)" && chown 65532:65532 /data'
docker compose --env-file .env -f deploy/compose.yaml up -d minio
curl -fsS --retry 10 --retry-connrefused http://127.0.0.1:9000/minio/health/ready
# As studio, from /srv/studio
(cd packages/db && node --env-file=../../.env --input-type=module -e '
  import { S3 } from "@aws-sdk/client-s3"
  const e = process.env
  const client = new S3({endpoint:e.S3_ENDPOINT,region:e.S3_REGION,forcePathStyle:true,
    credentials:{accessKeyId:e.S3_ACCESS_KEY,secretAccessKey:e.S3_SECRET_KEY}})
  await client.createBucket({Bucket:e.S3_BUCKET})
')
corepack pnpm db:migrate
corepack pnpm seed:demo
```

Enable studio@web as administrator, use the SSH tunnel below, configure your own brand and budgets, then prepare a batch before following the activation section. Each owner needs their own login. Never share the production environment file.

## Cut over once

1. Record the running batch UUID and paused list in the UI. Pause it in the browser, let its current call finish and wait for the terminal to exit. Avoid interrupting a dispatched call. Stop the local app, all workers and any automatic restarts. Leave PostgreSQL running. Close database clients.
2. Inspect the following queries using `docker exec -it ipig-77-postgres-1 psql -U ipig -d ipig_eval_94`. Save results privately. Repeat on the destination before starting services. Exit psql with `\q`.

```sql
SELECT id,status,primary_provider,vision_provider,fallback_provider FROM batches ORDER BY id;
SELECT batch_id,status,count(*) FROM variants GROUP BY 1,2 ORDER BY 1,2;
SELECT name,state,count(*) FROM pgboss.job GROUP BY 1,2 ORDER BY 1,2;
SELECT operation,created_at,idempotency_key,outcome->>'dispatched' AS dispatched,
       outcome->>'qc_held' AS held,outcome->>'needs_reconciliation' AS uncertain
FROM spend_ledger WHERE status='reserved' ORDER BY created_at;
```

Wait for zero active jobs. Investigate older dispatched reservations and running attempts against saved outputs and account history before enabling execution. Preserve uncertain charges and holds. Never clear the ledger, reset jobs or blindly regenerate. Delay activation if the outcome is unclear.

3. From the Windows project folder, save to a **new private directory outside Git** and copy over SSH. Substitute your SSH destination and port. Pre-create the private receiving parent with mode 700. Use encrypted disks. Keep the manifest and both archives together.

```powershell
docker stop ipig-77-minio-1
node deploy/transfer.mjs save E:\studio-cutover ipig-77-postgres-1 ipig-77-minio-1 ipig_eval_94
scp -r E:\studio-cutover admin@HOST:~/private/
```

4. Restore as a Docker administrator from /srv/studio. Use only your trusted snapshot. Restore refuses populated destinations, checks both SHA-256 hashes, compares extracted files and checks per-table row counts and content fingerprints. If interrupted, retain the failed copy and provision fresh empty destinations before retrying.

```sh
node deploy/transfer.mjs restore "$HOME/private/studio-cutover" studio-postgres-1 studio-minio-1 ipig_eval_94
docker compose --env-file .env -f deploy/compose.yaml up -d minio
curl -fsS http://127.0.0.1:9000/minio/health/ready
docker exec -it studio-postgres-1 psql -U ipig -d ipig_eval_94
# Compare the queries above, then exit psql.
systemctl enable --now studio@web
```

5. Keep the laptop services offline. Open a tunnel from the laptop using `ssh -N -L 3000:127.0.0.1:3000 -L 9000:127.0.0.1:9000 admin@HOST`. Visit http://127.0.0.1:3000. The storage tunnel uses the exact signed URL port. Check English and Arabic, brand, references, product originals, review images, canvas versions, spend and batch progress. Check browser errors. Do not expose ports 3000, 5432 or 9000 publicly.

## Resume only the selected batch

Review pending ordinary queues and caps before enabling the general worker. It handles exports, analysis, terminal failures and ledger reconciliation and can incur costs on supported live jobs. The separate batch service consumes the selected owner queues. Set SERVER_CODEX_BATCH_ID in /srv/studio/.env to the verified UUID. As studio, preview first. Activation explicitly permits the selected paused batch to resume. Skip activation if it already finished.

```sh
cd /srv/studio
id=$(node --env-file=.env -p 'process.env.SERVER_CODEX_BATCH_ID')
corepack pnpm batch:codex --batch "$id" --preview
corepack pnpm batch:codex --batch "$id" --activate
# Administrator
sudo systemctl enable --now studio@worker studio@batch
sudo journalctl -fu studio@batch
```

Use an administrator shell for privileged commands if studio has no sudo access. Verify the first real production result, QC, ledger and remaining count. No live evaluation is part of installation. SSH can disconnect after startup. The service restarts on failure and boot, exits on completion or pause, and never selects another batch. For a new selection, pause the old one, wait for exit, edit the UUID, preview, activate and restart studio@batch. The Windows terminal launcher stays local. Investigate login, limits, stalled queues or uncertain calls before restarting. A hard crash can leave an unresolved provider charge.

## Recovery and backups

Before destination writes, stop and disable destination services, close tunnels, start the original MinIO container and resume locally. After destination writes, freeze the server and repeat the verified transfer in reverse into fresh storage before resuming elsewhere. Never run both copies. Preserve the original snapshot until sign-off.

Back up regularly to encrypted off-host storage. For a consistent backup, pause and drain, stop services and MinIO, then repeat save with the server container names and a new directory. Keep credentials separately in a password manager. Rehearse restore on isolated volumes. Monitor disk, free space under the Codex home, journal errors, queue progress and spend. Public authentication, managed hosting and automatic backup scheduling remain separate work.
