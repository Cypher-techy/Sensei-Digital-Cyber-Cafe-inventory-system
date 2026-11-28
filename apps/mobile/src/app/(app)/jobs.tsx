/**
 * Cyber service jobs: printing, typing, scanning, laminating, binding, browsing.
 *
 * An employee sees only their own queue (RLS enforces it; the tab filter just
 * makes it obvious). Status changes go through the server so the job history and
 * the customer-facing timeline stay truthful.
 */
import * as React from "react";
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { JobStatus, ServiceJob } from "@sensei/shared";
import { formatDateTime, formatMoney } from "@/lib/utils";
import { errorMessage } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useJobs, useJobStatus } from "@/hooks/use-data";
import { Badge, Card, EmptyState, ErrorState, Loading, PageHeader, Screen } from "@/components/ui";
import { Button, Tabs } from "@/components/controls";
import { colors, radius, spacing, typography } from "@/theme/tokens";

const TABS = [
  { value: "active", label: "Active" },
  { value: "received", label: "New" },
  { value: "completed", label: "Done" },
  { value: "all", label: "All" },
] as const;

type TabValue = (typeof TABS)[number]["value"];

const STATUS_TONE: Record<string, "neutral" | "success" | "warning" | "danger" | "info" | "brand"> = {
  received: "warning",
  in_progress: "info",
  waiting: "brand",
  completed: "success",
  cancelled: "danger",
};

const NEXT_STATUS: Partial<Record<JobStatus, { next: JobStatus; label: string }>> = {
  received: { next: "in_progress", label: "Start work" },
  in_progress: { next: "completed", label: "Handed over" },
  waiting: { next: "in_progress", label: "Resume" },
};

export default function JobsScreen() {
  const { user, can } = useAuth();
  const [tab, setTab] = React.useState<TabValue>("active");

  const filter = React.useMemo(
    () => ({
      // "Active" is the server-side default: everything not completed/cancelled,
      // filtered to this employee's own queue unless they can see the whole board.
      status: tab === "active" ? "active" : tab,
      assigned_to: can("jobs.read") ? undefined : user?.id,
      page_size: 50,
    }),
    [tab, can, user?.id]
  );

  const jobs = useJobs(filter);
  const updateStatus = useJobStatus();

  const advance = React.useCallback(
    (job: ServiceJob) => {
      const step = NEXT_STATUS[job.status];
      if (!step) return;

      Alert.alert(step.label, `Update ${job.job_number} to "${step.next.replace(/_/g, " ")}"?`, [
        { text: "Cancel", style: "cancel" },
        {
          text: step.label,
          onPress: () => {
            void updateStatus
              .mutateAsync({ job_id: job.id, status: step.next })
              .catch((error) => Alert.alert("Could not update the job", errorMessage(error)));
          },
        },
      ]);
    },
    [updateStatus]
  );

  return (
    <Screen scroll={false} contentStyle={styles.flex}>
      <PageHeader title="Service jobs" subtitle="Printing, typing, internet and repairs" back={false} />

      <View style={styles.tabsWrap}>
        <Tabs tabs={[...TABS]} value={tab} onChange={setTab} />
      </View>

      {jobs.isLoading ? (
        <Loading />
      ) : jobs.isError ? (
        <ErrorState message={errorMessage(jobs.error)} onRetry={() => void jobs.refetch()} />
      ) : (jobs.data?.data ?? []).length === 0 ? (
        <EmptyState
          icon="print-outline"
          title="No jobs here"
          message={tab === "active" ? "Nothing in the queue right now." : "No jobs match this filter."}
        />
      ) : (
        <FlatList
          data={jobs.data?.data ?? []}
          keyExtractor={(job) => job.id}
          contentContainerStyle={styles.list}
          refreshing={jobs.isRefetching}
          onRefresh={() => void jobs.refetch()}
          renderItem={({ item }) => {
            const step = NEXT_STATUS[item.status];
            return (
              <Card style={styles.card}>
                <View style={styles.between}>
                  <View style={styles.flex}>
                    <Text style={styles.jobNumber}>{item.job_number}</Text>
                    <Text style={styles.jobService} numberOfLines={2}>
                      {item.service_name}
                      {Number(item.quantity) > 1 ? ` × ${item.quantity}` : ""}
                    </Text>
                  </View>
                  <Badge label={item.status.replace(/_/g, " ")} tone={STATUS_TONE[item.status] ?? "neutral"} />
                </View>

                <Text style={styles.meta}>
                  {item.customer_name ?? "Walk-in"} · {formatDateTime(item.created_at)} · {item.paper_size}
                  {item.colour_mode === "colour" ? " · colour" : ""}
                </Text>

                <View style={styles.between}>
                  <Text style={styles.amount}>{formatMoney(item.final_total ?? item.quoted_total)}</Text>
                  <Text style={styles.meta}>
                    {item.assigned_profile?.full_name
                      ? `Assigned: ${item.assigned_profile.full_name}`
                      : "Unassigned"}
                  </Text>
                </View>

                {item.description ? <Text style={styles.notes}>{item.description}</Text> : null}

                {step && (can("jobs.write") || item.assigned_to === user?.id) ? (
                  <Button label={step.label} size="sm" onPress={() => advance(item)} variant="secondary" />
                ) : null}
              </Card>
            );
          }}
        />
      )}

      {can("jobs.write") ? (
        <Pressable
          style={styles.fab}
          onPress={() =>
            Alert.alert(
              "Create a job on the web",
              "New service jobs are created at the counter so the full price list and paper options are available. Open the web app on the till, or ask a manager."
            )
          }
        >
          <Ionicons name="add" size={26} color={colors.inverse} />
        </Pressable>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  tabsWrap: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  list: { padding: spacing.lg, paddingBottom: 110, gap: spacing.md },
  card: { gap: spacing.xs },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  jobNumber: { ...typography.label, color: colors.brand[700] },
  jobService: { ...typography.body, color: colors.text, fontWeight: "600" },
  meta: { ...typography.caption, color: colors.textMuted },
  amount: { ...typography.heading, color: colors.text },
  notes: {
    ...typography.caption,
    color: colors.textMuted,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  fab: {
    position: "absolute",
    right: spacing.lg,
    bottom: spacing.xl,
    width: 56,
    height: 56,
    borderRadius: radius.pill,
    backgroundColor: colors.brand[600],
    alignItems: "center",
    justifyContent: "center",
    elevation: 6,
    shadowColor: "#0f3d3e",
    shadowOpacity: 0.3,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
  },
});
