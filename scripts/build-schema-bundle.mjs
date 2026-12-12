#!/usr/bin/env node
/**
 * Builds `supabase/schema.sql`: every migration and the seed, in order, as one file.
 *
 * Why: `supabase db push` needs the Supabase CLI, a linked project and a database
 * password. An installer with only a browser can paste one file into the project's SQL
 * Editor instead, which is the difference between "documented" and "done".
 *
 * The bundle is generated, never hand-edited, and CI re-runs it so it cannot drift from
 * the migrations.
 *
 * Usage: node scripts/build-schema-bundle.mjs [--check]
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = join(root, "supabase", "migrations");
const output = join(root, "supabase", "schema.sql");

const files = readdirSync(migrationsDir)
  .filter((file) => file.endsWith(".sql"))
  .sort();

const parts = [
  "-- =============================================================================",
  "-- Sensei Digital Cyber Cafe — complete schema",
  "-- -----------------------------------------------------------------------------",
  "-- GENERATED FILE. Do not edit: it is built from supabase/migrations/*.sql by",
  "-- `node scripts/build-schema-bundle.mjs`. Edit the migrations and rebuild.",
  "--",
  "-- Use this to set up a project from the browser, with no Supabase CLI:",
  "--   1. Supabase dashboard → SQL Editor → New query",
  "--   2. Paste this entire file and run it once",
  "--   3. Then run supabase/bootstrap-owner.sql to promote the first owner",
  "--",
  "-- It is safe to run again: every statement is idempotent (create ... if not",
  "-- exists, create or replace, on conflict do nothing).",
  "--",
  `-- Migrations included: ${files.length}`,
  `--   ${files.join("\n--   ")}`,
  "-- =============================================================================",
  "",
];

for (const file of files) {
  const sql = readFileSync(join(migrationsDir, file), "utf8").trimEnd();
  parts.push(
    "",
    "-- =============================================================================",
    `-- ${file}`,
    "-- =============================================================================",
    sql,
    ""
  );
}

const seed = readFileSync(join(root, "supabase", "seed.sql"), "utf8").trimEnd();
parts.push(
  "",
  "-- =============================================================================",
  "-- supabase/seed.sql — reference data and business settings",
  "-- =============================================================================",
  seed,
  ""
);

const bundle = parts.join("\n");
const expected = `-- Sensei schema bundle: ${files.length} migrations, ${bundle.length} bytes\n`;

if (process.argv.includes("--check")) {
  const current = readFileSync(output, "utf8");
  if (current !== bundle) {
    console.error("supabase/schema.sql is out of date. Run: node scripts/build-schema-bundle.mjs");
    process.exit(1);
  }
  console.log("supabase/schema.sql is up to date with the migrations");
} else {
  writeFileSync(output, bundle);
  console.log(expected.trim());
}
