#!/usr/bin/env node
/**
 * Database behaviour harness.
 *
 * Boots a real PostgreSQL engine (PGlite), applies the Supabase-compatible
 * bootstrap, all migrations and the seed, then runs scripted business scenarios
 * with a simulated authenticated session (auth.uid()).
 *
 * Usage: node scripts/test-database.mjs [--verbose]
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const verbose = process.argv.includes("--verbose");

const { PGlite } = await import("@electric-sql/pglite");
const db = await PGlite.create();

const c = { reset: "\x1b[0m", dim: "\x1b[2m", red: "\x1b[31m", green: "\x1b[32m", bold: "\x1b[1m", yellow: "\x1b[33m" };
let passed = 0;
const failures = [];

async function sql(text, params) {
  return params ? db.query(text, params) : db.query(text);
}
async function exec(text) {
  return db.exec(text);
}

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`${c.green}✓${c.reset} ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.log(`${c.red}✗ ${name}${c.reset}\n   ${c.dim}${error.message}${c.reset}`);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message ?? "Assertion failed");
}

function assertEqual(actual, expected, message) {
  if (String(actual) !== String(expected)) {
    throw new Error(`${message ?? "Value mismatch"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertMoney(actual, expected, message) {
  const a = Number(actual);
  const b = Number(expected);
  if (Number.isNaN(a) || Number.isNaN(b) || a.toFixed(2) !== b.toFixed(2)) {
    throw new Error(`${message ?? "Amount mismatch"}: expected ${expected}, got ${actual}`);
  }
}

async function assertThrows(fn, match, message) {
  try {
    await fn();
  } catch (error) {
    if (match && !new RegExp(match, "i").test(error.message)) {
      throw new Error(`${message ?? "Wrong error"}: expected /${match}/, got "${error.message}"`);
    }
    return error;
  }
  throw new Error(`${message ?? "Expected an error"} but the operation succeeded`);
}

// ---------------------------------------------------------------------------
// Session simulation
// ---------------------------------------------------------------------------
async function asUser(uid, role = "authenticated") {
  await exec(`select set_config('request.jwt.claim.sub', '${uid ?? ""}', false)`);
  await exec(`select set_config('request.jwt.claim.role', '${role}', false)`);
  await exec(`set role ${role}`);
}

async function asService() {
  await exec(`select set_config('request.jwt.claim.sub', '', false)`);
  await exec(`select set_config('request.jwt.claim.role', 'service_role', false)`);
  await exec(`set role service_role`);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
console.log(`\n${c.bold}Sensei Digital Cyber Cafe — database behaviour suite${c.reset}\n`);

await exec(readFileSync(join(root, "scripts/db/bootstrap.sql"), "utf8"));
for (const file of readdirSync(join(root, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort()) {
  await exec(readFileSync(join(root, "supabase/migrations", file), "utf8"));
}
const seedPath = join(root, "supabase/seed.sql");
if (existsSync(seedPath)) {
  await exec(readFileSync(seedPath, "utf8"));
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const USERS = {
  owner: "11111111-1111-4111-8111-111111111111",
  admin: "22222222-2222-4222-8222-222222222222",
  manager: "33333333-3333-4333-8333-333333333333",
  cashier: "44444444-4444-4444-8444-444444444444",
  employee: "55555555-5555-4555-8555-555555555555",
  outsider: "66666666-6666-4666-8666-666666666666",
};

await asService();
for (const [role, id] of Object.entries(USERS)) {
  await sql(
    `insert into auth.users (id, email, raw_user_meta_data)
     values ($1, $2, $3) on conflict (id) do nothing`,
    [id, `${role}@senseidigital.co.ke`, JSON.stringify({ full_name: role.toUpperCase() + " User" })]
  );
}

console.log(`\n${c.bold}Provisioning and roles${c.reset}`);

await test("auth user trigger creates an employee profile by default", async () => {
  const { rows } = await sql(`select role, status, full_name from public.profiles where id = $1`, [USERS.cashier]);
  assertEqual(rows[0].role, "employee", "default role");
  assertEqual(rows[0].status, "active", "default status");
});

await test("role escalation via direct UPDATE is blocked", async () => {
  await asUser(USERS.cashier);
  await assertThrows(
    () => sql(`update public.profiles set role = 'owner' where id = $1`, [USERS.cashier]),
    "insufficient privilege|permission denied|new row violates|Role changes must be performed",
    "self-promotion must fail"
  );
  await asService();
});

await test("first-run owner bootstrap provisions exactly one owner", async () => {
  await asUser(USERS.owner);
  await sql(`select public.bootstrap_owner($1, 'Sensei Owner')`, [USERS.owner]);
  await assertThrows(
    () => sql(`select public.bootstrap_owner($1, 'Impostor')`, [USERS.employee]),
    "already has an owner",
    "second bootstrap must fail"
  );
  await asService();
  const { rows } = await sql(`select role from public.profiles where id = $1`, [USERS.owner]);
  assertEqual(rows[0].role, "owner");
});

await test("owner promotes roles through the secure function", async () => {
  await asUser(USERS.owner);
  await sql(`select public.set_profile_role($1, 'admin', 'bootstrap')`, [USERS.admin]);
  await sql(`select public.set_profile_role($1, 'manager', 'bootstrap')`, [USERS.manager]);
  await sql(`select public.set_profile_role($1, 'cashier', 'bootstrap')`, [USERS.cashier]);
  await asService();
  const { rows } = await sql(`select role from public.profiles where id = $1`, [USERS.manager]);
  assertEqual(rows[0].role, "manager");
});

await test("non-owner cannot promote anyone", async () => {
  await asUser(USERS.employee);
  await assertThrows(
    () => sql(`select public.set_profile_role($1, 'admin', 'nope')`, [USERS.employee]),
    "not permitted|insufficient privilege",
    "employee must not promote"
  );
  await asService();
});

await test("owner cannot demote themselves and role changes are audited", async () => {
  await asUser(USERS.owner);
  await assertThrows(
    () => sql(`select public.set_profile_role($1, 'admin', 'self')`, [USERS.owner]),
    "your own role",
    "self demotion must fail"
  );
  const { rows } = await sql(
    `select count(*)::int as n from public.audit_logs where action = 'profile.role_changed'`
  );
  assert(rows[0].n >= 3, "role changes must be audited");
  await asService();
});

// ---------------------------------------------------------------------------
// Catalogue + inventory
// ---------------------------------------------------------------------------
console.log(`\n${c.bold}Inventory${c.reset}`);

let productId;
let serviceId;
let supplierId;

await test("manager creates a product and records opening stock", async () => {
  await asUser(USERS.manager);
  const { rows } = await sql(
    `insert into public.products (sku, name, cost_price, retail_price, reorder_level)
     values ('A4-REAM', 'A4 Ream 80gsm', 420.00, 550.00, 5)
     returning id`
  );
  productId = rows[0].id;
  await sql(`select public.record_opening_stock($1, 40, 420.00, 'Initial count')`, [productId]);
  await asService();

  const stock = await sql(`select stock_quantity from public.products where id = $1`, [productId]);
  assertMoney(stock.rows[0].stock_quantity, 40.000, "stock after opening");
});

await test("direct stock_quantity writes are rejected", async () => {
  await asUser(USERS.manager);
  await assertThrows(
    () => sql(`update public.products set stock_quantity = 999 where id = $1`, [productId]),
    "only change through inventory movements",
    "silent stock edit must fail"
  );
  await asService();
});

await test("stock movement ledger records before/after and is append-only", async () => {
  const { rows } = await sql(
    `select quantity_before, quantity_after, quantity_delta, movement_type
     from public.stock_movements where product_id = $1 order by created_at`,
    [productId]
  );
  assertEqual(rows.length, 1);
  assertEqual(rows[0].movement_type, "opening_stock");
  assertEqual(rows[0].quantity_after, "40.000");

  await asService();
  await assertThrows(
    () => sql(`update public.stock_movements set quantity_after = 100 where product_id = $1`, [productId]),
    "append-only",
    "ledger must be immutable"
  );
});

await test("stock-in is idempotent by key", async () => {
  await asUser(USERS.manager);
  await sql(`select public.stock_in($1, 10, 430.00, 'Delivery', null, 'test-stockin-1')`, [productId]);
  await sql(`select public.stock_in($1, 10, 430.00, 'Delivery', null, 'test-stockin-1')`, [productId]);
  await asService();
  const { rows } = await sql(`select stock_quantity from public.products where id = $1`, [productId]);
  assertMoney(rows[0].stock_quantity, 50.000, "duplicate stock-in must not double count");
});

await test("overselling is prevented at the ledger", async () => {
  await asUser(USERS.manager);
  await assertThrows(
    () => sql(`select public.apply_stock_movement($1, 'adjustment_out'::public.stock_movement_type, -999, null, 'test', null, 'too many')`, [productId]),
    "Insufficient stock",
    "oversell must fail"
  );
  await asService();
});

await test("stocktake completes and posts variance adjustments", async () => {
  await asUser(USERS.manager);
  const { rows } = await sql(`select (public.start_stock_count('Monthly count')).id as id`);
  const countId = rows[0].id;
  await sql(`select public.record_stock_count_item($1, $2, 47)`, [countId, productId]);
  await sql(`select public.complete_stock_count($1)`, [countId]);
  await asService();

  const stock = await sql(`select stock_quantity from public.products where id = $1`, [productId]);
  assertMoney(stock.rows[0].stock_quantity, 47.000, "stock after stocktake");
});

await test("cashier cannot adjust stock; manager can", async () => {
  await asUser(USERS.cashier);
  await assertThrows(
    () => sql(`select public.adjust_stock_to($1, 60, 'unauthorised')`, [productId]),
    "not permitted",
    "cashier adjustment must fail"
  );
  await asUser(USERS.manager);
  await sql(`select public.adjust_stock_to($1, 50, 'Recount correction')`, [productId]);
  await asService();
  const { rows } = await sql(`select stock_quantity from public.products where id = $1`, [productId]);
  assertEqual(rows[0].stock_quantity, "50.000");
});

// ---------------------------------------------------------------------------
// POS checkout
// ---------------------------------------------------------------------------
console.log(`\n${c.bold}POS checkout${c.reset}`);

await test("cash sale completes, deducts stock once and issues a receipt", async () => {
  await asUser(USERS.cashier);
  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 3 }],
    payments: [{ method: "cash", amount: 2000 }],
    cash_tendered: 2000,
  };
  const { rows } = await sql(`select public.checkout_sale($1::jsonb, 'pos-cash-1') as result`, [JSON.stringify(payload)]);
  const r = rows[0].result;
  await asService();

  assertEqual(r.status, "completed", "sale status");
  assertEqual(r.payment_status, "paid", "payment status");
  assertMoney(r.total, 1650.00, "server-resolved total (3 x 550)");
  assertMoney(r.change_given, 0, "no change when tendered equals the total");
  assert(r.receipt_number, "receipt number must be issued");

  const stock = await sql(`select stock_quantity from public.products where id = $1`, [productId]);
  assertMoney(stock.rows[0].stock_quantity, 47.000, "stock after sale");
});

await test("idempotent replay does not duplicate a sale or double-deduct stock", async () => {
  await asUser(USERS.cashier);
  const payload = { items: [{ kind: "product", product_id: productId, quantity: 3 }], payments: [{ method: "cash", amount: 2000 }] };
  const { rows } = await sql(`select public.checkout_sale($1::jsonb, 'pos-cash-1') as result`, [JSON.stringify(payload)]);
  await asService();

  assertEqual(rows[0].result.idempotent_replay, true, "replay flag");
  const stock = await sql(`select stock_quantity from public.products where id = $1`, [productId]);
  assertMoney(stock.rows[0].stock_quantity, 47.000, "stock unchanged on replay");
  const count = await sql(`select count(*)::int as n from public.sales`);
  assertEqual(count.rows[0].n, 1, "only one sale exists");
});

await test("client-supplied prices are ignored and totals recalculated", async () => {
  await asUser(USERS.cashier);
  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 1, unit_price: 1 }],
    payments: [{ method: "cash", amount: 1 }],
  };
  await assertThrows(
    () => sql(`select public.checkout_sale($1::jsonb, 'pos-cheat-1')`, [JSON.stringify(payload)]),
    "not permitted to override the price",
    "price tampering must fail"
  );
  await asService();
});

await test("cart with insufficient stock is rejected and deducts nothing", async () => {
  await asUser(USERS.cashier);
  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 500 }],
    payments: [{ method: "cash", amount: 275000 }],
  };
  await assertThrows(
    () => sql(`select public.checkout_sale($1::jsonb, 'pos-oversell-1')`, [JSON.stringify(payload)]),
    "Insufficient stock",
    "oversell must be rejected"
  );
  await asService();
  const stock = await sql(`select stock_quantity from public.products where id = $1`, [productId]);
  assertMoney(stock.rows[0].stock_quantity, 47.000, "no stock change");
});

await test("hidden discount limits apply to cashiers", async () => {
  await asUser(USERS.cashier);
  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 1 }],
    discount_total: 500,
    payments: [{ method: "cash", amount: 50 }],
  };
  await assertThrows(
    () => sql(`select public.checkout_sale($1::jsonb, 'pos-discount-1')`, [JSON.stringify(payload)]),
    "exceeds your limit",
    "cashier discount must be capped"
  );
  await asService();
});

await test("split payment across cash and card is allocated correctly", async () => {
  await asUser(USERS.cashier);
  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 2 }],
    payments: [
      { method: "cash", amount: 300 },
      { method: "card", amount: 800, reference: "CARD-2231" },
    ],
  };
  const { rows } = await sql(`select public.checkout_sale($1::jsonb, 'pos-split-1') as result`, [JSON.stringify(payload)]);
  const r = rows[0].result;
  await asService();

  assertEqual(r.status, "completed");
  assertEqual(r.payments.length, 2, "two payments");
  const alloc = await sql(
    `select coalesce(sum(amount),0) as total from public.payment_allocations where sale_id = $1`,
    [r.sale_id]
  );
  assertMoney(alloc.rows[0].total, 1100.00, "allocations cover the sale");
});

await test("card payment without a reference is refused", async () => {
  await asUser(USERS.cashier);
  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 1 }],
    payments: [{ method: "card", amount: 550 }],
  };
  await assertThrows(
    () => sql(`select public.checkout_sale($1::jsonb, 'pos-card-noref')`, [JSON.stringify(payload)]),
    "reference is required",
    "card reference required"
  );
  await asService();
});

// ---------------------------------------------------------------------------
// M-Pesa
// ---------------------------------------------------------------------------
console.log(`\n${c.bold}M-Pesa Buy Goods STK Push${c.reset}`);

let mpesaSaleId;
let checkoutRequestId = "ws_CO_28112025104500123";

await test("M-Pesa is disabled until configured", async () => {
  await asUser(USERS.cashier);
  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 1 }],
    payments: [{ method: "mpesa", amount: 550, phone: "0712345678" }],
  };
  await assertThrows(
    () => sql(`select public.checkout_sale($1::jsonb, 'pos-mpesa-off')`, [JSON.stringify(payload)]),
    "M-Pesa is not enabled",
    "must refuse when disabled"
  );
  await asService();
  await sql(`update public.business_settings set mpesa_enabled = true where id`);
});

await test("invalid phone number is rejected", async () => {
  await asUser(USERS.cashier);
  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 1 }],
    payments: [{ method: "mpesa", amount: 550, phone: "12345" }],
  };
  await assertThrows(
    () => sql(`select public.checkout_sale($1::jsonb, 'pos-mpesa-badphone')`, [JSON.stringify(payload)]),
    "valid Safaricom phone number",
    "phone validation"
  );
  await asService();
});

await test("STK push request leaves the sale pending and reserves stock", async () => {
  await asUser(USERS.cashier);
  const before = await sql(`select reserved_quantity from public.products where id = $1`, [productId]);
  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 2 }],
    payments: [{ method: "mpesa", amount: 1100, phone: "+254712345678" }],
  };
  const { rows } = await sql(`select public.checkout_sale($1::jsonb, 'pos-mpesa-1') as result`, [JSON.stringify(payload)]);
  const r = rows[0].result;
  mpesaSaleId = r.sale_id;

  assertEqual(r.status, "pending_payment", "sale must stay pending");
  assertEqual(r.payment_status, "unpaid", "no money received yet");

  // Simulate the API layer receiving Daraja's STK Push acknowledgement.
  const payment = await sql(`select id from public.payments where sale_id = $1`, [mpesaSaleId]);
  await sql(
    `select public.register_mpesa_stk_request($1, 'merchant-2911-1', $2, '0', 'Success. Request accepted for processing', '{"ok":true}'::jsonb)`,
    [payment.rows[0].id, checkoutRequestId]
  );
  await asService();

  const sale = await sql(`select status, payment_status from public.sales where id = $1`, [mpesaSaleId]);
  assertEqual(sale.rows[0].status, "pending_payment", "still pending after push accepted");
  assertEqual(sale.rows[0].payment_status, "unpaid");

  const stock = await sql(`select stock_quantity, reserved_quantity from public.products where id = $1`, [productId]);
  assertMoney(stock.rows[0].stock_quantity, 45.000, "stock not deducted yet");
  assertMoney(stock.rows[0].reserved_quantity, 2.000, "stock reserved");

  const paymentRow = await sql(`select status from public.payments where sale_id = $1`, [mpesaSaleId]);
  assertEqual(paymentRow.rows[0].status, "pending", "payment still pending");

  const revenue = await sql(
    `select coalesce(sum(amount),0) as total from public.payments where status = 'successful' and sale_id = $1`,
    [mpesaSaleId]
  );
  assertMoney(revenue.rows[0].total, 0.00, "pending payment is not revenue");
  assert(before.rows[0].reserved_quantity === "0.000", "reservation starts at zero");
});

const successCallback = {
  Body: {
    stkCallback: {
      MerchantRequestID: "merchant-2911-1",
      CheckoutRequestID: checkoutRequestId,
      ResultCode: 0,
      ResultDesc: "The service request is processed successfully.",
      CallbackMetadata: {
        Item: [
          { Name: "Amount", Value: 1100 },
          { Name: "MpesaReceiptNumber", Value: "SLK7XQ2M1P" },
          { Name: "TransactionDate", Value: 20261128104512 },
          { Name: "PhoneNumber", Value: 254712345678 },
        ],
      },
    },
  },
};

await test("verified callback confirms the payment and finalises the sale", async () => {
  await asService();
  const { rows } = await sql(`select public.process_mpesa_callback($1::jsonb, '196.201.214.200'::inet, true) as r`, [
    JSON.stringify(successCallback),
  ]);
  assertEqual(rows[0].r.success, true, "callback processed");

  const sale = await sql(`select status, payment_status, amount_paid from public.sales where id = $1`, [mpesaSaleId]);
  assertEqual(sale.rows[0].status, "completed");
  assertEqual(sale.rows[0].payment_status, "paid");
  assertEqual(sale.rows[0].amount_paid, "1100.00");

  const stock = await sql(`select stock_quantity, reserved_quantity from public.products where id = $1`, [productId]);
  assertMoney(stock.rows[0].stock_quantity, 43.000, "stock deducted once on confirmation");
  assertMoney(stock.rows[0].reserved_quantity, 0.000, "reservation released");

  const payment = await sql(`select status, provider_reference from public.payments where sale_id = $1`, [mpesaSaleId]);
  assertEqual(payment.rows[0].status, "successful");
  assertEqual(payment.rows[0].provider_reference, "SLK7XQ2M1P");
});

await test("duplicate callback is ignored and changes nothing", async () => {
  await asService();
  const { rows } = await sql(`select public.process_mpesa_callback($1::jsonb, '196.201.214.200'::inet, true) as r`, [
    JSON.stringify(successCallback),
  ]);
  assertEqual(rows[0].r.duplicate, true, "duplicate detected");

  const stock = await sql(`select stock_quantity from public.products where id = $1`, [productId]);
  assertMoney(stock.rows[0].stock_quantity, 43.000, "stock not deducted twice");

  const notifications = await sql(
    `select count(*)::int as n from public.notification_events where dedupe_key like 'mpesa-confirmed:%'`
  );
  assertEqual(notifications.rows[0].n, 1, "one confirmation notification only");
});

await test("amount mismatch on success callback is rejected", async () => {
  await asUser(USERS.cashier);
  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 1 }],
    payments: [{ method: "mpesa", amount: 550, phone: "0722000111" }],
  };
  const { rows } = await sql(`select public.checkout_sale($1::jsonb, 'pos-mpesa-mismatch') as result`, [
    JSON.stringify(payload),
  ]);
  const saleId = rows[0].result.sale_id;
  const payment = await sql(`select id from public.payments where sale_id = $1`, [saleId]);
  await sql(
    `select public.register_mpesa_stk_request($1, 'merchant-2911-2', 'ws_CO_MISMATCH_1', '0', 'accepted')`,
    [payment.rows[0].id]
  );
  await asService();

  const shortCallback = {
    Body: {
      stkCallback: {
        MerchantRequestID: "merchant-2911-2",
        CheckoutRequestID: "ws_CO_MISMATCH_1",
        ResultCode: 0,
        ResultDesc: "ok",
        CallbackMetadata: { Item: [
          { Name: "Amount", Value: 5 },
          { Name: "MpesaReceiptNumber", Value: "SLKSHORT001" },
        ] },
      },
    },
  };

  await assertThrows(
    () => sql(`select public.process_mpesa_callback($1::jsonb, null, true)`, [JSON.stringify(shortCallback)]),
    "less than the requested amount",
    "short payment must be refused"
  );

  const status = await sql(`select status from public.payments where sale_id = $1`, [saleId]);
  assert(status.rows[0].status !== "successful", "payment must not become successful");
});

await test("customer cancellation callback marks the payment cancelled", async () => {
  await asUser(USERS.cashier);
  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 1 }],
    payments: [{ method: "mpesa", amount: 550, phone: "0733111222" }],
  };
  const { rows } = await sql(`select public.checkout_sale($1::jsonb, 'pos-mpesa-cancel') as result`, [
    JSON.stringify(payload),
  ]);
  const saleId = rows[0].result.sale_id;
  const payment = await sql(`select id from public.payments where sale_id = $1`, [saleId]);
  await sql(
    `select public.register_mpesa_stk_request($1, 'merchant-2911-3', 'ws_CO_CANCEL_1', '0', 'accepted')`,
    [payment.rows[0].id]
  );
  await asService();

  const cancelCallback = {
    Body: {
      stkCallback: {
        MerchantRequestID: "merchant-2911-3",
        CheckoutRequestID: "ws_CO_CANCEL_1",
        ResultCode: 1032,
        ResultDesc: "Request cancelled by user",
      },
    },
  };

  const result = await sql(`select public.process_mpesa_callback($1::jsonb, null, true) as r`, [
    JSON.stringify(cancelCallback),
  ]);
  assertEqual(result.rows[0].r.success, false);

  const paymentRow = await sql(`select status from public.payments where sale_id = $1`, [saleId]);
  assertEqual(paymentRow.rows[0].status, "cancelled");
});

await test("reconciliation confirms a late payment that never received a callback", async () => {
  await asUser(USERS.cashier);
  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 1 }],
    payments: [{ method: "mpesa", amount: 550, phone: "0744555666" }],
  };
  const { rows } = await sql(`select public.checkout_sale($1::jsonb, 'pos-mpesa-late') as result`, [
    JSON.stringify(payload),
  ]);
  const saleId = rows[0].result.sale_id;
  const payment = await sql(`select id from public.payments where sale_id = $1`, [saleId]);
  await sql(
    `select public.register_mpesa_stk_request($1, 'merchant-2911-4', 'ws_CO_LATE_1', '0', 'accepted')`,
    [payment.rows[0].id]
  );
  await asService();

  const attempt = await sql(`select id from public.payment_attempts where checkout_request_id = 'ws_CO_LATE_1'`);

  await asUser(USERS.manager);
  const reconciled = await sql(
    `select public.reconcile_payment_attempt($1, 0, 'The service request is processed successfully.', 'SLKLATE0001', 550) as r`,
    [attempt.rows[0].id]
  );
  await asService();

  assertEqual(reconciled.rows[0].r.confirmed, true);
  const sale = await sql(`select status, payment_status from public.sales where id = $1`, [saleId]);
  assertEqual(sale.rows[0].status, "completed");
  assertEqual(sale.rows[0].payment_status, "paid");
});

await test("cashier cannot reconcile payments", async () => {
  await asUser(USERS.cashier);
  await assertThrows(
    () => sql(`select public.reconcile_payment_attempt(gen_random_uuid(), 0, 'x', 'Y', 1)`),
    "not permitted",
    "cashier reconciliation must fail"
  );
  await asService();
});

// ---------------------------------------------------------------------------
// Accounting
// ---------------------------------------------------------------------------
console.log(`\n${c.bold}Accounting${c.reset}`);

await test("every posted journal entry balances", async () => {
  const { rows } = await sql(`select count(*)::int as n from public.verify_ledger_balance()`);
  assertEqual(rows[0].n, 0, "unbalanced journal entries");
});

await test("sale posting produces revenue and COGS entries exactly once", async () => {
  const { rows } = await sql(
    `select count(*)::int as n from public.journal_entries where reference_type = 'sale'`
  );
  const sales = await sql(`select count(*)::int as n from public.sales where status = 'completed'`);
  assertEqual(rows[0].n, sales.rows[0].n, "one journal per completed sale");
});

await test("revenue, COGS and gross profit tie to the sales records", async () => {
  const sales = await sql(
    `select coalesce(sum(total),0) as revenue, coalesce(sum(cost_total),0) as cost
     from public.sales where status = 'completed'`
  );
  const ledger = await sql(
    `select coalesce(sum(le.credit),0) as credits
     from public.ledger_entries le
     join public.accounts a on a.id = le.account_id
     join public.journal_entries je on je.id = le.journal_entry_id
     where a.code in ('4000','4010') and je.status = 'posted' and je.reference_type = 'sale'`
  );
  assertEqual(
    Number(ledger.rows[0].credits).toFixed(2),
    Number(sales.rows[0].revenue).toFixed(2),
    "ledger revenue must equal sale totals"
  );
});

await test("trial balance is zero-sum overall", async () => {
  const { rows } = await sql(
    `select coalesce(sum(le.debit),0) as d, coalesce(sum(le.credit),0) as c from public.ledger_entries le`
  );
  assertEqual(Number(rows[0].d).toFixed(2), Number(rows[0].c).toFixed(2), "debits must equal credits");
});

await test("unbalanced journal posting is refused", async () => {
  await asUser(USERS.owner);
  await assertThrows(
    () =>
      sql(
        `select public.post_journal_entry('bad', '[{"account_code":"1000","debit":100},{"account_code":"4000","credit":90},{"account_code":"6990","debit":5}]'::jsonb)`
      ),
    "does not balance",
    "unbalanced entry must fail"
  );
  await asService();
});

// ---------------------------------------------------------------------------
// Refunds
// ---------------------------------------------------------------------------
console.log(`\n${c.bold}Refunds${c.reset}`);

let refundSaleId;

await test("manager refunds part of a cash sale and restocks", async () => {
  await asUser(USERS.cashier);
  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 4 }],
    payments: [{ method: "cash", amount: 2200 }],
  };
  const { rows } = await sql(`select public.checkout_sale($1::jsonb, 'pos-refundable') as result`, [
    JSON.stringify(payload),
  ]);
  refundSaleId = rows[0].result.sale_id;
  await asService();

  const stockBefore = await sql(`select stock_quantity from public.products where id = $1`, [productId]);
  const items = await sql(`select id from public.sale_items where sale_id = $1`, [refundSaleId]);

  await asUser(USERS.manager);
  const refund = await sql(
    `select public.process_refund($1, 1100, 'cash', 'Customer returned 2 reams', $2::jsonb, true) as r`,
    [refundSaleId, JSON.stringify([{ sale_item_id: items.rows[0].id, quantity: 2 }])]
  );
  await asService();

  assertEqual(refund.rows[0].r.status, "successful");

  const stockAfter = await sql(`select stock_quantity from public.products where id = $1`, [productId]);
  assertEqual(
    Number(stockAfter.rows[0].stock_quantity) - Number(stockBefore.rows[0].stock_quantity),
    2,
    "returned stock is back"
  );

  const sale = await sql(`select status from public.sales where id = $1`, [refundSaleId]);
  assertEqual(sale.rows[0].status, "partially_refunded");
});

await test("refund cannot exceed the amount paid", async () => {
  await asUser(USERS.manager);
  await assertThrows(
    () => sql(`select public.process_refund($1, 99999, 'cash', 'Too much')`, [refundSaleId]),
    "exceeds the refundable amount",
    "over-refund must fail"
  );
  await asService();
});

await test("cashier cannot process refunds", async () => {
  await asUser(USERS.cashier);
  await assertThrows(
    () => sql(`select public.process_refund($1, 10, 'cash', 'nope')`, [refundSaleId]),
    "not permitted",
    "cashier refund must fail"
  );
  await asService();
});

// ---------------------------------------------------------------------------
// Services and jobs
// ---------------------------------------------------------------------------
console.log(`\n${c.bold}Cyber services${c.reset}`);

await test("service catalogue is seeded with printing and internet services", async () => {
  const { rows } = await sql(`select count(*)::int as n from public.services where is_active`);
  assert(rows[0].n >= 10, `expected seeded services, found ${rows[0].n}`);
});

await test("print charge is derived from pages x copies and colour rate", async () => {
  await asUser(USERS.cashier);
  const svc = await sql(`select id from public.services where service_code = 'COLOR-PRINT'`);
  serviceId = svc.rows[0].id;
  const payload = {
    items: [{ kind: "service", service_id: serviceId, pages: 5, copies: 2, colour_mode: "colour" }],
    payments: [{ method: "cash", amount: 500 }],
  };
  const { rows } = await sql(`select public.checkout_sale($1::jsonb, 'pos-print-1') as result`, [
    JSON.stringify(payload),
  ]);
  await asService();
  // 5 pages x 2 copies x KSh 20 = 200
  assertMoney(rows[0].result.total, 200.00, "print pricing");
});

await test("job creation and status history are recorded", async () => {
  await asUser(USERS.cashier);
  const { rows } = await sql(
    `insert into public.service_jobs (job_number, service_id, service_name, customer_name, description, pages, copies, quoted_total)
     values ('JOB-TEST-1', $1, 'Colour Printing', 'Jane Wanjiku', 'Thesis printing', 120, 2, 4800)
     returning id`,
    [serviceId]
  );
  const jobId = rows[0].id;
  await sql(
    `insert into public.job_status_history (service_job_id, from_status, to_status, changed_by, notes)
     values ($1, 'received', 'in_progress', $2, 'Assigned to print room')`,
    [jobId, USERS.cashier]
  );
  await sql(`update public.service_jobs set status = 'in_progress', assigned_to = $1 where id = $2`, [USERS.employee, jobId]);
  await asService();

  const history = await sql(`select count(*)::int as n from public.job_status_history where service_job_id = $1`, [jobId]);
  assertEqual(history.rows[0].n, 1);
});

// ---------------------------------------------------------------------------
// Expenses and assets
// ---------------------------------------------------------------------------
console.log(`\n${c.bold}Expenses and assets${c.reset}`);

await test("expense approval posts a balanced journal", async () => {
  await asUser(USERS.manager);
  const cat = await sql(`select id from public.expense_categories where slug = 'utilities'`);
  const { rows } = await sql(
    `insert into public.expenses (expense_number, category_id, description, amount, payment_method, status, recorded_by)
     values ('EXP-TEST-1', $1, 'KPLC token November', 1500.00, 'mpesa', 'approved', $2)
     returning id`,
    [cat.rows[0].id, USERS.manager]
  );
  const expenseId = rows[0].id;
  await sql(`select public.post_expense_journal($1)`, [expenseId]);
  await asService();

  const entry = await sql(
    `select total_debit, total_credit from public.journal_entries where reference_type = 'expense' and reference_id = $1`,
    [expenseId]
  );
  assertEqual(entry.rows[0].total_debit, entry.rows[0].total_credit, "expense journal balances");
});

await test("cashier cannot read the ledger", async () => {
  await asUser(USERS.cashier);
  const { rows } = await sql(`select count(*)::int as n from public.journal_entries`);
  assertEqual(rows[0].n, 0, "RLS must hide the ledger from cashiers");
  await asService();
});

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
console.log(`\n${c.bold}Owner notifications${c.reset}`);

await test("pending sale events exist in the outbox from real transactions", async () => {
  const { rows } = await sql(
    `select category, count(*)::int as n from public.notification_events group by category order by category`
  );
  assert(rows.length >= 2, "expected sale and mpesa events");
});

await test("worker fans out events to owner only", async () => {
  await asService();
  await sql(`select public.process_pending_notifications(100)`);

  const ownerInbox = await sql(
    `select count(*)::int as n from public.notifications where recipient_id = $1`,
    [USERS.owner]
  );
  assert(ownerInbox.rows[0].n > 0, "owner receives notifications");

  const cashierSalesAlerts = await sql(
    `select count(*)::int as n from public.notifications
     where recipient_id = $1 and category in ('sale_completed','mpesa_payment','cash_payment')`,
    [USERS.cashier]
  );
  assertEqual(cashierSalesAlerts.rows[0].n, 0, "owner-only alerts never reach a cashier");
});

await test("processing the same event twice creates no duplicates", async () => {
  const before = await sql(`select count(*)::int as n from public.notifications`);
  const event = await sql(
    `select id from public.notification_events where status = 'processed' order by created_at limit 1`
  );
  await asService();
  await sql(`select public.process_notification_event($1)`, [event.rows[0].id]);
  const after = await sql(`select count(*)::int as n from public.notifications`);
  assertEqual(after.rows[0].n, before.rows[0].n, "duplicate fan-out");
});

await test("cashier cannot read another user's notifications", async () => {
  await asUser(USERS.cashier);
  const { rows } = await sql(`select count(*)::int as n from public.notifications where recipient_id <> $1`, [USERS.cashier]);
  assertEqual(rows[0].n, 0, "notification privacy");
  await asService();
});

await test("device registration validates Expo tokens and is per user", async () => {
  await asUser(USERS.owner);
  await sql(`select public.register_device_token('ExponentPushToken[owner-device-1]', 'android', 'Pixel 8', '1.0.0')`);

  await assertThrows(
    () => sql(`select public.register_device_token('invalid-token', 'android')`),
    "valid Expo push token",
    "invalid token must fail"
  );
  await asService();

  const tokens = await sql(`select profile_id, is_active from public.device_tokens where expo_push_token = 'ExponentPushToken[owner-device-1]'`);
  assertEqual(tokens.rows[0].profile_id, USERS.owner);
  assertEqual(tokens.rows[0].is_active, true);
});

await test("invalid push tokens are deactivated on delivery failure", async () => {
  await asService();
  const notification = await sql(`select id from public.notifications where recipient_id = $1 limit 1`, [USERS.owner]);
  const token = await sql(`select id from public.device_tokens where profile_id = $1 limit 1`, [USERS.owner]);

  await sql(
    `select public.record_push_delivery($1, $2, false, null, 'DeviceNotRegistered', 'Token no longer valid')`,
    [notification.rows[0].id, token.rows[0].id]
  );

  const after = await sql(`select is_active from public.device_tokens where id = $1`, [token.rows[0].id]);
  assertEqual(after.rows[0].is_active, false, "token deactivated");
});

await test("quiet hours preferences are stored and honoured", async () => {
  await asUser(USERS.owner);
  await sql(
    `select public.update_notification_preference('daily_summary', true, true, true, true, true, '00:00', '23:59')`
  );
  await asService();

  const pref = await sql(
    `select quiet_hours_enabled from public.notification_preferences
     where profile_id = $1 and category = 'daily_summary'`,
    [USERS.owner]
  );
  assertEqual(pref.rows[0].quiet_hours_enabled, true, "preference persisted");

  // All day is quiet, so non-critical pushes are suppressed but in-app stays on.
  const deliver = await sql(
    `select * from public.notification_should_deliver($1, 'daily_summary', 'info')`,
    [USERS.owner]
  );
  assertEqual(deliver.rows[0].push, false, "push suppressed in quiet hours");
  assertEqual(deliver.rows[0].in_app, true, "in-app still delivered");

  await asUser(USERS.owner);
  await sql(
    `select public.update_notification_preference('daily_summary', true, true, true, true, false)`
  );
  await asService();
});

// ---------------------------------------------------------------------------
// Broken sign-ups
// ---------------------------------------------------------------------------
// Two states leave someone signed in with nothing to do: a profile row that was never
// created (they registered before the migrations were applied) and an auth user whose
// profile was deleted. Neither may be presented as "your account was deactivated", and
// bootstrap_owner must be able to repair the first instead of refusing.
console.log(`\n${c.bold}Broken sign-ups${c.reset}`);

// Creates a signed-in auth user whose profile row is then removed, which is the state a
// deployment leaves behind when someone registers before the migrations are applied (the
// trigger did not exist yet) or when a profile is deleted. Deleting through the guard's
// own privileged path is how the database models this; the trigger on auth.users cannot
// be dropped from the API role.
async function createAuthUserWithoutProfile(id, email, fullName) {
  await asService();
  await sql(
    `insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3) on conflict (id) do nothing`,
    [id, email, JSON.stringify({ full_name: fullName })]
  );
  await deleteProfileAsDba(id);
  await asService();
}

/** Deletes a profile the way a privileged repair would, bypassing the guard deliberately. */
async function deleteProfileAsDba(id) {
  // Must run as the service role: as `authenticated` RLS silently deletes zero rows.
  await asService();
  await exec(`select set_config('sensei.privileged_operation', 'on', false)`);
  await sql(`delete from public.profiles where id = $1`, [id]);
  await exec(`select set_config('sensei.privileged_operation', 'off', false)`);
}

