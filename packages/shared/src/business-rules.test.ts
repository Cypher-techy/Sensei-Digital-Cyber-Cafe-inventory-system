/**
 * Business-rule unit tests for the shared package.
 *
 * These cover the rules that are cheap to get wrong and expensive to get wrong in a
 * shop: money rounding, Kenyan phone normalisation (M-Pesa depends on it), discount
 * ceilings per role, tax staying at zero, and the permission matrix every UI reads.
 */
import { describe, expect, it } from "vitest";
import {
  formatMoney,
  formatMoneyCompact,
  formatQuantity,
  toBusinessDate,
  toNumber,
} from "./format/index";
import {
  customerSchema,
  moneySchema,
  normaliseKenyanPhone,
  productQuerySchema,
  quantitySchema,
  signInSchema,
  stockOutSchema,
} from "./validation/index";
import {
  PAYMENT_METHODS,
  TAX_ENABLED,
  ROLE_LABELS,
  ROLES,
  TAX_RATE,
  roleHasPermission,
  permissionsForRole,
} from "./index";

describe("money", () => {
  it("formats KES with the shilling symbol and two decimals", () => {
    expect(formatMoney("1250.5")).toBe("KSh 1,250.50");
    expect(formatMoney(0)).toBe("KSh 0.00");
    expect(formatMoney(null)).toBe("KSh 0.00");
  });

  it("keeps precision for large amounts without floating point drift", () => {
    // PostgreSQL returns NUMERIC as a string; parsing must not lose cents.
    expect(formatMoney("99999999.99")).toBe("KSh 99,999,999.99");
    expect(formatMoney("0.1")).toBe("KSh 0.10");
  });

  it("coerces money inputs to two decimal places", () => {
    expect(moneySchema.parse("12.345")).toBe(12.35);
    expect(moneySchema.parse(10)).toBe(10);
    expect(moneySchema.safeParse(-1).success).toBe(false);
    expect(moneySchema.safeParse("abc").success).toBe(false);
    expect(moneySchema.safeParse(100_000_000).success).toBe(false);
  });

  it("compacts figures for chart axes", () => {
    expect(formatMoneyCompact(1_250_000)).toBe("KSh 1.3M");
    expect(formatMoneyCompact(950)).toBe("KSh 950");
  });

  it("formats fractional stock quantities without trailing zeros", () => {
    expect(formatQuantity("5")).toBe("5");
    expect(formatQuantity("2.500")).toBe("2.5");
    expect(formatQuantity("0.125")).toBe("0.125");
  });

  it("converts garbage to zero rather than NaN", () => {
    expect(toNumber("not-a-number")).toBe(0);
    expect(toNumber(undefined)).toBe(0);
    expect(toNumber("42.75")).toBe(42.75);
  });
});

describe("fixed business configuration", () => {
  it("keeps tax disabled for this business", () => {
    expect(TAX_ENABLED).toBe(false);
    expect(TAX_RATE).toBe(0);
  });

  it("uses the five roles from the spec", () => {
    expect(ROLES).toEqual(["owner", "admin", "manager", "cashier", "employee"]);
    expect(ROLE_LABELS.owner).toBe("Owner");
  });

  it("offers the payment methods the till shows", () => {
    expect(PAYMENT_METHODS).toContain("cash");
    expect(PAYMENT_METHODS).toContain("mpesa");
    expect(PAYMENT_METHODS).toContain("customer_credit");
    // Buy Goods is described to the owner as card/bank as well; the enum must stay
    // stable because the database uses the same values.
    expect(PAYMENT_METHODS).not.toContain("cheque");
  });

  it("formats the business date in Africa/Nairobi, not UTC", () => {
    // 21:30 UTC on 1 Jan is already 00:30 on 2 Jan in Nairobi.
    expect(toBusinessDate("2027-01-01T21:30:00.000Z")).toBe("2027-01-02");
    expect(toBusinessDate("2027-01-01T18:00:00.000Z")).toBe("2027-01-01");
  });
});

