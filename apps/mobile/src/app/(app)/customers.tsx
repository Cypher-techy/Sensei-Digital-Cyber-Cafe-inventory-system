/**
 * Customers: look someone up while they stand at the counter, and add a new one
 * in a few taps so a credit sale is never blocked.
 */
import * as React from "react";
import { Alert, FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { formatMoney, toNumber } from "@/lib/utils";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCreateCustomer, useCustomers } from "@/hooks/use-data";
import { Badge, Card, EmptyState, ErrorState, Loading, PageHeader, Screen } from "@/components/ui";
import { Button, Field } from "@/components/controls";
import { colors, radius, spacing, typography } from "@/theme/tokens";

export default function CustomersScreen() {
  const { can } = useAuth();
  const [search, setSearch] = React.useState("");
  const [adding, setAdding] = React.useState(false);
  const [name, setName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [email, setEmail] = React.useState("");

  const customers = useCustomers(search);
  const createCustomer = useCreateCustomer();

  const save = React.useCallback(async () => {
    if (name.trim().length < 2) {
      Alert.alert("Enter a name", "The customer's name is required.");
      return;
    }

    try {
      await createCustomer.mutateAsync({
        full_name: name.trim(),
        phone: phone.trim() || undefined,
        email: email.trim() || null,
      });
      setAdding(false);
      setName("");
      setPhone("");
      setEmail("");
    } catch (error) {
      Alert.alert("Could not save the customer", errorMessage(error));
    }
  }, [createCustomer, email, name, phone]);

  return (
    <Screen scroll={false} contentStyle={styles.flex}>
      <PageHeader
        title="Customers"
        subtitle="Balances and history"
        back
        right={
          can("customers.write") ? (
            <Pressable style={styles.addButton} onPress={() => setAdding(true)} hitSlop={8}>
              <Ionicons name="person-add-outline" size={19} color={colors.brand[700]} />
            </Pressable>
          ) : null
        }
      />

      <View style={styles.searchWrap}>
        <Ionicons name="search" size={17} color={colors.textMuted} />
        <TextInput
          style={styles.searchInput}
          placeholder="Name or phone number"
          placeholderTextColor={colors.textMuted}
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
        />
        {search ? (
          <Pressable onPress={() => setSearch("")} hitSlop={8}>
            <Ionicons name="close-circle" size={17} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {customers.isLoading ? (
        <Loading />
      ) : customers.isError ? (
        <ErrorState message={errorMessage(customers.error)} onRetry={() => void customers.refetch()} />
      ) : (customers.data?.data ?? []).length === 0 ? (
        <EmptyState
          icon="people-outline"
          title="No customers found"
          message={search ? "Try a different spelling or the phone number." : "Add your first customer to start tracking credit."}
          action={can("customers.write") ? <Button label="Add customer" size="sm" onPress={() => setAdding(true)} /> : undefined}
        />
      ) : (
        <FlatList
          data={customers.data?.data ?? []}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshing={customers.isRefetching}
          onRefresh={() => void customers.refetch()}
          renderItem={({ item }) => {
            const balance = toNumber(item.outstanding_balance);
            return (
              <Card style={styles.card}>
                <View style={styles.between}>
                  <View style={styles.flex}>
                    <Text style={styles.name}>{item.full_name}</Text>
                    <Text style={styles.meta}>
                      {item.customer_code}
                      {item.phone ? ` · ${item.phone}` : ""}
                    </Text>
                  </View>
                  <Badge
                    label={balance > 0 ? formatMoney(balance) : "Clear"}
                    tone={balance > 0 ? "warning" : "success"}
                  />
                </View>
                <View style={styles.between}>
                  <Text style={styles.meta}>
                    {item.is_walk_in ? "Walk-in" : item.credit_enabled ? `Credit limit ${formatMoney(item.credit_limit)}` : "Cash only"}
                  </Text>
                  <Text style={styles.meta}>
                    {item.loyalty_points && Number(item.loyalty_points) > 0 ? `${item.loyalty_points} points` : "No points yet"}
                  </Text>
                </View>
              </Card>
            );
          }}
        />
      )}

      <Modal visible={adding} animationType="slide" transparent onRequestClose={() => setAdding(false)}>
        <View style={styles.sheetBackdrop}>
          <View style={styles.sheet}>
            <View style={styles.between}>
              <Text style={styles.sheetTitle}>New customer</Text>
              <Pressable onPress={() => setAdding(false)} hitSlop={10}>
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>

            <Field label="Full name" value={name} onChangeText={setName} icon="person-outline" autoFocus />
            <Field
              label="Phone"
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
              icon="call-outline"
              hint="Used for M-Pesa and receipt lookup."
            />
            <Field
              label="Email (optional)"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              icon="mail-outline"
            />

            <Button label="Save customer" onPress={() => void save()} loading={createCustomer.isPending} />
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  addButton: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: colors.brand[50],
    alignItems: "center",
    justifyContent: "center",
  },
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
  list: { padding: spacing.lg, gap: spacing.md },
  card: { gap: spacing.xs },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  name: { ...typography.label, color: colors.text },
  meta: { ...typography.caption, color: colors.textMuted },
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
