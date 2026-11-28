#!/usr/bin/env node
/**
 * Migration validator.
 *
 * Executes every file in supabase/migrations, in lexical order, against a real
 * PostgreSQL engine running in WebAssembly (@electric-sql/pglite), inside a
 * Supabase-compatible bootstrap, then runs the SQL assertion suites in
 * supabase/tests.
 *
 * Usage:
 *   node scripts/validate-migrations.mjs            # apply + assert
 *   node scripts/validate-migrations.mjs --verbose  # echo each migration
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const migrationsDir = join(root, "supabase", "migrations");
const testsDir = join(root, "supabase", "tests");
const verbose = process.argv.includes("--verbose");

function read(path) {
  return readFileSync(path, "utf8");
}

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.error("Missing @electric-sql/pglite. Run `npm install` first.");
  process.exit(1);
}

const db = await PGlite.create();

const c = {
  reset: "\u001b[0m",
  dim: "\u001b[2m",
  red: "\u001b[31m",
  green: "\u001b[32m",
  yellow: "\u001b[33m",
  bold: "\u001b[1m",
};

let failures = 0;

function fail(msg) {
  failures += 1;
  console.error(`${c.red}✗ ${msg}${c.reset}`);
}
function ok(msg) {
  console.log(`${c.green}✓${c.reset} ${msg}`);
}
function section(msg) {
  console.log(`\n${c.bold}${msg}${c.reset}`);
}

async function runFile(path) {
  const sql = read(path);
  try {
    await db.exec(sql);
    return { ok: true };
  } catch (error) {
    return { ok: false, error, sql };
  }
}

// ---------------------------------------------------------------------------
section("Bootstrap (Supabase-compatible environment)");
const bootstrap = await runFile(join(root, "scripts", "db", "bootstrap.sql"));
if (!bootstrap.ok) {
  fail(`bootstrap failed: ${bootstrap.error.message}`);
  process.exit(1);
}
ok("bootstrap applied");

// ---------------------------------------------------------------------------
section("Migrations");
const files = readdirSync(migrationsDir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

if (files.length === 0) fail("no migrations found");

for (const file of files) {
  const started = Date.now();
  const result = await runFile(join(migrationsDir, file));
  const ms = Date.now() - started;
  if (!result.ok) {
    fail(`${file} (${ms}ms) ${c.dim}${result.error.message}${c.reset}`);
    if (verbose) console.error(result.sql);
  } else {
    ok(`${file} ${c.dim}(${ms}ms)${c.reset}`);
  }
}

// ---------------------------------------------------------------------------
const seedPath = join(root, "supabase", "seed.sql");
if (existsSync(seedPath)) {
  section("Seed");
  const seed = await runFile(seedPath);
  seed.ok ? ok("seed.sql") : fail(`seed.sql — ${seed.error.message}`);
}

// ---------------------------------------------------------------------------
section("Schema assertions");
const assertions = [
  ["tables exist", `select count(*)::int as n from information_schema.tables where table_schema = 'public'`, (r) => r.rows[0].n >= 50],
  ["RLS enabled everywhere", `select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`, (r) => r.rows[0].n === 0],
  ["no SECURITY DEFINER function without search_path", `select count(*)::int as n from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef = true
        and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%')`, (r) => r.rows[0].n === 0],
  ["every public table has an owner-or-admin policy", `select count(*)::int as n
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
        and not exists (select 1 from pg_policy p where p.polrelid = c.oid)`, (r) => r.rows[0].n === 0],
  ["money columns use numeric(12,2) or wider numeric", `select count(*)::int as n from information_schema.columns
      where table_schema = 'public' and data_type in ('double precision','real')`, (r) => r.rows[0].n === 0],
  ["security invariants are all zero", `select (tables_without_rls + tables_without_policies
        + definer_functions_without_search_path + float_money_columns)::int as n
      from public.security_audit_summary`, (r) => r.rows[0].n === 0],
];

for (const [label, sql, check] of assertions) {
  try {
    const result = await db.query(sql);
    const passed = check(result);
    passed ? ok(label) : fail(`${label} — ${JSON.stringify(result.rows)}`);
  } catch (error) {
    fail(`${label} — ${error.message}`);
  }
}

// ---------------------------------------------------------------------------
const testFiles = existsSync(testsDir)
  ? readdirSync(testsDir).filter((f) => f.endsWith(".sql")).sort()
  : [];

if (testFiles.length > 0) {
  section("Behavioural tests (supabase/tests)");
  for (const file of testFiles) {
    const result = await runFile(join(testsDir, file));
    if (result.ok) {
      ok(basename(file));
    } else {
      fail(`${basename(file)} — ${result.error.message}`);
      if (verbose) console.error(result.sql);
    }
  }
}

// ---------------------------------------------------------------------------
console.log("");
if (failures > 0) {
  console.error(`${c.red}${c.bold}FAILED — ${failures} problem(s)${c.reset}`);
  process.exit(1);
}
console.log(`${c.green}${c.bold}All migrations applied cleanly.${c.reset} ${files.length} migrations, ${testFiles.length} test suites.`);
await db.close();
