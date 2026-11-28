/**
 * Runtime configuration for the Expo app.
 *
 * The API base URL is read from `EXPO_PUBLIC_API_URL` at build time (EAS
 * environment) with a development fallback. Nothing secret ever lives here: the
 * app authenticates through `/api/v1/auth/session` and holds only a user token.
 */
import Constants from "expo-constants";

const extra = (Constants.expoConfig?.extra ?? {}) as {
  apiUrl?: string;
  eas?: { projectId?: string };
};

function resolveApiUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv && fromEnv.trim().length > 0) return fromEnv.trim().replace(/\/$/, "");

  if (extra.apiUrl) return String(extra.apiUrl).replace(/\/$/, "");

  // Expo dev server host lets a phone on the same LAN reach the Next.js server.
  const hostUri = Constants.expoConfig?.hostUri ?? "";
  const host = hostUri.split(":")[0];
  if (host) return `http://${host}:3000`;

  return "http://localhost:3000";
}

export const config = {
  apiUrl: resolveApiUrl(),
  appName: "Sensei Digital",
  businessName: "Sensei Digital Cyber Cafe",
  currency: "KES",
  timezone: "Africa/Nairobi",
  /** Minutes before the access token is treated as stale. */
  tokenRefreshSkewSeconds: 60,
  notificationChannelId: "sensei-alerts",
} as const;

export const isConfigured = Boolean(config.apiUrl);
