import { UmamiScript } from "@/components/analytics/umami-script";
import { Logo } from "@/components/layout/logo";
import { SupportWidget } from "@/components/support/support-widget";
import { brand } from "@/lib/brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen bg-body-bg lg:grid-cols-2">
      <div className="relative hidden overflow-hidden lg:flex lg:flex-col lg:justify-between p-10">
        <Logo />
        <div className="relative z-10 max-w-md">
          <h2 className="text-[2rem] font-semibold text-heading">
            One support desk for everything you build
          </h2>
          <p className="mt-3 text-body">
            Live chat and support email for every product, one inbox, and the
            application context developers actually need.
          </p>
        </div>
        <svg className="pointer-events-none absolute inset-0 size-full" viewBox="0 0 640 800" aria-hidden>
          <circle cx="460" cy="150" r="150" fill="var(--vx-primary)" opacity="0.12" />
          <circle cx="80" cy="660" r="200" fill="var(--vx-primary)" opacity="0.1" />
          {/* The chat-card mockup sits in the top right, clear of the
              vertically centred headline at any panel size. */}
          <rect x="380" y="80" width="220" height="180" rx="24" fill="var(--vx-surface)" />
          <rect x="404" y="108" width="172" height="16" rx="8" fill="var(--vx-primary-label)" />
          <rect x="404" y="140" width="132" height="12" rx="6" fill="var(--vx-border)" />
          <rect x="404" y="168" width="172" height="68" rx="12" fill="var(--vx-primary)" opacity="0.35" />
          <circle cx="572" cy="72" r="32" fill="var(--vx-primary)" />
        </svg>
        <p className="relative z-10 text-sm text-muted">{brand.tagline}</p>
      </div>
      <main className="flex items-center justify-center p-6">
        <div className="w-full max-w-[26.5rem]">{children}</div>
      </main>
      <SupportWidget />
      <UmamiScript />
    </div>
  );
}
