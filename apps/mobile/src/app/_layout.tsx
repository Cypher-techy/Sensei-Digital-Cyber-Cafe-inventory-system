/**
 * Root layout.
 *
 * Order matters: SafeArea → QueryClient → Auth → navigation guards. The push
 * notification handler is installed before any screen mounts so a notification that
 * arrives while the app is closed is still shown.
 */
import * as React from "react";
import { StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { QueryClientProvider } from "@tanstack/react-query";
import { StatusBar } from "expo-status-bar";
import * as Notifications from "expo-notifications";
import * as SplashScreen from "expo-splash-screen";
import { Stack } from "expo-router";
import { AuthProvider } from "@/lib/auth";
import { queryClient } from "@/lib/query";
import { colors, spacing, typography } from "@/theme/tokens";

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    // Expo SDK 54 requires both forms of the flag.
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowAlert: true,
  }),
});

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>Sensei Digital stopped unexpectedly</Text>
          <Text style={styles.errorText}>{this.state.error.message}</Text>
          <Text style={styles.errorHint}>Close the app and open it again. If it keeps happening, tell the owner.</Text>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function RootLayout() {
  React.useEffect(() => {
    void SplashScreen.hideAsync().catch(() => undefined);
  }, []);

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <ErrorBoundary>
            <AuthProvider>
              <StatusBar style="dark" />
              <Stack
                screenOptions={{
                  headerShown: false,
                  contentStyle: { backgroundColor: colors.background },
                  animation: "slide_from_right",
                }}
              >
                <Stack.Screen name="(auth)" options={{ animation: "fade" }} />
                <Stack.Screen name="(app)" options={{ animation: "fade" }} />
              </Stack>
            </AuthProvider>
          </ErrorBoundary>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  errorBox: { flex: 1, justifyContent: "center", padding: spacing.xl, gap: spacing.sm },
  errorTitle: { ...typography.title, color: colors.danger },
  errorText: { ...typography.body, color: colors.textMuted },
  errorHint: { ...typography.caption, color: colors.textMuted },
});
