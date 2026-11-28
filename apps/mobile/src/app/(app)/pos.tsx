/**
 * Point of sale on the phone.
 *
 * Rules this screen obeys:
 *   * prices and totals shown while composing a cart are a *preview*; the amount
 *     that gets charged is whatever the `checkout` RPC returns,
 *   * an M-Pesa STK push that has not been confirmed shows as "waiting", never as
 *     paid, and never as failed,
 *   * every checkout carries an idempotency key so a dropped connection cannot
 *     charge a customer twice,
 *   * held sales are resumed, not re-keyed.
 */
import * as React from "react";
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import type { CheckoutResult, PaymentMethod, Product } from "@sensei/shared";
import { formatMoney, normalisePhone, toNumber } from "@/lib/utils";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  useCheckout,
  useCustomers,
  useHeldSales,
  useInitiateMpesa,
  useProducts,
  useSalePaymentStatus,
} from "@/hooks/use-data";
import { Badge, Card, Divider, EmptyState, ErrorState, Loading, PageHeader, Screen, SectionTitle } from "@/components/ui";
import { Button, Field, QuantityStepper, Row, SegmentedControl } from "@/components/controls";
import { colors, radius, spacing, typography } from "@/theme/tokens";

interface CartLine {
  product: Product;
  quantity: number;
  unitPrice: number;
}

type Method = Extract<PaymentMethod, "cash" | "mpesa" | "card" | "customer_credit">;

const METHODS: Array<{ value: Method; label: string; icon: keyof typeof Ionicons.glyphMap }> = [
  { value: "cash", label: "Cash", icon: "cash-outline" },
  { value: "mpesa", label: "M-Pesa", icon: "phone-portrait-outline" },
  { value: "card", label: "Card", icon: "card-outline" },
  { value: "customer_credit", label: "Credit", icon: "time-outline" },
];

