/**
 * Alert inbox.
 *
 * Notifications are produced server-side by the outbox worker, so everything shown
 * here is real business activity — a cancelled sale, a stock-out, a paid M-Pesa, an
 * expense waiting for approval. Tapping one deep-links to the record it describes.
 */
import * as React from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { NOTIFICATION_CATEGORY_LABELS, type AppNotification } from "@sensei/shared";
import { formatDateTime } from "@/lib/utils";
import { errorMessage } from "@/lib/api";
import { useMarkNotificationsRead, useNotifications } from "@/hooks/use-data";
import { Badge, Card, EmptyState, ErrorState, Loading, PageHeader, Screen } from "@/components/ui";
import { Button, Tabs } from "@/components/controls";
import { colors, radius, spacing, typography } from "@/theme/tokens";

const SEVERITY_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  info: "information-circle-outline",
  success: "checkmark-circle-outline",
  warning: "warning-outline",
  critical: "alert-circle-outline",
};

const SEVERITY_COLOR: Record<string, string> = {
  info: colors.info,
  success: colors.success,
  warning: colors.warning,
  critical: colors.danger,
};

export default function NotificationsScreen() {
  const router = useRouter();
  const [tab, setTab] = React.useState<"all" | "unread">("all");
  const inbox = useNotifications(tab === "unread");
  const markRead = useMarkNotificationsRead();

  const rows = inbox.data?.data ?? [];
  const unread = inbox.data?.unread_count ?? 0;

  const openNotification = React.useCallback(
    (notification: AppNotification) => {
      if (!notification.is_read) {
        void markRead.mutateAsync({ notification_ids: [notification.id] }).catch(() => undefined);
      }

      const data = (notification.data ?? {}) as { sale_id?: string; job_id?: string; expense_id?: string };
      if (data.sale_id) router.push({ pathname: "/sales/[id]", params: { id: data.sale_id } });
      else if (data.job_id) router.push("/jobs");
      else if (data.expense_id) router.push("/approvals");
    },
    [markRead, router]
  );

  return (
    <Screen scroll={false} contentStyle={styles.flex}>
      <PageHeader
        title="Alerts"
        subtitle={unread > 0 ? `${unread} unread` : "All caught up"}
        back
        right={
          unread > 0 ? (
            <Button
              label="Mark all read"
              size="sm"
              variant="ghost"
              onPress={() => void markRead.mutateAsync({ mark_all: true }).catch(() => undefined)}
              loading={markRead.isPending}
            />
          ) : null
        }
      />

      <View style={styles.tabsWrap}>
        <Tabs
          tabs={[
            { value: "all", label: "All" },
            { value: "unread", label: "Unread", count: unread || undefined },
          ]}
          value={tab}
          onChange={setTab}
        />
      </View>

      {inbox.isLoading ? (
        <Loading />
      ) : inbox.isError ? (
        <ErrorState message={errorMessage(inbox.error)} onRetry={() => void inbox.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon="notifications-off-outline"
          title={tab === "unread" ? "Nothing unread" : "No alerts yet"}
          message="Sales, stock-outs, payments and approvals show up here as they happen."
        />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshing={inbox.isRefetching}
          onRefresh={() => void inbox.refetch()}
          renderItem={({ item }) => {
            const isUnread = !item.is_read;
            const severity = item.severity ?? "info";
            return (
              <Card onPress={() => openNotification(item)} style={StyleSheet.flatten([styles.card, isUnread && styles.cardUnread])}>
                <View style={styles.row}>
                  <View style={[styles.iconWrap, { backgroundColor: `${SEVERITY_COLOR[severity]}18` }]}>
                    <Ionicons
                      name={SEVERITY_ICON[severity] ?? "information-circle-outline"}
                      size={18}
                      color={SEVERITY_COLOR[severity]}
                    />
                  </View>
                  <View style={styles.flex}>
                    <View style={styles.between}>
                      <Text style={[styles.title, isUnread && styles.titleUnread]} numberOfLines={2}>
                        {item.title}
                      </Text>
                      {isUnread ? <View style={styles.dot} /> : null}
                    </View>
                    <Text style={styles.body} numberOfLines={3}>
                      {item.body}
                    </Text>
                    <View style={styles.footer}>
                      <Badge
                        label={NOTIFICATION_CATEGORY_LABELS[item.category] ?? item.category.replace(/_/g, " ")}
                        tone="neutral"
                      />
                      <Text style={styles.time}>{formatDateTime(item.created_at)}</Text>
                    </View>
                  </View>
                </View>
              </Card>
            );
          }}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  tabsWrap: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  list: { padding: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.sm },
  card: { paddingVertical: spacing.md },
  cardUnread: { borderColor: colors.brand[200], backgroundColor: colors.brand[50] },
  row: { flexDirection: "row", gap: spacing.md, alignItems: "flex-start" },
  iconWrap: { width: 34, height: 34, borderRadius: radius.sm, alignItems: "center", justifyContent: "center" },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  title: { ...typography.body, color: colors.text, flex: 1, fontWeight: "500" },
  titleUnread: { fontWeight: "700" },
  body: { ...typography.caption, color: colors.textMuted, marginTop: 2, lineHeight: 17 },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: spacing.sm, gap: spacing.sm },
  time: { ...typography.caption, color: colors.textMuted },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.brand[600] },
});
