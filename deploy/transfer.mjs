// Run only with all studio writers stopped. Docker streams binary files directly
// through file descriptors so Windows PowerShell never transcodes the archive.
import { execFileSync } from "node:child_process";
import {
  openSync,
  closeSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  createReadStream,
} from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const [action, dir, pg, minio, db] = process.argv.slice(2);
assert(
  ["save", "restore"].includes(action) && dir && pg && minio && /^[a-z0-9_]+$/.test(db ?? ""),
  "Usage: save|restore DIRECTORY POSTGRES_CONTAINER MINIO_CONTAINER DATABASE",
);
const docker = (args, options = {}) =>
  execFileSync("docker", args, { encoding: "utf8", ...options })?.replaceAll("\r\n", "\n").trim();
const inspect = (name) => JSON.parse(docker(["inspect", name]))[0];
const storage = inspect(minio);
assert(
  ["created", "exited"].includes(storage.State.Status),
  "Stop MinIO after all writers have drained",
);
const volume = storage.Mounts.find((m) => m.Destination === "/data" && m.Type === "volume")?.Name;
assert(
  volume && !docker(["ps", "-q", "--filter", "volume=" + volume]),
  "Expected an offline named MinIO volume",
);
const image = inspect(pg).Image;
const sql = ["exec", "-i", pg, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "ipig", "-d", db];
const query = (input) => docker(sql, { input });
assert.equal(
  query(
    "select count(*) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() and backend_type='client backend'",
  ),
  "0",
  "Disconnect all clients",
);
const inventory = () =>
  query(String.raw`
set timezone='UTC';
select format('select %L,count(*),md5(string_agg(h,'''' order by h collate "C")) from (select md5(to_jsonb(t)::text) h from %I.%I t) s',schemaname||'.'||tablename,schemaname,tablename)
from pg_tables where schemaname not in ('pg_catalog','information_schema') order by schemaname collate "C",tablename collate "C"
\gexec
`);
function stream(args, file, write) {
  const fd = openSync(join(dir, file), write ? "wx" : "r", 0o600);
  try {
    docker(args, { stdio: write ? ["ignore", fd, "inherit"] : [fd, "ignore", "inherit"] });
  } finally {
    closeSync(fd);
  }
}
async function hash(file) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(join(dir, file))) digest.update(chunk);
  return digest.digest("hex");
}
const archive = (write = false) => [
  "run",
  "--rm",
  "-i",
  "--network",
  "none",
  "-v",
  volume + ":/data" + (write ? "" : ":ro"),
  image,
];
const manifest = join(dir, "manifest.json");
if (action === "save") {
  assert.equal(
    query("select count(*) from pgboss.job where state='active'"),
    "0",
    "Drain active jobs first",
  );
  console.log(query("select status,count(*) from spend_ledger group by status"));
  const tables = inventory();
  mkdirSync(dir, { mode: 0o700 });
  stream(["exec", pg, "pg_dump", "-U", "ipig", "-Fc", db], "studio.dump", true);
  stream([...archive(), "tar", "-C", "/data", "-cf", "-", "."], "objects.tar", true);
  assert.equal(inventory(), tables, "Database changed during backup");
  writeFileSync(
    manifest,
    JSON.stringify(
      {
        db,
        image: storage.Image,
        tables,
        dump: await hash("studio.dump"),
        objects: await hash("objects.tar"),
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  console.log("Snapshot complete. Keep source writers offline.");
} else {
  const saved = JSON.parse(readFileSync(manifest, "utf8"));
  assert.equal(saved.db, db);
  assert.equal(saved.image, storage.Image, "Use the same MinIO image");
  assert.equal(inventory(), "", "Destination database must be empty");
  assert.equal(docker([...archive(), "ls", "-A", "/data"]), "", "Destination volume must be empty");
  assert.equal(await hash("studio.dump"), saved.dump);
  assert.equal(await hash("objects.tar"), saved.objects);
  stream(
    [...archive(true), "tar", "--numeric-owner", "-C", "/data", "-xpf", "-"],
    "objects.tar",
    false,
  );
  stream([...archive(), "tar", "--numeric-owner", "-C", "/data", "-df", "-"], "objects.tar", false);
  stream(
    [
      "exec",
      "-i",
      pg,
      "pg_restore",
      "-U",
      "ipig",
      "-d",
      db,
      "--single-transaction",
      "--no-owner",
      "--no-privileges",
    ],
    "studio.dump",
    false,
  );
  assert.equal(inventory(), saved.tables, "Restored table contents differ");
  console.log(
    "Verified database tables and MinIO files. Review reservations before enabling workers.",
  );
}
