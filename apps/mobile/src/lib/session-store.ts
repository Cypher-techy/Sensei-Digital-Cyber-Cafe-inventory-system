/**
 * Secure session storage.
 *
 * Tokens live in the Android Keystore through expo-secure-store — never in
 * AsyncStorage, never in the JS bundle. Only non-secret UI state (last tab, cached
 * filters) goes to AsyncStorage.
 */
import * as SecureStore from "expo-secure-store";
import type { AppRole } from "@sensei/shared";
import { config } from "@/lib/config";

const ACCESS_TOKEN_KEY = "sensei.access_token";
const REFRESH_TOKEN_KEY = "sensei.refresh_token";
const EXPIRES_AT_KEY = "sensei.expires_at";
const PROFILE_KEY = "sensei.profile";

export interface StoredProfile {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  role: AppRole;
  status: string;
  must_change_password: boolean;
}

export interface StoredSession {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number | null;
  profile: StoredProfile | null;
}

const secureOptions: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export async function saveSession(session: {
  access_token: string;
  refresh_token?: string | null;
  expires_at?: number | null;
  profile?: unknown;
}): Promise<void> {
  const tasks: Array<Promise<unknown>> = [
    SecureStore.setItemAsync(ACCESS_TOKEN_KEY, session.access_token, secureOptions),
  ];

  if (session.refresh_token) {
    tasks.push(SecureStore.setItemAsync(REFRESH_TOKEN_KEY, session.refresh_token, secureOptions));
  }
  if (session.expires_at) {
    tasks.push(SecureStore.setItemAsync(EXPIRES_AT_KEY, String(session.expires_at), secureOptions));
  }
  if (session.profile) {
    tasks.push(SecureStore.setItemAsync(PROFILE_KEY, JSON.stringify(session.profile), secureOptions));
  }

  await Promise.all(tasks);
}

export async function loadSession(): Promise<StoredSession | null> {
  const [accessToken, refreshToken, expiresAt, profileJson] = await Promise.all([
    SecureStore.getItemAsync(ACCESS_TOKEN_KEY, secureOptions),
    SecureStore.getItemAsync(REFRESH_TOKEN_KEY, secureOptions),
    SecureStore.getItemAsync(EXPIRES_AT_KEY, secureOptions),
    SecureStore.getItemAsync(PROFILE_KEY, secureOptions),
  ]);

  if (!accessToken) return null;

  let profile: StoredProfile | null = null;
  if (profileJson) {
    try {
      profile = JSON.parse(profileJson) as StoredProfile;
    } catch {
      profile = null;
    }
  }

  return {
    accessToken,
    refreshToken: refreshToken ?? null,
    expiresAt: expiresAt ? Number(expiresAt) : null,
    profile,
  };
}

export async function updateStoredProfile(profile: StoredProfile): Promise<void> {
  await SecureStore.setItemAsync(PROFILE_KEY, JSON.stringify(profile), secureOptions);
}

export async function clearSession(): Promise<void> {
  await Promise.all(
    [ACCESS_TOKEN_KEY, REFRESH_TOKEN_KEY, EXPIRES_AT_KEY, PROFILE_KEY].map((key) =>
      SecureStore.deleteItemAsync(key, secureOptions).catch(() => undefined)
    )
  );
}

export async function getAccessToken(): Promise<string | null> {
  return SecureStore.getItemAsync(ACCESS_TOKEN_KEY, secureOptions);
}

/**
 * Returns a usable access token, rotating it through `/api/v1/auth/session/refresh`
 * when it is within `tokenRefreshSkewSeconds` of expiry. A failed rotation clears
 * the session so the UI returns to the sign-in screen instead of looping on 401s.
 */
let refreshInFlight: Promise<string | null> | null = null;

export async function getValidAccessToken(): Promise<string | null> {
  const session = await loadSession();
  if (!session) return null;

  const expiresAtMs = session.expiresAt ? session.expiresAt * 1000 : null;
  const needsRefresh =
    expiresAtMs !== null &&
    session.refreshToken !== null &&
    expiresAtMs - Date.now() <= config.tokenRefreshSkewSeconds * 1000;

  if (!needsRefresh) return session.accessToken;

  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const response = await fetch(`${config.apiUrl}/api/v1/auth/session/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ refresh_token: session.refreshToken }),
        });

        if (!response.ok) {
          await clearSession();
          return null;
        }

        const payload = (await response.json()) as {
          access_token: string;
          refresh_token: string;
          expires_at: number | null;
          profile?: StoredProfile;
        };

        await saveSession(payload);
        return payload.access_token;
      } catch {
        // Offline: keep the old token so cached reads still work.
        return session.accessToken;
      } finally {
        refreshInFlight = null;
      }
    })();
  }

  return refreshInFlight;
}
