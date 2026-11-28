/**
 * GET /api/v1/reports?report=…&preset=…&format=json|pdf|excel
 *
 * One reporting endpoint for the whole business. Numbers come from the SQL
 * reporting functions; exports are generated server-side.
 */
import { reportQuerySchema, resolveDateRange } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";
import { buildExcelReport, buildPdfReport, reportFilename } from "@/lib/reports/export";
import type { ReportPayload } from "@/lib/reports/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function loadReport(
  supabase: Awaited<ReturnType<typeof requireSession>>["supabase"],
  report: string,
  from: string,
  to: string
): Promise<ReportPayload> {
  const fromTs = `${from}T00:00:00+03:00`;
  const toTs = `${to}T23:59:59+03:00`;

  switch (report) {
    case "sales": {
      const rows = await rpc<Record<string, unknown>[]>(supabase, "report_sales_summary", { p_from: from, p_to: to });
      return {
        title: "Sales Report",
        from,
        to,
        columns: [
          { key: "sale_date", label: "Date", type: "date" },
          { key: "sale_count", label: "Sales", type: "number" },
          { key: "gross_sales", label: "Gross sales", type: "money" },
          { key: "discounts", label: "Discounts", type: "money" },
          { key: "refunds", label: "Refunds", type: "money" },
          { key: "net_sales", label: "Net sales", type: "money" },
          { key: "cost_of_goods", label: "COGS", type: "money" },
          { key: "gross_profit", label: "Gross profit", type: "money" },
          { key: "cash_received", label: "Cash", type: "money" },
          { key: "mpesa_received", label: "M-Pesa", type: "money" },
          { key: "card_received", label: "Card", type: "money" },
          { key: "bank_received", label: "Bank", type: "money" },
        ],
        rows,
        totals: [
          { label: "Gross sales", key: "gross_sales", type: "money" },
          { label: "Net sales", key: "net_sales", type: "money" },
          { label: "Gross profit", key: "gross_profit", type: "money" },
          { label: "Refunds", key: "refunds", type: "money" },
        ],
      };
    }
    case "payments": {
      const rows = await rpc<Record<string, unknown>[]>(supabase, "report_payment_methods", {
        p_from: fromTs,
        p_to: toTs,
      });
      return {
        title: "Payment Methods Report",
        from,
        to,
        columns: [
          { key: "method", label: "Method", type: "text" },
          { key: "payment_count", label: "Payments", type: "number" },
          { key: "total_amount", label: "Amount", type: "money" },
          { key: "share_percent", label: "Share %", type: "number" },
        ],
        rows,
        totals: [{ label: "Total received", key: "total_amount", type: "money" }],
      };
    }
    case "products": {
      const rows = await rpc<Record<string, unknown>[]>(supabase, "report_product_performance", {
        p_from: fromTs,
        p_to: toTs,
        p_limit: 100,
      });
      return {
        title: "Product Performance",
        from,
        to,
        columns: [
          { key: "sku", label: "SKU", type: "text" },
          { key: "product_name", label: "Product", type: "text" },
          { key: "units_sold", label: "Units", type: "quantity" },
          { key: "revenue", label: "Revenue", type: "money" },
          { key: "cost", label: "Cost", type: "money" },
          { key: "profit", label: "Profit", type: "money" },
          { key: "current_stock", label: "In stock", type: "quantity" },
        ],
        rows,
        totals: [
          { label: "Revenue", key: "revenue", type: "money" },
          { label: "Profit", key: "profit", type: "money" },
        ],
      };
    }
    case "services": {
      const rows = await rpc<Record<string, unknown>[]>(supabase, "report_service_performance", {
        p_from: fromTs,
        p_to: toTs,
        p_limit: 100,
      });
      return {
        title: "Service Performance",
        from,
        to,
        columns: [
          { key: "service_name", label: "Service", type: "text" },
          { key: "units_sold", label: "Units", type: "quantity" },
          { key: "revenue", label: "Revenue", type: "money" },
          { key: "job_count", label: "Jobs", type: "number" },
        ],
        rows,
        totals: [{ label: "Revenue", key: "revenue", type: "money" }],
      };
    }
    case "employees": {
      const rows = await rpc<Record<string, unknown>[]>(supabase, "report_employee_performance", {
        p_from: fromTs,
        p_to: toTs,
      });
      return {
        title: "Employee Performance",
        from,
        to,
        columns: [
          { key: "full_name", label: "Employee", type: "text" },
          { key: "role", label: "Role", type: "text" },
          { key: "sale_count", label: "Sales", type: "number" },
          { key: "sales_total", label: "Sales value", type: "money" },
          { key: "average_sale", label: "Average sale", type: "money" },
          { key: "jobs_completed", label: "Jobs completed", type: "number" },
        ],
        rows,
        totals: [{ label: "Total sales", key: "sales_total", type: "money" }],
      };
    }
    case "expenses": {
      const rows = await rpc<Record<string, unknown>[]>(supabase, "report_expense_breakdown", { p_from: from, p_to: to });
      return {
        title: "Expense Breakdown",
        from,
        to,
        columns: [
          { key: "category_name", label: "Category", type: "text" },
          { key: "expense_count", label: "Entries", type: "number" },
          { key: "total_amount", label: "Amount", type: "money" },
        ],
        rows,
        totals: [{ label: "Total expenses", key: "total_amount", type: "money" }],
      };
    }
    case "inventory": {
      const rows = await rpc<Record<string, unknown>[]>(supabase, "report_inventory_status");
      return {
        title: "Inventory Status",
        from,
        to,
        columns: [
          { key: "status", label: "Status", type: "text" },
          { key: "product_count", label: "Products", type: "number" },
          { key: "stock_units", label: "Units", type: "quantity" },
          { key: "cost_value", label: "Cost value", type: "money" },
          { key: "retail_value", label: "Retail value", type: "money" },
        ],
        rows,
        totals: [
          { label: "Cost value", key: "cost_value", type: "money" },
          { label: "Retail value", key: "retail_value", type: "money" },
        ],
      };
    }
    case "cash": {
      const rows = await rpc<Record<string, unknown>[]>(supabase, "report_cash_reconciliation", { p_from: from, p_to: to });
      return {
        title: "Cash Reconciliation",
        from,
        to,
        columns: [
          { key: "session_number", label: "Session", type: "text" },
          { key: "cashier_name", label: "Cashier", type: "text" },
          { key: "opened_at", label: "Opened", type: "datetime" },
          { key: "closed_at", label: "Closed", type: "datetime" },
          { key: "expected_cash", label: "Expected", type: "money" },
          { key: "counted_cash", label: "Counted", type: "money" },
          { key: "variance", label: "Variance", type: "money" },
          { key: "status", label: "Status", type: "text" },
        ],
        rows,
        totals: [{ label: "Variance", key: "variance", type: "money" }],
      };
    }
    case "mpesa": {
      const rows = await rpc<Record<string, unknown>[]>(supabase, "report_mpesa_reconciliation", {
        p_from: fromTs,
        p_to: toTs,
      });
      return {
        title: "M-Pesa Reconciliation",
        from,
        to,
        columns: [
          { key: "created_at", label: "Requested", type: "datetime" },
          { key: "sale_number", label: "Sale", type: "text" },
          { key: "phone_number", label: "Phone", type: "text" },
          { key: "amount", label: "Amount", type: "money" },
          { key: "status", label: "Status", type: "text" },
          { key: "mpesa_receipt_number", label: "M-Pesa receipt", type: "text" },
          { key: "result_description", label: "Result", type: "text" },
        ],
        rows,
        totals: [],
      };
    }
    case "customers": {
      const rows = await rpc<Record<string, unknown>[]>(supabase, "report_customer_balances");
      return {
        title: "Customer Balances",
        from,
        to,
        columns: [
          { key: "customer_code", label: "Code", type: "text" },
          { key: "full_name", label: "Customer", type: "text" },
          { key: "phone", label: "Phone", type: "text" },
          { key: "outstanding_balance", label: "Outstanding", type: "money" },
          { key: "credit_limit", label: "Credit limit", type: "money" },
          { key: "lifetime_value", label: "Lifetime value", type: "money" },
        ],
        rows,
        totals: [{ label: "Outstanding", key: "outstanding_balance", type: "money" }],
      };
    }
    case "suppliers": {
      const rows = await rpc<Record<string, unknown>[]>(supabase, "report_supplier_balances");
      return {
        title: "Supplier Balances",
        from,
        to,
        columns: [
          { key: "supplier_code", label: "Code", type: "text" },
          { key: "name", label: "Supplier", type: "text" },
          { key: "phone", label: "Phone", type: "text" },
          { key: "balance", label: "Balance owed", type: "money" },
          { key: "total_purchases", label: "Purchases", type: "money" },
          { key: "total_paid", label: "Paid", type: "money" },
        ],
        rows,
        totals: [
          { label: "Balance owed", key: "balance", type: "money" },
          { label: "Purchases", key: "total_purchases", type: "money" },
        ],
      };
    }
    case "profit": {
      const rows = await rpc<Record<string, unknown>[]>(supabase, "report_sales_summary", { p_from: from, p_to: to });
      return {
        title: "Profit Report",
        from,
        to,
        columns: [
          { key: "sale_date", label: "Date", type: "date" },
          { key: "net_sales", label: "Net sales", type: "money" },
          { key: "cost_of_goods", label: "COGS", type: "money" },
          { key: "gross_profit", label: "Gross profit", type: "money" },
        ],
        rows,
        totals: [
          { label: "Net sales", key: "net_sales", type: "money" },
          { label: "Gross profit", key: "gross_profit", type: "money" },
        ],
      };
    }
    case "dashboard":
    default: {
      const rows = await rpc<Record<string, unknown>[]>(supabase, "dashboard_metrics", {
        p_from: fromTs,
        p_to: toTs,
      });
      const metrics = rows[0] ?? {};
      return {
        title: "Business Summary",
        from,
        to,
        columns: [
          { key: "label", label: "Metric", type: "text" },
          { key: "value", label: "Value", type: "text" },
        ],
        rows: Object.entries(metrics).map(([key, value]) => ({
          label: key.replace(/_/g, " "),
          value: String(value),
        })),
        totals: [],
      };
    }
  }
}

export async function GET(request: Request) {
  try {
    const { supabase } = await requireSession();
    const url = new URL(request.url);

    const query = reportQuerySchema.parse({
      preset: url.searchParams.get("preset") ?? undefined,
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
      format: url.searchParams.get("format") ?? undefined,
      report: url.searchParams.get("report") ?? undefined,
    });

    const range = resolveDateRange(query.preset, { from: query.from, to: query.to });

    // Financial reports are restricted; employees/cashiers get the operational subset.
    const financial = !["inventory", "mpesa"].includes(query.report);
    if (financial) await requireSession(["owner", "admin", "manager"]);

    const payload = await loadReport(supabase, query.report, range.from, range.to);

    if (query.format === "excel") {
      const buffer = await buildExcelReport(payload);
      return new Response(new Uint8Array(buffer), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${reportFilename(payload, "xlsx")}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    if (query.format === "pdf") {
      const buffer = await buildPdfReport(payload);
      return new Response(new Uint8Array(buffer), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${reportFilename(payload, "pdf")}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return apiSuccess({ report: payload, range });
  } catch (error) {
    return handleApiError(error, "reports");
  }
}
