// Copy the whole database from one PostgreSQL server to another and prove that the copy is identical.
// Steps and rollback: ops/db-move/README.md. Needs Docker (the PostgreSQL client tools run in a container) and Node 18+.
//
//   SOURCE_URL / TARGET_URL   connection URLs, environment only. Never put them in a file or on the command line.
//   PG_IMAGE                  client tools image, default postgres:18. Its major version must be >= the source server's.
//   DUMP_DIR                  folder for the dump file (it holds staff data: keep it OUTSIDE the repo).
//
//   node ops/db-move/move.mjs check      read only: versions, tables, row counts, is the target empty
//   node ops/db-move/move.mjs dump       read only on the source: write one dump file (also usable as a backup)
//   node ops/db-move/move.mjs freeze     source becomes read-only and open connections are closed  (needs --yes)
//   node ops/db-move/move.mjs copy       dump the source, restore into the EMPTY target             (needs --yes)
//   node ops/db-move/move.mjs verify     read only: compare every table, constraint, index and enum of both
//   node ops/db-move/move.mjs unfreeze   rollback: source accepts writes again                      (needs --yes)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const IMAGE = process.env.PG_IMAGE || 'postgres:18';
const [command, ...flags] = process.argv.slice(2);
const yes = flags.includes('--yes');

function fail(message) {
  console.error(`STOP: ${message}`);
  process.exit(1);
}

function side(name) {
  const raw = process.env[`${name}_URL`];
  if (!raw) fail(`${name}_URL is not set`);
  let u;
  try {
    u = new URL(raw);
  } catch {
    fail(`${name}_URL is not a valid URL`);
  }
  const db = decodeURIComponent(u.pathname.slice(1));
  // The tools run inside a container, where this computer is called host.docker.internal.
  const host = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) ? 'host.docker.internal' : u.hostname;
  return {
    name,
    label: `${name} ${u.hostname}:${u.port || 5432}/${db}`, // safe to print: no user, no password
    db,
    env: { PGHOST: host, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: db, PGCONNECT_TIMEOUT: '15' },
  };
}

