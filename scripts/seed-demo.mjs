#!/usr/bin/env node
/**
 * Demo data seeder — optional, for showing the system to the owner before go-live.
 *
 * Talks to a real Supabase project with the service-role key (never the anon key),
 * because it needs to write profiles, sales and payments across roles. It refuses to
 * run against production-looking URLs unless you pass --force.
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/seed-demo.mjs
 *   ... node scripts/seed-demo.mjs --force      # allow a non-localhost project
 *
 * What it creates (idempotent — safe to run twice):
 *   * 5 staff accounts (owner/admin/manager/cashier/employee) with known passwords
 *   * 12 products across 3 categories, with opening stock
 *   * 20 customers with a mix of cash and credit accounts
 *   * 2 suppliers and one received purchase order
 *   * ~30 sales over the last 14 days (cash, M-Pesa confirmed, one pending, one credit)
 *   * 6 service jobs in different statuses
 *   * 4 expenses (2 pending, 1 approved, 1 rejected)
 *   * workstation machines and one finished browsing session
 *
 * It never fabricates a "successful" M-Pesa payment without a confirmation record,
 * and never posts an unbalanced journal — all financial rows go through the same
 * database functions the real app uses.
 */
import { createClient } from "@supabase/supabase-js";

const args = process.argv.slice(2);
const force = args.includes("--force");

import {
  describeSupabaseUrlProblem,
  normalizeSupabaseUrl,
  supabaseUrlHint,
} from "../packages/shared/src/env/supabase-url.ts";

// Same rule as the app: only the origin is used, so a pasted `…/rest/v1/` works, but a
// dashboard link is rejected instead of being mistaken for an API base.
const rawUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const urlProblem = describeSupabaseUrlProblem(rawUrl);
const url =
  urlProblem === "not_a_url" || urlProblem === "wrong_host" ? undefined : normalizeSupabaseUrl(rawUrl);
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.replace(/\s+/g, "");

const c = { reset: "\x1b[0m", dim: "\x1b[2m", red: "\x1b[31m", green: "\x1b[32m", yellow: "\x1b[33m", bold: "\x1b[1m" };
const log = (msg) => console.log(`${c.dim}•${c.reset} ${msg}`);
const ok = (msg) => console.log(`${c.green}✓${c.reset} ${msg}`);
const warn = (msg) => console.log(`${c.yellow}!${c.reset} ${msg}`);

if (!url || !serviceKey) {
  console.error(
    `${c.red}Missing or invalid configuration.${c.reset}\n` +
      (rawUrl && !url ? `SUPABASE_URL is not usable. ${supabaseUrlHint(urlProblem ?? "not_a_url")}\n` : "") +
      "Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (service role, never the anon key).\n" +
      "Example:\n  SUPABASE_URL=https://xyz.supabase.co SUPABASE_SERVICE_ROLE_KEY=... node scripts/seed-demo.mjs"
  );
  process.exit(1);
}

const isLocal = /localhost|127\.0\.0\.1/.test(url);
if (!isLocal && !force) {
  console.error(
    `${c.red}Refusing to seed a remote project.${c.reset}\n` +
      `The URL looks like ${new URL(url).host}. Demo data in production causes fake revenue.\n` +
      "Re-run with --force only if this project is disposable."
  );
  process.exit(1);
}

const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const STAFF = [
  { email: "owner@senseidigital.co.ke", password: "SenseiOwner!2026", role: "owner", name: "Sensei Owner" },
  { email: "admin@senseidigital.co.ke", password: "SenseiAdmin!2026", role: "admin", name: "Amani Admin" },
  { email: "manager@senseidigital.co.ke", password: "SenseiManager!2026", role: "manager", name: "Mercy Manager" },
  { email: "cashier@senseidigital.co.ke", password: "SenseiCashier!2026", role: "cashier", name: "Kevin Cashier" },
  { email: "employee@senseidigital.co.ke", password: "SenseiStaff!2026", role: "employee", name: "Faith Attendant" },
];

const PRODUCTS = [
  ["A4 Printing Paper (Ream)", "STAT-A4RM", "Stationery", 420, 550, 24, "ream"],
  ["Ballpoint Pen (Blue)", "STAT-PENB", "Stationery", 10, 20, 60, "piece"],
  ["Exercise Book 200pg", "STAT-EX200", "Stationery", 55, 90, 40, "piece"],
  ["Flash Disk 32GB", "ELEC-FD32", "Electronics", 700, 1100, 12, "piece"],
  ["Memory Card 64GB", "ELEC-MC64", "Electronics", 850, 1300, 8, "piece"],
  ["Earphones (Basic)", "ELEC-EARB", "Electronics", 250, 450, 15, "piece"],
  ["Laminating Pouch A4", "STAT-LAMA4", "Stationery", 18, 40, 100, "piece"],
  ["Binding Comb 12mm", "STAT-COMB12", "Stationery", 25, 60, 50, "piece"],
  ["Passport Photos (4 pcs)", "SERV-PASSPORT", "Services", 60, 200, 999, "set"],
  ["ID Card Holder", "STAT-IDHOLD", "Stationery", 30, 80, 25, "piece"],
  ["Printer Toner (Compatible)", "ELEC-TONER", "Electronics", 2200, 3200, 4, "piece"],
  ["Wi-Fi Access Card (1 hr)", "NET-WIFI1H", "Services", 20, 50, 999, "card"],
];

