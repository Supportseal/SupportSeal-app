"use client";

import { InfoTip } from "@/components/ui/info-tip";
import { appConfig } from "@/lib/config";
import { rotateFormKeyAction } from "../actions";
import { CodeSnippet } from "./code-snippet";
import { KeyButton } from "./key-button";

/** Server-side contact form endpoint (issue #154). */
export function ContactForm({
  productId,
  formKey,
  canManage,
}: {
  productId: string;
  formKey: string | null;
  canManage: boolean;
}) {
  const curl = `curl -X POST ${appConfig.url}/api/widget/form \\
  -H "content-type: application/json" \\
  -H "x-ss-form-key: ${formKey}" \\
  -d '{"email":"visitor@example.com","name":"Sam","subject":"Login issue","message":"I cannot log in since yesterday."}'`;

  return (
    <div className="space-y-4">
      {formKey ? (
        <CodeSnippet
          title="Send your contact form from your server"
          code={curl}
          tip={
            <InfoTip label="About the contact form">
              Each request starts a conversation, and your reply goes to the email you send. The response has a
              ticketRef to show the customer. A message can have up to 5,000 characters.
            </InfoTip>
          }
        />
      ) : null}
      {canManage ? (
        <KeyButton
          key={formKey ? "rotate" : "create"}
          productId={productId}
          action={rotateFormKeyAction}
          label={formKey ? "Rotate form key" : "Create form key"}
          done={formKey ? "Form key rotated" : "Form key created"}
          warning={
            formKey ? "Your contact form stops working until you change the key on your server." : undefined
          }
        />
      ) : null}
    </div>
  );
}
