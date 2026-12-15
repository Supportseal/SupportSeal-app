import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isOutboundEmailConfigured, sendSystemEmail, setTransportForTest, type OutboundPayload } from "@/lib/email/outbound";
import {
  buildSesSendEmailBody,
  sesMessageIdHeader,
  sesTransport,
  setSesSendForTest,
  signAwsRequest,
} from "@/lib/email/providers/ses";

// AWS Signature Version 4 test suite vectors (get-vanilla, post-vanilla).
const vector = {
  host: "example.amazonaws.com",
  path: "/",
  headers: {},
  body: "",
  region: "us-east-1",
  service: "service",
  accessKeyId: "AKIDEXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
  now: new Date("2015-08-30T12:36:00Z"),
};

const env = {
  EMAIL_PROVIDER: "ses",
  SES_REGION: "ap-southeast-2",
  SES_ACCESS_KEY_ID: "AKIDEXAMPLE",
  SES_SECRET_ACCESS_KEY: "secret",
  SES_CONFIGURATION_SET: "supportseal",
};

const reply: OutboundPayload = {
  from: '"Acme Support" <no-reply@supportseal.app>',
  to: "customer@example.com",
  subject: "Re: [SS-12] Login\r\nBcc: x@evil.test",
  text: "Hello",
  headers: {
    "X-SupportSeal": "supportseal.app",
    "Reply-To": "reply+tok123@supportseal.app",
    "Message-ID": "<ours@supportseal.app>",
    "In-Reply-To": "<abc@mail.example.com>",
    References: "<root@mail.example.com> <abc@mail.example.com>",
  },
  attachments: [{ filename: "log.txt", contentType: "text/plain", content: Buffer.from("hi") }],
};

describe("signAwsRequest", () => {
  it("matches the AWS get-vanilla and post-vanilla signatures", () => {
    expect(signAwsRequest({ ...vector, method: "GET" })).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    );
    expect(signAwsRequest({ ...vector, method: "POST" })).toContain(
      "Signature=5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b",
    );
  });
});

describe("buildSesSendEmailBody", () => {
  it("moves Reply-To to ReplyToAddresses, drops headers SES owns and keeps threading headers", () => {
    const body = buildSesSendEmailBody(reply, "supportseal");
    expect(body.ReplyToAddresses).toEqual(["reply+tok123@supportseal.app"]);
    expect(body.Content.Simple.Headers).toEqual([
      { Name: "X-SupportSeal", Value: "supportseal.app" },
      { Name: "In-Reply-To", Value: "<abc@mail.example.com>" },
      { Name: "References", Value: "<root@mail.example.com> <abc@mail.example.com>" },
    ]);
    expect(body.Content.Simple.Subject.Data).toBe("Re: [SS-12] Login Bcc: x@evil.test");
    expect(body.Destination).toEqual({ ToAddresses: ["customer@example.com"] });
    expect(body.ConfigurationSetName).toBe("supportseal");
    expect(body).not.toHaveProperty("ListManagementOptions");
  });

  it("drops header values SES would refuse and trims long References to the newest ids", () => {
    const ids = Array.from({ length: 40 }, (_, i) => `<message-${i}-${"x".repeat(20)}@mail.example.com>`);
    const body = buildSesSendEmailBody(
      { ...reply, headers: { "In-Reply-To": "<ünicode@mail.example.com>", References: ids.join(" ") } },
      "supportseal",
    );
    const headers = body.Content.Simple.Headers ?? [];
    expect(headers.map((h) => h.Name)).toEqual(["References"]);
    const kept = headers[0].Value;
    expect(kept.length).toBeLessThanOrEqual(996 - "References".length);
    expect(kept.length).toBeGreaterThan(900);
    expect(kept.endsWith(ids[39])).toBe(true);
    expect(kept).not.toContain(ids[0]);
    // A single long Message-ID SES accepts is kept whole; one it cannot accept is dropped.
    const long = `<${"a".repeat(900)}@x>`;
    const kept1 = buildSesSendEmailBody({ ...reply, headers: { "In-Reply-To": long, References: `<${"b".repeat(1000)}@x>` } }, "s");
    expect(kept1.Content.Simple.Headers).toEqual([{ Name: "In-Reply-To", Value: long }]);
  });

  it("sends attachments as base64 parts", () => {
    expect(buildSesSendEmailBody(reply, "supportseal").Content.Simple.Attachments).toEqual([
      {
        RawContent: Buffer.from("hi").toString("base64"),
        FileName: "log.txt",
        ContentType: "text/plain",
        ContentDisposition: "ATTACHMENT",
        ContentTransferEncoding: "BASE64",
      },
    ]);
  });

  it("adds the HTML part only when there is one", () => {
    const plain = buildSesSendEmailBody({ ...reply, attachments: undefined }, "supportseal");
    expect(plain.Content.Simple.Body).toEqual({ Text: { Data: "Hello", Charset: "UTF-8" } });
    expect(plain.Content.Simple).not.toHaveProperty("Attachments");
    const html = buildSesSendEmailBody({ ...reply, html: "<p>Hello</p>" }, "supportseal");
    expect(html.Content.Simple.Body.Html).toEqual({ Data: "<p>Hello</p>", Charset: "UTF-8" });
  });
});

