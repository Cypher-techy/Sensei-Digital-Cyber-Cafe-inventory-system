import Link from "next/link";
import { ShieldCheck, Wifi } from "lucide-react";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      {/* Brand panel */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-brand-900 p-10 text-brand-50 lg:flex">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.18]"
          style={{
            backgroundImage:
              "radial-gradient(circle at 15% 20%, var(--color-brand-400) 0, transparent 42%), radial-gradient(circle at 82% 78%, var(--color-brand-300) 0, transparent 46%)",
          }}
        />
        <div className="relative">
          <div className="flex items-center gap-3">
            <span className="grid size-11 place-items-center rounded-xl bg-brand-50/15 ring-1 ring-brand-50/25">
              <Wifi className="size-6" aria-hidden />
            </span>
            <div>
              <p className="text-sm font-medium tracking-wide text-brand-100/80 uppercase">Sensei Digital</p>
              <p className="text-lg font-semibold">Cyber Cafe</p>
            </div>
          </div>
        </div>

        <div className="relative max-w-md space-y-5">
          <h1 className="text-3xl font-semibold leading-tight tracking-tight">
            The whole cafe, one system.
          </h1>
          <p className="text-sm leading-relaxed text-brand-100/85">
            Stock, cyber services, M-Pesa, customer credit, staff and accounting working from a single source of
            truth — priced on the server, reconciled in KES, printed on 58&nbsp;mm or A4.
          </p>
          <ul className="space-y-2.5 text-sm text-brand-100/85">
            {[
              "Barcode POS with split payments and held bills",
              "M-Pesa STK Push with verified callbacks",
              "Stock ledger that cannot go negative",
              "Receipts with QR verification",
            ].map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand-200" aria-hidden />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-brand-200/70">
          Nairobi, Kenya · Africa/Nairobi · All amounts in Kenyan Shillings
        </p>
      </aside>

      {/* Form panel */}
      <main className="flex flex-col justify-center px-5 py-10 sm:px-10">
        <div className="mx-auto w-full max-w-sm">
          <Link href="/" className="mb-8 flex items-center gap-2.5 lg:hidden">
            <span className="grid size-9 place-items-center rounded-lg bg-brand-600 text-white">
              <Wifi className="size-5" aria-hidden />
            </span>
            <span className="font-semibold">Sensei Digital Cyber Cafe</span>
          </Link>
          {children}
        </div>
      </main>
    </div>
  );
}
