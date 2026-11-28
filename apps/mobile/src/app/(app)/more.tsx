/**
 * The "More" hub: everything that does not deserve a tab.
 *
 * Items are filtered by the permissions the server issued, so an employee sees a
 * short list and the owner sees the full set.
 */
import * as React from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { Permission } from "@sensei/shared";
import { ROLE_LABELS } from "@sensei/shared";
import { formatMoney } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { useDashboard, nairobiDayRange } from "@/hooks/use-data";
import { Badge, Card, PageHeader, Screen, SectionTitle } from "@/components/ui";
import { Button, Row } from "@/components/controls";
import { config } from "@/lib/config";
import { colors, radius, spacing, typography } from "@/theme/tokens";

interface HubItem {
  label: string;
  description: string;
  icon: keyof typeof Ionicons.glyphMap;
  href: string;
  permission?: Permission;
  badge?: number;
}

export default function MoreScreen() {
  const router = useRouter();
  const { user, can, signOut, registerForPush, permissions } = useAuth();
  const dashboard = useDashboard(nairobiDayRange(1));

  const items: HubItem[] = [
    {
      label: "Customers",
      description: "Credit balances and history",
      icon: "people-outline",
      href: "/customers",
      permission: "customers.read",
    },
    {
      label: "Sales",
      description: "Recent bills and receipts",
      icon: "receipt-outline",
      href: "/sales",
      permission: "sales.read",
    },
    {
      label: "Approvals",
      description: "Expenses waiting for you",
      icon: "checkmark-done-outline",
      href: "/approvals",
      permission: "expenses.approve",
    },
    {
      label: "Alerts",
      description: "Business notifications",
      icon: "notifications-outline",
      href: "/notifications",
    },
    {
      label: "Account",
      description: "Profile, password, devices",
      icon: "person-circle-outline",
      href: "/account",
    },
  ];

  const visible = items.filter((item) => !item.permission || can(item.permission));

  return (
    <Screen>
      <PageHeader title="More" subtitle="Everything else, in one place" />

      <Card style={styles.profileCard}>
        <View style={styles.row}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>
              {(user?.full_name ?? "S")
                .split(" ")
                .slice(0, 2)
                .map((part) => part[0]?.toUpperCase())
                .join("")}
            </Text>
          </View>
          <View style={styles.flex}>
            <Text style={styles.name}>{user?.full_name ?? "Staff"}</Text>
            <Text style={styles.meta}>
              {user ? ROLE_LABELS[user.role] : ""}
              {user?.email ? ` · ${user.email}` : ""}
            </Text>
          </View>
          <Badge label={permissions.length ? `${permissions.length} rights` : "Limited"} tone="brand" />
        </View>

        <Row label="Today's sales" value={formatMoney(dashboard.data?.today_sales ?? 0)} />
        <Row label="Sales count" value={String(dashboard.data?.sales_count ?? 0)} />
        {dashboard.data?.mpesa_pending_count ? (
          <Row
            label="Unconfirmed M-Pesa"
            value={`${dashboard.data.mpesa_pending_count} · ${formatMoney(dashboard.data.mpesa_pending)}`}
            tone="warning"
          />
        ) : null}
      </Card>

      <SectionTitle>Shortcuts</SectionTitle>
      <Card style={styles.list}>
        {visible.map((item) => (
          <Pressable
            key={item.href}
            onPress={() => router.push(item.href as never)}
            style={({ pressed }) => [styles.item, pressed && { backgroundColor: colors.surfaceMuted }]}
            android_ripple={{ color: colors.brand[50] }}
          >
            <View style={styles.itemIcon}>
              <Ionicons name={item.icon} size={18} color={colors.brand[700]} />
            </View>
            <View style={styles.flex}>
              <Text style={styles.itemLabel}>{item.label}</Text>
              <Text style={styles.meta}>{item.description}</Text>
            </View>
            <Ionicons name="chevron-forward" size={17} color={colors.textMuted} />
          </Pressable>
        ))}
      </Card>

      <SectionTitle>Device</SectionTitle>
      <Card style={styles.list}>
        <Row label="Server" value={config.apiUrl.replace(/^https?:\/\//, "")} />
        <Row label="Business" value={config.businessName} />
        <Row label="Currency" value={config.currency} />
        <Row label="Time zone" value={config.timezone} />
        <Button
          label="Enable push alerts"
          variant="secondary"
          size="sm"
          onPress={() =>
            void registerForPush()
              .then((token) =>
                Alert.alert(
                  token ? "Push alerts enabled" : "Notifications are off",
                  token
                    ? "This phone will now receive business alerts even when the app is closed."
                    : "Allow notifications for Sensei Digital in Android settings, then try again."
                )
              )
              .catch((error) => Alert.alert("Could not register", error instanceof Error ? error.message : "Try again."))
          }
        />
      </Card>

      <Button
        label="Sign out"
        variant="secondary"
        icon="log-out-outline"
        onPress={() =>
          Alert.alert("Sign out?", "You will need your email and password to sign back in.", [
            { text: "Stay signed in", style: "cancel" },
            { text: "Sign out", style: "destructive", onPress: () => void signOut() },
          ])
        }
      />

      <Text style={styles.footer}>Sensei Digital Cyber Cafe · Android 1.0.0</Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  profileCard: { gap: spacing.sm },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: radius.pill,
    backgroundColor: colors.brand[600],
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: colors.inverse, fontWeight: "800", fontSize: 16 },
  name: { ...typography.heading, color: colors.text },
  meta: { ...typography.caption, color: colors.textMuted },
  list: { paddingVertical: spacing.xs, paddingHorizontal: 0, gap: 0 },
  item: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  itemIcon: {
    width: 34,
    height: 34,
    borderRadius: radius.sm,
    backgroundColor: colors.brand[50],
    alignItems: "center",
    justifyContent: "center",
  },
  itemLabel: { ...typography.label, color: colors.text },
  footer: { ...typography.caption, color: colors.textMuted, textAlign: "center", marginTop: spacing.lg },
});