/** Run a client tool in the container. Values travel through the environment, so no secret shows in a process list. */
function tool(s, args, { stdin = 'ignore', stdout = 'pipe', input, extraEnv = {} } = {}) {
  const env = { ...s.env, ...extraEnv };
  const r = spawnSync('docker', ['run', '--rm', '-i', ...Object.keys(env).flatMap((k) => ['-e', k]), IMAGE, ...args], {
    env: { ...process.env, ...env },
    input,
    stdio: input === undefined ? [stdin, stdout, 'pipe'] : ['pipe', stdout, 'pipe'],
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.error) fail(`could not run Docker: ${r.error.message}`);
  if (r.status !== 0) fail(`${args[0]} failed on ${s.label}\n${String(r.stderr).trim()}`);
  return stdout === 'pipe' ? String(r.stdout).trim() : '';
}

const sql = (s, text, extraEnv) => tool(s, ['psql', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'], { input: text, extraEnv });
const lines = (text) => text.split('\n').map((l) => l.trim()).filter(Boolean);

const tables = (s) => lines(sql(s, `select tablename from pg_tables where schemaname = 'public' order by tablename collate "C";`));
const major = (s) => Number(sql(s, 'show server_version_num;').slice(0, 2));
const frozen = (s) => sql(s, 'show default_transaction_read_only;') === 'on';

/** Row count and a fingerprint of the full content of every table, all read in one consistent snapshot. */
function fingerprint(s) {
  const names = tables(s);
  if (!names.length) return new Map();
  const q = names
    .map((t) => `select '${t}|' || count(*) || '|' || coalesce(md5(string_agg(h, '' order by h collate "C")), '-') from (select md5(x::text) as h from public."${t}" x) y;`)
    .join('\n');
  const out = sql(s, `begin isolation level repeatable read read only;\nset local timezone = 'UTC';\n${q}\ncommit;`);
  return new Map(lines(out).map((l) => { const [t, count, hash] = l.split('|'); return [t, { count: Number(count), hash }]; }));
}

const structure = (s) => ({
  columns: sql(s, `select table_name, column_name, udt_name, is_nullable, coalesce(column_default, '') from information_schema.columns where table_schema = 'public' order by table_name collate "C", column_name collate "C";`),
  constraints: sql(s, `select conrelid::regclass, conname, pg_get_constraintdef(oid) from pg_constraint where connamespace = 'public'::regnamespace and contype <> 'n' order by conname collate "C";`),
  indexes: sql(s, `select indexname, indexdef from pg_indexes where schemaname = 'public' order by indexname collate "C";`),
  enums: sql(s, `select t.typname, e.enumlabel from pg_enum e join pg_type t on t.oid = e.enumtypid order by t.typname collate "C", e.enumsortorder;`),
});

function dump(source) {
  const dir = process.env.DUMP_DIR;
  if (!dir) fail('DUMP_DIR is not set (use a folder outside the repo)');
  const repo = path.resolve(import.meta.dirname, '../..');
  if (!path.relative(repo, path.resolve(dir)).startsWith('..') && !path.isAbsolute(path.relative(repo, path.resolve(dir)))) fail('DUMP_DIR is inside the repo: the dump holds staff data, choose a folder outside');
  if (major(source) > Number(/(\d+)/.exec(tool(source, ['pg_dump', '--version']))[1])) fail(`${IMAGE} is older than the source server (${major(source)}): set PG_IMAGE`);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `cowabunga-${source.db}-${new Date().toISOString().replace(/[:.]/g, '-')}.dump`);
  const fd = fs.openSync(file, 'wx');
  tool(source, ['pg_dump', '--format=custom', '--no-owner', '--no-privileges', '--schema=public'], { stdout: fd });
  fs.closeSync(fd);
  // A dump that cannot be listed is not a backup.
  const inFd = fs.openSync(file, 'r');
  const listed = lines(tool(source, ['pg_restore', '--list'], { stdin: inFd })).filter((l) => l.includes(' TABLE DATA ')).length;
  fs.closeSync(inFd);
  if (listed !== tables(source).length) fail(`the dump lists ${listed} tables, the source has ${tables(source).length}`);
  console.log(`dump ok: ${file} (${(fs.statSync(file).size / 1024).toFixed(0)} KB, ${listed} tables)`);
  return file;
}

function verify(source, target) {
  const a = fingerprint(source);
  const b = fingerprint(target);
  let bad = 0;
  for (const t of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(t);
    const y = b.get(t);
    const same = !!x && !!y && x.count === y.count && x.hash === y.hash;
    if (!same) bad++;
    console.log(`${same ? 'same ' : 'DIFF '} ${t.padEnd(24)} ${x?.count ?? 'missing'} -> ${y?.count ?? 'missing'}`);
  }
  const s1 = structure(source);
  const s2 = structure(target);
  for (const k of Object.keys(s1)) {
    const same = s1[k] === s2[k];
    if (!same) bad++;
    console.log(`${same ? 'same ' : 'DIFF '} ${k} (${lines(s1[k]).length} -> ${lines(s2[k]).length})`);
  }
  if (!a.size) fail('the source has no tables');
  if (bad) fail(`${bad} difference(s): do NOT switch to the target`);
  console.log('RESULT: identical');
}

const needYes = (what) => { if (!yes) fail(`${what}. Add --yes to do it`); };
const distinct = (s, t) => { if (s.env.PGHOST === t.env.PGHOST && s.env.PGPORT === t.env.PGPORT && s.db === t.db) fail('SOURCE and TARGET are the same database'); };

switch (command) {
  case 'check': {
    for (const s of [side('SOURCE'), ...(process.env.TARGET_URL ? [side('TARGET')] : [])]) {
      const f = fingerprint(s);
      console.log(`${s.label}: PostgreSQL ${major(s)}, ${frozen(s) ? 'READ-ONLY' : 'accepts writes'}, ${f.size ? `${f.size} tables` : 'empty'}`);
      for (const [t, v] of f) console.log(`   ${t.padEnd(24)} ${v.count}`);
    }
    break;
  }
  case 'dump':
    dump(side('SOURCE'));
    break;
  case 'freeze': {
    const s = side('SOURCE');
    needYes(`this makes ${s.label} read-only: the shop cannot take orders`);
    sql(s, `alter database "${s.db}" set default_transaction_read_only = on;\nselect count(pg_terminate_backend(pid)) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend';`);
    if (!frozen(s)) fail('the source still accepts writes');
    console.log(`${s.label} is now READ-ONLY`);
    break;
  }
  case 'unfreeze': {
    const s = side('SOURCE');
    needYes(`this makes ${s.label} accept writes again`);
    // New connections start read-only here, so this one has to opt out before it may change the setting.
    sql(s, `alter database "${s.db}" reset default_transaction_read_only;\nselect count(pg_terminate_backend(pid)) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend';`, { PGOPTIONS: '-c default_transaction_read_only=off' });
    if (frozen(s)) fail('the source is still read-only');
    console.log(`${s.label} accepts writes again`);
    break;
  }
  case 'copy': {
    const s = side('SOURCE');
    const t = side('TARGET');
    distinct(s, t);
    if (tables(t).length) fail(`${t.label} is not empty: refusing to write into it`);
    if (major(t) < major(s)) fail(`the target is PostgreSQL ${major(t)}, older than the source (${major(s)})`);
    if (!frozen(s)) fail('the source still accepts writes: run freeze first, or orders made during the copy are lost');
    needYes(`this copies ${s.label} into ${t.label}`);
    const file = dump(s);
    const fd = fs.openSync(file, 'r');
    // The empty "public" schema already exists on a new server, so only the objects inside it are restored.
    const list = lines(tool(t, ['pg_restore', '--list'], { stdin: fd })).filter((l) => !/ SCHEMA - public | COMMENT - SCHEMA public /.test(l));
    fs.closeSync(fd);
    const script = `cat > /tmp/d && printf '%s' "$RESTORE_LIST" > /tmp/l && pg_restore --single-transaction --exit-on-error --no-owner --no-privileges -L /tmp/l -d "$PGDATABASE" /tmp/d`;
    const fd2 = fs.openSync(file, 'r');
    tool(t, ['sh', '-c', script], { stdin: fd2, extraEnv: { RESTORE_LIST: list.join('\n') + '\n' } });
    fs.closeSync(fd2);
    sql(t, 'analyze;');
    console.log(`restored into ${t.label}`);
    verify(s, t);
    break;
  }
  case 'verify': {
    const s = side('SOURCE');
    const t = side('TARGET');
    distinct(s, t);
    verify(s, t);
    break;
  }
  default:
    fail('usage: node ops/db-move/move.mjs check | dump | freeze | copy | verify | unfreeze');
}
