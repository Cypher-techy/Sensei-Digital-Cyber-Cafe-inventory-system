/**
 * The signed-in shell.
 *
 * Bottom tabs are chosen for a phone held in one hand at the counter:
 * Dashboard · Sell · Jobs · Stock · More. Everything else (customers, approvals,
 * notifications, account) hangs off "More" so the bar never crowds.
 */
import * as React from "react";
import { Redirect, Tabs } from "expo-router";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/lib/auth";
import { useNotificationRouter } from "@/hooks/use-notification-router";
import { colors, typography } from "@/theme/tokens";

export default function AppLayout() {
  const { status, can } = useAuth();
  useNotificationRouter();

  if (status === "loading") {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.brand[600]} />
      </View>
    );
  }

  if (status === "signed-out") return <Redirect href="/sign-in" />;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.brand[700],
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          height: 62,
          paddingTop: 6,
          paddingBottom: 8,
        },
        tabBarLabelStyle: { ...typography.caption, fontWeight: "600" },
      }}
    >
      <Tabs.Screen
        name="dashboard"
        options={{
          title: "Home",
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? "grid" : "grid-outline"} size={22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="pos"
        options={{
          title: "Sell",
          href: can("pos.sell") ? undefined : null,
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? "calculator" : "calculator-outline"} size={22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="jobs"
        options={{
          title: "Jobs",
          href: can("jobs.read") || can("jobs.read.own") ? undefined : null,
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? "print" : "print-outline"} size={22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="inventory"
        options={{
          title: "Stock",
          href: can("inventory.read") ? undefined : null,
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? "cube" : "cube-outline"} size={22} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="more"
        options={{
          title: "More",
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? "menu" : "menu-outline"} size={22} color={color} />
          ),
        }}
      />

      {/* Routable but not in the bar. */}
      <Tabs.Screen name="customers" options={{ href: null }} />
      <Tabs.Screen name="notifications" options={{ href: null }} />
      <Tabs.Screen name="account" options={{ href: null }} />
      <Tabs.Screen name="approvals" options={{ href: null }} />
      <Tabs.Screen name="sales" options={{ href: null }} />
      <Tabs.Screen name="jobs/new" options={{ href: null }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
});
