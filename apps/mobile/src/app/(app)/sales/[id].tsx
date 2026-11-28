/**
 * Sale detail + receipt.
 *
 * Opened from the dashboard, from notifications (deep link) and after a sale.
 * Pending M-Pesa stays pending here too; cancelling requires a reason and shows
 * the result of the server's decision.
 */
import * as React from "react";
import { Alert, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { formatDateTime, formatMoney, toNumber } from "@/lib/utils";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCancelSale, useInitiateMpesa, usePaymentStatus, useSale } from "@/hooks/use-data";
import { Badge, Card, Divider, ErrorState, Loading, PageHeader, Screen, SectionTitle } from "@/components/ui";
import { Button, Field, Row } from "@/components/controls";
import { colors, radius, spacing, typography } from "@/theme/tokens";

const SALE_TONE: Record<string, "success" | "warning" | "danger" | "neutral" | "info"> = {
  completed: "success",
  held: "warning",
  pending: "info",
  cancelled: "danger",
  refunded: "neutral",
};

export default function SaleDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { can } = useAuth();
  const sale = useSale(id ?? null);
  const cancelSale = useCancelSale();

  const record = sale.data?.sale;
  const receipt = sale.data?.receipt ?? record?.receipt ?? null;

  // Keep polling while any M-Pesa leg is still unconfirmed.
  const hasPendingPayment = (record?.payments ?? []).some((payment) =>
    ["pending", "processing", "initiated"].includes(payment.status)
  );
  const paymentStatus = usePaymentStatus(record?.id ?? null, Boolean(hasPendingPayment));
  const pendingPayment = (record?.payments ?? []).find((payment) =>
    ["pending", "processing", "initiated"].includes(payment.status)
  );
  const retryMpesa = useInitiateMpesa();

  const [cancelling, setCancelling] = React.useState(false);
  const [cancelReason, setCancelReason] = React.useState("");

  const confirmCancel = React.useCallback(async () => {
    if (!record) return;
    const reason = cancelReason.trim();
    if (reason.length < 5) {
      Alert.alert("Reason too short", "Write a few words so the owner knows why this sale was cancelled.");
      return;
    }

    try {
      await cancelSale.mutateAsync({ sale_id: record.id, reason });
      setCancelling(false);
      setCancelReason("");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      Alert.alert("Sale cancelled", "Stock has been returned to the shelf and the owner was notified.");
    } catch (error) {
      Alert.alert("Could not cancel", errorMessage(error));
    }
  }, [cancelReason, cancelSale, record]);

  if (sale.isLoading) {
    return (
      <Screen>
        <PageHeader title="Sale" back />
        <Loading />
      </Screen>
    );
  }

  if (sale.isError || !record) {
    return (
      <Screen>
        <PageHeader title="Sale" back />
        <ErrorState message={errorMessage(sale.error)} onRetry={() => void sale.refetch()} />
      </Screen>
    );
  }

  const outstanding = toNumber(record.amount_due);

  return (
    <Screen refreshing={sale.isRefetching} onRefresh={() => void sale.refetch()}>
      <PageHeader title={record.sale_number} subtitle={formatDateTime(record.created_at)} back />

      <Card style={styles.heroCard}>
        <View style={styles.between}>
          <Text style={styles.heroLabel}>Total</Text>
          <Badge label={record.status.replace(/_/g, " ")} tone={SALE_TONE[record.status] ?? "neutral"} />
        </View>
        <Text style={styles.heroValue}>{formatMoney(record.total)}</Text>
        <View style={styles.between}>
          <Text style={styles.heroMeta}>Paid {formatMoney(record.amount_paid)}</Text>
          <Text style={[styles.heroMeta, outstanding > 0 && { color: "#fde68a" }]}>
            {outstanding > 0 ? `Outstanding ${formatMoney(outstanding)}` : "Fully settled"}
          </Text>
        </View>
      </Card>

      {hasPendingPayment ? (
        <Card style={styles.pendingCard}>
          <View style={styles.between}>
            <Text style={styles.pendingTitle}>M-Pesa awaiting confirmation</Text>
            <Ionicons name="time-outline" size={18} color={colors.warning} />
          </View>
          <Text style={styles.pendingText}>
            {paymentStatus.data?.settled
              ? "The confirmation has arrived — this sale is now paid."
              : "The customer may still be entering their PIN. This is not a failure: check again in a moment before doing anything else."}
          </Text>
          <Button
            label="Check payment"
            size="sm"
            variant="secondary"
            loading={paymentStatus.isFetching}
            onPress={() => void paymentStatus.refetch()}
          />
          {pendingPayment ? (
            <Button
              label="Resend STK request"
              size="sm"
              variant="ghost"
              loading={retryMpesa.isPending}
              onPress={() =>
                void retryMpesa
                  .mutateAsync({ payment_id: pendingPayment.id, phone: pendingPayment.payer_phone ?? undefined })
                  .catch((error) => Alert.alert("Could not resend", errorMessage(error)))
              }
            />
          ) : null}
        </Card>
      ) : null}

      <SectionTitle>Items</SectionTitle>
      <Card>
        {(record.items ?? []).map((item) => (
          <View key={item.id} style={styles.itemRow}>
            <View style={styles.flex}>
              <Text style={styles.itemName} numberOfLines={2}>
                {item.description}
              </Text>
              <Text style={styles.meta}>
                {item.quantity} × {formatMoney(item.unit_price)}
                {toNumber(item.discount_amount) > 0 ? `  − ${formatMoney(item.discount_amount)}` : ""}
              </Text>
            </View>
            <Text style={styles.itemTotal}>{formatMoney(item.line_total)}</Text>
          </View>
        ))}

        <Divider />
        <Row label="Subtotal" value={formatMoney(record.subtotal)} />
        {toNumber(record.discount_total) > 0 ? (
          <Row label="Discount" value={`− ${formatMoney(record.discount_total)}`} tone="danger" />
        ) : null}
        <Row label="Tax" value={formatMoney(record.tax_total)} />
        <Row label="Total" value={formatMoney(record.total)} emphasis />
        {toNumber(record.change_given) > 0 ? <Row label="Change given" value={formatMoney(record.change_given)} /> : null}
      </Card>

      <SectionTitle>Payments</SectionTitle>
      <Card>
        {(record.payments ?? []).length === 0 ? (
          <Text style={styles.meta}>No payment recorded on this sale.</Text>
        ) : (
          (record.payments ?? []).map((payment) => (
            <View key={payment.id} style={styles.between}>
              <View style={styles.flex}>
                <Text style={styles.itemName}>{payment.method.replace(/_/g, " ")}</Text>
                <Text style={styles.meta}>
                  {payment.reference ?? payment.payer_phone ?? payment.payment_number}
                </Text>
              </View>
              <View style={styles.right}>
                <Text style={styles.itemTotal}>{formatMoney(payment.amount)}</Text>
                <Badge
                  label={payment.status}
                  tone={
                    payment.status === "successful"
                      ? "success"
                      : payment.status === "failed"
                        ? "danger"
                        : "warning"
                  }
                />
              </View>
            </View>
          ))
        )}
      </Card>

      {receipt ? (
        <>
          <SectionTitle>Receipt</SectionTitle>
          <Card>
            <Row label="Receipt number" value={receipt.receipt_number} />
            <Row label="Verification code" value={receipt.verification_code} />
            <Row label="Printed" value={`${receipt.printed_count}×`} />
            <Text style={styles.meta}>
              A customer can check this receipt online by opening the shop's verify page and entering the code.
            </Text>
          </Card>
        </>
      ) : null}

      <SectionTitle>Customer</SectionTitle>
      <Card>
        <Row label="Name" value={record.customer?.full_name ?? "Walk-in customer"} />
        {record.customer?.phone ? <Row label="Phone" value={record.customer.phone} /> : null}
        <Row label="Served by" value={record.cashier?.full_name ?? "—"} />
      </Card>

      {can("sales.cancel") && record.status !== "cancelled" ? (
        <Pressable onPress={() => setCancelling(true)} style={styles.cancelRow}>
          <Ionicons name="close-circle-outline" size={18} color={colors.danger} />
          <Text style={styles.cancelText}>Cancel this sale</Text>
        </Pressable>
      ) : null}

      <Modal visible={cancelling} animationType="slide" transparent onRequestClose={() => setCancelling(false)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.between}>
              <Text style={styles.sheetTitle}>Cancel {record.sale_number}</Text>
              <Pressable onPress={() => setCancelling(false)} hitSlop={10}>
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>
            <Text style={styles.meta}>
              Stock goes back on the shelf, the sale stays on record, and the owner is notified. This cannot be undone
              from the phone.
            </Text>
            <Field
              label="Reason"
              placeholder="Wrong item rung up…"
              value={cancelReason}
              onChangeText={setCancelReason}
              multiline
              icon="document-text-outline"
            />
            <Button
              label="Cancel sale"
              variant="danger"
              onPress={() => void confirmCancel()}
              loading={cancelSale.isPending}
            />
            <Button label="Keep the sale" variant="ghost" onPress={() => setCancelling(false)} />
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  right: { alignItems: "flex-end", gap: 3 },
  heroCard: { backgroundColor: colors.brand[800], borderColor: colors.brand[800] },
  heroLabel: { ...typography.caption, color: colors.brand[200], textTransform: "uppercase", letterSpacing: 0.6 },
  heroValue: { fontSize: 30, fontWeight: "800", color: colors.inverse, letterSpacing: -0.6 },
  heroMeta: { ...typography.caption, color: colors.brand[100] },
  pendingCard: { backgroundColor: colors.warningSoft, borderColor: "#f3d9a9" },
  pendingTitle: { ...typography.label, color: colors.warning },
  pendingText: { ...typography.caption, color: colors.warning },
  itemRow: { flexDirection: "row", gap: spacing.md, alignItems: "flex-start", paddingVertical: 4 },
  itemName: { ...typography.body, color: colors.text, fontWeight: "600" },
  itemTotal: { ...typography.label, color: colors.text, fontVariant: ["tabular-nums"] },
  meta: { ...typography.caption, color: colors.textMuted },
  cancelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    paddingVertical: spacing.md,
    marginTop: spacing.md,
  },
  cancelText: { ...typography.label, color: colors.danger },
  sheetBackdrop: { flex: 1, backgroundColor: "rgba(15,32,30,0.45)", justifyContent: "flex-end" },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: radius.lg + 6,
    borderTopRightRadius: radius.lg + 6,
    padding: spacing.lg,
    gap: spacing.md,
  },
  sheetTitle: { ...typography.heading, color: colors.text },
});
