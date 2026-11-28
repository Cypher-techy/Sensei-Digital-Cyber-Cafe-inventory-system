"use client";

import * as React from "react";
import { QRCodeCanvas } from "qrcode.react";
import { Printer } from "lucide-react";
import { formatDateTime, formatMoney, formatQuantity, PAYMENT_METHOD_LABELS } from "@sensei/shared";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ReceiptLine {
  id?: string;
  description: string;
  sku?: string | null;
  quantity: string | number;
  unit_price: string | number;
  discount_amount?: string | number | null;
  line_total: string | number;
}

export interface ReceiptPayment {
  method: string;
  amount: string | number;
  reference?: string | null;
  status?: string;
}

export interface ReceiptData {
  receipt_number: string;
  verification_code: string;
  sale_number: string;
  customer_name?: string | null;
  cashier_name?: string | null;
  created_at: string;
  subtotal: string | number;
  discount_total: string | number;
  tax_total?: string | number;
  total: string | number;
  amount_paid: string | number;
  amount_due: string | number;
  change_given: string | number;
  credit_amount?: string | number;
  items: ReceiptLine[];
  payments: ReceiptPayment[];
  business: {
    name: string;
    address?: string | null;
    phone?: string | null;
    email?: string | null;
    footer?: string | null;
  };
  verificationUrl?: string;
}

export function Receipt({
  data,
  width = 80,
  className,
}: {
  data: ReceiptData;
  width?: 58 | 80;
  className?: string;
}) {
  return (
    <div className={cn("bg-white text-black", width === 58 ? "receipt-58" : "receipt-80", className)}>
      <div className="text-center">
        <p className="text-[1.35em] font-bold uppercase leading-tight">{data.business.name}</p>
        {data.business.address ? <p className="leading-snug">{data.business.address}</p> : null}
        {data.business.phone ? <p className="leading-snug">Tel {data.business.phone}</p> : null}
        {data.business.email ? <p className="leading-snug">{data.business.email}</p> : null}
      </div>

      <div className="my-1.5 border-t border-dashed border-black/60" />

      <div className="flex justify-between"><span>Receipt</span><span className="font-semibold">{data.receipt_number}</span></div>
      <div className="flex justify-between"><span>Sale</span><span>{data.sale_number}</span></div>
      <div className="flex justify-between"><span>Date</span><span>{formatDateTime(data.created_at)}</span></div>
      <div className="flex justify-between"><span>Cashier</span><span>{data.cashier_name ?? "—"}</span></div>
      <div className="flex justify-between"><span>Customer</span><span>{data.customer_name ?? "Walk-in"}</span></div>

      <div className="my-1.5 border-t border-dashed border-black/60" />

      <table className="w-full">
        <thead>
          <tr className="border-b border-dashed border-black/60 text-left">
            <th className="pb-0.5 font-semibold">Item</th>
            <th className="pb-0.5 text-right font-semibold">Qty</th>
            <th className="pb-0.5 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((item, index) => (
            <tr key={item.id ?? index} className="align-top">
              <td className="py-0.5 pr-1">
                <span className="block leading-tight">{item.description}</span>
                {item.sku ? <span className="block text-[0.9em] opacity-70">{item.sku}</span> : null}
                {Number(item.discount_amount ?? 0) > 0 ? (
                  <span className="block text-[0.9em] opacity-70">less {formatMoney(item.discount_amount)}</span>
                ) : null}
              </td>
              <td className="py-0.5 text-right tabular-nums">{formatQuantity(item.quantity)}</td>
              <td className="py-0.5 text-right tabular-nums">{formatMoney(item.line_total).replace("KSh ", "")}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="my-1.5 border-t border-dashed border-black/60" />

      <div className="space-y-0.5">
        <div className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">{formatMoney(data.subtotal)}</span></div>
        {Number(data.discount_total) > 0 ? (
          <div className="flex justify-between"><span>Discount</span><span className="tabular-nums">−{formatMoney(data.discount_total)}</span></div>
        ) : null}
        {Number(data.tax_total ?? 0) > 0 ? (
          <div className="flex justify-between"><span>Tax</span><span className="tabular-nums">{formatMoney(data.tax_total)}</span></div>
        ) : null}
        <div className="flex justify-between border-t border-black/60 pt-0.5 text-[1.15em] font-bold">
          <span>TOTAL</span>
          <span className="tabular-nums">{formatMoney(data.total)}</span>
        </div>
      </div>

      <div className="my-1.5 border-t border-dashed border-black/60" />

      <div className="space-y-0.5">
        {data.payments.map((payment, index) => (
          <div key={index} className="flex justify-between">
            <span>
              {PAYMENT_METHOD_LABELS[payment.method as keyof typeof PAYMENT_METHOD_LABELS] ?? payment.method}
              {payment.reference ? <span className="opacity-70"> · {payment.reference}</span> : null}
              {payment.status && payment.status !== "successful" ? <span className="uppercase"> ({payment.status})</span> : null}
            </span>
            <span className="tabular-nums">{formatMoney(payment.amount)}</span>
          </div>
        ))}
        <div className="flex justify-between"><span>Paid</span><span className="tabular-nums">{formatMoney(data.amount_paid)}</span></div>
        {Number(data.change_given) > 0 ? (
          <div className="flex justify-between"><span>Change</span><span className="tabular-nums">{formatMoney(data.change_given)}</span></div>
        ) : null}
        {Number(data.amount_due) > 0 ? (
          <div className="flex justify-between font-semibold"><span>Balance due</span><span className="tabular-nums">{formatMoney(data.amount_due)}</span></div>
        ) : null}
        {Number(data.credit_amount ?? 0) > 0 ? (
          <div className="flex justify-between"><span>On account</span><span className="tabular-nums">{formatMoney(data.credit_amount)}</span></div>
        ) : null}
      </div>

      <div className="my-1.5 border-t border-dashed border-black/60" />

      <div className="flex items-start justify-between gap-2">
        <div className="space-y-0.5 text-[0.9em]">
          <p className="font-semibold">Verify this receipt</p>
          <p className="tabular-nums">{data.verification_code}</p>
          <p className="opacity-70">Scan the code or visit the shop to confirm.</p>
        </div>
        {data.verificationUrl ? (
          <QRCodeCanvas value={data.verificationUrl} size={width === 58 ? 58 : 72} level="M" includeMargin={false} />
        ) : null}
      </div>

      <p className="mt-1.5 text-center text-[0.95em] leading-snug">
        {data.business.footer ?? "Thank you for choosing Sensei Digital Cyber Cafe."}
      </p>
      <p className="mt-1 text-center text-[0.85em] opacity-70">Tax not applicable · Amounts in Kenyan Shillings</p>
    </div>
  );
}

/** Printable wrapper: only the receipt is visible in the print dialog. */
export function ReceiptPrintFrame({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={cn("print-receipt mx-auto w-fit bg-white", className)}>{children}</div>;
}

export function PrintButton({ label = "Print receipt" }: { label?: string }) {
  return (
    <Button variant="outline" size="sm" onClick={() => window.print()} className="no-print">
      <Printer className="size-4" aria-hidden />
      {label}
    </Button>
  );
}
