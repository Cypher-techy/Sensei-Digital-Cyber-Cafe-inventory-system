/**
 * Recent sales: the "show me the last few bills" screen, with a tap-through to the
 * full sale and receipt.
 */
import * as React from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { formatDateTime, formatMoney } from "@/lib/utils";
import { errorMessage } from "@/lib/api";
import { useSales, nairobiDayRange } from "@/hooks/use-data";
import { Badge, Card, EmptyState, ErrorState, Loading, PageHeader, Screen } from "@/components/ui";
import { Tabs } from "@/components/controls";
import { colors, radius, spacing, typography } from "@/theme/tokens";

const PAYMENT_TONE: Record<string, "success" | "warning" | "danger" | "neutral"> = {
  paid: "success",
  partial: "warning",
  unpaid: "danger",
  refunded: "neutral",
};

export default function SalesListScreen() {
  const router = useRouter();
  const [range, setRange] = React.useState<"today" | "week" | "all">("today");

  const filter = React.useMemo(() => {
    if (range === "all") return { page_size: 50 };
    const days = range === "today" ? 1 : 7;
    return { ...nairobiDayRange(days), page_size: 50 };
  }, [range]);

  const sales = useSales(filter);
  const rows = sales.data?.data ?? [];
  const total = rows.reduce((sum, sale) => sum + Number(sale.total ?? 0), 0);

  return (
    <Screen scroll={false} contentStyle={styles.flex}>
      <PageHeader title="Sales" subtitle={`${rows.length} bills · ${formatMoney(total)}`} back />

      <View style={styles.tabsWrap}>
        <Tabs
          tabs={[
            { value: "today", label: "Today" },
            { value: "week", label: "7 days" },
            { value: "all", label: "Recent" },
          ]}
          value={range}
          onChange={setRange}
        />
      </View>

      {sales.isLoading ? (
        <Loading />
      ) : sales.isError ? (
        <ErrorState message={errorMessage(sales.error)} onRetry={() => void sales.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon="receipt-outline" title="No sales yet" message="Bills appear here the moment they are rung up." />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(sale) => sale.id}
          contentContainerStyle={styles.list}
          refreshing={sales.isRefetching}
          onRefresh={() => void sales.refetch()}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => router.push({ pathname: "/sales/[id]", params: { id: item.id } })}
              android_ripple={{ color: colors.brand[50] }}
            >
              <Card style={styles.card}>
                <View style={styles.between}>
                  <View style={styles.flex}>
                    <Text style={styles.number}>{item.sale_number}</Text>
                    <Text style={styles.meta}>
                      {formatDateTime(item.created_at)} · {item.customer?.full_name ?? "Walk-in"}
                    </Text>
                  </View>
                  <View style={styles.right}>
                    <Text style={styles.total}>{formatMoney(item.total)}</Text>
                    <Badge
                      label={item.payment_status.replace(/_/g, " ")}
                      tone={PAYMENT_TONE[item.payment_status] ?? "neutral"}
                    />
                  </View>
                </View>
                <View style={styles.between}>
                  <Text style={styles.meta}>{item.cashier?.full_name ?? "Counter"}</Text>
                  <View style={styles.link}>
                    <Text style={styles.linkText}>Open</Text>
                    <Ionicons name="chevron-forward" size={14} color={colors.brand[700]} />
                  </View>
                </View>
              </Card>
            </Pressable>
          )}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  tabsWrap: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  list: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md },
  card: { gap: spacing.xs },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  right: { alignItems: "flex-end", gap: 3 },
  number: { ...typography.label, color: colors.text },
  meta: { ...typography.caption, color: colors.textMuted },
  total: { ...typography.label, color: colors.text, fontVariant: ["tabular-nums"] },
  link: { flexDirection: "row", alignItems: "center", gap: 2 },
  linkText: { ...typography.caption, color: colors.brand[700], fontWeight: "700" },
});
