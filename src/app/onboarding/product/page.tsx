import { redirect } from "next/navigation";

import { isHostedMode } from "@/lib/hosting";
import { parsePlanIntent } from "@/lib/plan-intent";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/session";
import { getPrimaryMembership } from "@/lib/workspace";
import { shouldAskSignupSource, SIGNUP_SOURCES } from "@/lib/signup-source";
import { WizardShell } from "../wizard-shell";
import { ProductStepForm } from "./product-step-form";

export const metadata = { title: "Get started · Product" };

export default async function ProductStepPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; plan?: string; interval?: string }>;
}) {
  const { error, plan, interval } = await searchParams;
  const user = await getSessionUser();
  if (!user) redirect("/login?next=%2Fonboarding%2Fproduct");

  // A new account has no Workspace yet: this step creates it together with
  // the Product, so it must not require one.
  const membership = await getPrimaryMembership(user.id);
  if (membership) {
    const existing = await prisma.product.findFirst({
      where: { workspaceId: membership.workspaceId },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    if (existing) redirect("/onboarding/domain");
  }
  // Hosted only, and only until answered (src/lib/signup-source.ts).
  const askSignupSource = await shouldAskSignupSource(user.id);

  return (
    <WizardShell step={1} heading="Add your first Product">
      <ProductStepForm
        error={error}
        workspaceNameSuggestion={
          membership ? undefined : `${user.name.trim().split(/\s+/u)[0] || "My"}'s Workspace`
        }
        planIntent={isHostedMode() ? parsePlanIntent(plan, interval) : null}
        signupSources={askSignupSource ? SIGNUP_SOURCES : null}
      />
    </WizardShell>
  );
}
