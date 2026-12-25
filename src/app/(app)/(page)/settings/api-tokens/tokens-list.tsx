import { format } from "date-fns";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { API_TOKEN_PREFIX, type ApiTokenSummary } from "@/lib/api-tokens";
import { revokeApiTokenAction } from "./actions";
import { EditTokenScopes } from "./edit-token-scopes";
import { describeScopes } from "./scope-labels";

type TokenState = "active" | "expired" | "revoked";

function tokenState(token: ApiTokenSummary): TokenState {
  if (token.revokedAt) return "revoked";
  if (token.expiresAt && token.expiresAt.getTime() <= Date.now()) return "expired";
  return "active";
}

const formatDate = (date: Date) => format(date, "d MMM yyyy");

export function TokensList({ tokens }: { tokens: ApiTokenSummary[] }) {
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {tokens.map((token) => {
        const state = tokenState(token);
        return (
          <li key={token.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <p className="break-all font-medium text-heading">{token.name}</p>
                {state === "active" ? null : (
                  <Badge variant="light" color="secondary">
                    {state === "revoked" ? "Revoked" : "Expired"}
                  </Badge>
                )}
              </div>
              <p className="text-muted">
                <code className="font-mono">
                  {API_TOKEN_PREFIX}…{token.lastFour}
                </code>
              </p>
              <p className="text-xs text-muted" data-testid="token-scopes">
                {describeScopes(token.scopes)}
              </p>
              <p className="text-xs text-muted">
                {token.lastUsedAt ? `Last used ${formatDate(token.lastUsedAt)}` : "Never used"}
                {token.expiresAt && state === "active" ? `, expires ${formatDate(token.expiresAt)}` : ""}
              </p>
            </div>
            {state === "active" ? (
              <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
                <EditTokenScopes tokenId={token.id} tokenName={token.name} scopes={token.scopes} />
                <form action={revokeApiTokenAction}>
                  <input type="hidden" name="tokenId" value={token.id} />
                  <Button type="submit" variant="text" color="danger" size="sm" aria-label={`Revoke ${token.name}`}>
                    Revoke
                  </Button>
                </form>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
