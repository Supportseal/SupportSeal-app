import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Webhook signing secrets (docs/agent-api-plan.md "Signing", AA12). The
 * server must sign with the secret, so it cannot be hashed; it is stored with
 * AES-256-GCM under a key from WEBHOOK_SECRET_KEY when set, otherwise one
 * derived from BETTER_AUTH_SECRET. Changing whichever key is in use makes
 * existing secrets unreadable: their deliveries fail until each endpoint's
 * secret is rotated (documented in docs/api-quickstart.md, step 12).
 */

export const WEBHOOK_SECRET_PREFIX = "whsec_";
const KEY_CONTEXT = "supportseal:webhook-secret:v1";
const VERSION = "v1";

let cachedFor: string | undefined;
let cachedKey: Buffer | undefined;

function encryptionKey(): Buffer {
  const material =
    process.env.WEBHOOK_SECRET_KEY?.trim() ||
    process.env.BETTER_AUTH_SECRET?.trim() ||
    (process.env.NODE_ENV === "production" ? "" : "supportseal-dev-webhook-secret");
  if (!material) throw new Error("WEBHOOK_SECRET_KEY or BETTER_AUTH_SECRET is required to store webhook secrets");
  if (cachedFor !== material || cachedKey === undefined) {
    cachedKey = Buffer.from(hkdfSync("sha256", material, "", KEY_CONTEXT, 32));
    cachedFor = material;
  }
  return cachedKey;
}

export function generateWebhookSecret(): string {
  return `${WEBHOOK_SECRET_PREFIX}${randomBytes(32).toString("base64url")}`;
}

export function encryptWebhookSecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

/** Null when the stored value was written under another key or is damaged. */
export function decryptWebhookSecret(stored: string): string | null {
  const [version, iv, tag, data] = stored.split(".");
  if (version !== VERSION || !iv || !tag || !data) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}
