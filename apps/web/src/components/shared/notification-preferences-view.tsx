"use client";

import * as React from "react";
import { BellRing, Loader2, Moon, Volume2, Vibrate } from "lucide-react";
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_LABELS,
  type NotificationCategory,
  type NotificationPreference,
} from "@sensei/shared";
import { useNotificationPreferences, useUpdateNotificationPreference } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState, LoadingState } from "@/components/shared/states";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

interface Draft {
  push_enabled: boolean;
  in_app_enabled: boolean;
  sound_enabled: boolean;
  vibration_enabled: boolean;
  minimum_severity: string;
}

export function NotificationPreferencesView() {
  const { data, isLoading, isError, error, refetch } = useNotificationPreferences();
  const update = useUpdateNotificationPreference();
  const [drafts, setDrafts] = React.useState<Record<string, Draft>>({});
  const [quietHours, setQuietHours] = React.useState({ enabled: false, start: "21:00", end: "07:00" });

  const preferences = data?.preferences ?? [];

  React.useEffect(() => {
    const next: Record<string, Draft> = {};
    for (const preference of preferences) {
      next[preference.category] = {
        push_enabled: preference.push_enabled,
        in_app_enabled: preference.in_app_enabled,
        sound_enabled: preference.sound_enabled,
        vibration_enabled: preference.vibration_enabled,
        minimum_severity: preference.minimum_severity ?? "info",
      };
      if (preference.quiet_hours_enabled) {
        setQuietHours({
          enabled: true,
          start: (preference.quiet_hours_start ?? "21:00").slice(0, 5),
          end: (preference.quiet_hours_end ?? "07:00").slice(0, 5),
        });
      }
    }
    setDrafts(next);
  }, [preferences]);

  function draftFor(category: NotificationCategory, existing?: NotificationPreference): Draft {
    return (
      drafts[category] ?? {
        push_enabled: existing?.push_enabled ?? true,
        in_app_enabled: existing?.in_app_enabled ?? true,
        sound_enabled: existing?.sound_enabled ?? true,
        vibration_enabled: existing?.vibration_enabled ?? true,
        minimum_severity: existing?.minimum_severity ?? "info",
      }
    );
  }

  async function persist(category: NotificationCategory, patch: Partial<Draft>) {
    const existing = preferences.find((preference) => preference.category === category);
    const merged = { ...draftFor(category, existing), ...patch };
    setDrafts((current) => ({ ...current, [category]: merged }));

    await update.mutateAsync({
      category,
      in_app_enabled: merged.in_app_enabled,
      push_enabled: merged.push_enabled,
      sound_enabled: merged.sound_enabled,
      vibration_enabled: merged.vibration_enabled,
      minimum_severity: merged.minimum_severity,
    });
  }

  if (isLoading) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Notification preferences" />
        <LoadingState rows={4} />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Notification preferences" />
        <ErrorState message={error instanceof Error ? error.message : "Preferences could not be loaded."} onRetry={() => void refetch()} />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Notification preferences"
        description="Choose which alerts reach you in the app and on your Android device."
        actions={
          update.isPending ? (
            <Badge variant="outline" className="gap-1">
              <Loader2 className="size-3 animate-spin" aria-hidden />
              Saving
            </Badge>
          ) : null
        }
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Alert categories</CardTitle>
          <CardDescription className="text-xs">
            In-app alerts always appear in your inbox unless you turn them off. Push alerts need the Android app
            installed and signed in.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {NOTIFICATION_CATEGORIES.map((category) => {
            const existing = preferences.find((preference) => preference.category === category);
            const draft = draftFor(category, existing);

            return (
              <div key={category} className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">{NOTIFICATION_CATEGORY_LABELS[category]}</p>
                    <p className="text-[11px] text-muted-foreground">Category key: {category}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-1.5 text-xs">
                      <BellRing className="size-3.5 text-muted-foreground" aria-hidden />
                      In-app
                      <Switch
                        checked={draft.in_app_enabled}
                        onCheckedChange={(checked) => void persist(category, { in_app_enabled: checked })}
                      />
                    </label>
                    <label className="flex items-center gap-1.5 text-xs">
                      Push
                      <Switch
                        checked={draft.push_enabled}
                        onCheckedChange={(checked) => void persist(category, { push_enabled: checked })}
                      />
                    </label>
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-border/60 pt-2">
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Volume2 className="size-3.5" aria-hidden />
                    Sound
                    <Switch
                      checked={draft.sound_enabled}
                      onCheckedChange={(checked) => void persist(category, { sound_enabled: checked })}
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Vibrate className="size-3.5" aria-hidden />
                    Vibration
                    <Switch
                      checked={draft.vibration_enabled}
                      onCheckedChange={(checked) => void persist(category, { vibration_enabled: checked })}
                    />
                  </label>

                  <div className="ml-auto flex items-center gap-1.5 text-xs">
                    <span className="text-muted-foreground">Minimum severity</span>
                    <Select
                      value={draft.minimum_severity}
                      onValueChange={(value) => void persist(category, { minimum_severity: value })}
                    >
                      <SelectTrigger className="h-7 w-[110px] text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="info">Info</SelectItem>
                        <SelectItem value="success">Success</SelectItem>
                        <SelectItem value="warning">Warning</SelectItem>
                        <SelectItem value="critical">Critical</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Moon className="size-4" aria-hidden />
            Quiet hours
          </CardTitle>
          <CardDescription className="text-xs">
            Push notifications are held during this window and delivered afterwards. Critical alerts always break
            through.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <label className="flex items-center gap-2 text-sm">
            <Switch
              checked={quietHours.enabled}
              onCheckedChange={(checked) => {
                setQuietHours({ ...quietHours, enabled: checked });
                void Promise.all(
                  NOTIFICATION_CATEGORIES.map((category) =>
                    update.mutateAsync({
                      category,
                      quiet_hours_enabled: checked,
                      quiet_hours_start: quietHours.start,
                      quiet_hours_end: quietHours.end,
                    })
                  )
                );
              }}
            />
            Enable quiet hours
          </label>

          <div className="flex items-center gap-2">
            <Label htmlFor="quiet-start" className="text-xs">From</Label>
            <Input
              id="quiet-start"
              type="time"
              value={quietHours.start}
              onChange={(event) => setQuietHours({ ...quietHours, start: event.target.value })}
              className="h-8 w-28 text-xs"
            />
            <Label htmlFor="quiet-end" className="text-xs">to</Label>
            <Input
              id="quiet-end"
              type="time"
              value={quietHours.end}
              onChange={(event) => setQuietHours({ ...quietHours, end: event.target.value })}
              className="h-8 w-28 text-xs"
            />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
