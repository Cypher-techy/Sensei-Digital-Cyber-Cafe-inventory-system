/**
 * Account: profile, notification preferences and sign out.
 *
 * Password changes deliberately route to the web app: a Supabase password change
 * needs a re-authentication flow that belongs on a full keyboard, and this keeps the
 * phone from becoming a weak link in account security.
 */
import * as React from "react";
import { Alert, Linking, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { NOTIFICATION_CATEGORY_LABELS, ROLE_LABELS, type NotificationPreference } from "@sensei/shared";
import { useAuth } from "@/lib/auth";
import { useNotificationPreferences, useUpdateNotificationPreference } from "@/hooks/use-data";
import { Badge, Card, Loading, PageHeader, Screen, SectionTitle } from "@/components/ui";
import { Button, Row } from "@/components/controls";
import { config } from "@/lib/config";
import { colors, radius, spacing, typography } from "@/theme/tokens";

export default function AccountScreen() {
  const { user, signOut, refreshProfile, permissions } = useAuth();
  const preferences = useNotificationPreferences();
  const updatePreference = useUpdateNotificationPreference();

  const [saving, setSaving] = React.useState(false);

  const saveName = React.useCallback(() => {
    Alert.alert(
      "Edit your profile on the web",
      "Name and phone changes are made in the web app so they are audited alongside your other staff records.",
      [
        { text: "OK", style: "cancel" },
        {
          text: "Open web app",
          onPress: () => void Linking.openURL(config.apiUrl).catch(() => undefined),
        },
      ]
    );
  }, []);

  const togglePush = React.useCallback(
    (preference: NotificationPreference) => {
      void updatePreference
        .mutateAsync({
          category: preference.category,
          push_enabled: !preference.push_enabled,
        })
        .catch((error) => Alert.alert("Could not save", error instanceof Error ? error.message : "Try again."));
    },
    [updatePreference]
  );

  return (
    <Screen>
      <PageHeader title="Account" subtitle="Your profile and this phone" back />

      <Card>
        <Row label="Name" value={user?.full_name ?? "—"} />
        <Row label="Role" value={user ? ROLE_LABELS[user.role] : "—"} />
        <Row label="Email" value={user?.email ?? "—"} />
        <Row label="Phone" value={user?.phone ?? "Not set"} />
        <Row label="Status" value={user?.status ?? "—"} />
        <Row label="Permissions" value={`${permissions.length} granted`} />
        <Button label="Update profile details" variant="secondary" size="sm" onPress={saveName} />
      </Card>

      <SectionTitle>Security</SectionTitle>
      <Card>
        <View style={styles.row}>
          <Ionicons name="lock-closed-outline" size={18} color={colors.brand[700]} />
          <Text style={styles.body}>
            Change your password in the web app. Sessions on this phone keep working until you sign out or the owner
            suspends the account.
          </Text>
        </View>
        {user?.must_change_password ? (
          <Badge label="Owner asked you to change your password" tone="warning" />
        ) : (
          <Badge label="Password is up to date" tone="success" />
        )}
        <Button
          label="Refresh account details"
          variant="ghost"
          size="sm"
          onPress={() => {
            setSaving(true);
            void refreshProfile().finally(() => setSaving(false));
          }}
          loading={saving}
        />
      </Card>

      <SectionTitle>Notification preferences</SectionTitle>
      {preferences.isLoading ? (
        <Loading />
      ) : (
        <Card style={styles.list}>
          {(preferences.data?.preferences ?? []).map((preference) => (
            <View key={`${preference.category}`} style={styles.preferenceRow}>
              <View style={styles.flex}>
                <Text style={styles.preferenceTitle}>
                  {NOTIFICATION_CATEGORY_LABELS[preference.category] ?? preference.category.replace(/_/g, " ")}
                </Text>
                <Text style={styles.meta}>
                  {preference.in_app_enabled ? "In app" : "Hidden"}
                  {preference.push_enabled ? " · push on" : " · push off"}
                </Text>
              </View>
              <Button
                label={preference.push_enabled ? "Turn off" : "Turn on"}
                size="sm"
                variant={preference.push_enabled ? "secondary" : "primary"}
                onPress={() => togglePush(preference)}
              />
            </View>
          ))}
        </Card>
      )}

      <SectionTitle>This device</SectionTitle>
      <Card>
        <Row label="Server" value={config.apiUrl.replace(/^https?:\/\//, "")} />
        <Row label="Business" value={config.businessName} />
        <Row label="Time zone" value={config.timezone} />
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

      <Text style={styles.footer}>
        Signed in as {user?.email ?? "staff"} · {config.appName} Android
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  body: { ...typography.caption, color: colors.textMuted, flex: 1, lineHeight: 18 },
  list: { paddingHorizontal: 0, paddingVertical: spacing.xs, gap: 0 },
  preferenceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  preferenceTitle: { ...typography.label, color: colors.text },
  meta: { ...typography.caption, color: colors.textMuted },
  footer: { ...typography.caption, color: colors.textMuted, textAlign: "center", marginTop: spacing.lg },
});
