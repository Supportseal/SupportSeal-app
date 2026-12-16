import { redirect } from "next/navigation";

import { listProducts } from "@/lib/products";
import { resolveWizardState } from "@/lib/onboarding";
import { isHostedMode } from "@/lib/hosting";
import { parsePlanIntent, planOnboardingPath } from "@/lib/plan-intent";
import { getSessionUser } from "@/lib/session";
import { getPrimaryMembership } from "@/lib/workspace";

export const metadata = { title: "Get started" };

/** Resumes the wizard at the first incomplete step (state comes from the server). */
export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ fresh?: string; plan?: string; interval?: string }>;
}) {
  const { fresh, plan, interval } = await searchParams;
  const user = await getSessionUser();
  if (!user) redirect("/login?next=%2Fonboarding");

  const membership = await getPrimaryMembership(user.id);
  if (!membership) {
    // No Workspace yet: the Product step creates it (also the self-hosted
    // first run). A plan picked on the pricing page by someone already signed
    // in rides along; the sign-up form's cookie covers new accounts.
    const planIntent = isHostedMode() ? parsePlanIntent(plan, interval) : null;
    redirect(planIntent ? planOnboardingPath(planIntent) : "/onboarding/product");
  }

  const products = await listProducts(membership.workspaceId);
  const product = products[0] ?? null;
  const state = resolveWizardState(
    { user, workspace: membership.workspace, role: membership.role },
    product ? { id: product.id, name: product.name, primaryColor: product.primaryColor, widgetPublicKey: product.widgetPublicKey } : null,
    (product?.domains.length ?? 0) > 0,
  );

  if (state.step === 1) redirect("/onboarding/product");
  if (state.step === 2) redirect("/onboarding/domain");
  redirect(`/onboarding/install${fresh ? "?fresh=1" : ""}`);
}
