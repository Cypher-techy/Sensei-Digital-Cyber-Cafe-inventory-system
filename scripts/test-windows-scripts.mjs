#!/usr/bin/env node
/**
 * Lints the Windows batch scripts.
 *
 * Batch is unforgiving in ways that a reviewer will not notice: `rem` still performs
 * redirection, unescaped `<`/`>` inside `echo` redirect instead of printing, a `goto`
 * label that does not exist silently ends the script, and LF-only line endings break
 * `if ... (` blocks on some Windows versions.
 *
 * None of that can be executed here (no cmd.exe), so it is checked structurally. The
 * script is small and its job is narrow; these checks catch the mistakes that would
 * otherwise only appear on the operator's machine.
 *
 * Usage: node scripts/test-windows-scripts.mjs
 */
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "scripts", "windows");

const c = { reset: "\x1b[0m", green: "\x1b[32m", red: "\x1b[31m", bold: "\x1b[1m", dim: "\x1b[2m" };
let passed = 0;
const failures = [];

function check(name, ok, detail) {
  if (ok) {
    passed += 1;
    console.log(`${c.green}✓${c.reset} ${name}`);
  } else {
    failures.push(name);
    console.log(`${c.red}✗${c.reset} ${name}${detail ? `\n   ${c.dim}${detail}${c.reset}` : ""}`);
  }
}

console.log(`\n${c.bold}Windows scripts${c.reset}\n`);

const files = readdirSync(dir).filter((f) => /\.(cmd|bat)$/i.test(f));
check("there is at least one batch script", files.length > 0);

for (const file of files) {
  const raw = readFileSync(join(dir, file), "utf8");
  const lines = raw.split(/\r?\n/);
  const label = file;

  // 1. `rem` performs redirection before discarding the rest of the line, so a URL in a
  //    comment silently eats the text (and may create a file). Comments must not use it.
  const riskyRem = lines.filter((l) => /^\s*rem\b/i.test(l) && /[<>|&]/.test(l));
  check(
    `${label}: comments contain no redirection characters`,
    riskyRem.length === 0,
    riskyRem[0]
  );

  // 2. `echo` must escape < > | & or they act on the shell.
  const riskyEcho = lines.filter((l) => {
    if (!/^\s*echo\s/i.test(l)) return false;
    const text = l.replace(/\^[<>|&^]/g, "");
    return /[<>|]/.test(text) || /(^|[^"])&(?!&)/.test(text);
  });
  check(`${label}: echo lines escape < > | &`, riskyEcho.length === 0, riskyEcho[0]);

  // 3. Every goto/call target must exist, or the script silently stops.
  const labels = new Set([...raw.matchAll(/^:([A-Za-z0-9_]+)/gm)].map((m) => m[1]));
  const targets = new Set([
    ...[...raw.matchAll(/goto\s+:?([A-Za-z0-9_]+)/gi)].map((m) => m[1]),
    ...[...raw.matchAll(/call\s+:([A-Za-z0-9_]+)/gi)].map((m) => m[1]),
  ]);
  const missing = [...targets].filter((t) => !labels.has(t) && !/^(eof|end)$/i.test(t));
  check(`${label}: every goto/call target exists`, missing.length === 0, missing.join(", "));

  // 4. CRLF: cmd.exe on Windows handles LF inconsistently inside parenthesised blocks.
  check(`${label}: uses CRLF line endings`, raw.includes("\r\n") && !/(?<!\r)\n/.test(raw));

  // 5. The file must hand the caller their original directory back.
  check(`${label}: restores the working directory`, /popd/i.test(raw));

  // 6. A failure path must exist and stop, rather than falling through into success.
  check(`${label}: sets ON_ERROR_STOP when calling psql`, /ON_ERROR_STOP=1/.test(raw));

  // 7. No password ever typed on the command line: it would land in the history and in
  //    the process list. It must come from PGPASSWORD or a connection URL.
  check(
    `${label}: never prompts for a password as visible input`,
    !/set\s+\/p\s+"?PGPASSWORD/i.test(raw)
  );
}

console.log("");
if (failures.length > 0) {
  console.error(`${c.red}${c.bold}${failures.length} failing check(s), ${passed} passing${c.reset}\n`);
  process.exit(1);
}
console.log(`${c.green}${c.bold}${passed} checks passing${c.reset}\n`);
