import Link from "next/link";
import { notFound } from "next/navigation";
import { format } from "date-fns";

import { MailSetupPanel } from "@/app/mail-setup/mail-setup-panel";
import { DomainAllowlistWarning } from "@/components/domain-allowlist-warning";
import { Alert } from "@/components/ui/alert";
import { InfoTip } from "@/components/ui/info-tip";
import { appConfig } from "@/lib/config";
import { countSnapshotsForProduct } from "@/lib/diagnostics/store";
import { domainAllowlistStatus } from "@/lib/domain-allowlist";
import { countFailedReplies, lastInboundReceived } from "@/lib/email/delivery";
import { getMailDomainState } from "@/lib/email/mail-domain";
import { isOutboundEmailConfigured, managedSender } from "@/lib/email/outbound";
import { ESCALATION_MAX_MINUTES, ESCALATION_MIN_MINUTES } from "@/lib/escalation";
import { formatRelativeTime } from "@/lib/format";
import { isHostedMode } from "@/lib/hosting";
import { getInstallSignals } from "@/lib/install-signals";
import { getDiagnosticsEnabler, getProductForWorkspace } from "@/lib/products";
import { DEFAULT_WIDGET_GREETING } from "@/lib/widget-greeting";
import { requireWorkspace } from "@/lib/workspace";
import { AlertsForm } from "./alerts-form";
import { ArchiveButton } from "./archive-button";
import { ContactForm } from "./contact-form";
import { CustomerDetails } from "./customer-details";
import { Diagnostics } from "./diagnostics";
import { DomainsForm } from "./domains-form";
import { GreetingForm } from "./greeting-form";
import { Install } from "./install";
import { NameForm } from "./name-form";
import { SettingGroup, SettingRow } from "./setting-row";
import { SupportAddress } from "./support-address";
import { VerifiedCustomers } from "./verified-customers";

export const metadata = { title: "Product settings" };

/**
 * Product settings: one list, each row showing its current value and opening
 * in place (docs/design/product-settings.md). Agents can read the list too,
 * so secrets must not cross to the browser for them: the identity secret is
 * only passed on for Admins (FR-CTX-03).
 */
