import { redirect } from "next/navigation";

import { requireWorkspace } from "@/lib/workspace";
import { prisma } from "@/lib/prisma";
import { shouldAskSignupSource, SIGNUP_SOURCES } from "@/lib/signup-source";
import { WizardShell } from "../wizard-shell";
import { DomainStepForm } from "./domain-step-form";

export const metadata = { title: "Allowed domains" };

export default async function DomainStepPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const ctx = await requireWorkspace("/onboarding/domain");
  const product = await prisma.product.findFirst({
    where: { workspaceId: ctx.workspace.id },
    include: { domains: true },
    orderBy: { createdAt: "asc" },
  });
  if (!product) redirect("/onboarding/product");

  // Hosted only, and only until answered (src/lib/signup-source.ts).
  const askSignupSource = await shouldAskSignupSource(ctx.user.id);

  return (
    <WizardShell step={2} heading="Where will the widget run?">
      <DomainStepForm
        existingDomains={product.domains.map((d) => d.domain)}
        error={error === "invalid" ? "Enter a hostname like app.example.com." : error}
        signupSources={askSignupSource ? SIGNUP_SOURCES : null}
      />
    </WizardShell>
  );
}