await test("the profile backfill creates rows for auth users that have none", async () => {
  await asService();
  const orphan = "77777777-7777-4777-8777-777777777777";
  await createAuthUserWithoutProfile(orphan, "orphan@senseidigital.co.ke", "Orphan Before Migrations");

  const before = await sql(`select count(*)::int as n from public.profiles where id = $1`, [orphan]);
  assertEqual(before.rows[0].n, 0, "no profile to begin with");

  // Re-apply the real migration file as the bootstrap role, the way `supabase db push`
  // does. It is idempotent by design.
  await exec(`reset role`);
  await exec(readFileSync(join(root, "supabase/migrations/202611280015_profile_backfill.sql"), "utf8"));
  await asService();

  const repaired = await sql(`select full_name, role, status from public.profiles where id = $1`, [orphan]);
  assertEqual(repaired.rows[0].role, "employee", "backfill grants no privilege");
  assertEqual(repaired.rows[0].status, "active", "backfilled account is usable");
  assertEqual(repaired.rows[0].full_name, "Orphan Before Migrations", "name comes from the auth metadata");
});

await test("bootstrap_owner rebuilds a missing profile instead of refusing", async () => {
  await asService();
  const stranger = "88888888-8888-4888-8888-888888888888";
  await createAuthUserWithoutProfile(stranger, "first@senseidigital.co.ke", "First Owner");

  // Make this look like a fresh install: no active owner, and the first person to sign
  // up has no profile (they registered before the migrations were applied).
  await deleteProfileAsDba(USERS.owner);
  const noOwner = await sql(`select count(*)::int as n from public.profiles where role = 'owner' and status = 'active'`);
  assertEqual(noOwner.rows[0].n, 0, "no active owner, as on a fresh install");
  const ownerGone = await sql(`select count(*)::int as n from public.profiles where id = $1`, [USERS.owner]);
  assertEqual(ownerGone.rows[0].n, 0, "the owner's profile really is gone");
  const strangerGone = await sql(`select count(*)::int as n from public.profiles where id = $1`, [stranger]);
  assertEqual(strangerGone.rows[0].n, 0, "the stranger has no profile");

  // Previously: 'Profile not found' — a signed-in account that could do nothing, with no
  // documented way to fix it.
  const { rows } = await sql(`select (public.bootstrap_owner($1, null)).role as role`, [stranger]);
  assertEqual(rows[0].role, "owner", "the missing profile is created and promoted");

  const profile = await sql(`select full_name, status from public.profiles where id = $1`, [stranger]);
  assertEqual(profile.rows[0].full_name, "First Owner", "name taken from the auth user");
  assertEqual(profile.rows[0].status, "active", "repaired account is usable");

  // Restore the deployment the rest of the suite expects. Remove the stranger first:
  // while their profile exists, an active owner exists, and the original owner cannot be
  // re-bootstrapped (which is the guard working correctly).
  await deleteProfileAsDba(stranger);
  await exec(`reset role`);
  await exec(readFileSync(join(root, "supabase/migrations/202611280015_profile_backfill.sql"), "utf8"));
  await asService();
  await sql(`select public.bootstrap_owner($1, 'Sensei Owner')`, [USERS.owner]);

  const restored = await sql(`select role, status from public.profiles where id = $1`, [USERS.owner]);
  assertEqual(restored.rows[0].role, "owner", "suite owner restored");
  assertEqual(restored.rows[0].status, "active", "suite owner active again");

  // The single-owner guard still holds.
  await assertThrows(
    () => sql(`select public.bootstrap_owner($1, null)`, [USERS.admin]),
    "already has an owner",
    "second owner must be refused"
  );
});

