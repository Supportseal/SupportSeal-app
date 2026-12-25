import { redirect } from "next/navigation";

import { publicLegalLinks } from "@/config/legal";
import { formatCount, PLANS } from "@/config/pricing";
import { siteConfig } from "@/config/site";
import { isHostedMode } from "@/lib/hosting";
import { parsePlanIntent, planCheckoutPath, planOnboardingPath } from "@/lib/plan-intent";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/session";
import { enabledSocialProviders, parseSocialProvider } from "@/lib/social-auth";
import { getPrimaryMembership } from "@/lib/workspace";
import { RegisterForm } from "./register-form";

export const metadata = { title: "Create an account" };
export const dynamic = "force-dynamic";

export default async function RegisterPage({
  searchParams,
}: {
  searchParams?: Promise<{
    plan?: string | string[];
    interval?: string | string[];
    error?: string | string[];
    provider?: string | string[];
  }>;
} = {}) {
  // Choose Pro / Choose Business on the marketing pricing page link here
  // with the plan; it only means something where billing exists.
  const params = (await searchParams) ?? {};
  const planIntent = isHostedMode() ? parsePlanIntent(params.plan, params.interval) : null;
  // Sign-up CTAs on the marketing site link here unconditionally; a visitor
  // who is already signed in goes to the dashboard, as on /login, or, with
  // a Workspace, straight to checkout for the plan they picked: someone
  // already using the product who picks a plan is upgrading.
  const user = await getSessionUser();
  if (user) {
    if (!planIntent) redirect("/inbox");
    // No Workspace yet (sign-up done, onboarding abandoned): checkout needs
    // one, so finish onboarding first and carry the pick along.
    const membership = await getPrimaryMembership(user.id);
    redirect(membership ? planCheckoutPath(planIntent) : planOnboardingPath(planIntent));
  }
  const providers = enabledSocialProviders();
  const socialError =
    providers.length > 0 && typeof params.error === "string"
      ? { code: params.error, provider: parseSocialProvider(params.provider) ?? "github" }
      : null;
  // Self-hosted first run (FR-HOST-01): once the single Workspace exists,
  // registration closes — additional users arrive by invitation.
  if (!isHostedMode()) {
    const workspaceCount = await prisma.workspace.count();
    if (workspaceCount > 0) {
      return (
        <div className="text-center">
          <h1 className="text-[1.375rem] font-medium text-heading">Registration is closed</h1>
          <p className="mt-2 text-sm text-muted">
            This {siteConfig.name} installation already has a workspace. Ask your administrator for an
            invitation.
          </p>
        </div>
      );
    }
    return <RegisterForm providers={providers} socialError={socialError} />;
  }
  // Hosted sign-up starts on Free and never asks for a card; say so where
  // the visitor decides. A picked paid plan has its own notice instead: it
  // also starts on Free, and its checkout is offered after the first test
  // message.
  const freeConversations = PLANS.free.monthlyConversations;
  const freePlanNote =
    planIntent || freeConversations === null
      ? null
      : `Free for ${formatCount(freeConversations)} conversations a month. No card needed.`;
  return (
    <RegisterForm
      legalLinks={publicLegalLinks()}
      planIntent={planIntent}
      freePlanNote={freePlanNote}
      providers={providers}
      socialError={socialError}
    />
  );
}