export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireWorkspace(`/settings/products/${id}`);
  const workspaceId = ctx.workspace.id;
  const product = await getProductForWorkspace(workspaceId, id);
  if (!product) notFound();

  const [enabler, snapshots, lastReceived, failedReplies, signals, mailDomain] = await Promise.all([
    getDiagnosticsEnabler({ workspaceId, productId: id }),
    countSnapshotsForProduct(workspaceId, id),
    lastInboundReceived(workspaceId, id),
    countFailedReplies(workspaceId, id),
    getInstallSignals({ workspaceId, productId: id }),
    getMailDomainState(ctx, id),
  ]);

  const isAdmin = ctx.role === "ADMIN";
  const archived = product.archivedAt !== null;
  const canManage = isAdmin && !archived;
  const now = new Date();
  const domains = product.domains.map((d) => d.domain);
  const loaded = signals?.loaded ?? [];
  const rejected = signals?.rejected ?? [];
  const snippet = `<script\n  async\n  src="${appConfig.url}/widget.js"\n  data-key="${product.widgetPublicKey}"\n></script>`;

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="min-w-0 text-2xl font-semibold break-words text-heading">{product.name}</h1>
        <Link href="/settings/products" className="text-sm font-medium">
          All products
        </Link>
      </header>

      {archived ? (
        <Alert color="secondary" title="This product is archived">
          Its chat, email and contact form are off.
          {isAdmin ? (
            <div className="mt-3">
              <ArchiveButton productId={id} archived />
            </div>
          ) : null}
        </Alert>
      ) : null}
      {failedReplies > 0 ? (
        <Alert color="danger">
          {failedReplies === 1 ? "1 reply was" : `${failedReplies} replies were`} not delivered in the last 30 days.{" "}
          <Link href="/inbox" className="font-medium underline">
            Open inbox
          </Link>
        </Alert>
      ) : null}
      {isAdmin ? null : <p className="text-sm text-body">Only workspace admins can change these settings.</p>}

      <SettingGroup title="Chat widget">
        <SettingRow
          id="name"
          label="Name and colour"
          value={
            <>
              <span
                aria-hidden
                className="me-2 inline-block size-3.5 rounded align-[-2px]"
                style={{ backgroundColor: product.primaryColor }}
              />
              {product.name}
            </>
          }
        >
          {isAdmin ? <NameForm product={{ id, name: product.name, primaryColor: product.primaryColor }} /> : null}
        </SettingRow>
        <SettingRow id="greeting" label="Greeting" value={product.greeting ?? DEFAULT_WIDGET_GREETING}>
          {isAdmin ? (
            <GreetingForm
              product={{
                id,
                name: product.name,
                widgetPublicKey: product.widgetPublicKey,
                greeting: product.greeting,
              }}
            />
          ) : null}
        </SettingRow>
        <SettingRow
          id="domains"
          label="Allowed domains"
          value={
            domainAllowlistStatus(domains) === "none" ? (
              <span className="text-warning">None, so the chat is hidden</span>
            ) : (
              domains.join(", ")
            )
          }
        >
          {isAdmin ? (
            <DomainsForm productId={id} domains={product.domains.map((d) => ({ id: d.id, domain: d.domain }))} />
          ) : null}
        </SettingRow>
        <SettingRow
          id="install"
          label="Install"
          value={
            rejected[0] ? (
              <span className="text-warning">Blocked on {rejected[0].host}</span>
            ) : loaded[0] ? (
              `Loaded on ${loaded[0].host} ${formatRelativeTime(loaded[0].lastSeenAt, now)}`
            ) : (
              "Not on your site yet"
            )
          }
        >
          <div className="space-y-6">
            {archived ? null : <DomainAllowlistWarning productId={id} domains={domains} />}
            <Install
              productId={id}
              snippet={snippet}
              canManage={canManage}
              now={now.toISOString()}
              loaded={loaded.map((r) => ({ host: r.host, lastSeenAt: r.lastSeenAt.toISOString() }))}
              rejected={rejected.map((r) => ({
                host: r.host,
                lastSeenAt: r.lastSeenAt.toISOString(),
                sibling: r.sibling,
              }))}
            />
          </div>
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="Email">
        <SettingRow
          id="support-address"
          label="Support address"
          value={product.supportEmail ?? (lastReceived ? "Receiving email" : "Not set up")}
        >
          {isAdmin ? (
            <SupportAddress
              productId={id}
              supportEmail={product.supportEmail}
              inboundEmail={product.inboundEmail}
              sender={`${product.name} Support <${managedSender()}>`}
              received={lastReceived ? formatRelativeTime(lastReceived.createdAt, now) : null}
            />
          ) : null}
        </SettingRow>
        <SettingRow
          id="mail-domain"
          label="Mail domain"
          value={
            mailDomain ? (
              mailDomain.status === "verified" ? (
                mailDomain.domain
              ) : (
                <span className="text-warning">{mailDomain.domain} is not verified</span>
              )
            ) : (
              "Not set up"
            )
          }
        >
          {isAdmin ? (
            <MailSetupPanel
              productId={id}
              domain={
                mailDomain && {
                  name: mailDomain.domain,
                  verified: mailDomain.status === "verified",
                  records: mailDomain.records,
                }
              }
            />
          ) : null}
        </SettingRow>
        <SettingRow
          id="alerts"
          label="Alerts for unanswered messages"
          value={product.escalationEnabled ? `After ${product.escalationAfterMinutes} minutes` : "Off"}
        >
          {isAdmin ? (
            <AlertsForm
              productId={id}
              enabled={product.escalationEnabled}
              afterMinutes={product.escalationAfterMinutes}
              minMinutes={ESCALATION_MIN_MINUTES}
              maxMinutes={ESCALATION_MAX_MINUTES}
              mailConfigured={isOutboundEmailConfigured()}
            />
          ) : null}
        </SettingRow>
      </SettingGroup>

      <SettingGroup title="For developers">
        <SettingRow id="customer-details" label="Customer details" value="Code for your app">
          <CustomerDetails />
        </SettingRow>
        <SettingRow id="contact-form" label="Contact form" value={product.formPublicKey ? "On" : "Off"}>
          {product.formPublicKey || canManage ? (
            <ContactForm productId={id} formKey={product.formPublicKey} canManage={canManage} />
          ) : null}
        </SettingRow>
        <SettingRow id="verified-customers" label="Verified customers" value={product.identitySecret ? "On" : "Off"}>
          {isAdmin && (product.identitySecret || canManage) ? (
            <VerifiedCustomers productId={id} secret={product.identitySecret} canManage={canManage} />
          ) : null}
        </SettingRow>
        <SettingRow
          id="diagnostics"
          label="Browser diagnostics"
          value={product.diagnosticsEnabledAt ? "On" : "Off"}
        >
          {canManage || (isAdmin && snapshots > 0) ? (
            <Diagnostics
              productId={id}
              productName={product.name}
              enabled={product.diagnosticsEnabledAt !== null}
              enabledBy={enabler ? `${enabler.name} on ${format(enabler.at, "d MMM yyyy")}` : null}
              collected={snapshots > 0}
              hosted={isHostedMode()}
              archived={archived}
            />
          ) : null}
        </SettingRow>
      </SettingGroup>

      {canManage ? (
        <div className="flex items-center gap-2">
          <ArchiveButton productId={id} archived={false} />
          <InfoTip label="About archiving">
            The chat, email and contact form stop working. You can still read the conversations, and you can unarchive
            the product later.
          </InfoTip>
        </div>
      ) : null}
    </div>
  );
}
