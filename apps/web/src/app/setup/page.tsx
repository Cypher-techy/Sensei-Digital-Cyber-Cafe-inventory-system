import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Circle, CircleDashed, Database, KeyRound, Terminal } from "lucide-react";
import { getReadinessReport, type ReadinessItem } from "@/lib/env";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const metadata: Metadata = { title: "Setup required", robots: { index: false, follow: false } };

/**
 * Deployment readiness screen.
 *
 * Shown whenever the deployment cannot serve the shop. It lists every variable the
 * system looks for, grouped by urgency, and names the feature each one unlocks — so an
 * installer can finish the job from this page alone. Only variable *names* are ever
 * rendered; no value, prefix or length is exposed.
 */
export default function SetupPage() {
  const report = getReadinessReport();
  const required = report.items.filter((item) => item.level === "required");
  const recommended = report.items.filter((item) => item.level === "recommended");
  const optional = report.items.filter((item) => item.level === "optional");

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col justify-center px-5 py-12">
      <div className="mb-6 flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-600 text-white">
          <Database className="size-5" aria-hidden />
        </span>
        <div>
          <h1 className="text-xl font-semibold">
            {report.ready ? "Connected — finish the database step" : "Connect Sensei to Supabase"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {report.ready
              ? "All required environment variables are present. Apply the migrations if you have not already, then sign in."
              : "The app is deployed, but it is missing configuration it needs before any shop data can be saved."}
          </p>
        </div>
        <Badge variant={report.ready ? "success" : "warning"} className="ml-auto shrink-0">
          {report.ready ? "Ready" : `${report.missingRequired.length} missing`}
        </Badge>
      </div>

      {report.supabaseUrlProblem ? (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <div className="min-w-0">
            <p className="font-medium">NEXT_PUBLIC_SUPABASE_URL needs a small correction</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {report.supabaseUrlProblem.hint}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              That path is the usual cause of{" "}
              <code className="rounded bg-muted px-1">Invalid path specified in request URL</code>{" "}
              (PGRST125), which appears when a build does not strip it. Fix it in your host&apos;s
              environment settings, then redeploy — a changed variable does not reach a build that
              already exists.
            </p>
          </div>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Required</CardTitle>
          <CardDescription className="text-xs">
            Without these the app cannot read or write business data. Add them in your host&apos;s environment
            settings (for example Vercel → Settings → Environment Variables), then redeploy.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {required.map((item) => (
            <ReadinessRow key={item.key} item={item} />
          ))}
        </CardContent>
      </Card>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Recommended</CardTitle>
            <CardDescription className="text-xs">
              The app runs without these, but receipts, scheduled jobs or alerts will be incomplete.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {recommended.map((item) => (
              <ReadinessRow key={item.key} item={item} />
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Optional</CardTitle>
            <CardDescription className="text-xs">
              Switch these on when the shop is ready for them. Cash, card and credit work without M-Pesa.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {optional.map((item) => (
              <ReadinessRow key={item.key} item={item} />
            ))}
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Terminal className="size-4" aria-hidden />
            Then apply the database
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>Run the migrations against the project, in order, then the reference data:</p>
          <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs leading-relaxed">
{`supabase link --project-ref <your-project-ref>
supabase db push                      # applies supabase/migrations in order
supabase db execute --file supabase/seed.sql

# promote the first owner (only works while no owner exists)
select public.bootstrap_owner(
  (select id from auth.users where email = 'owner@your-domain.co.ke')
);`}
          </pre>
          <p className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 p-2.5 text-xs text-foreground">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden />
            <span>
              Never paste the service-role key, Daraja credentials or the cron secret into a browser, chat message or
              the repository. They belong in the server environment only.
            </span>
          </p>
        </CardContent>
      </Card>

      <p className="mt-6 text-xs text-muted-foreground">
        Full instructions live in <code className="rounded bg-muted px-1">docs/DEPLOYMENT.md</code>. Once the required
        variables are set,{" "}
        <Link href="/login" className="text-primary underline-offset-4 hover:underline">
          sign in
        </Link>
        . Cashiers use the same page on a phone.
      </p>
    </main>
  );
}

function ReadinessRow({ item }: { item: ReadinessItem }) {
  const Icon = item.present ? CheckCircle2 : item.level === "required" ? CircleDashed : Circle;

  return (
    <div className="flex items-start gap-2.5 rounded-md bg-muted/60 px-2.5 py-2">
      <Icon
        className={
          item.present
            ? "mt-0.5 size-3.5 shrink-0 text-success"
            : item.level === "required"
              ? "mt-0.5 size-3.5 shrink-0 text-warning"
              : "mt-0.5 size-3.5 shrink-0 text-muted-foreground"
        }
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <code className="truncate font-mono text-[11px] font-semibold">{item.key}</code>
          <span className="text-[11px] text-muted-foreground">{item.label}</span>
        </div>
        <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{item.detail}</p>
      </div>
      <KeyRound className="mt-0.5 size-3 shrink-0 text-muted-foreground/60" aria-hidden />
    </div>
  );
}
