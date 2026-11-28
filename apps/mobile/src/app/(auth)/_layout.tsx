/**
 * Auth group: shows the sign-in screen and bounces already-signed-in staff into
 * the app so a resumed session never flashes the login form.
 */
import { Redirect, Stack } from "expo-router";
import { useAuth } from "@/lib/auth";

export default function AuthLayout() {
  const { status } = useAuth();
  if (status === "signed-in") return <Redirect href="/dashboard" />;

  return <Stack screenOptions={{ headerShown: false, animation: "fade" }} />;
}
