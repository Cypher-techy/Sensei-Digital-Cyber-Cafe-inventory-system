/**
 * Owner / manager dashboard.
 *
 * Numbers come from the same `dashboard_metrics` RPC the web app uses, so the
 * phone and the counter laptop can never disagree. Pending M-Pesa is shown as
 * pending — never folded into revenue.
 */
import * as React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { formatMoney, formatMoneyCompact, formatDateTime, toNumber } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { useDashboard, useNotifications, nairobiDayRange } from "@/hooks/use-data";
import { Badge, Card, EmptyState, ErrorState, Loading, PageHeader, Screen, SectionTitle, StatTile } from "@/components/ui";
import { Button, Row } from "@/components/controls";
import { errorMessage } from "@/lib/api";
import { colors, radius, spacing, typography } from "@/theme/tokens";

const RANGES = [
  { key: "today", label: "Today", days: 1 },
  { key: "week", label: "7 days", days: 7 },
  { key: "month", label: "30 days", days: 30 },
] as const;

export default function DashboardScreen() {
  const router = useRouter();
  const { user, can } = useAuth();
  const [rangeKey, setRangeKey] = React.useState<(typeof RANGES)[number]["key"]>("today");
  const days = RANGES.find((range) => range.key === rangeKey)?.days ?? 1;
  const range = React.useMemo(() => nairobiDayRange(days), [days]);

  const dashboard = useDashboard(range);
  const inbox = useNotifications(false);

  const metrics = dashboard.data;
  const unread = inbox.data?.unread_count ?? 0;
  const firstName = (user?.full_name ?? "there").split(" ")[0];

  return (
    <Screen
      refreshing={dashboard.isRefetching}
      onRefresh={() => {
        void dashboard.refetch();
        void inbox.refetch();
      }}
    >
      <PageHeader
        title={`Karibu, ${firstName}`}
        subtitle={new Date().toLocaleDateString("en-KE", {
          timeZone: "Africa/Nairobi",
          weekday: "long",
          day: "numeric",
          month: "long",
        })}
        right={
          <Pressable style={styles.bell} onPress={() => router.push("/notifications")} hitSlop={8}>
            <Ionicons name="notifications-outline" size={20} color={colors.brand[700]} />
            {unread > 0 ? (
              <View style={styles.bellDot}>
                <Text style={styles.bellDotText}>{unread > 9 ? "9+" : unread}</Text>
              </View>
            ) : null}
          </Pressable>
        }
      />

      <View style={styles.rangeRow}>
        {RANGES.map((rangeOption) => {
          const active = rangeOption.key === rangeKey;
          return (
            <Pressable
              key={rangeOption.key}
              onPress={() => setRangeKey(rangeOption.key)}
              style={[styles.rangeChip, active && styles.rangeChipActive]}
            >
              <Text style={[styles.rangeText, active && styles.rangeTextActive]}>{rangeOption.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {dashboard.isLoading ? (
        <Loading label="Loading today's figures…" />
      ) : dashboard.isError ? (
        <ErrorState message={errorMessage(dashboard.error)} onRetry={() => void dashboard.refetch()} />
      ) : metrics ? (
        <>
          <Card style={styles.heroCard}>
            <Text style={styles.heroLabel}>Revenue ({rangeKey === "today" ? "today" : `last ${days} days`})</Text>
            <Text style={styles.heroValue}>{formatMoney(metrics.total_sales)}</Text>
            <View style={styles.heroMeta}>
              <Badge label={`${metrics.sales_count} sale${metrics.sales_count === 1 ? "" : "s"}`} tone="brand" />
              <Badge label={`${formatMoneyCompact(metrics.net_profit)} net profit`} tone={toNumber(metrics.net_profit) >= 0 ? "success" : "danger"} />
              {toNumber(metrics.mpesa_pending) > 0 ? (
                <Badge label={`${formatMoneyCompact(metrics.mpesa_pending)} pending`} tone="warning" />
              ) : null}
            </View>
          </Card>

          <View style={styles.grid}>
            <StatTile
              label="Cash received"
              value={formatMoneyCompact(metrics.cash_received)}
              tone="success"
              icon="cash-outline"
            />
            <StatTile
              label="M-Pesa confirmed"
              value={formatMoneyCompact(metrics.mpesa_confirmed)}
              tone="brand"
              icon="phone-portrait-outline"
            />
          </View>

          <View style={styles.grid}>
            <StatTile
              label="Expenses"
              value={formatMoneyCompact(metrics.operating_expenses)}
              tone="danger"
              icon="receipt-outline"
            />
            <StatTile
              label="Pending payments"
              value={String(metrics.mpesa_pending_count)}
              hint={formatMoneyCompact(metrics.mpesa_pending)}
              tone="warning"
              icon="time-outline"
            />
          </View>

          <SectionTitle>Quick actions</SectionTitle>
          <View style={styles.actions}>
            {can("pos.sell") ? (
              <ActionTile icon="calculator-outline" label="New sale" onPress={() => router.push("/pos")} />
            ) : null}
            {can("jobs.read") ? (
              <ActionTile icon="print-outline" label="Jobs" onPress={() => router.push("/jobs")} />
            ) : null}
            {can("inventory.read") ? (
              <ActionTile icon="cube-outline" label="Stock in" onPress={() => router.push("/inventory")} />
            ) : null}
            {can("expenses.approve") ? (
              <ActionTile
                icon="checkmark-done-outline"
                label="Approvals"
                onPress={() => router.push("/approvals")}
              />
            ) : null}
          </View>

          <SectionTitle>Top sellers</SectionTitle>
          <Card>
            {(metrics.top_products ?? []).slice(0, 4).length === 0 ? (
              <Text style={styles.muted}>No products sold in this period yet.</Text>
            ) : (
              (metrics.top_products ?? []).slice(0, 4).map((product) => (
                <Row
                  key={`${product.product_id ?? product.sku}`}
                  label={product.product_name}
                  value={`${product.units_sold} sold · ${formatMoney(product.revenue)}`}
                />
              ))
            )}
          </Card>

          <SectionTitle>Recent sales</SectionTitle>
          <Card>
            {(metrics.recent_sales ?? []).length === 0 ? (
              <Text style={styles.muted}>No sales recorded yet.</Text>
            ) : (
              (metrics.recent_sales ?? []).slice(0, 5).map((sale) => (
                <Pressable
                  key={sale.id}
                  onPress={() => router.push({ pathname: "/sales/[id]", params: { id: sale.id } })}
                  style={styles.saleRow}
                >
                  <View style={styles.flexStart}>
                    <Text style={styles.saleNumber}>{sale.sale_number}</Text>
                    <Text style={styles.muted}>
                      {formatDateTime(sale.created_at)} · {sale.cashier?.full_name ?? "Counter"}
                    </Text>
                  </View>
                  <View style={styles.right}>
                    <Text style={styles.saleTotal}>{formatMoney(sale.total)}</Text>
                    <Badge
                      label={sale.payment_status === "paid" ? "Paid" : sale.payment_status === "partial" ? "Partial" : "Unpaid"}
                      tone={sale.payment_status === "paid" ? "success" : sale.payment_status === "partial" ? "warning" : "danger"}
                    />
                  </View>
                </Pressable>
              ))
            )}
          </Card>

          {(metrics.inventory_status ?? []).length > 0 ? (
            <>
              <SectionTitle>Inventory health</SectionTitle>
              <Card>
                {(metrics.inventory_status ?? []).map((row) => (
                  <Row
                    key={row.status}
                    label={row.status.replace(/_/g, " ")}
                    value={`${row.product_count} items · ${row.stock_units} units`}
                    tone={row.status === "out_of_stock" ? "danger" : row.status === "low_stock" ? "warning" : "success"}
                  />
                ))}
                <Button label="Open stock" variant="secondary" size="sm" onPress={() => router.push("/inventory")} />
              </Card>
            </>
          ) : null}
        </>
      ) : (
        <EmptyState title="No data yet" message="Make the first sale to see live figures here." />
      )}
    </Screen>
  );
}

function ActionTile({
  icon,
  label,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.actionTile} android_ripple={{ color: colors.brand[50] }}>
      <View style={styles.actionIcon}>
        <Ionicons name={icon} size={20} color={colors.brand[700]} />
      </View>
      <Text style={styles.actionLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bell: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: colors.brand[50],
    alignItems: "center",
    justifyContent: "center",
  },
  bellDot: {
    position: "absolute",
    top: 2,
    right: 2,
    minWidth: 17,
    height: 17,
    borderRadius: radius.pill,
    backgroundColor: colors.danger,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
  },
  bellDotText: { color: colors.inverse, fontSize: 10, fontWeight: "800" },
  rangeRow: { flexDirection: "row", gap: spacing.sm },
  rangeChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  rangeChipActive: { backgroundColor: colors.brand[600], borderColor: colors.brand[600] },
  rangeText: { ...typography.caption, color: colors.textMuted, fontWeight: "600" },
  rangeTextActive: { color: colors.inverse },
  heroCard: { backgroundColor: colors.brand[800], borderColor: colors.brand[800], gap: spacing.xs },
  heroLabel: { ...typography.caption, color: colors.brand[200], textTransform: "uppercase", letterSpacing: 0.6 },
  heroValue: { fontSize: 30, fontWeight: "800", color: colors.inverse, letterSpacing: -0.6 },
  heroMeta: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xs },
  grid: { flexDirection: "row", gap: spacing.md },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  actionTile: {
    flexBasis: "47%",
    flexGrow: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  actionIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    backgroundColor: colors.brand[50],
    alignItems: "center",
    justifyContent: "center",
  },
  actionLabel: { ...typography.label, color: colors.text },
  muted: { ...typography.caption, color: colors.textMuted },
  saleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 6, gap: spacing.sm },
  flexStart: { flex: 1, gap: 2 },
  saleNumber: { ...typography.label, color: colors.text },
  right: { alignItems: "flex-end", gap: 3 },
  saleTotal: { ...typography.label, color: colors.text, fontVariant: ["tabular-nums"] },
});