describe("sesMessageIdHeader", () => {
  it("returns the Message-ID SES stamps on the mail", () => {
    expect(sesMessageIdHeader("0108-abc", "ap-southeast-2")).toBe("<0108-abc@ap-southeast-2.amazonses.com>");
    expect(sesMessageIdHeader("0100-abc", "us-east-1")).toBe("<0100-abc@email.amazonses.com>");
  });
});

describe("sesTransport", () => {
  it("is off unless EMAIL_PROVIDER=ses", () => {
    expect(sesTransport({ ...env, EMAIL_PROVIDER: "" })).toBeNull();
    expect(sesTransport({ ...env, EMAIL_PROVIDER: "sendgrid" })).toBeNull();
  });

  it("posts a signed request and returns SES's Message-ID header", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ MessageId: "0108-xyz" }), { status: 200 }));
    const transport = sesTransport(env, fetchMock as unknown as typeof fetch);
    await expect(transport!.send(reply)).resolves.toEqual({ messageId: "<0108-xyz@ap-southeast-2.amazonses.com>" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe("https://email.ap-southeast-2.amazonaws.com/v2/email/outbound-emails");
    expect(init.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/ap-southeast-2\/ses\/aws4_request, SignedHeaders=content-type;host;x-amz-date,/u,
    );
  });

  it("throws SES's error type and message, and never sends without the configuration set", async () => {
    const refused = vi.fn(
      async () =>
        new Response(JSON.stringify({ message: "Email address is not verified." }), {
          status: 400,
          headers: { "x-amzn-errortype": "MessageRejected:http://internal" },
        }),
    );
    await expect(sesTransport(env, refused as unknown as typeof fetch)!.send(reply)).rejects.toThrow(
      "ses send failed (400 MessageRejected): Email address is not verified.",
    );
    const denied = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            message:
              "User: arn:aws:iam::841460342220:user/supportseal-ses-sender is not authorized to perform: ses:SendEmail on resource: arn:aws:ses:ap-southeast-2:841460342220:identity/supportseal.app",
          }),
          { status: 403, headers: { "x-amzn-errortype": "AccessDeniedException" } },
        ),
    );
    const error = await sesTransport(env, denied as unknown as typeof fetch)!.send(reply).catch((e: Error) => e);
    expect(String(error)).toContain("ses send failed (403 AccessDeniedException): User: [arn] is not authorized");
    expect(String(error)).not.toMatch(/841460342220|supportseal-ses-sender/u);
    const neverCalled = vi.fn();
    await expect(
      sesTransport({ ...env, SES_CONFIGURATION_SET: "" }, neverCalled as unknown as typeof fetch)!.send(reply),
    ).rejects.toThrow(/SES_CONFIGURATION_SET/u);
    expect(neverCalled).not.toHaveBeenCalled();
  });

  it("names SES when the request itself fails", async () => {
    const offline = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(sesTransport(env, offline as unknown as typeof fetch)!.send(reply)).rejects.toThrow(
      "ses send failed: fetch failed",
    );
  });
});

describe("outbound provider order", () => {
  const keys = ["EMAIL_PROVIDER", "SENDGRID_API_KEY", "SMTP_URL", ...Object.keys(env)];
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of keys) saved[key] = process.env[key];
    for (const key of keys) delete process.env[key];
    setTransportForTest(null);
  });

  afterEach(() => {
    setSesSendForTest(null);
    vi.unstubAllGlobals();
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it("uses SES, never SendGrid, when EMAIL_PROVIDER=ses", async () => {
    Object.assign(process.env, env, { SENDGRID_API_KEY: "SG.still-set" });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ MessageId: "m" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    expect(isOutboundEmailConfigured()).toBe(true);
    await expect(sendSystemEmail({ to: "admin@example.com", subject: "Allowance", text: "Hi" })).resolves.toEqual({
      ok: true,
      delivered: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("amazonaws.com");
  });

  it("is not ready when SES is chosen but its settings are incomplete", () => {
    Object.assign(process.env, { EMAIL_PROVIDER: "ses", SENDGRID_API_KEY: "SG.still-set", SES_REGION: "ap-southeast-2" });
    expect(isOutboundEmailConfigured()).toBe(false);
  });

  it("reports an SES refusal without trying SendGrid", async () => {
    Object.assign(process.env, env, { SENDGRID_API_KEY: "SG.still-set" });
    const fetchMock = vi.fn(async () => new Response("{}", { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendSystemEmail({ to: "admin@example.com", subject: "Allowance", text: "Hi" });
    expect(result).toMatchObject({ ok: false, delivered: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