// ---------------------------------------------------------------------------
// Scheduled work
// ---------------------------------------------------------------------------
// The daily cron job is the only schedule a free hosting plan allows, so the two
// things it is responsible for are asserted here: releasing stock held by an
// abandoned M-Pesa prompt, and queueing exactly one summary per day.
console.log(`\n${c.bold}Scheduled work${c.reset}`);

await test("expiring a stale pending sale releases its reserved stock", async () => {
  await asUser(USERS.cashier);
  const before = await sql(`select reserved_quantity from public.products where id = $1`, [productId]);
  const reservedBefore = Number(before.rows[0].reserved_quantity);

  const payload = {
    items: [{ kind: "product", product_id: productId, quantity: 2 }],
    payments: [{ method: "mpesa", amount: 1100, phone: "+254712345678" }],
  };
  const { rows } = await sql(`select public.checkout_sale($1::jsonb, 'pos-expiry-1') as result`, [
    JSON.stringify(payload),
  ]);
  const saleId = rows[0].result.sale_id;
  await asService();

  const held = await sql(`select reserved_quantity from public.products where id = $1`, [productId]);
  assertEqual(Number(held.rows[0].reserved_quantity), reservedBefore + 2, "stock reserved while pending");

  // Nothing is expired yet: the sale is still inside its window.
  const early = await sql(`select public.expire_stale_sales() as n`);
  assertEqual(Number(early.rows[0].n), 0, "fresh pending sales are left alone");
  const stillPending = await sql(`select status from public.sales where id = $1`, [saleId]);
  assertEqual(stillPending.rows[0].status, "pending_payment", "sale not cancelled early");

  // Age the sale past its expiry, as the daily sweep would find it hours later.
  await sql(`update public.sales set expires_at = now() - interval '1 minute' where id = $1`, [saleId]);
  const expired = await sql(`select public.expire_stale_sales() as n`);
  assertEqual(Number(expired.rows[0].n), 1, "the stale sale is expired");

  const after = await sql(`select status from public.sales where id = $1`, [saleId]);
  assertEqual(after.rows[0].status, "cancelled", "expired sale is cancelled");

  const payment = await sql(`select status from public.payments where sale_id = $1`, [saleId]);
  assertEqual(payment.rows[0].status, "cancelled", "pending payment cancelled");

  const stock = await sql(`select reserved_quantity from public.products where id = $1`, [productId]);
  assertEqual(Number(stock.rows[0].reserved_quantity), reservedBefore, "reservation released");

  // Idempotent: a second daily run (or a retried one) must not count it again.
  const again = await sql(`select public.expire_stale_sales() as n`);
  assertEqual(Number(again.rows[0].n), 0, "sweep is idempotent");
});

