import { redirect } from "next/navigation";

import { CopyButton } from "@/components/copy-button";
import { DomainAllowlistWarning } from "@/components/domain-allowlist-warning";
import { siteConfig } from "@/config/site";
import { requireWorkspace } from "@/lib/workspace";
import { prisma } from "@/lib/prisma";
import { appConfig } from "@/lib/config";
import { issueWidgetTestToken } from "@/lib/onboarding";
import { planOfferFor } from "@/lib/plan-offer";
import { WizardShell } from "../wizard-shell";
import { WaitingCard } from "./waiting-card";

export const metadata = { title: "Install the widget" };

export default async function InstallStepPage() {
  const ctx = await requireWorkspace("/onboarding/install");
  const [product, firstConversation] = await Promise.all([
    prisma.product.findFirst({
      where: { workspaceId: ctx.workspace.id },
      include: { domains: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.conversation.findFirst({ where: { workspaceId: ctx.workspace.id }, select: { id: true } }),
  ]);
  if (!product) redirect("/onboarding/product");
  // The wizard's install-and-test step is finished once its first message
  // arrived: revisiting "Get started" then means growing the Workspace, not
  // reinstalling a widget that already runs. Send those visits to the
  // add-Product flow (the checklist's "New Product" destination).
  if (firstConversation) redirect("/settings/products");

  const snippet = `<script\n  async\n  src="${appConfig.url}/widget.js"\n  data-key="${product.widgetPublicKey}"\n></script>`;
  // The paid plan picked at sign-up, offered once the test message arrives.
  const offer = planOfferFor(ctx);
  const { token } = issueWidgetTestToken(product.id);
  // Empty on a server without a signing secret, which has no test page.
  const testUrl = token
    ? `/widget-preview?key=${encodeURIComponent(product.widgetPublicKey)}&testToken=${encodeURIComponent(token)}`
    : null;

  return (
    <WizardShell step={3} heading="Install the widget">
      <div className="space-y-6">
        <DomainAllowlistWarning productId={product.id} domains={product.domains.map((d) => d.domain)} />
        <section className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="text-sm font-medium text-heading">Paste this before &lt;/body&gt;</h2>
            <a
              href={siteConfig.widgetIntegrationGuideUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-primary hover:underline"
            >
              Next.js, React and other setups
            </a>
          </div>
          <div className="flex flex-col items-start gap-3 rounded-lg bg-surface-2 p-3 sm:flex-row sm:items-center">
            <pre className="w-full min-w-0 flex-1 overflow-x-auto font-mono text-xs leading-relaxed">
              <code>{snippet}</code>
            </pre>
            <CopyButton value={snippet} failedLabel="Copy failed, select the text manually" />
          </div>
        </section>

        <WaitingCard
          productId={product.id}
          testUrl={testUrl}
          planOffer={offer ? { plan: offer.intent.plan, planName: offer.planName, href: offer.href } : null}
        />
      </div>
    </WizardShell>
  );
}
