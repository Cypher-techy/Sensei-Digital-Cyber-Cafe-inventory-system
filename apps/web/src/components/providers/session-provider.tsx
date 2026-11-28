"use client";

import * as React from "react";
import { apiFetch } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/query-keys";
import type { AppRole } from "@sensei/shared";
import type { Permission } from "@/lib/auth/permissions";

export interface SessionProfile {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  avatar_url: string | null;
  role: AppRole;
  status: "active" | "suspended" | "deactivated";
  must_change_password: boolean;
  created_at?: string;
}

export interface SessionPayload {
  profile: SessionProfile;
  permissions: Permission[];
  role_label: string;
  rank: number;
  business: {
    name: string;
    currency: string;
    currency_symbol: string;
    timezone: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    city: string | null;
    receipt_footer: string | null;
    logo_url: string | null;
  } | null;
  mpesa_configured: boolean;
  notification_counts: { unread: number };
}

interface SessionContextValue {
  session: SessionPayload | null;
  isLoading: boolean;
  can: (permission: Permission) => boolean;
  hasRole: (roles: AppRole[]) => boolean;
  refresh: () => Promise<void>;
}

const SessionContext = React.createContext<SessionContextValue | null>(null);

/** Loads the current staff member's session + permissions once per app shell. */
export function SessionProvider({
  children,
  initialSession,
}: {
  children: React.ReactNode;
  initialSession: SessionPayload | null;
}) {
  const [session, setSession] = React.useState<SessionPayload | null>(initialSession);
  const [isLoading, setIsLoading] = React.useState(!initialSession);

  React.useEffect(() => {
    let cancelled = false;

    if (initialSession) {
      // Still refresh in the background so permissions track role changes.
      void apiFetch<SessionPayload>("/me")
        .then((payload) => {
          if (!cancelled) setSession(payload);
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }

    setIsLoading(true);
    void apiFetch<SessionPayload>("/me")
      .then((payload) => {
        if (!cancelled) setSession(payload);
      })
      .catch(() => {
        if (!cancelled) setSession(null);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [initialSession]);

  const refresh = React.useCallback(async () => {
    try {
      const payload = await apiFetch<SessionPayload>("/me");
      setSession(payload);
    } catch {
      setSession(null);
    }
  }, []);

  const value = React.useMemo<SessionContextValue>(
    () => ({
      session,
      isLoading,
      can: (permission) => Boolean(session?.permissions.includes(permission)),
      hasRole: (roles) => Boolean(session && roles.includes(session.profile.role)),
      refresh,
    }),
    [session, isLoading, refresh]
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const context = React.useContext(SessionContext);
  if (!context) throw new Error("useSession must be used inside SessionProvider");
  return context;
}

/** Convenience hook: true when the signed-in role holds a permission. */
export function usePermission(permission: Permission): boolean {
  return useSession().can(permission);
}

export { queryKeys };

/** Helper used across pages: "can this user do X?". */
export function useCan(): (permission: Permission) => boolean {
  return useSession().can;
}