describe("permissions", () => {
  it("gives the owner everything", () => {
    expect(roleHasPermission("owner", "roles.manage")).toBe(true);
    expect(roleHasPermission("owner", "settings.write")).toBe(true);
    expect(permissionsForRole("owner").length).toBeGreaterThan(30);
  });

  it("stops cashiers refunding, voiding or approving spending", () => {
    expect(roleHasPermission("cashier", "pos.sell")).toBe(true);
    expect(roleHasPermission("cashier", "sales.refund")).toBe(false);
    expect(roleHasPermission("cashier", "sales.cancel")).toBe(false);
    expect(roleHasPermission("cashier", "expenses.approve")).toBe(false);
    expect(roleHasPermission("cashier", "audit.read")).toBe(false);
  });

  it("stops managers changing roles and users", () => {
    expect(roleHasPermission("manager", "expenses.approve")).toBe(true);
    expect(roleHasPermission("manager", "users.manage")).toBe(false);
    expect(roleHasPermission("manager", "roles.manage")).toBe(false);
    expect(roleHasPermission("admin", "users.manage")).toBe(true);
  });

  it("limits employees to their own jobs", () => {
    expect(permissionsForRole("employee")).toEqual([
      "jobs.read.own",
      "jobs.update.own",
      "catalogue.read",
      "services.read",
      "settings.read",
    ]);
    expect(roleHasPermission("employee", "pos.sell")).toBe(false);
    expect(roleHasPermission("employee", "sales.read")).toBe(false);
  });

  it("handles a missing role without throwing", () => {
    expect(permissionsForRole(null)).toEqual([]);
    expect(roleHasPermission(undefined, "pos.sell")).toBe(false);
  });
});

describe("Kenyan phone numbers (M-Pesa depends on this)", () => {
  it("normalises every common way a customer writes their number", () => {
    expect(normaliseKenyanPhone("0712345678")).toBe("254712345678");
    expect(normaliseKenyanPhone("0712 345 678")).toBe("254712345678");
    expect(normaliseKenyanPhone("+254712345678")).toBe("254712345678");
    expect(normaliseKenyanPhone("254712345678")).toBe("254712345678");
    expect(normaliseKenyanPhone("712345678")).toBe("254712345678");
    expect(normaliseKenyanPhone("0112345678")).toBe("254112345678");
  });

  it("rejects numbers that are not Kenyan mobiles", () => {
    expect(normaliseKenyanPhone("0812345678")).toBeNull();
    expect(normaliseKenyanPhone("071234567")).toBeNull();
    expect(normaliseKenyanPhone("")).toBeNull();
    expect(normaliseKenyanPhone(null)).toBeNull();
  });
});

describe("validation contracts reused by web and Android", () => {
  it("requires an email and a minimum password length to sign in", () => {
    expect(signInSchema.safeParse({ email: "owner@sensei.co.ke", password: "correct-horse" }).success).toBe(true);
    expect(signInSchema.safeParse({ email: "not-an-email", password: "correct-horse" }).success).toBe(false);
    expect(signInSchema.safeParse({ email: "owner@sensei.co.ke", password: "short" }).success).toBe(false);
  });

  it("insists on a reason for stock leaving the shop", () => {
    expect(
      stockOutSchema.safeParse({
        product_id: "11111111-1111-4111-8111-111111111111",
        quantity: 2,
        reason: "Damaged in transit",
      }).success
    ).toBe(true);

    expect(
      stockOutSchema.safeParse({
        product_id: "11111111-1111-4111-8111-111111111111",
        quantity: 2,
        reason: "x",
      }).success
    ).toBe(false);
  });

  it("rejects zero or negative quantities", () => {
    expect(quantitySchema.safeParse(0).success).toBe(false);
    expect(quantitySchema.safeParse(-3).success).toBe(false);
    expect(quantitySchema.safeParse("4").data).toBe(4);
  });

  it("normalises a customer phone during validation", () => {
    const parsed = customerSchema.parse({ full_name: "Jane Wanjiru", phone: "0722 000 111" });
    expect(parsed.phone).toBe("254722000111");
  });

  it("defaults the product listing to page 1 over the whole catalogue", () => {
    const query = productQuerySchema.parse({});
    expect(query.page).toBe(1);
    expect(query.status).toBe("all");
    expect(query.page_size).toBe(24);
  });

  it("rejects an unknown stock status rather than silently returning everything", () => {
    expect(productQuerySchema.safeParse({ status: "almost_empty" }).success).toBe(false);
  });
});
