/**
 * Owner/manager approvals on the go: pending expenses, and a snapshot of pending
 * M-Pesa that needs a human decision rather than another automated retry.
 */
import * as React from "react";
import { Alert, FlatList, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { formatDate, formatMoney } from "@/lib/utils";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useDashboard, useExpenses, useReviewExpense, nairobiDayRange } from "@/hooks/use-data";
import { Badge, Card, EmptyState, ErrorState, Loading, PageHeader, Screen, SectionTitle } from "@/components/ui";
import { Button, Tabs } from "@/components/controls";
import { colors, radius, spacing, typography } from "@/theme/tokens";

export default function ApprovalsScreen() {
  const { can } = useAuth();
  const [tab, setTab] = React.useState<"pending" | "approved" | "rejected">("pending");

  const expenses = useExpenses({ status: tab, page_size: 50 });
  const review = useReviewExpense();
  const dashboard = useDashboard(nairobiDayRange(30));

  const act = React.useCallback(
    (expenseId: string, decision: "approved" | "rejected") => {
      Alert.alert(
        decision === "approved" ? "Approve this expense?" : "Reject this expense?",
        decision === "approved"
          ? "It will be posted to the books and the owner notified."
          : "The person who submitted it will see that it was rejected.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: decision === "approved" ? "Approve" : "Reject",
            style: decision === "approved" ? "default" : "destructive",
            onPress: () => {
              void review
                .mutateAsync({ expense_id: expenseId, status: decision })
                .catch((error) => Alert.alert("Could not save", errorMessage(error)));
            },
          },
        ]
      );
    },
    [review]
  );

  if (!can("expenses.approve")) {
    return (
      <Screen>
        <PageHeader title="Approvals" back />
        <EmptyState
          icon="lock-closed-outline"
          title="Not available for your role"
          message="Only the owner, administrators and managers can approve spending."
        />
      </Screen>
    );
  }

  return (
    <Screen scroll={false} contentStyle={styles.flex}>
      <PageHeader title="Approvals" subtitle="Spending and payments that need a decision" back />

      <View style={styles.tabsWrap}>
        <Tabs
          tabs={[
            { value: "pending", label: "Pending" },
            { value: "approved", label: "Approved" },
            { value: "rejected", label: "Rejected" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </View>

      {expenses.isLoading ? (
        <Loading />
      ) : expenses.isError ? (
        <ErrorState message={errorMessage(expenses.error)} onRetry={() => void expenses.refetch()} />
      ) : (
        <FlatList
          data={expenses.data?.data ?? []}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshing={expenses.isRefetching}
          onRefresh={() => void expenses.refetch()}
          ListHeaderComponent={
            (dashboard.data?.mpesa_pending_count ?? 0) > 0 ? (
              <Card style={styles.pendingCard}>
                <View style={styles.between}>
                  <View style={styles.row}>
                    <Ionicons name="phone-portrait-outline" size={18} color={colors.warning} />
                    <Text style={styles.pendingTitle}>Unconfirmed M-Pesa</Text>
                  </View>
                  <Text style={styles.pendingAmount}>{formatMoney(dashboard.data?.mpesa_pending ?? 0)}</Text>
                </View>
                <Text style={styles.meta}>
                  {dashboard.data?.mpesa_pending_count} payment
                  {(dashboard.data?.mpesa_pending_count ?? 0) === 1 ? "" : "s"} awaiting Daraja confirmation in the last
                  30 days. These are not revenue until confirmed — reconcile them from the web payments screen.
                </Text>
              </Card>
            ) : null
          }
          ListEmptyComponent={
            <EmptyState
              icon="checkmark-done-outline"
              title={tab === "pending" ? "Nothing waiting" : `No ${tab} expenses`}
              message={tab === "pending" ? "Every expense has been reviewed." : undefined}
            />
          }
          renderItem={({ item }) => (
            <Card style={styles.card}>
              <View style={styles.between}>
                <View style={styles.flex}>
                  <Text style={styles.title} numberOfLines={2}>
                    {item.description}
                  </Text>
                  <Text style={styles.meta}>
                    {item.category?.name ?? "Uncategorised"} · {formatDate(item.expense_date)}
                  </Text>
                </View>
                <Text style={styles.amount}>{formatMoney(item.amount)}</Text>
              </View>

              <View style={styles.between}>
                <Text style={styles.meta}>
                  {item.recorder?.full_name ? `By ${item.recorder.full_name}` : "Submitted"}
                </Text>
                <Badge
                  label={item.status}
                  tone={item.status === "approved" ? "success" : item.status === "rejected" ? "danger" : "warning"}
                />
              </View>

              {tab === "pending" ? (
                <View style={styles.actions}>
                  <Button label="Approve" size="sm" onPress={() => act(item.id, "approved")} style={styles.flex} />
                  <Button
                    label="Reject"
                    size="sm"
                    variant="secondary"
                    onPress={() => act(item.id, "rejected")}
                    style={styles.flex}
                  />
                </View>
              ) : null}
            </Card>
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
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  title: { ...typography.label, color: colors.text },
  meta: { ...typography.caption, color: colors.textMuted },
  amount: { ...typography.heading, color: colors.text, fontVariant: ["tabular-nums"] },
  actions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.sm },
  pendingCard: { backgroundColor: colors.warningSoft, borderColor: "#f3d9a9", marginBottom: spacing.md, gap: spacing.xs },
  pendingTitle: { ...typography.label, color: colors.warning },
  pendingAmount: { ...typography.heading, color: colors.warning },
});