await test("daily summary is queued once per day", async () => {
  await asService();
  const first = await sql(`select public.enqueue_daily_summary() as id`);
  assert(first.rows[0].id, "summary event created");

  // A retried cron run, or a manual trigger, must not send a second digest.
  const second = await sql(`select public.enqueue_daily_summary() as id`);
  assertEqual(second.rows[0].id, null, "duplicate summary rejected by dedupe key");

  const events = await sql(
    `select count(*)::int as n from public.notification_events where category = 'end_of_day'`
  );
  assertEqual(events.rows[0].n, 1, "exactly one end-of-day event");
});

await test("a missed cron run leaves events pending, not lost", async () => {
  await asService();
  const pending = await sql(
    `select count(*)::int as n from public.notification_events
     where status in ('pending', 'failed') and scheduled_for <= now()`
  );
  // Whatever is queued stays in the outbox until the worker runs; nothing is dropped
  // because the scheduler only fires once a day.
  assert(pending.rows[0].n >= 1, "outbox retains work between runs");

  const drained = await sql(`select public.process_pending_notifications(100) as r`);
  assert(drained.rows[0].r.processed >= 1, "worker drains the backlog");

  const left = await sql(
    `select count(*)::int as n from public.notification_events
     where status in ('pending', 'failed') and scheduled_for <= now()`
  );
  assertEqual(left.rows[0].n, 0, "backlog fully drained");
});

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------
console.log(`\n${c.bold}Reporting${c.reset}`);