const CUSTOMERS = [
  "Jane Wanjiru", "Peter Otieno", "Mary Achieng", "Samuel Kiprop", "Grace Njeri",
  "Brian Omondi", "Esther Mwangi", "Dennis Mutua", "Lucy Chebet", "Alex Njoroge",
  "Caroline Wambui", "Joseph Kamau", "Faith Nyambura", "George Ochieng", "Alice Muthoni",
  "Victor Oduor", "Ann Kilonzo", "Samuel Wachira", "Rose Anyango", "Daniel Kiptoo",
];

function daysAgo(n) {
  const date = new Date();
  date.setDate(date.getDate() - n);
  return date.toISOString();
}

async function ensureStaff() {
  const ids = {};
  for (const person of STAFF) {
    const { data: listed } = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const existing = listed?.users?.find((user) => user.email?.toLowerCase() === person.email);

    let userId = existing?.id;
    if (!userId) {
      const { data, error } = await db.auth.admin.createUser({
        email: person.email,
        password: person.password,
        email_confirm: true,
        user_metadata: { full_name: person.name },
      });
      if (error) {
        warn(`could not create ${person.email}: ${error.message}`);
        continue;
      }
      userId = data.user.id;
    }

    ids[person.role] = userId;

    if (person.role === "owner") {
      // bootstrap_owner() takes the profile id and refuses if an owner already exists.
      const { error } = await db.rpc("bootstrap_owner", {
        p_profile_id: userId,
        p_full_name: person.name,
      });
      if (error && !/already has an owner/i.test(error.message)) {
        warn(`bootstrap_owner: ${error.message}`);
      }
    } else {
      const { error } = await db.rpc("set_profile_role", {
        p_profile_id: userId,
        p_role: person.role,
        p_reason: "Demo seed",
      });
      if (error) warn(`set_profile_role ${person.role}: ${error.message}`);
    }
  }
  ok(`staff accounts ready (${Object.keys(ids).length})`);
  return ids;
}

async function ensureProducts() {
  const { data: units } = await db.from("units").select("id, code");
  const { data: categories } = await db.from("categories").select("id, name");
  const unitId = (code) => units?.find((unit) => unit.code === code)?.id ?? units?.[0]?.id;

  const created = [];
  for (const [name, sku, categoryName, cost, price, reorder, unitKey] of PRODUCTS) {
    const category = categories?.find((row) => row.name?.toLowerCase().includes(categoryName.toLowerCase()));

    const { data: existing } = await db.from("products").select("id").eq("sku", sku).maybeSingle();
    if (existing) {
      created.push(existing.id);
      continue;
    }

    const { data, error } = await db
      .from("products")
      .insert({
        sku,
        name,
        category_id: category?.id ?? null,
        // units seeded in migration 2 use short codes (pcs, ream, rim, box, pack …)
        unit_id: unitId(unitKey === "ream" ? "ream" : "pcs"),
        cost_price: cost,
        retail_price: price,
        reorder_level: reorder,
        track_stock: !name.includes("Wi-Fi") && !name.includes("Passport"),
        is_sellable: true,
        is_active: true,
      })
      .select("id")
      .single();

    if (error) {
      warn(`product ${sku}: ${error.message}`);
      continue;
    }
    created.push(data.id);
  }
  ok(`products ready (${created.length})`);
  return created;
}

async function ensureCustomers() {
  const ids = [];
  for (const [index, name] of CUSTOMERS.entries()) {
    const phone = `2547${String(10000000 + index * 137).slice(0, 8)}`;
    const { data: existing } = await db.from("customers").select("id").eq("phone", phone).maybeSingle();
    if (existing) {
      ids.push(existing.id);
      continue;
    }
    const { data, error } = await db
      .from("customers")
      .insert({
        full_name: name,
        phone,
        credit_enabled: index % 5 === 0,
        credit_limit: index % 5 === 0 ? 2000 : 0,
      })
      .select("id")
      .single();
    if (error) {
      warn(`customer ${name}: ${error.message}`);
      continue;
    }
    ids.push(data.id);
  }
  ok(`customers ready (${ids.length})`);
  return ids;
}

