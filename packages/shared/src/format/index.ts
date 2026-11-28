/**
 * Formatting helpers. Money is always handled as a decimal string or a number
 * that has already been rounded server-side; formatting never performs
 * arithmetic that could introduce floating point drift.
 */
import { BUSINESS } from "../constants/index";

const amountFormatter = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const compactFormatter = new Intl.NumberFormat("en-KE", {
  notation: "compact",
  maximumFractionDigits: 1,
});

export function toNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const parsed = typeof value === "number" ? value : Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** "1250.5" -> "KSh 1,250.50" */
export function formatMoney(value: string | number | null | undefined, options?: { symbol?: boolean }): string {
  const amount = toNumber(value);
  const formatted = amountFormatter.format(amount);
  return options?.symbol === false ? formatted : `${BUSINESS.currencySymbol} ${formatted}`;
}

/** Compact axis labels for charts: 1250000 -> "KSh 1.3M" */
export function formatMoneyCompact(value: string | number | null | undefined): string {
  const amount = toNumber(value);
  return `${BUSINESS.currencySymbol} ${compactFormatter.format(amount)}`;
}

export function formatNumber(value: string | number | null | undefined, decimals = 0): string {
  const amount = toNumber(value);
  return new Intl.NumberFormat("en-KE", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(amount);
}

/** Stock quantities keep their meaningful decimals without trailing zeros. */
export function formatQuantity(value: string | number | null | undefined): string {
  const amount = toNumber(value);
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
}

export function formatPercent(value: string | number | null | undefined, decimals = 1): string {
  return `${toNumber(value).toFixed(decimals)}%`;
}

const dateTimeFormatter = new Intl.DateTimeFormat("en-KE", {
  timeZone: BUSINESS.timezone,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

const dateFormatter = new Intl.DateTimeFormat("en-KE", {
  timeZone: BUSINESS.timezone,
  day: "2-digit",
  month: "short",
  year: "numeric",
});

const timeFormatter = new Intl.DateTimeFormat("en-KE", {
  timeZone: BUSINESS.timezone,
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return dateTimeFormatter.format(date);
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return dateFormatter.format(date);
}

export function formatTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return timeFormatter.format(date);
}

/** "2026-11-28" in Africa/Nairobi for the given instant. */
export function toBusinessDate(value: string | Date = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function relativeTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const diffSeconds = Math.round((date.getTime() - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const thresholds: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["second", 60],
    ["minute", 60],
    ["hour", 24],
    ["day", 7],
    ["week", 4.35],
    ["month", 12],
  ];

  let duration = diffSeconds;
  for (const [unit, limit] of thresholds) {
    if (Math.abs(duration) < limit) {
      return formatter.format(Math.round(duration), unit);
    }
    duration /= limit;
  }
  return formatter.format(Math.round(duration), "year");
}

/** Normalise a Kenyan MSISDN to the 07XX XXX XXX display form. */
export function formatPhone(value: string | null | undefined): string {
  if (!value) return "—";
  const digits = String(value).replace(/\D/g, "");
  const local = digits.startsWith("254") ? `0${digits.slice(3)}` : digits;
  if (local.length !== 10) return value;
  return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
}

export function initials(fullName: string | null | undefined): string {
  if (!fullName) return "?";
  return fullName
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

/** Resolve a date-range preset into concrete ISO dates (business timezone). */
export function resolveDateRange(
  preset: string,
  custom?: { from?: string; to?: string }
): { from: string; to: string } {
  const today = toBusinessDate();
  const base = new Date(`${today}T12:00:00Z`);

  const shift = (days: number): string => {
    const date = new Date(base);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };

  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday":
      return { from: shift(-1), to: shift(-1) };
    case "last_7_days":
      return { from: shift(-6), to: today };
    case "this_month": {
      const date = new Date(base);
      date.setUTCDate(1);
      return { from: date.toISOString().slice(0, 10), to: today };
    }
    case "previous_month": {
      const start = new Date(base);
      start.setUTCDate(1);
      start.setUTCMonth(start.getUTCMonth() - 1);
      const end = new Date(start);
      end.setUTCMonth(end.getUTCMonth() + 1);
      end.setUTCDate(0);
      return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
    }
    case "custom":
      return { from: custom?.from ?? shift(-30), to: custom?.to ?? today };
    case "last_30_days":
    default:
      return { from: shift(-29), to: today };
  }
}
