set -eu
umask 077
set -C
password=$(openssl rand -hex 24)
cat >.env <<EOF
POSTGRES_PASSWORD=$password
DATABASE_URL=postgresql://ipig:$password@127.0.0.1:5432/ipig_eval_94
S3_ENDPOINT=http://127.0.0.1:9000
S3_ACCESS_KEY=studio$(openssl rand -hex 8)
S3_SECRET_KEY=$(openssl rand -hex 32)
S3_BUCKET=ipig
S3_REGION=us-east-1
PROVIDER_MODE=real
CODEX_CONCURRENCY=1
CODEX_VISION_MODEL=gpt-6-luna
CODEX_HOME=/home/studio/.codex
CODEX_BIN=/srv/studio/deploy/serial-codex
# SERVER_CODEX_BATCH_ID=
# OPENAI_API_KEY=
EOF
