import { describe, expect, it } from "vitest";

import { UnprocessableMailError, parseRawMimeInbound } from "@/lib/email/providers/raw-mime";

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

const raw = [
  'From: "Rivera, Sam" <Sam@FastMail.dev>',
  "To: Support <support@acme.com>",
  "Cc: product_abc@supportseal.app",
  "Subject: =?UTF-8?Q?Rechnung_f=C3=BCr_M=C3=A4rz?=",
  "Message-ID: <m1@fastmail.dev>",
  "In-Reply-To: <0100018c-abc@ap-southeast-2.amazonses.com>",
  "References: <root@mail.example.com>",
  " <0100018c-abc@ap-southeast-2.amazonses.com>",
  "Reply-To: sam.rivera@example.org",
  "Auto-Submitted: no",
  "MIME-Version: 1.0",
  'Content-Type: multipart/mixed; boundary="b1"',
  "",
  "--b1",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "The tax line is missing.",
  "--b1",
  'Content-Type: image/png; name="invoice.png"',
  'Content-Disposition: attachment; filename="invoice.png"',
  "Content-Transfer-Encoding: base64",
  "",
  png.toString("base64"),
  "--b1--",
  "",
].join("\r\n");

describe("parseRawMimeInbound", () => {
  it("maps a raw message to the inbound shape, envelope recipient first", async () => {
    const email = await parseRawMimeInbound(new TextEncoder().encode(raw), { to: "reply+tok@supportseal.app" });
    expect(email.from).toEqual({ email: "Sam@fastmail.dev", name: "Rivera, Sam" });
    expect(email.to).toEqual(["reply+tok@supportseal.app", "support@acme.com", "product_abc@supportseal.app"]);
    expect(email.subject).toBe("Rechnung für März");
    expect(email.text?.trim()).toBe("The tax line is missing.");
    expect(email.headers).toMatchObject({
      messageId: "<m1@fastmail.dev>",
      inReplyTo: "<0100018c-abc@ap-southeast-2.amazonses.com>",
      references: ["<root@mail.example.com>", "<0100018c-abc@ap-southeast-2.amazonses.com>"],
      replyTo: "sam.rivera@example.org",
      autoSubmitted: "no",
    });
    expect(email.attachments).toHaveLength(1);
    expect(email.attachments[0]).toMatchObject({ filename: "invoice.png", contentType: "image/png" });
    expect(Buffer.from(email.attachments[0].data)).toEqual(png);
  });

  it("takes the sender from the parsed address, never from a display name that looks like one", async () => {
    const spoof = raw.replace(/^From: .*$/mu, 'From: "boss <ceo@acme.com>" <attacker@evil.test>');
    const email = await parseRawMimeInbound(new TextEncoder().encode(spoof), { to: null });
    expect(email.from.email).toBe("attacker@evil.test");
  });

  it("falls back to the envelope sender, and rejects permanently with no usable sender at all", async () => {
    const noFrom = new TextEncoder().encode(raw.replace(/^From: .*\r\n/mu, ""));
    expect((await parseRawMimeInbound(noFrom, { to: null, from: "bounce@fastmail.dev" })).from.email).toBe("bounce@fastmail.dev");
    await expect(parseRawMimeInbound(noFrom, { to: null })).rejects.toBeInstanceOf(UnprocessableMailError);
  });

  it("leaves text empty for HTML-only mail, so the HTML quote markers are stripped downstream", async () => {
    const htmlOnly = [
      "From: sam@fastmail.dev",
      "To: support@acme.com",
      "Subject: Re: Invoice",
      "Content-Type: text/html; charset=utf-8",
      "",
      '<div>Thanks!</div><div class="gmail_quote">On Mon, Support wrote: old text</div>',
      "",
    ].join("\r\n");
    const email = await parseRawMimeInbound(new TextEncoder().encode(htmlOnly), { to: null });
    expect(email.text).toBeNull();
    expect(email.html).toContain('class="gmail_quote"');
  });

  it("keeps the last of repeated headers and caps the recipient list", async () => {
    const many = Array.from({ length: 80 }, (_, i) => `p${i}@example.com`).join(", ");
    const repeated = raw
      .replace("Message-ID: <m1@fastmail.dev>", "Message-ID: <first@x>\r\nMessage-ID: <last@x>")
      .replace("Cc: product_abc@supportseal.app", `Cc: ${many}`);
    const email = await parseRawMimeInbound(new TextEncoder().encode(repeated), { to: null });
    expect(email.headers.messageId).toBe("<last@x>");
    expect(email.to).toHaveLength(50);
  });
});
