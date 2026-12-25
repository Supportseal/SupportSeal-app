import { redirect } from "next/navigation";

import { InfoTip } from "@/components/ui/info-tip";
import { listApiTokens } from "@/lib/api-tokens";
import { requireWorkspace } from "@/lib/workspace";
import { SettingsHeader } from "../settings-header";
import { CreateTokenDialog } from "./create-token-dialog";
import { TokensList } from "./tokens-list";

export const metadata = { title: "API tokens" };

export default async function ApiTokensPage() {
  const ctx = await requireWorkspace("/settings/api-tokens");
  if (ctx.role !== "ADMIN") redirect("/settings/team");
  const tokens = await listApiTokens(ctx.workspace.id);

  return (
    <div className="space-y-6">
      <SettingsHeader
        title="API tokens"
        tip={
          <InfoTip label="About API tokens">
            A token gives an AI agent or a script access to every product in this workspace.
          </InfoTip>
        }
        action={<CreateTokenDialog />}
      />
      {tokens.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-8 text-center font-medium text-heading">
          No API tokens yet
        </p>
      ) : (
        <TokensList tokens={tokens} />
      )}
    </div>
  );
}
