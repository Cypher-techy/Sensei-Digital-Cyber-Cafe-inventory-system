"use client";

/**
 * POS cart state.
 *
 * The cart is a *proposal*: line prices are shown for the cashier's benefit but
 * the totals that matter are always recomputed by `checkout_sale()` on the
 * server. Nothing here is trusted at commit time.
 */
import * as React from "react";
import type { CheckoutItemInput, CheckoutPaymentInput, PaymentMethod } from "@sensei/shared";

export type LineKind = "product" | "service";

export interface CartLine {
  key: string;
  kind: LineKind;
  productId?: string;
  serviceId?: string;
  serviceJobId?: string;
  name: string;
  sku: string | null;
  unitPrice: number;
  quantity: number;
  discount: number;
  /** Printing metadata, only for service lines. */
  pages?: number;
  copies?: number;
  colourMode?: "black_white" | "colour";
  duplex?: boolean;
  stockAvailable?: number;
  trackStock?: boolean;
}

export interface CartTotals {
  itemCount: number;
  subtotal: number;
  discountTotal: number;
  total: number;
  taxTotal: number;
}

export function lineTotal(line: CartLine): number {
  return Math.max(0, line.unitPrice * line.quantity - line.discount);
}

export function computeTotals(lines: CartLine[], orderDiscount = 0): CartTotals {
  const subtotal = lines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);
  const lineDiscounts = lines.reduce((sum, line) => sum + line.discount, 0);
  const discountTotal = Math.min(subtotal, lineDiscounts + Math.max(0, orderDiscount));
  const total = Math.max(0, Math.round((subtotal - discountTotal) * 100) / 100);

  return {
    itemCount: lines.reduce((sum, line) => sum + line.quantity, 0),
    subtotal: Math.round(subtotal * 100) / 100,
    discountTotal: Math.round(discountTotal * 100) / 100,
    total,
    taxTotal: 0,
  };
}

interface CartState {
  lines: CartLine[];
  orderDiscount: number;
  customerId: string | null;
  customerName: string | null;
  customerCreditLimit: number;
  customerBalance: number;
  notes: string;
  resumeSaleId: string | null;
}

type CartAction =
  | { type: "add"; line: Omit<CartLine, "key"> }
  | { type: "increment"; key: string; by?: number }
  | { type: "decrement"; key: string; by?: number }
  | { type: "set-quantity"; key: string; quantity: number }
  | { type: "set-price"; key: string; unitPrice: number }
  | { type: "set-line-discount"; key: string; discount: number }
  | { type: "remove"; key: string }
  | { type: "set-order-discount"; amount: number }
  | { type: "set-customer"; id: string | null; name: string | null; creditLimit?: number; balance?: number }
  | { type: "set-notes"; notes: string }
  | { type: "load-hold"; lines: CartLine[]; saleId: string; customerId: string | null; customerName: string | null; notes: string }
  | { type: "clear" };

const initialState: CartState = {
  lines: [],
  orderDiscount: 0,
  customerId: null,
  customerName: null,
  customerCreditLimit: 0,
  customerBalance: 0,
  notes: "",
  resumeSaleId: null,
};

function reducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case "add": {
      // Products merge by product id; services stay separate lines because a
      // print job can legitimately repeat with different options.
      const existingIndex =
        action.line.kind === "product"
          ? state.lines.findIndex((line) => line.kind === "product" && line.productId === action.line.productId)
          : -1;

      if (existingIndex >= 0) {
        const lines = [...state.lines];
        const existing = lines[existingIndex]!;
        lines[existingIndex] = { ...existing, quantity: existing.quantity + action.line.quantity };
        return { ...state, lines };
      }

      const key = `${action.line.kind}-${action.line.productId ?? action.line.serviceId ?? "line"}-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 7)}`;

      return { ...state, lines: [...state.lines, { ...action.line, key }] };
    }

    case "increment": {
      return {
        ...state,
        lines: state.lines.map((line) =>
          line.key === action.key ? { ...line, quantity: line.quantity + (action.by ?? 1) } : line
        ),
      };
    }

    case "decrement": {
      return {
        ...state,
        lines: state.lines
          .map((line) => (line.key === action.key ? { ...line, quantity: line.quantity - (action.by ?? 1) } : line))
          .filter((line) => line.quantity > 0),
      };
    }

    case "set-quantity": {
      const quantity = Math.max(0, action.quantity);
      return {
        ...state,
        lines: state.lines
          .map((line) => (line.key === action.key ? { ...line, quantity } : line))
          .filter((line) => line.quantity > 0),
      };
    }

    case "set-price":
      return {
        ...state,
        lines: state.lines.map((line) => (line.key === action.key ? { ...line, unitPrice: Math.max(0, action.unitPrice) } : line)),
      };

    case "set-line-discount":
      return {
        ...state,
        lines: state.lines.map((line) => (line.key === action.key ? { ...line, discount: Math.max(0, action.discount) } : line)),
      };

    case "remove":
      return { ...state, lines: state.lines.filter((line) => line.key !== action.key) };

    case "set-order-discount":
      return { ...state, orderDiscount: Math.max(0, action.amount) };

    case "set-customer":
      return {
        ...state,
        customerId: action.id,
        customerName: action.name,
        customerCreditLimit: action.creditLimit ?? 0,
        customerBalance: action.balance ?? 0,
      };

    case "set-notes":
      return { ...state, notes: action.notes };

    case "load-hold":
      return {
        ...state,
        lines: action.lines,
        resumeSaleId: action.saleId,
        customerId: action.customerId,
        customerName: action.customerName,
        orderDiscount: 0,
        notes: action.notes,
      };

    case "clear":
      return { ...initialState };

    default:
      return state;
  }
}

export function useCart() {
  const [state, dispatch] = React.useReducer(reducer, initialState);

  const totals = React.useMemo(() => computeTotals(state.lines, state.orderDiscount), [state.lines, state.orderDiscount]);

  const toCheckoutItems = React.useCallback(
    (): CheckoutItemInput[] =>
      state.lines.map((line) =>
        line.kind === "product"
          ? {
              kind: "product",
              product_id: line.productId,
              quantity: line.quantity,
              // Sent as a hint only: the server re-reads the catalogue price.
              unit_price: line.unitPrice,
              discount: line.discount,
            }
          : {
              kind: "service",
              service_id: line.serviceId,
              service_job_id: line.serviceJobId,
              quantity: line.quantity,
              unit_price: line.unitPrice,
              discount: line.discount,
              pages: line.pages,
              copies: line.copies,
              colour_mode: line.colourMode,
              duplex: line.duplex,
            }
      ),
    [state.lines]
  );

  return { state, dispatch, totals, toCheckoutItems };
}

export type { CartState, CartAction };

/** Split a total across payment instruments, keeping rounding honest. */
export function allocatePayment(total: number, paid: number): number {
  return Math.max(0, Math.round((total - paid) * 100) / 100);
}

export function describePayment(method: PaymentMethod): string {
  switch (method) {
    case "mpesa":
      return "M-Pesa STK Push";
    case "cash":
      return "Cash at the counter";
    case "card":
      return "Card terminal";
    case "bank_transfer":
      return "Bank transfer";
    default:
      return "Customer credit";
  }
}

export type { CheckoutPaymentInput };