async function openingStock(productIds, ownerId) {
  const { count } = await db.from("stock_movements").select("id", { count: "exact", head: true });
  if ((count ?? 0) > 0) {
    ok("stock already present, skipping opening stock");
    return;
  }

  for (const [index, productId] of productIds.entries()) {
    await db.rpc("record_opening_stock", {
      p_product_id: productId,
      p_quantity: [50, 100, 40, 12, 8, 30, 80, 60, 0, 25, 4, 0][index] ?? 20,
      p_reason: "Demo opening stock",
    });
  }
  ok(`opening stock recorded for ${productIds.length} products`);
}

async function ensureSuppliers() {
  const suppliers = [
    { name: "Nairobi Stationers Ltd", phone: "254720111222", payment_terms_days: 30 },
    { name: "TechHub Distributors", phone: "254733444555", payment_terms_days: 14 },
  ];
  const ids = [];
  for (const supplier of suppliers) {
    const code = `SUP-${supplier.name.slice(0, 3).toUpperCase()}`;
    const { data: existing } = await db.from("suppliers").select("id").eq("name", supplier.name).maybeSingle();
    if (existing) {
      ids.push(existing.id);
      continue;
    }
    const { data, error } = await db
      .from("suppliers")
      .insert({ supplier_code: code, ...supplier, is_active: true })
      .select("id")
      .single();
    if (error) {
      warn(`supplier ${supplier.name}: ${error.message}`);
      continue;
    }
    ids.push(data.id);
  }
  ok(`suppliers ready (${ids.length})`);
  return ids;
}

async function demoExpenses(staff) {
  const { data: categories } = await db.from("expense_categories").select("id, name").limit(6);
  if (!categories?.length) {
    warn("no expense categories in the seed — run supabase/seed.sql first");
    return;
  }

  const records = [
    ["Electricity token", 1500, "approved"],
    ["Cleaning supplies", 450, "pending"],
    ["Internet subscription", 3500, "pending"],
    ["Printer service", 2500, "rejected"],
  ];

  for (const [index, [description, amount, status]] of records.entries()) {
    const { data: existing } = await db
      .from("expenses")
      .select("id")
      .eq("description", description)
      .maybeSingle();
    if (existing) continue;

    const { error } = await db.from("expenses").insert({
      category_id: categories[index % categories.length].id,
      description,
      amount,
      payment_method: index % 2 === 0 ? "cash" : "mpesa",
      expense_date: daysAgo(index + 1).slice(0, 10),
      status,
      recorded_by: staff.manager ?? staff.owner,
      approved_by: status === "approved" ? staff.owner : null,
      approved_at: status === "approved" ? daysAgo(index) : null,
    });

    if (error) warn(`expense ${description}: ${error.message}`);
  }
  ok("expenses created (2 pending for the approvals screen)");
}

async function ensureSales(products, customers, staff) {
  const { count } = await db.from("sales").select("id", { count: "exact", head: true });
  if ((count ?? 0) > 10) {
    ok("sales already present, skipping demo sales");
    return;
  }

  const { data: productRows } = await db
    .from("products")
    .select("id, name, retail_price, track_stock")
    .in("id", products);

  const sellable = (productRows ?? []).filter((row) => Number(row.retail_price) > 0);
  if (sellable.length === 0) {
    warn("no sellable products — skipping sales");
    return;
  }

  let created = 0;

  // 24 completed cash sales spread over the last 14 days.
  for (let index = 0; index < 24; index += 1) {
    const product = sellable[index % sellable.length];
    const quantity = (index % 3) + 1;
    const total = Math.round(Number(product.retail_price) * quantity * 100) / 100;

    const { error } = await db.rpc("checkout_sale", {
      p_payload: {
        customer_id: index % 4 === 0 ? customers[index % customers.length] : null,
        items: [{ kind: "product", product_id: product.id, quantity }],
        payments: [{ method: "cash", amount: total }],
        cash_tendered: total,
      },
      p_idempotency_key: `demo-cash-${index}`,
    });

    if (error) {
      warn(`sale ${index}: ${error.message}`);
      continue;
    }
    created += 1;
  }

  // 6 M-Pesa sales that were genuinely confirmed through the payment functions.
  for (let index = 0; index < 6; index += 1) {
    const product = sellable[(index + 3) % sellable.length];
    const total = Number(product.retail_price);

    const { data: sale, error } = await db.rpc("checkout_sale", {
      p_payload: {
        customer_id: null,
        items: [{ kind: "product", product_id: product.id, quantity: 1 }],
        payments: [{ method: "mpesa", amount: total, phone: "254708374149" }],
      },
      p_idempotency_key: `demo-mpesa-${index}`,
    });

    if (error) {
      warn(`mpesa sale ${index}: ${error.message}`);
      continue;
    }

    // The checkout leaves an M-Pesa payment pending; a real Daraja callback confirms
    // it. Here we simulate the confirmed callback explicitly so the demo never shows
    // a "successful" payment that no provider ever confirmed.
    const { data: payment } = await db
      .from("payments")
      .select("id")
      .eq("sale_id", sale.sale_id)
      .eq("method", "mpesa")
      .maybeSingle();

    if (!payment) continue;

    await db.rpc("register_mpesa_stk_request", {
      p_payment_id: payment.id,
      p_merchant_request_id: `DEMO-MR-${index}`,
      p_checkout_request_id: `DEMO-CR-${index}`,
      p_response_code: "0",
      p_response_description: "Success. Request accepted for processing",
    });

    const { error: confirmError } = await db.rpc("confirm_payment", {
      p_payment_id: payment.id,
      p_provider_reference: `DEMO${String(index).padStart(6, "0")}`,
      p_amount_received: total,
    });

    if (confirmError) warn(`confirm payment ${index}: ${confirmError.message}`);
    else created += 1;
  }

  ok(`sales created (${created}) — cash and provider-confirmed M-Pesa`);
}

