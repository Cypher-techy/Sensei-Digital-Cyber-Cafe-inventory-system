import type { Metadata } from "next";
import Link from "next/link";
import { Database, KeyRound, Terminal } from "lucide-react";
import { tryGetServerEnv } from "@/lib/env";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Setup required" };

/**
 * Rendered when the deployment has no Supabase configuration. It tells the
 * operator exactly which variables are missing without ever printing a secret.
 */
export default function SetupPage() {
  const status = tryGetServerEnv();
  const missing = status.ok ? [] : status.missing;

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center px-5 py-12">
      <div className="mb-8 flex items-center gap-3">
        <span className="grid size-11 place-items-center rounded-xl bg-brand-600 text-white">
          <Database className="size-5" aria-hidden />
        </span>
        <div>
          <h1 className="text-xl font-semibold">Connect Sensei to Supabase</h1>
          <p className="text-sm text-muted-foreground">The app is deployed but the database connection is missing.</p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Missing environment variables</CardTitle>
          <CardDescription className="text-xs">
            Add these to your hosting provider (for example Vercel → Settings → Environment Variables) and redeploy.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {missing.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Configuration is present but could not be read. Check the deployment logs.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {missing.map((name) => (
                <li key={name} className="flex items-center gap-2 rounded-md bg-muted px-2.5 py-1.5 font-mono text-xs">
                  <KeyRound className="size-3.5 text-muted-foreground" aria-hidden />
                  {name}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Terminal className="size-4" aria-hidden />
            Then apply the database
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm text-muted-foreground">
          <p>Run the migrations against the project, in order:</p>
          <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs">
{`supabase link --project-ref <your-project-ref>
supabase db push        # applies supabase/migrations in order
# optional reference data
supabase db execute --file supabase/seed.sql`}
          </pre>
          <p className="text-xs">
            Never paste the service-role key into a browser, chat or the repository. It belongs in the server
            environment only.
          </p>
        </CardContent>
      </Card>

      <p className="mt-6 text-xs text-muted-foreground">
        Full instructions live in <code className="rounded bg-muted px-1">docs/DEPLOYMENT.md</code>. Once configured,{" "}
        <Link href="/login" className="text-primary underline-offset-4 hover:underline">
          sign in
        </Link>
        .
      </p>
    </main>
  );
}