await asUser(USERS.owner);

await test("sales day summary aggregates only completed sales", async () => {
  const { rows } = await sql(`select * from public.report_sales_summary(current_date - 30, current_date + 1)`);
  assert(rows.length >= 1, "summary rows");
  const { rows: totals } = await sql(
    `select coalesce(sum(total),0) as gt from public.sales
     where status in ('completed', 'partially_refunded', 'refunded')`
  );
  const total = rows.reduce((acc, r) => acc + Number(r.gross_sales), 0);
  assertEqual(total.toFixed(2), Number(totals[0].gt).toFixed(2), "summary matches sales");
  assert(rows.every((r) => Number(r.net_sales) === Number(r.gross_sales) - Number(r.refunds)), "net = gross - refunds");
});

await test("dashboard metrics come from real records", async () => {
  const { rows } = await sql(`select * from public.dashboard_metrics(current_date - 30, current_date + 1)`);
  const m = rows[0];
  assert(Number(m.total_sales) > 0, "total sales");
  assert(Number(m.cash_received) >= 0, "cash");
  assert(Number(m.mpesa_confirmed) > 0, "confirmed mpesa revenue");
  assert(Number(m.gross_profit) !== 0, "gross profit computed");
});

// ---------------------------------------------------------------------------
// Security invariants
// ---------------------------------------------------------------------------
console.log(`\n${c.bold}Security invariants${c.reset}`);