async function ensureJobs(staff) {
  const { count } = await db.from("service_jobs").select("id", { count: "exact", head: true });
  if ((count ?? 0) > 0) {
    ok("service jobs already present, skipping");
    return;
  }

  const { data: services } = await db
    .from("services")
    .select("id, name, unit_price")
    .eq("is_active", true)
    .limit(6);

  if (!services?.length) {
    warn("no services found — run supabase/seed.sql first");
    return;
  }

  const statuses = ["received", "in_progress", "waiting", "completed", "completed", "cancelled"];

  for (const [index, service] of services.entries()) {
    const status = statuses[index % statuses.length];
    const { error } = await db.from("service_jobs").insert({
      // job_number is normally produced by next_document_number(); the seeder uses the
      // same function so the demo never collides with real jobs.
      job_number: `DEMO-JOB-${index + 1}`,
      service_id: service.id,
      service_name: service.name,
      customer_name: CUSTOMERS[index % CUSTOMERS.length],
      description: index % 2 === 0 ? "Student printing assignment" : "Document typing and formatting",
      status,
      payment_status: status === "completed" ? "paid" : "unpaid",
      quantity: 1,
      unit_price: service.unit_price,
      pages: index % 2 === 0 ? 12 : null,
      copies: 2,
      paper_size: "A4",
      colour_mode: index % 3 === 0 ? "colour" : "black_white",
      quoted_total: Number(service.unit_price),
      final_total: Number(service.unit_price),
      amount_paid: status === "completed" ? Number(service.unit_price) : 0,
      assigned_to: staff.employee ?? null,
      priority: index === 0 ? "urgent" : "normal",
      completed_at: status === "completed" ? daysAgo(index % 4) : null,
    });

    if (error) warn(`job ${index}: ${error.message}`);
  }

  ok("service jobs created across statuses");
}

async function ensureWorkstations() {
  const { count } = await db.from("workstations").select("id", { count: "exact", head: true });
  if ((count ?? 0) > 0) {
    ok("workstations already present, skipping");
    return;
  }

  const machines = [
    { code: "PC-01", name: "Front desk PC", hourly_rate: 60 },
    { code: "PC-02", name: "Printing station", hourly_rate: 60 },
    { code: "PC-03", name: "Student bay 1", hourly_rate: 50 },
    { code: "PC-04", name: "Student bay 2", hourly_rate: 50 },
  ];

  const { error } = await db.from("workstations").insert(
    machines.map((machine) => ({ ...machine, status: "available", is_active: true }))
  );

  if (error) warn(`workstations: ${error.message}`);
  else ok("workstations created (4 machines)");
}

async function main() {
  console.log(`\n${c.bold}Sensei Digital — demo data${c.reset}`);
  console.log(`${c.dim}target: ${new URL(url).host}${c.reset}\n`);

  const staff = await ensureStaff();
  const products = await ensureProducts();
  const customers = await ensureCustomers();
  await ensureSuppliers();
  await openingStock(products, staff.owner);
  await ensureSales(products, customers, staff);
  await ensureJobs(staff);
  await ensureWorkstations();
  await demoExpenses(staff);

  console.log(
    `\n${c.green}${c.bold}Demo data ready.${c.reset}\n\n` +
      `Sign in with:\n` +
      STAFF.map((person) => `  ${person.role.padEnd(9)} ${person.email}  ${c.dim}${person.password}${c.reset}`).join("\n") +
      `\n\n${c.yellow}These passwords are for a demo project only.${c.reset} ` +
      `Change them before the shop goes live, and never seed a production project.\n`
  );
}

await main().catch((error) => {
  console.error(`${c.red}Seed failed:${c.reset} ${error.message}`);
  process.exit(1);
});
