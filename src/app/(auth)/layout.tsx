import { UmamiScript } from "@/components/analytics/umami-script";
import { Logo } from "@/components/layout/logo";
import { SupportWidget } from "@/components/support/support-widget";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-8 bg-body-bg p-6">
      <Logo />
      <main className="w-full max-w-[26.5rem]">{children}</main>
      <SupportWidget />
      <UmamiScript />
    </div>
  );
}