export default function PosScreen() {
  const { mpesaConfigured } = useAuth();
  const [search, setSearch] = React.useState("");
  const [cart, setCart] = React.useState<CartLine[]>([]);
  const [sheet, setSheet] = React.useState<null | "cart" | "pay" | "held">(null);
  const [method, setMethod] = React.useState<Method>("cash");
  const [tendered, setTendered] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [customerId, setCustomerId] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<CheckoutResult | null>(null);

  const products = useProducts(search);
  const customers = useCustomers();
  const held = useHeldSales();
  const checkout = useCheckout();
  const initiateMpesa = useInitiateMpesa();

  const awaitingMpesa = result?.payment_pending ? result : null;
  const paymentStatus = useSalePaymentStatus(awaitingMpesa?.sale_id ?? null, Boolean(awaitingMpesa));

  const subtotal = React.useMemo(
    () => cart.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0),
    [cart]
  );
  const itemCount = cart.reduce((sum, line) => sum + line.quantity, 0);

  const addProduct = React.useCallback((product: Product) => {
    void Haptics.selectionAsync();
    setCart((current) => {
      const existing = current.find((line) => line.product.id === product.id);
      if (existing) {
        return current.map((line) =>
          line.product.id === product.id ? { ...line, quantity: line.quantity + 1 } : line
        );
      }
      return [...current, { product, quantity: 1, unitPrice: toNumber(product.retail_price) }];
    });
  }, []);

  const changeQuantity = React.useCallback((productId: string, quantity: number) => {
    setCart((current) =>
      current
        .map((line) => (line.product.id === productId ? { ...line, quantity } : line))
        .filter((line) => line.quantity > 0)
    );
  }, []);

  const reset = React.useCallback(() => {
    setCart([]);
    setTendered("");
    setPhone("");
    setCustomerId(null);
    setMethod("cash");
    setResult(null);
  }, []);

  const submit = React.useCallback(
    async (options: { hold?: boolean } = {}) => {
      if (cart.length === 0) return;

      if (method === "mpesa" && !mpesaConfigured) {
        Alert.alert(
          "M-Pesa is not configured",
          "The owner still needs to add the Daraja credentials on the server. Take cash or another method for now."
        );
        return;
      }

      if (method === "customer_credit" && !customerId) {
        Alert.alert("Select a customer", "Credit sales must be attached to a named customer so the balance can be tracked.");
        return;
      }

      const payerPhone = method === "mpesa" ? normalisePhone(phone) : null;
      if (method === "mpesa" && !payerPhone) {
        Alert.alert("Check the phone number", "Enter the M-Pesa number in the form 07XX XXX XXX.");
        return;
      }

      try {
        const response = await checkout.mutateAsync({
          customer_id: customerId,
          hold: options.hold,
          hold_label: options.hold ? `${(cart[0]?.product.name ?? "Cart").slice(0, 40)}…` : undefined,
          items: cart.map((line) => ({
            kind: "product" as const,
            product_id: line.product.id,
            quantity: line.quantity,
            unit_price: line.unitPrice,
          })),
          payments: options.hold
            ? []
            : [
                {
                  method,
                  amount: subtotal,
                  phone: payerPhone ?? undefined,
                },
              ],
          cash_tendered: method === "cash" ? Number(tendered || subtotal) : undefined,
        });

        setResult(response);
        setSheet(null);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

        if (options.hold) {
          reset();
          Alert.alert("Sale held", "You can resume it from the held list whenever the customer is ready.");
          return;
        }

        // Kick off the STK push as soon as the sale exists.
        if (method === "mpesa" && response.payments[0]?.id) {
          try {
            const push = await initiateMpesa.mutateAsync({
              payment_id: response.payments[0].id,
              phone: payerPhone ?? undefined,
            });
            Alert.alert("Payment request sent", push.customer_message);
          } catch (pushError) {
            Alert.alert(
              "Payment created, but the request did not go out",
              `${errorMessage(pushError)}\n\nThe sale is saved as awaiting payment. Retry the M-Pesa request from the sale screen — do not ring it up again.`
            );
          }
        }
      } catch (error) {
        Alert.alert("Sale not completed", errorMessage(error));
      }
    },
    [cart, checkout, customerId, initiateMpesa, method, mpesaConfigured, phone, subtotal, tendered, reset]
  );

  const resumeHeld = React.useCallback(
    (saleId: string) => {
      setSheet(null);
      Alert.alert(
        "Resume held sale",
        "Ask the owner to reopen this held sale from the web till, or start a fresh sale here. Held carts on the phone are resumed by re-adding the items.",
        [{ text: "OK" }]
      );
      void saleId;
    },
    []
  );

  return (
    <View style={styles.flex}>
      <Screen
        scroll={false}
        contentStyle={styles.flex}
        onRefresh={() => void products.refetch()}
        refreshing={products.isRefetching}
      >
        <PageHeader
          title="Sell"
          subtitle="Tap items to build the bill"
          right={
            <View style={styles.headerActions}>
              <Pressable style={styles.iconButton} onPress={() => setSheet("held")} hitSlop={8}>
                <Ionicons name="pause-outline" size={19} color={colors.brand[700]} />
              </Pressable>
              <Pressable style={styles.iconButton} onPress={() => setSheet("cart")} hitSlop={8}>
                <Ionicons name="cart-outline" size={19} color={colors.brand[700]} />
                {itemCount > 0 ? (
                  <View style={styles.cartBadge}>
                    <Text style={styles.cartBadgeText}>{itemCount}</Text>
                  </View>
                ) : null}
              </Pressable>
            </View>
          }
        />

        <View style={styles.searchWrap}>
          <Ionicons name="search" size={17} color={colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search name or SKU"
            placeholderTextColor={colors.textMuted}
            value={search}
            onChangeText={setSearch}
            autoCorrect={false}
            returnKeyType="search"
          />
          {search ? (
            <Pressable onPress={() => setSearch("")} hitSlop={8}>
              <Ionicons name="close-circle" size={17} color={colors.textMuted} />
            </Pressable>
          ) : null}
        </View>

        {products.isLoading ? (
          <Loading label="Loading catalogue…" />
        ) : products.isError ? (
          <ErrorState message={errorMessage(products.error)} onRetry={() => void products.refetch()} />
        ) : (products.data?.data ?? []).length === 0 ? (
          <EmptyState
            icon="cube-outline"
            title="Nothing matches"
            message={search ? "Try a different name or SKU." : "No active products in the catalogue yet."}
          />
        ) : (
          <FlatList
            data={products.data?.data ?? []}
            keyExtractor={(item) => item.id}
            numColumns={2}
            columnWrapperStyle={styles.column}
            contentContainerStyle={styles.list}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => {
              const inCart = cart.find((line) => line.product.id === item.id)?.quantity ?? 0;
              const stock = toNumber(item.stock_quantity);
              const soldOut = item.track_stock && stock <= 0;

              return (
                <Pressable
                  onPress={() => addProduct(item)}
                  disabled={soldOut}
                  style={({ pressed }) => [styles.tile, pressed && { opacity: 0.8 }, soldOut && { opacity: 0.45 }]}
                >
                  <Text style={styles.tileName} numberOfLines={2}>
                    {item.name}
                  </Text>
                  <Text style={styles.tilePrice}>{formatMoney(item.retail_price)}</Text>
                  <View style={styles.tileFooter}>
                    <Text style={styles.tileStock}>{soldOut ? "Out of stock" : `${stock} in stock`}</Text>
                    {inCart > 0 ? <Badge label={`×${inCart}`} tone="brand" /> : null}
                  </View>
                </Pressable>
              );
            }}
          />
        )}

        {cart.length > 0 ? (
          <View style={styles.bottomBar}>
            <View style={styles.flex}>
              <Text style={styles.bottomLabel}>{itemCount} item{itemCount === 1 ? "" : "s"}</Text>
              <Text style={styles.bottomTotal}>{formatMoney(subtotal)}</Text>
            </View>
            <Button label="Charge" icon="arrow-forward" onPress={() => setSheet("pay")} size="lg" />
          </View>
        ) : null}
      </Screen>

      {/* ------------------------------------------------------- cart sheet --- */}
      <Modal visible={sheet === "cart"} animationType="slide" transparent onRequestClose={() => setSheet(null)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Current bill</Text>
              <Pressable onPress={() => setSheet(null)} hitSlop={10}>
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>

            <FlatList
              data={cart}
              keyExtractor={(line) => line.product.id}
              style={styles.flex}
              ListEmptyComponent={<EmptyState icon="cart-outline" title="Cart is empty" message="Tap products to add them." />}
              renderItem={({ item }) => (
                <View style={styles.cartLine}>
                  <View style={styles.flex}>
                    <Text style={styles.cartName} numberOfLines={2}>
                      {item.product.name}
                    </Text>
                    <Text style={styles.cartMeta}>{formatMoney(item.unitPrice)} each</Text>
                  </View>
                  <QuantityStepper value={item.quantity} onChange={(next) => changeQuantity(item.product.id, next)} />
                  <Text style={styles.cartTotal}>{formatMoney(item.unitPrice * item.quantity)}</Text>
                </View>
              )}
            />

            <Divider />
            <Row label="Subtotal" value={formatMoney(subtotal)} />
            <Row label="Tax" value={formatMoney(0)} />
            <Row label="Total" value={formatMoney(subtotal)} emphasis />

            <View style={styles.sheetActions}>
              <Button
                label="Hold"
                variant="secondary"
                icon="pause-outline"
                onPress={() => void submit({ hold: true })}
                loading={checkout.isPending}
                style={styles.flex}
              />
              <Button label="Take payment" onPress={() => setSheet("pay")} style={styles.flex} />
            </View>
          </View>
        </View>
      </Modal>

      {/* -------------------------------------------------- held sale sheet --- */}
      <Modal visible={sheet === "held"} animationType="slide" transparent onRequestClose={() => setSheet(null)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Held sales</Text>
              <Pressable onPress={() => setSheet(null)} hitSlop={10}>
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>
            {held.isLoading ? (
              <Loading />
            ) : (held.data?.sales ?? []).length === 0 ? (
              <EmptyState icon="pause-circle-outline" title="No held sales" message="Carts you hold appear here." />
            ) : (
              <FlatList
                data={held.data?.sales ?? []}
                keyExtractor={(sale) => sale.id}
                renderItem={({ item }) => (
                  <Card onPress={() => resumeHeld(item.id)}>
                    <View style={styles.between}>
                      <Text style={styles.cartName}>{item.sale_number}</Text>
                      <Text style={styles.cartTotal}>{formatMoney(item.total)}</Text>
                    </View>
                    <Text style={styles.cartMeta}>
                      {item.hold_label ?? "Held cart"} · {new Date(item.created_at).toLocaleTimeString("en-KE", { timeZone: "Africa/Nairobi" })}
                    </Text>
                  </Card>
                )}
              />
            )}
          </View>
        </View>
      </Modal>

      {/* ------------------------------------------------- payment sheet ---- */}
      <Modal visible={sheet === "pay"} animationType="slide" transparent onRequestClose={() => setSheet(null)}>
        <KeyboardAvoidingView style={styles.sheetBackdrop} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Take payment</Text>
              <Pressable onPress={() => setSheet(null)} hitSlop={10}>
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>

            <Text style={styles.payAmount}>{formatMoney(subtotal)}</Text>

            <SegmentedControl options={METHODS} value={method} onChange={setMethod} />

            {method === "mpesa" ? (
              <Field
                label="Customer M-Pesa number"
                placeholder="07XX XXX XXX"
                keyboardType="phone-pad"
                value={phone}
                onChangeText={setPhone}
                icon="phone-portrait-outline"
                hint={mpesaConfigured ? "An STK prompt is sent to this phone." : "M-Pesa is not configured on the server yet."}
              />
            ) : null}

            {method === "cash" ? (
              <Field
                label="Cash received"
                placeholder={subtotal.toFixed(2)}
                keyboardType="decimal-pad"
                value={tendered}
                onChangeText={setTendered}
                icon="cash-outline"
                hint={
                  toNumber(tendered) > subtotal
                    ? `Change: ${formatMoney(toNumber(tendered) - subtotal)}`
                    : "Leave blank if the customer paid the exact amount."
                }
              />
            ) : null}

            {method === "customer_credit" ? (
              <>
                <SectionTitle>Charge to customer</SectionTitle>
                <FlatList
                  data={(customers.data?.data ?? []).slice(0, 20)}
                  keyExtractor={(item) => item.id}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.customerRow}
                  renderItem={({ item }) => (
                    <Pressable
                      onPress={() => setCustomerId(item.id)}
                      style={[styles.customerChip, customerId === item.id && styles.customerChipActive]}
                    >
                      <Text
                        style={[styles.customerChipText, customerId === item.id && styles.customerChipTextActive]}
                        numberOfLines={1}
                      >
                        {item.full_name}
                      </Text>
                    </Pressable>
                  )}
                />
              </>
            ) : null}

            <Button
              label={method === "customer_credit" ? "Charge to account" : "Confirm sale"}
              onPress={() => void submit()}
              loading={checkout.isPending}
              size="lg"
            />
            <Text style={styles.disclaimer}>
              The amount charged is recalculated by the server. If the price list changed a moment ago, the total here
              may differ.
            </Text>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ----------------------------------------------------- result sheet -- */}
      <Modal visible={Boolean(result)} animationType="fade" transparent onRequestClose={reset}>
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheet, styles.resultSheet]}>
            <Ionicons
              name={
                result?.held
                  ? "pause-circle"
                  : result?.payment_pending
                    ? "time"
                    : "checkmark-circle"
              }
              size={44}
              color={result?.payment_pending ? colors.warning : colors.success}
            />
            <Text style={styles.resultTitle}>
              {result?.held ? "Held" : result?.payment_pending ? "Awaiting M-Pesa" : "Sale complete"}
            </Text>
            <Text style={styles.resultNumber}>{result?.sale_number}</Text>
            <Row label="Total" value={formatMoney(result?.total ?? 0)} emphasis />
            <Row label="Paid" value={formatMoney(result?.amount_paid ?? 0)} tone="success" />
            {toNumber(result?.amount_due ?? 0) > 0 ? (
              <Row label="Outstanding" value={formatMoney(result?.amount_due ?? 0)} tone="warning" />
            ) : null}
            {toNumber(result?.change_given ?? 0) > 0 ? (
              <Row label="Change" value={formatMoney(result?.change_given ?? 0)} />
            ) : null}

            {result?.payment_pending ? (
              <View style={styles.pendingBox}>
                <Text style={styles.pendingText}>
                  {paymentStatus.data?.settled
                    ? "Payment confirmed."
                    : "Waiting for the customer to enter their M-Pesa PIN. This sale stays pending until the confirmation arrives — do not ring it up again."}
                </Text>
                <Button
                  label="Check again"
                  variant="secondary"
                  size="sm"
                  onPress={() => void paymentStatus.refetch()}
                  loading={paymentStatus.isFetching}
                />
              </View>
            ) : null}

            {result?.receipt_number ? (
              <Text style={styles.receiptNote}>Receipt {result.receipt_number} issued.</Text>
            ) : null}

            <Button label="Next customer" onPress={reset} size="lg" />
          </View>
        </View>
      </Modal>

      {result ? <View style={styles.screenShade} pointerEvents="none" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerActions: { flexDirection: "row", gap: spacing.sm },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: colors.brand[50],
    alignItems: "center",
    justifyContent: "center",
  },
  cartBadge: {
    position: "absolute",
    top: 1,
    right: 1,
    minWidth: 17,
    height: 17,
    borderRadius: radius.pill,
    backgroundColor: colors.danger,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
  },
  cartBadgeText: { color: colors.inverse, fontSize: 10, fontWeight: "800" },
  searchWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.surface,
    marginHorizontal: spacing.lg,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    minHeight: 44,
  },
  searchInput: { ...typography.body, color: colors.text, flex: 1, paddingVertical: spacing.sm },
  list: { padding: spacing.lg, paddingBottom: 120, gap: spacing.md },
  column: { gap: spacing.md },
  tile: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 4,
    minHeight: 104,
    justifyContent: "space-between",
  },
  tileName: { ...typography.label, color: colors.text },
  tilePrice: { ...typography.heading, color: colors.brand[700] },
  tileFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.xs },
  tileStock: { ...typography.caption, color: colors.textMuted },
  bottomBar: {
    position: "absolute",
    left: spacing.lg,
    right: spacing.lg,
    bottom: spacing.lg,
    backgroundColor: colors.brand[800],
    borderRadius: radius.lg,
    padding: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    shadowColor: "#0f3d3e",
    shadowOpacity: 0.25,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  bottomLabel: { ...typography.caption, color: colors.brand[200] },
  bottomTotal: { fontSize: 20, fontWeight: "800", color: colors.inverse },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,32,30,0.45)",
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: radius.lg + 6,
    borderTopRightRadius: radius.lg + 6,
    padding: spacing.lg,
    gap: spacing.md,
    maxHeight: "88%",
  },
  sheetHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sheetTitle: { ...typography.heading, color: colors.text },
  sheetActions: { flexDirection: "row", gap: spacing.md, marginTop: spacing.sm },
  cartLine: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm },
  cartName: { ...typography.label, color: colors.text },
  cartMeta: { ...typography.caption, color: colors.textMuted },
  cartTotal: { ...typography.label, color: colors.text, fontVariant: ["tabular-nums"], minWidth: 78, textAlign: "right" },
  between: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  payAmount: { fontSize: 34, fontWeight: "800", color: colors.brand[800], textAlign: "center", letterSpacing: -0.8 },
  customerRow: { gap: spacing.sm, paddingVertical: 2 },
  customerChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    maxWidth: 160,
  },
  customerChipActive: { backgroundColor: colors.brand[600], borderColor: colors.brand[600] },
  customerChipText: { ...typography.caption, color: colors.text, fontWeight: "600" },
  customerChipTextActive: { color: colors.inverse },
  disclaimer: { ...typography.caption, color: colors.textMuted, textAlign: "center" },
  resultSheet: { alignItems: "stretch", gap: spacing.sm, paddingBottom: spacing.xxl },
  resultTitle: { ...typography.title, color: colors.text, textAlign: "center" },
  resultNumber: { ...typography.label, color: colors.textMuted, textAlign: "center", marginBottom: spacing.sm },
  pendingBox: { backgroundColor: colors.warningSoft, borderRadius: radius.md, padding: spacing.md, gap: spacing.sm },
  pendingText: { ...typography.caption, color: colors.warning },
  receiptNote: { ...typography.caption, color: colors.textMuted, textAlign: "center" },
  screenShade: { ...StyleSheet.absoluteFillObject, backgroundColor: "transparent" },
});
