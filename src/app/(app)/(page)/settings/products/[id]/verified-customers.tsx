"use client";

import { CopyButton } from "@/components/copy-button";
import { InfoTip } from "@/components/ui/info-tip";
import { rotateIdentitySecretAction } from "../actions";
import { CodeSnippet } from "./code-snippet";
import { KeyButton } from "./key-button";

const SIGNING_CODE = `const crypto = require("node:crypto");

// On your server, for the signed-in user:
const userHash = crypto
  .createHmac("sha256", process.env.SUPPORTSEAL_IDENTITY_SECRET)
  .update(user.id) // exactly the id you pass to identify()
  .digest("hex");

// Then on the page:
window.SupportSealWidget.q.push([
  "identify", { id: user.id, email: user.email, name: user.name, userHash },
]);`;

/**
 * Verified identity (issue #20): the server secret that signs identify()
 * user ids. Admins only: the page must not pass the secret to anyone else
 * (FR-CTX-03).
 */
export function VerifiedCustomers({
  productId,
  secret,
  canManage,
}: {
  productId: string;
  secret: string | null;
  canManage: boolean;
}) {
  return (
    <div className="space-y-6">
      {secret ? (
        <>
          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <h3 className="text-sm font-medium text-heading">Secret</h3>
              <InfoTip label="About the secret">
                Keep it on your server. Anyone who has it can pretend to be any of your customers.
              </InfoTip>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 font-mono text-sm break-all text-body select-all">{secret}</code>
              <CopyButton value={secret} label="Copy secret" />
            </div>
          </div>
          <CodeSnippet
            title="Sign the customer's id"
            code={SIGNING_CODE}
            tip={
              <InfoTip label="About verified customers">
                The conversation shows a Verified badge, and the customer can continue a chat from the last 14 days on
                another device. Only the id is verified, not the email or name.
              </InfoTip>
            }
          />
        </>
      ) : null}
      {canManage ? (
        <KeyButton
          key={secret ? "rotate" : "create"}
          productId={productId}
          action={rotateIdentitySecretAction}
          label={secret ? "Rotate secret" : "Create secret"}
          done={secret ? "Secret rotated" : "Secret created"}
          warning={
            secret ? "Customers show as not verified until you change the secret on your server." : undefined
          }
        />
      ) : null}
    </div>
  );
}