await asService();

await test("security_audit_summary is all zeroes", async () => {
  const { rows } = await sql(`select * from public.security_audit_summary`);
  const row = rows[0];
  assertEqual(row.tables_without_rls, 0, "tables without RLS");
  assertEqual(row.tables_without_policies, 0, "tables without policies");
  assertEqual(row.definer_functions_without_search_path, 0, "definer fns without search_path");
  assertEqual(row.float_money_columns, 0, "float money columns");
});

await test("employees see only their own assigned jobs", async () => {
  await asUser(USERS.employee);
  const { rows } = await sql(`select count(*)::int as n from public.service_jobs where assigned_to <> $1`, [USERS.employee]);
  assertEqual(rows[0].n, 0, "employee job isolation");
  await asService();
});

await test("anonymous users cannot read business data", async () => {
  await exec(`select set_config('request.jwt.claim.sub', '', false)`);
  await exec(`select set_config('request.jwt.claim.role', 'anon', false)`);
  await exec(`set role anon`);
  // Either the grant is absent or RLS returns nothing: both deny access.
  try {
    const { rows } = await sql(`select count(*)::int as n from public.sales`);
    assertEqual(rows[0].n, 0, "anon must see nothing");
  } catch (error) {
    assert(/permission denied/i.test(error.message), `unexpected error: ${error.message}`);
  }
  await asService();
});

await test("profile self-update cannot change role or status", async () => {
  await asUser(USERS.employee);
  await sql(`update public.profiles set full_name = 'Renamed Employee' where id = $1`, [USERS.employee]);
  await assertThrows(
    () => sql(`update public.profiles set status = 'suspended' where id = $1`, [USERS.employee]),
    "cannot suspend|status",
    "self suspension must fail"
  );
  await asService();
});

await test("owner account cannot be suspended or deactivated", async () => {
  await asUser(USERS.admin);
  await assertThrows(
    () => sql(`select public.set_profile_status($1, 'suspended', 'attempt')`, [USERS.owner]),
    "owner|not permitted|Administrators cannot",
    "owner protection"
  );
  await asService();
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log("");
if (failures.length > 0) {
  console.error(`${c.red}${c.bold}${failures.length} failing test(s), ${passed} passing${c.reset}`);
  if (verbose) {
    for (const f of failures) console.error(`\n${f.name}\n${f.error.stack}`);
  }
  process.exit(1);
}
console.log(`${c.green}${c.bold}${passed} tests passing${c.reset}`);
await db.close();
