import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Everything except static assets, images and the M-Pesa callback
     * (which is a server-to-server POST from Safaricom).
     */
    "/((?!_next/static|_next/image|favicon.ico|icons|manifest.webmanifest|sw.js|verify|api/v1/verify|api/v1/auth/session|api/v1/payments/callback|.*\\.(?:svg|png|jpg|jpeg|webp|ico)$).*)",
  ],
};
