/**
 * Stock on the phone.
 *
 * The common reason a phone opens this screen is "a delivery just arrived" or "the
 * toner is finished", so stock-in and stock-out are one tap away. Quantities are
 * written to the ledger by the server; the phone never edits `stock_quantity`.
 */
import * as React from "react";
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { Product } from "@sensei/shared";
import { formatMoney, toNumber } from "@/lib/utils";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useInventory, useStockIn, useStockOut } from "@/hooks/use-data";
import { Badge, Card, EmptyState, ErrorState, Loading, PageHeader, Screen } from "@/components/ui";
import { Button, Field, SegmentedControl, Tabs } from "@/components/controls";
import { colors, radius, spacing, typography } from "@/theme/tokens";

type Filter = "all" | "low_stock" | "out_of_stock" | "in_stock";
type MovementMode = "in" | "out";

export default function InventoryScreen() {
  const { can } = useAuth();
  const [filter, setFilter] = React.useState<Filter>("all");
  const [selected, setSelected] = React.useState<Product | null>(null);
  const [mode, setMode] = React.useState<MovementMode>("in");
  const [quantity, setQuantity] = React.useState("");
  const [reason, setReason] = React.useState("");

  const inventory = useInventory(filter);
  const stockIn = useStockIn();
  const stockOut = useStockOut();

  const rows = inventory.data?.data ?? [];
  const lowCount = rows.filter((row) => toNumber(row.stock_quantity) > 0 && toNumber(row.stock_quantity) <= toNumber(row.reorder_level)).length;

  const submit = React.useCallback(async () => {
    if (!selected) return;
    const amount = Number(quantity);
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert("Enter a quantity", "The quantity must be greater than zero.");
      return;
    }
    if (mode === "out" && reason.trim().length < 3) {
      Alert.alert("Give a reason", "Explain briefly why stock is leaving the shop (damaged, expired, internal use…).");
      return;
    }

    try {
      if (mode === "in") {
        await stockIn.mutateAsync({
          product_id: selected.id,
          quantity: amount,
          reason: reason || "Stock received",
          unit_cost: toNumber(selected.cost_price),
        });
      } else {
        await stockOut.mutateAsync({
          product_id: selected.id,
          quantity: amount,
          movement_type: "adjustment_out",
          // The API requires a real reason for stock leaving the shop.
          reason: reason.trim().length >= 3 ? reason.trim() : "Written off at the counter",
        });
      }

      setSelected(null);
      setQuantity("");
      setReason("");
      Alert.alert("Stock updated", `${selected.name} was updated. The ledger records who did it and when.`);
    } catch (error) {
      Alert.alert("Could not update stock", errorMessage(error));
    }
  }, [mode, quantity, reason, selected, stockIn, stockOut]);

  return (
    <Screen scroll={false} contentStyle={styles.flex}>
      <PageHeader
        title="Stock"
        subtitle={lowCount > 0 ? `${lowCount} item${lowCount === 1 ? "" : "s"} at or below reorder level` : "Levels and movements"}
      />

      <View style={styles.tabsWrap}>
        <Tabs
          tabs={[
            { value: "all", label: "All" },
            { value: "low_stock", label: "Low" },
            { value: "out_of_stock", label: "Out" },
          ]}
          value={filter}
          onChange={(next) => setFilter(next as Filter)}
        />
      </View>

      {inventory.isLoading ? (
        <Loading />
      ) : inventory.isError ? (
        <ErrorState message={errorMessage(inventory.error)} onRetry={() => void inventory.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon="cube-outline" title="Nothing to show" message="No products match this filter." />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshing={inventory.isRefetching}
          onRefresh={() => void inventory.refetch()}
          renderItem={({ item }) => {
            const stock = toNumber(item.stock_quantity);
            const reorder = toNumber(item.reorder_level);
            const tone = stock <= 0 ? "danger" : stock <= reorder ? "warning" : "success";

            return (
              <Card
                onPress={can("inventory.write") ? () => { setSelected(item); setMode(stock <= 0 ? "in" : "out"); } : undefined}
                style={styles.card}
              >
                <View style={styles.between}>
                  <View style={styles.flex}>
                    <Text style={styles.name} numberOfLines={2}>
                      {item.name}
                    </Text>
                    <Text style={styles.meta}>{item.sku}</Text>
                  </View>
                  <Badge label={`${stock} in stock`} tone={tone} />
                </View>
                <View style={styles.between}>
                  <Text style={styles.meta}>Reorder at {reorder}</Text>
                  <Text style={styles.price}>{formatMoney(item.retail_price)}</Text>
                </View>
                {can("inventory.write") ? (
                  <Pressable
                    style={styles.quickAction}
                    onPress={() => {
                      setSelected(item);
                      setMode("in");
                    }}
                  >
                    <Ionicons name="add-circle-outline" size={15} color={colors.brand[700]} />
                    <Text style={styles.quickActionText}>Add stock</Text>
                  </Pressable>
                ) : null}
              </Card>
            );
          }}
        />
      )}

      {/* ------------------------------------------------- movement editor --- */}
      {selected ? (
        <View style={styles.editor}>
          <View style={styles.between}>
            <View style={styles.flex}>
              <Text style={styles.editorTitle} numberOfLines={1}>
                {selected.name}
              </Text>
              <Text style={styles.meta}>Currently {selected.stock_quantity} in stock</Text>
            </View>
            <Pressable onPress={() => setSelected(null)} hitSlop={10}>
              <Ionicons name="close" size={22} color={colors.textMuted} />
            </Pressable>
          </View>

          <SegmentedControl
            options={[
              { value: "in", label: "Stock in", icon: "arrow-down-circle-outline" },
              { value: "out", label: "Stock out", icon: "arrow-up-circle-outline" },
            ]}
            value={mode}
            onChange={(next) => setMode(next as MovementMode)}
          />

          <Field
            label="Quantity"
            placeholder="0"
            keyboardType="decimal-pad"
            value={quantity}
            onChangeText={setQuantity}
            icon="cube-outline"
          />

          <Field
            label="Reason"
            placeholder={mode === "in" ? "Delivery from supplier" : "Damaged / expired / internal use"}
            value={reason}
            onChangeText={setReason}
            icon="document-text-outline"
          />

          <Button
            label={mode === "in" ? "Record stock in" : "Record stock out"}
            onPress={() => void submit()}
            loading={stockIn.isPending || stockOut.isPending}
            variant={mode === "in" ? "primary" : "danger"}
          />
          <Text style={styles.hint}>
            Every change is written to the stock ledger with your name, so the owner can always see where a difference
            came from.
          </Text>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  tabsWrap: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  list: { padding: spacing.lg, paddingBottom: 260, gap: spacing.md },
  card: { gap: spacing.xs },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  name: { ...typography.label, color: colors.text },
  meta: { ...typography.caption, color: colors.textMuted },
  price: { ...typography.label, color: colors.brand[700], fontVariant: ["tabular-nums"] },
  quickAction: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
  quickActionText: { ...typography.caption, color: colors.brand[700], fontWeight: "700" },
  editor: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.background,
    borderTopLeftRadius: radius.lg + 6,
    borderTopRightRadius: radius.lg + 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
    elevation: 12,
    shadowColor: "#0f3d3e",
    shadowOpacity: 0.18,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: -4 },
  },
  editorTitle: { ...typography.heading, color: colors.text },
  hint: { ...typography.caption, color: colors.textMuted },
});
