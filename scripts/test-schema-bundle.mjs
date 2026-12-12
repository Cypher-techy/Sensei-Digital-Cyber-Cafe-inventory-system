#!/usr/bin/env node
/**
 * Proves that `supabase/schema.sql` sets a project up on its own.
 *
 * The bundle exists because the alternative — `supabase db push` — needs the CLI, a
 * linked project and a database password, and an installer with only a browser has none
 * of those. That makes the bundle a support path, so it is tested like one:
 *
 *   1. it is not stale (regenerated from the migrations),
 *   2. it applies to a database that provides only what Supabase itself provides —
 *      the `auth` schema, `storage`, pgcrypto and the API roles — with no bootstrap
 *      helpers and no grants,
 *   3. a sign-up creates a profile through the trigger,
 *   4. `bootstrap-owner.sql` promotes the first account and is idempotent.
 *
 * Usage: node scripts/test-schema-bundle.mjs
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { PGlite } = await import("@electric-sql/pglite");

const c = { reset: "\x1b[0m", green: "\x1b[32m", red: "\x1b[31m", bold: "\x1b[1m", dim: "\x1b[2m" };
let passed = 0;
const failures = [];

function check(name, condition, detail) {
  if (condition) {
    passed += 1;
    console.log(`${c.green}✓${c.reset} ${name}`);
  } else {
    failures.push({ name, detail });
    console.log(`${c.red}✗${c.reset} ${name}${detail ? `\n   ${c.dim}${detail}${c.reset}` : ""}`);
  }
}

/** Only what Supabase hands you: schemas, roles, auth helpers, pgcrypto. */
const SUPABASE_RUNTIME = `
  create role anon nologin noinherit;
  create role authenticated nologin noinherit;
  create role service_role nologin noinherit bypassrls;
  create role authenticator login noinherit;
  grant anon, authenticated, service_role to authenticator;

  create schema if not exists auth;
  create schema if not exists storage;

  create table if not exists auth.users (
    id uuid primary key default gen_random_uuid(),
    email text,
    phone text,
    raw_user_meta_data jsonb default '{}'::jsonb,
    email_confirmed_at timestamptz,
    created_at timestamptz default now()
  );

  create or replace function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  create or replace function auth.role() returns text language sql stable as $$
    select nullif(current_setting('request.jwt.claim.role', true), '')
  $$;
`;

console.log(`\n${c.bold}Schema bundle — browser-only setup${c.reset}\n`);

// 1. Not stale -----------------------------------------------------------------
{
  const { execFileSync } = await import("node:child_process");
  try {
    execFileSync(process.execPath, [join(root, "scripts/build-schema-bundle.mjs"), "--check"], {
      stdio: "pipe",
    });
    check("supabase/schema.sql is up to date with the migrations", true);
  } catch (error) {
    check("supabase/schema.sql is up to date with the migrations", false, String(error.stderr ?? error.message));
  }
}

const db = await PGlite.create();
await db.exec(SUPABASE_RUNTIME);

const bundle = readFileSync(join(root, "supabase/schema.sql"), "utf8");

// 2. Applies to a bare environment ---------------------------------------------
let applied = true;
try {
  await db.exec(bundle);
} catch (error) {
  applied = false;
  check("the bundle applies to a project without the local bootstrap", false, error.message.split("\n")[0]);
}
if (applied) check("the bundle applies to a project without the local bootstrap", true);

if (applied) {
  const tables = await db.query(
    "select count(*)::int as n from information_schema.tables where table_schema = 'public'"
  );
  check(`creates the public schema (${tables.rows[0].n} tables)`, tables.rows[0].n >= 50);

  const settings = await db.query("select business_name, currency, timezone from public.business_settings");
  check(
    "seeds the single business with fixed configuration",
    settings.rows[0]?.currency === "KES" && settings.rows[0]?.timezone === "Africa/Nairobi",
    JSON.stringify(settings.rows[0])
  );

  // 3. Sign-up path ------------------------------------------------------------
  await db.exec(`
    insert into auth.users (email, raw_user_meta_data, email_confirmed_at)
    values ('owner@senseidigital.co.ke', '{"full_name":"Real Owner"}'::jsonb, now())
  `);
  const profile = await db.query("select role, status, full_name from public.profiles");
  check(
    "a new sign-up gets an employee profile with no privilege",
    profile.rows[0]?.role === "employee" && profile.rows[0]?.status === "active",
    JSON.stringify(profile.rows[0])
  );
  check("the profile takes the name from the auth metadata", profile.rows[0]?.full_name === "Real Owner");

  // 4. Owner bootstrap ---------------------------------------------------------
  await db.exec(readFileSync(join(root, "supabase", "bootstrap-owner.sql"), "utf8"));
  const owner = await db.query("select role, status from public.profiles");
  check("bootstrap-owner.sql promotes the first account", owner.rows[0]?.role === "owner", JSON.stringify(owner.rows[0]));

  await db.exec(readFileSync(join(root, "supabase", "bootstrap-owner.sql"), "utf8"));
  const again = await db.query("select role, status from public.profiles");
  check(
    "running it again changes nothing",
    again.rows[0]?.role === "owner" && again.rows[0]?.status === "active",
    JSON.stringify(again.rows[0])
  );

  // 5. Re-running the schema is safe -------------------------------------------
  let reapplied = true;
  try {
    await db.exec(bundle);
  } catch (error) {
    reapplied = false;
    check("the bundle can be run twice", false, error.message.split("\n")[0]);
  }
  if (reapplied) check("the bundle can be run twice", true);
}

// 6. Atomic apply ---------------------------------------------------------------
// `scripts/windows/setup-database.cmd` runs psql with -1 and ON_ERROR_STOP, so the
// bundle is one transaction. Prove that a late failure leaves nothing behind: an
// operator whose connection drops mid-run must be able to retry, not debug a
// half-built schema.
{
  const atomic = await PGlite.create();
  await atomic.exec(SUPABASE_RUNTIME);
  const broken = bundle.replace("-- supabase/seed.sql", "select * from table_that_is_not_here;\n-- supabase/seed.sql");

  let failed = false;
  try {
    await atomic.exec(`begin;\n${broken}\ncommit;`);
  } catch {
    failed = true;
    await atomic.exec("rollback;").catch(() => {});
  }

  const tables = await atomic.query(
    "select count(*)::int as n from information_schema.tables where table_schema = 'public'"
  );
  check("a failing statement aborts the run", failed);
  check(`a failed run leaves no tables behind (${tables.rows[0].n})`, tables.rows[0].n === 0);
  await atomic.close();
}

await db.close();

console.log("");
if (failures.length > 0) {
  console.error(`${c.red}${c.bold}${failures.length} failing check(s), ${passed} passing${c.reset}\n`);
  process.exit(1);
}
console.log(`${c.green}${c.bold}${passed} checks passing${c.reset}\n`);
