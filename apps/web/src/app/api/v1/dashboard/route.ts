/**
 * GET /api/v1/dashboard
 *
 * Aggregated owner dashboard. Every figure comes from the reporting functions
 * over real records; nothing is hard-coded or estimated.
 */
import { resolveDateRange, type DashboardMetrics } from "@sensei/shared";
import { requireSession } from "@/lib/auth/session";
import { apiSuccess, handleApiError } from "@/lib/api/responses";
import { rpc } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const { supabase, role } = await requireSession();
    const url = new URL(request.url);

    const preset = url.searchParams.get("preset") ?? "last_30_days";
    const range = resolveDateRange(preset, {
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
    });

    const fromTs = `${range.from}T00:00:00+03:00`;
    const toTs = `${range.to}T23:59:59+03:00`;

    const [metrics, trend, methods, products, services, employees, status] = await Promise.all([
      rpc<DashboardMetrics[]>(supabase, "dashboard_metrics", { p_from: fromTs, p_to: toTs }),
      rpc<unknown[]>(supabase, "report_sales_trend", { p_from: range.from, p_to: range.to }),
      rpc<unknown[]>(supabase, "report_payment_methods", { p_from: fromTs, p_to: toTs }),
      rpc<unknown[]>(supabase, "report_product_performance", { p_from: fromTs, p_to: toTs, p_limit: 8 }),
      rpc<unknown[]>(supabase, "report_service_performance", { p_from: fromTs, p_to: toTs, p_limit: 8 }),
      rpc<unknown[]>(supabase, "report_employee_performance", { p_from: fromTs, p_to: toTs }),
      rpc<unknown[]>(supabase, "report_inventory_status"),
    ]);

    const [recentSales, recentExpenses, recentMovements] = await Promise.all([
      supabase
        .from("sales")
        .select("id, sale_number, status, payment_status, total, created_at, cashier:profiles!sales_cashier_id_fkey(full_name), customer:customers(full_name)")
        .order("created_at", { ascending: false })
        .limit(8),
      supabase
        .from("expenses")
        .select("id, expense_number, description, amount, status, expense_date, category:expense_categories(name)")
        .order("created_at", { ascending: false })
        .limit(6),
      supabase
        .from("stock_movements")
        .select("id, movement_type, quantity_delta, quantity_after, created_at, product:products(name, sku)")
        .order("created_at", { ascending: false })
        .limit(8),
    ]);

    if (!metrics || metrics.length === 0) {
      // The role cannot see financial data (e.g. a cashier hitting this route).
      return apiSuccess({
        role,
        restricted: true,
        range,
        metrics: null,
        trend: [],
        payment_methods: [],
        top_products: [],
        top_services: [],
        employee_performance: [],
        inventory_status: [],
        recent_sales: recentSales.data ?? [],
        recent_expenses: [],
        recent_movements: recentMovements.data ?? [],
      });
    }

    return apiSuccess({
      role,
      restricted: false,
      range,
      metrics: metrics[0],
      trend: trend ?? [],
      payment_methods: methods ?? [],
      top_products: products ?? [],
      top_services: services ?? [],
      employee_performance: employees ?? [],
      inventory_status: status ?? [],
      recent_sales: recentSales.data ?? [],
      recent_expenses: role === "cashier" || role === "employee" ? [] : recentExpenses.data ?? [],
      recent_movements: recentMovements.data ?? [],
    });
  } catch (error) {
    return handleApiError(error, "dashboard");
  }
}
