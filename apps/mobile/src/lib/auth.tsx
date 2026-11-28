/**
 * Authentication provider for the Expo app.
 *
 * Responsibilities:
 *   * sign in against `/api/v1/auth/session` (server-side Supabase auth),
 *   * persist tokens in the Android Keystore via expo-secure-store,
 *   * expose the staff role *and the server-issued permission list* so screens hide
 *     what the API would reject anyway,
 *   * register the Expo push token so owner alerts reach this device,
 *   * sign out locally and revoke the server session.
 */
import * as React from "react";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { permissionsForRole, type Permission } from "@sensei/shared";
import { api, ApiClientError, errorMessage, setUnauthorizedHandler } from "@/lib/api";
import {
  clearSession,
  loadSession,
  saveSession,
  updateStoredProfile,
  type StoredProfile,
} from "@/lib/session-store";
import { config } from "@/lib/config";

export type AuthUser = StoredProfile;

interface SignInResult {
  ok: boolean;
  error?: string;
}

interface AuthState {
  status: "loading" | "signed-out" | "signed-in";
  user: AuthUser | null;
  /** Permissions granted by the server for this session. */
  permissions: Permission[];
  mpesaConfigured: boolean;
  signIn: (email: string, password: string) => Promise<SignInResult>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  registerForPush: () => Promise<string | null>;
  can: (permission: Permission) => boolean;
}

const AuthContext = React.createContext<AuthState | null>(null);

interface SessionPayload {
  access_token: string;
  refresh_token: string;
  expires_at: number | null;
  token_type: string;
  profile: StoredProfile;
}

function looksLikeSession(payload: unknown): payload is SessionPayload {
  return Boolean(
    payload &&
      typeof payload === "object" &&
      typeof (payload as SessionPayload).access_token === "string" &&
      (payload as SessionPayload).profile
  );
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = React.useState<AuthState["status"]>("loading");
  const [user, setUser] = React.useState<AuthUser | null>(null);
  const [permissions, setPermissions] = React.useState<Permission[]>([]);
  const [mpesaConfigured, setMpesaConfigured] = React.useState(false);

  const applyProfile = React.useCallback((profile: StoredProfile, serverPermissions?: string[]) => {
    setUser(profile);
    setPermissions(
      serverPermissions
        ? (serverPermissions as Permission[])
        : permissionsForRole(profile.role)
    );
  }, []);

  const signOut = React.useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Best effort: the local session is cleared regardless.
    }
    await clearSession();
    setUser(null);
    setPermissions([]);
    setStatus("signed-out");
  }, []);

  // A 401 from any request drops the user back to the sign-in screen.
  React.useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      setPermissions([]);
      setStatus("signed-out");
    });
  }, []);

  const syncMe = React.useCallback(async () => {
    const me = await api.me();
    const profile = me.profile as unknown as StoredProfile;
    applyProfile(profile, me.permissions);
    setMpesaConfigured(Boolean(me.mpesa_configured));
    await updateStoredProfile(profile);
  }, [applyProfile]);

  const refreshProfile = React.useCallback(async () => {
    try {
      await syncMe();
    } catch {
      // Cached profile stays valid until a 401 clears it.
    }
  }, [syncMe]);

  const registerForPush = React.useCallback(async (): Promise<string | null> => {
    if (!Device.isDevice) return null;

    const existing = await Notifications.getPermissionsAsync();
    let granted = existing.granted;
    if (!granted) {
      const requested = await Notifications.requestPermissionsAsync();
      granted = requested.granted;
    }
    if (!granted) return null;

    await Notifications.setNotificationChannelAsync(config.notificationChannelId, {
      name: "Business alerts",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: "#1f6f63",
      sound: "default",
    });

    const projectId =
      process.env.EXPO_PUBLIC_EAS_PROJECT_ID ??
      (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;

    const token = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);

    await api.registerDevice({
      token: token.data,
      platform: "android",
      device_name: Device.modelName ?? "Android device",
      app_version: Application.nativeApplicationVersion ?? undefined,
    });

    return token.data;
  }, []);

  const signIn = React.useCallback(
    async (email: string, password: string): Promise<SignInResult> => {
      try {
        const response = await fetch(`${config.apiUrl}/api/v1/auth/session`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            email: email.trim().toLowerCase(),
            password,
            device_name: Device.modelName ?? "Android",
          }),
        });

        const payload: unknown = await response.json().catch(() => null);

        if (!response.ok) {
          const message =
            payload && typeof payload === "object" && "error" in payload
              ? ((payload as { error: { message?: string } }).error.message ?? "Sign in failed.")
              : response.status === 401
                ? "That email and password combination is not correct."
                : "Sign in failed. Please try again.";
          return { ok: false, error: message };
        }

        if (!looksLikeSession(payload)) {
          return { ok: false, error: "The server returned an unexpected response. Contact the owner." };
        }

        await saveSession(payload);
        applyProfile(payload.profile);
        setStatus("signed-in");

        // Push registration runs in the background: a denied permission must never
        // block a cashier from signing in and selling.
        void registerForPush().catch(() => undefined);

        return { ok: true };
      } catch (error) {
        return { ok: false, error: errorMessage(error) };
      }
    },
    [applyProfile, registerForPush]
  );

  // Restore a stored session on cold start.
  React.useEffect(() => {
    let cancelled = false;

    void (async () => {
      const stored = await loadSession();
      if (cancelled) return;

      if (!stored || !stored.profile) {
        setStatus("signed-out");
        return;
      }

      applyProfile(stored.profile);
      setStatus("signed-in");

      try {
        await syncMe();
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiClientError && error.status === 401) {
          await clearSession();
          setUser(null);
          setPermissions([]);
          setStatus("signed-out");
        }
        // Offline: keep the cached profile so the app opens read-only.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [applyProfile, syncMe]);

  const can = React.useCallback(
    (permission: Permission) => permissions.includes(permission),
    [permissions]
  );

  const value = React.useMemo<AuthState>(
    () => ({
      status,
      user,
      permissions,
      mpesaConfigured,
      signIn,
      signOut,
      refreshProfile,
      registerForPush,
      can,
    }),
    [status, user, permissions, mpesaConfigured, signIn, signOut, refreshProfile, registerForPush, can]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = React.useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
