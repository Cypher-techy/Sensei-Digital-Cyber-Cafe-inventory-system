/**
 * GET /api/v1/sales/[id]/receipt.pdf — A4 PDF receipt.
 *
 * Same authoritative sale record as the thermal print view, rendered server-side so
 * a customer can be emailed a proper A4 receipt, and so a reprint cannot diverge from
 * what the database says was paid. The QR code points at `/verify/<code>`, which is
 * the public page that proves the receipt is genuine without revealing personal data.
 */
import { requireSession } from "@/lib/auth/session";
import { apiError, handleApiError } from "@/lib/api/responses";
import { formatDateTime, formatMoney, formatQuantity, PAYMENT_METHOD_LABELS } from "@sensei/shared";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface SnapshotBusiness {
  name?: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  footer?: string | null;
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { supabase } = await requireSession();
    const { id } = await context.params;

    const { data: sale, error } = await supabase
      .from("sales")
      .select(
        "id, sale_number, created_at, subtotal, discount_total, tax_total, total, amount_paid, amount_due, change_given, credit_amount, items:sale_items(description, sku, quantity, unit_price, discount_amount, line_total), payments(method, amount, status, reference, payer_phone), customer:customers(full_name, phone), cashier:profiles!sales_cashier_id_fkey(full_name)"
      )
      .eq("id", id)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!sale) return apiError(404, "not_found", "That sale does not exist.");

    const { data: receipt } = await supabase
      .from("receipts")
      .select("receipt_number, verification_code, snapshot, printed_count, created_at")
      .eq("sale_id", id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const snapshot = (receipt?.snapshot ?? {}) as { business?: SnapshotBusiness };
    const business: SnapshotBusiness = snapshot.business ?? {
      name: "Sensei Digital Cyber Cafe",
      address: "Nairobi, Kenya",
    };

    const siteUrl =
      process.env.NEXT_PUBLIC_SITE_URL ??
      (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");

    const verificationCode = receipt?.verification_code ?? "";
    const verificationUrl = verificationCode ? `${siteUrl}/verify/${verificationCode}` : null;

    const React = await import("react");
    const { Document, Page, Text, View, StyleSheet, renderToBuffer } = await import("@react-pdf/renderer");

    const styles = StyleSheet.create({
      page: { padding: 36, fontSize: 9, fontFamily: "Helvetica", color: "#111827" },
      header: { borderBottomWidth: 1.5, borderBottomColor: "#0f3d3e", paddingBottom: 8, marginBottom: 12 },
      businessName: { fontSize: 15, fontFamily: "Helvetica-Bold", color: "#0f3d3e" },
      muted: { fontSize: 8, color: "#4b5563", marginTop: 2 },
      metaRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 2 },
      sectionTitle: { fontSize: 9, fontFamily: "Helvetica-Bold", marginTop: 14, marginBottom: 6, color: "#0f3d3e" },
      tableHeader: {
        flexDirection: "row",
        borderBottomWidth: 0.8,
        borderBottomColor: "#0f3d3e",
        paddingBottom: 3,
        marginBottom: 3,
        fontFamily: "Helvetica-Bold",
        fontSize: 8,
      },
      row: { flexDirection: "row", borderBottomWidth: 0.4, borderBottomColor: "#e5e7eb", paddingVertical: 3 },
      totals: { marginTop: 12, alignItems: "flex-end" },
      totalLine: { flexDirection: "row", justifyContent: "flex-end", gap: 12, marginBottom: 2 },
      grand: { fontSize: 12, fontFamily: "Helvetica-Bold", marginTop: 4, color: "#0f3d3e" },
      footer: { position: "absolute", bottom: 28, left: 36, right: 36, borderTopWidth: 0.5, borderTopColor: "#d1d5db", paddingTop: 6 },
      verifyBox: { marginTop: 16, padding: 8, backgroundColor: "#f1f5f4", borderLeftWidth: 3, borderLeftColor: "#1f6f63" },
    });

    const colDescription = { key: "description", label: "Description", width: "46%", align: "left" as const };
    const colQuantity = { key: "quantity", label: "Qty", width: "12%", align: "right" as const };
    const colUnitPrice = { key: "unit_price", label: "Unit price", width: "20%", align: "right" as const };
    const colLineTotal = { key: "line_total", label: "Amount", width: "22%", align: "right" as const };
    const columns = [colDescription, colQuantity, colUnitPrice, colLineTotal];

    type Item = {
      description: string;
      quantity: string | number;
      unit_price: string | number;
      line_total: string | number;
    };

    const items = (sale.items ?? []) as Item[];

    const document = React.createElement(
      Document,
      { title: `Receipt ${receipt?.receipt_number ?? sale.sale_number}`, author: business.name ?? "Sensei Digital" },
      React.createElement(
        Page,
        { size: "A4", style: styles.page },
        React.createElement(
          View,
          { style: styles.header },
          React.createElement(Text, { style: styles.businessName }, (business.name ?? "Sensei Digital Cyber Cafe").toUpperCase()),
          business.address ? React.createElement(Text, { style: styles.muted }, business.address) : null,
          business.phone ? React.createElement(Text, { style: styles.muted }, `Tel ${business.phone}`) : null,
          business.email ? React.createElement(Text, { style: styles.muted }, business.email) : null
        ),
        React.createElement(
          View,
          { style: styles.metaRow },
          React.createElement(Text, null, `Receipt: ${receipt?.receipt_number ?? "—"}`),
          React.createElement(Text, null, `Sale: ${sale.sale_number}`)
        ),
        React.createElement(
          View,
          { style: styles.metaRow },
          React.createElement(Text, null, `Date: ${formatDateTime(sale.created_at)}`),
          React.createElement(Text, null, `Cashier: ${(sale.cashier as { full_name?: string } | null)?.full_name ?? "—"}`)
        ),
        React.createElement(
          View,
          { style: styles.metaRow },
          React.createElement(Text, null, `Customer: ${(sale.customer as { full_name?: string } | null)?.full_name ?? "Walk-in"}`),
          React.createElement(Text, null, "Currency: KES · Tax not applicable")
        ),
        React.createElement(Text, { style: styles.sectionTitle }, "ITEMS"),
        React.createElement(
          View,
          { style: styles.tableHeader },
          ...columns.map((column) =>
            React.createElement(
              Text,
              { key: column.key, style: { width: column.width, textAlign: column.align } },
              column.label
            )
          )
        ),
        ...items.map((item, index) =>
          React.createElement(
            View,
            { key: `item-${index}`, style: styles.row },
            React.createElement(Text, { style: { width: colDescription.width } }, item.description),
            React.createElement(Text, { style: { width: colQuantity.width, textAlign: "right" } }, formatQuantity(item.quantity)),
            React.createElement(
              Text,
              { style: { width: colUnitPrice.width, textAlign: "right" } },
              formatMoney(item.unit_price).replace("KSh ", "")
            ),
            React.createElement(
              Text,
              { style: { width: colLineTotal.width, textAlign: "right" } },
              formatMoney(item.line_total).replace("KSh ", "")
            )
          )
        ),
        React.createElement(
          View,
          { style: styles.totals },
          React.createElement(
            View,
            { style: styles.totalLine },
            React.createElement(Text, null, "Subtotal"),
            React.createElement(Text, null, formatMoney(sale.subtotal))
          ),
          Number(sale.discount_total) > 0
            ? React.createElement(
                View,
                { style: styles.totalLine },
                React.createElement(Text, null, "Discount"),
                React.createElement(Text, null, `- ${formatMoney(sale.discount_total)}`)
              )
            : null,
          React.createElement(
            View,
            { style: styles.totalLine },
            React.createElement(Text, null, "Tax"),
            React.createElement(Text, null, formatMoney(0))
          ),
          React.createElement(
            View,
            { style: [styles.totalLine, styles.grand] },
            React.createElement(Text, null, "TOTAL PAID"),
            React.createElement(Text, null, formatMoney(sale.total))
          ),
          React.createElement(
            View,
            { style: styles.totalLine },
            React.createElement(Text, null, "Paid"),
            React.createElement(Text, null, formatMoney(sale.amount_paid))
          ),
          Number(sale.amount_due) > 0
            ? React.createElement(
                View,
                { style: styles.totalLine },
                React.createElement(Text, null, "Outstanding"),
                React.createElement(Text, null, formatMoney(sale.amount_due))
              )
            : null,
          Number(sale.change_given) > 0
            ? React.createElement(
                View,
                { style: styles.totalLine },
                React.createElement(Text, null, "Change"),
                React.createElement(Text, null, formatMoney(sale.change_given))
              )
            : null
        ),
        React.createElement(Text, { style: styles.sectionTitle }, "PAYMENTS"),
        ...((sale.payments ?? []) as Array<{ method: string; amount: string | number; status: string; reference?: string | null; payer_phone?: string | null }>).map(
          (payment, index) =>
            React.createElement(
              View,
              { key: `pay-${index}`, style: styles.metaRow },
              React.createElement(
                Text,
                null,
                `${PAYMENT_METHOD_LABELS[payment.method as keyof typeof PAYMENT_METHOD_LABELS] ?? payment.method} · ${payment.status}`
              ),
              React.createElement(Text, null, formatMoney(payment.amount))
            )
        ),
        React.createElement(
          View,
          { style: styles.verifyBox },
          React.createElement(Text, { style: { fontFamily: "Helvetica-Bold", fontSize: 8 } }, "VERIFY THIS RECEIPT"),
          React.createElement(
            Text,
            { style: { fontSize: 7.5, color: "#4b5563", marginTop: 2 } },
            verificationUrl
              ? `Code ${verificationCode} · ${verificationUrl}`
              : "This receipt has no verification code recorded."
          )
        ),
        React.createElement(
          View,
          { style: styles.footer, fixed: true },
          React.createElement(
            Text,
            { style: { fontSize: 7, color: "#6b7280" } },
            `Printed ${formatDateTime(new Date())}${Number(receipt?.printed_count ?? 0) > 0 ? ` · reprint ${receipt?.printed_count}` : ""}`
          ),
          React.createElement(Text, { style: { fontSize: 7, color: "#6b7280" } }, business.footer ?? "Asante kwa biashara yako.")
        )
      )
    );

    const buffer = await renderToBuffer(document);
    const filename = `receipt-${receipt?.receipt_number ?? sale.sale_number}.pdf`;

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return handleApiError(error, "sale-receipt-pdf");
  }
}
