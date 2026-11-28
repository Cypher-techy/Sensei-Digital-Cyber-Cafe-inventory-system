/**
 * Sends every signed-in user to the right gate: sign-in screen, or the tab shell.
 * Router guards live here so individual screens stay dumb.
 */
import * as React from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Redirect } from "expo-router";
import { useAuth } from "@/lib/auth";
import { colors } from "@/theme/tokens";

export default function Index() {
  const { status } = useAuth();

  if (status === "loading") {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.brand[600]} />
      </View>
    );
  }

  return <Redirect href={status === "signed-in" ? "/dashboard" : "/sign-in"} />;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
});
