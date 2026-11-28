"use client";

import * as React from "react";
import { Building2, Loader2, MessageSquare, Receipt, Save, ShieldCheck, Sliders } from "lucide-react";
import { toast } from "sonner";
import { formatMoney } from "@sensei/shared";
import { useBusinessSettings, useUpdateSettings } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { ErrorState, LoadingState, PermissionDenied } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";

interface Settings {
  business_name: string;
  legal_name: string | null;
  phone: string | null;
  email: string | null;
  address_line: string | null;
  city: string | null;
  country: string | null;
  currency: string;
  currency_symbol: string;
  timezone: string;
  tax_enabled: boolean;
  receipt_prefix: string;
  receipt_footer: string | null;
  logo_url: string | null;
  low_stock_threshold: string;
  allow_negative_stock: boolean;
  pending_sale_expiry_minutes: number;
  max_discount_percent_cashier: string;
  max_discount_percent_manager: string;
  mpesa_enabled: boolean;
  mpesa_shortcode: string | null;
  mpesa_environment: "sandbox" | "production";
}

export function SettingsView() {
  const { can, session } = useSession();
  const { data, isLoading, isError, error, refetch } = useBusinessSettings();
  const update = useUpdateSettings();

  const settings = data?.settings as unknown as Settings | undefined;

  const [draft, setDraft] = React.useState<Partial<Settings>>({});

  React.useEffect(() => {
    if (settings) setDraft({});
  }, [settings]);

  if (!can("settings.write")) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Settings" />
        <PermissionDenied message="Only the owner can change business settings." />
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Settings" />
        <LoadingState rows={4} />
      </div>
    );
  }

  if (isError || !settings) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Settings" />
        <ErrorState
          message={error instanceof Error ? error.message : "Settings could not be loaded."}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  void draft;

  const current = settings;

  function value<K extends keyof Settings>(key: K): Settings[K] {
    return (draft[key] ?? current[key]) as Settings[K];
  }

  function set<K extends keyof Settings>(key: K, next: Settings[K]) {
    setDraft((current) => ({ ...current, [key]: next }));
  }

  function save(patch: Record<string, unknown>) {
    void update
      .mutateAsync(patch)
      .then(() => setDraft({}))
      .catch(() => undefined);
  }

  const dirty = Object.keys(draft).length > 0;

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Business settings"
        description="Configuration that drives receipts, stock alerts, discounts and M-Pesa. Tax is permanently disabled for this business."
        actions={
          dirty ? (
            <Badge variant="warning" className="gap-1">
              <Save className="size-3" aria-hidden />
              Unsaved changes
            </Badge>
          ) : (
            <Badge variant="success" className="gap-1">
              <ShieldCheck className="size-3" aria-hidden />
              Saved
            </Badge>
          )
        }
      />

      <Tabs defaultValue="business">
        <TabsList className="mb-4">
          <TabsTrigger value="business">
            <Building2 className="mr-1.5 size-3.5" aria-hidden />
            Business
          </TabsTrigger>
          <TabsTrigger value="operations">
            <Sliders className="mr-1.5 size-3.5" aria-hidden />
            Operations
          </TabsTrigger>
          <TabsTrigger value="payments">
            <MessageSquare className="mr-1.5 size-3.5" aria-hidden />
            Payments
          </TabsTrigger>
          <TabsTrigger value="receipt">
            <Receipt className="mr-1.5 size-3.5" aria-hidden />
            Receipt
          </TabsTrigger>
        </TabsList>

        <TabsContent value="business">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Identity</CardTitle>
              <CardDescription className="text-xs">Shown on receipts, reports and the app header.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="business_name">Trading name</Label>
                  <Input id="business_name" value={value("business_name")} onChange={(event) => set("business_name", event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="legal_name">Registered name</Label>
                  <Input id="legal_name" value={value("legal_name") ?? ""} onChange={(event) => set("legal_name", event.target.value)} />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="phone">Phone</Label>
                  <Input id="phone" value={value("phone") ?? ""} onChange={(event) => set("phone", event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" value={value("email") ?? ""} onChange={(event) => set("email", event.target.value)} />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="address_line">Address</Label>
                <Input id="address_line" value={value("address_line") ?? ""} onChange={(event) => set("address_line", event.target.value)} />
              </div>

              <Separator />

              <dl className="grid gap-2 text-xs sm:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">Currency</dt>
                  <dd className="font-medium">{value("currency")} ({value("currency_symbol")})</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Time zone</dt>
                  <dd className="font-medium">{value("timezone")}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Tax</dt>
                  <dd className="font-medium">Disabled — all tax amounts are zero</dd>
                </div>
              </dl>

              <div className="flex justify-end">
                <Button
                  size="sm"
                  disabled={update.isPending}
                  onClick={() =>
                    save({
                      business_name: value("business_name"),
                      legal_name: value("legal_name"),
                      phone: value("phone"),
                      email: value("email"),
                      address_line: value("address_line"),
                    })
                  }
                >
                  {update.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
                  Save identity
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="operations">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Stock and discounts</CardTitle>
              <CardDescription className="text-xs">
                These limits are enforced by the database, not just the interface.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="low_stock_threshold">Low stock threshold</Label>
                  <Input
                    id="low_stock_threshold"
                    inputMode="decimal"
                    value={value("low_stock_threshold")}
                    onChange={(event) => set("low_stock_threshold", event.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">Used when a product has no explicit reorder level.</p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pending_sale_expiry_minutes">Held bill expiry (minutes)</Label>
                  <Input
                    id="pending_sale_expiry_minutes"
                    inputMode="numeric"
                    value={String(value("pending_sale_expiry_minutes"))}
                    onChange={(event) => set("pending_sale_expiry_minutes", Number(event.target.value) as never)}
                  />
                  <p className="text-xs text-muted-foreground">Held and unpaid bills release their stock after this.</p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="cashier_discount">Max cashier discount (%)</Label>
                  <Input
                    id="cashier_discount"
                    inputMode="decimal"
                    value={value("max_discount_percent_cashier")}
                    onChange={(event) => set("max_discount_percent_cashier", event.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="manager_discount">Max manager discount (%)</Label>
                  <Input
                    id="manager_discount"
                    inputMode="decimal"
                    value={value("max_discount_percent_manager")}
                    onChange={(event) => set("max_discount_percent_manager", event.target.value)}
                  />
                </div>
              </div>

              <label className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">Allow negative stock</span>
                  <span className="block text-xs text-muted-foreground">
                    Leave off. Selling beyond available stock should be blocked, not back-ordered silently.
                  </span>
                </span>
                <Switch checked={value("allow_negative_stock")} onCheckedChange={(checked) => set("allow_negative_stock", checked)} />
              </label>

              <div className="flex justify-end">
                <Button
                  size="sm"
                  disabled={update.isPending}
                  onClick={() =>
                    save({
                      low_stock_threshold: Number(value("low_stock_threshold")),
                      pending_sale_expiry_minutes: Number(value("pending_sale_expiry_minutes")),
                      max_discount_percent_cashier: Number(value("max_discount_percent_cashier")),
                      max_discount_percent_manager: Number(value("max_discount_percent_manager")),
                      allow_negative_stock: value("allow_negative_stock"),
                    })
                  }
                >
                  {update.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
                  Save operations
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="payments">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">M-Pesa (Daraja)</CardTitle>
              <CardDescription className="text-xs">
                Secrets live in environment variables only. Only the shortcode and environment are stored here.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
                <p className="flex items-center justify-between">
                  <span className="text-muted-foreground">Daraja credentials</span>
                  <Badge variant={session?.mpesa_configured ? "success" : "warning"}>
                    {session?.mpesa_configured ? "Configured" : "Not configured"}
                  </Badge>
                </p>
                <p className="mt-1.5 text-muted-foreground">
                  {session?.mpesa_configured
                    ? "STK Push can be sent. Callbacks are verified before any payment is marked successful."
                    : "Add MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_PASSKEY and MPESA_CALLBACK_URL to the server environment, then enable M-Pesa below."}
                </p>
              </div>

              <label className="flex items-start justify-between gap-4 rounded-lg border border-border p-3">
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">Offer M-Pesa at the counter</span>
                  <span className="block text-xs text-muted-foreground">
                    When off, cashiers can still record M-Pesa manually as a reference-only payment.
                  </span>
                </span>
                <Switch checked={value("mpesa_enabled")} onCheckedChange={(checked) => set("mpesa_enabled", checked)} />
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="mpesa_shortcode">Buy Goods shortcode (Till)</Label>
                  <Input id="mpesa_shortcode" value={value("mpesa_shortcode") ?? ""} onChange={(event) => set("mpesa_shortcode", event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="mpesa_environment">Environment</Label>
                  <div className="flex h-9 items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={value("mpesa_environment") === "sandbox" ? "default" : "outline"}
                      onClick={() => set("mpesa_environment", "sandbox")}
                    >
                      Sandbox
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={value("mpesa_environment") === "production" ? "default" : "outline"}
                      onClick={() => set("mpesa_environment", "production")}
                    >
                      Production
                    </Button>
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <Button
                  size="sm"
                  disabled={update.isPending}
                  onClick={() =>
                    save({
                      mpesa_enabled: value("mpesa_enabled"),
                      mpesa_shortcode: value("mpesa_shortcode"),
                      mpesa_environment: value("mpesa_environment"),
                    })
                  }
                >
                  {update.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
                  Save payments
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="receipt">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Receipts</CardTitle>
              <CardDescription className="text-xs">Numbering prefix and the message printed under the total.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="receipt_prefix">Receipt prefix</Label>
                  <Input id="receipt_prefix" value={value("receipt_prefix")} onChange={(event) => set("receipt_prefix", event.target.value)} />
                  <p className="text-xs text-muted-foreground">
                    Next receipt numbers look like {(value("receipt_prefix") || "SDC")}-000123.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label>Discount reference</Label>
                  <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
                    Cashiers may discount up to {Number(value("max_discount_percent_cashier"))}%; managers up to{" "}
                    {Number(value("max_discount_percent_manager"))}%. Larger discounts need the owner.
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="receipt_footer">Footer message</Label>
                <Textarea
                  id="receipt_footer"
                  rows={2}
                  value={value("receipt_footer") ?? ""}
                  onChange={(event) => set("receipt_footer", event.target.value)}
                />
              </div>

              <div className="rounded-md border border-border bg-white p-3 text-black">
                <p className="text-center text-xs font-semibold uppercase">{value("business_name")}</p>
                <p className="text-center text-[10px]">Sales receipt · {value("receipt_prefix")}-000123</p>
                <p className="mt-2 border-t border-dashed border-black/40 pt-1 text-center text-[10px]">
                  {value("receipt_footer") ?? "Thank you for choosing Sensei Digital Cyber Cafe."}
                </p>
                <p className="text-center text-[9px] opacity-70">
                  Amounts in {value("currency")} · Tax not applicable
                </p>
              </div>

              <p className="text-xs text-muted-foreground">
                A sample total of {formatMoney(1500)} prints as it would on a 80mm thermal roll.
              </p>

              <div className="flex justify-end">
                <Button
                  size="sm"
                  disabled={update.isPending}
                  onClick={() => save({ receipt_prefix: value("receipt_prefix"), receipt_footer: value("receipt_footer") })}
                >
                  {update.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
                  Save receipt settings
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <button
        type="button"
        className="mt-4 text-xs text-muted-foreground underline-offset-4 hover:underline"
        onClick={() => {
          toast.info("Audit trail records every settings change with your name.");
        }}
      >
        How are settings changes tracked?
      </button>
    </div>
  );
}
