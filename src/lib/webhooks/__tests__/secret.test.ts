import { afterEach, describe, expect, it } from "vitest";

import { decryptWebhookSecret, encryptWebhookSecret, generateWebhookSecret } from "@/lib/webhooks/secret";

const original = process.env.WEBHOOK_SECRET_KEY;
afterEach(() => {
  if (original === undefined) delete process.env.WEBHOOK_SECRET_KEY;
  else process.env.WEBHOOK_SECRET_KEY = original;
});

describe("webhook secret storage", () => {
  it("round-trips, never stores the plaintext, and uses a fresh IV each time", () => {
    const secret = generateWebhookSecret();
    expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/u);
    const a = encryptWebhookSecret(secret);
    const b = encryptWebhookSecret(secret);
    expect(a).not.toContain(secret.slice(6));
    expect(a).not.toBe(b);
    expect(decryptWebhookSecret(a)).toBe(secret);
  });

  it("returns null for tampered values and values written under another key", () => {
    process.env.WEBHOOK_SECRET_KEY = "key-one";
    const stored = encryptWebhookSecret("whsec_x");
    const [v, iv, tag, data] = stored.split(".");
    expect(decryptWebhookSecret([v, iv, tag, `${data.slice(0, -2)}AA`].join("."))).toBeNull();
    expect(decryptWebhookSecret("garbage")).toBeNull();
    process.env.WEBHOOK_SECRET_KEY = "key-two";
    expect(decryptWebhookSecret(stored)).toBeNull();
  });
});
