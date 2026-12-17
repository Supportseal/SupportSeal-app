import { describe, expect, it, vi } from "vitest";

import { decodeEnvelopeHeader } from "@/lib/email/providers/raw-mime";

import { handleEmail, resolveRecipient, type InboundEmailMessage } from "../../../workers/inbound-email/index";

const env = { INBOUND_URL: "https://app.example/api/email/inbound", INBOUND_WEBHOOK_SECRET: "s3cret" };

function message(raw = "From: a@b.c\r\n\r\nhi", rawSize = raw.length, from = "a@b.c") {
  const setReject = vi.fn();
  const msg: InboundEmailMessage = {
    from,
    to: "reply+tok@supportseal.app",
    raw: new Response(raw).body!,
    rawSize,
    setReject,
  };
  return { msg, setReject };
}

const answer = (status: number) => vi.fn(async () => new Response("{}", { status }));

describe("inbound email worker", () => {
  it("posts the raw message with the secret and envelope recipient", async () => {
    const fetchMock = answer(200);
    const { msg, setReject } = message();
    await handleEmail(msg, env, fetchMock as unknown as typeof fetch);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe(env.INBOUND_URL);
    expect(init.headers).toEqual({
      "content-type": "message/rfc822",
      "x-supportseal-inbound-secret": "s3cret",
      "x-supportseal-envelope-to": "reply%2Btok%40supportseal.app",
      "x-supportseal-envelope-from": "a%40b.c",
    });
    expect(new TextDecoder().decode(init.body as ArrayBuffer)).toBe("From: a@b.c\r\n\r\nhi");
    expect(setReject).not.toHaveBeenCalled();
  });

  it("rejects unprocessable mail permanently but throws (temporary failure) on any other error", async () => {
    const bad = message();
    await handleEmail(bad.msg, env, answer(422) as unknown as typeof fetch);
    expect(bad.setReject).toHaveBeenCalled();
    for (const status of [400, 401, 500, 503]) {
      const { msg, setReject } = message();
      await expect(handleEmail(msg, env, answer(status) as unknown as typeof fetch)).rejects.toThrow(String(status));
      expect(setReject).not.toHaveBeenCalled();
    }
  });

  it("refuses oversized mail without posting, and fails temporarily when unconfigured", async () => {
    const fetchMock = answer(200);
    const big = message("x", 26 * 1024 * 1024);
    await handleEmail(big.msg, env, fetchMock as unknown as typeof fetch);
    expect(big.setReject).toHaveBeenCalledWith("Message too large.");
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(handleEmail(message().msg, { ...env, INBOUND_WEBHOOK_SECRET: "" }, fetchMock as unknown as typeof fetch)).rejects.toThrow();
  });

  it("maps an aliased public address to its product address and leaves others alone", async () => {
    const aliases = " Support@SupportSeal.app = product_abc@supportseal.app , bad-pair, =x@y.z";
    expect(resolveRecipient("support@supportseal.app", aliases)).toBe("product_abc@supportseal.app");
    expect(resolveRecipient("reply+tok@supportseal.app", aliases)).toBe("reply+tok@supportseal.app");
    expect(resolveRecipient("support@supportseal.app", undefined)).toBe("support@supportseal.app");

    const fetchMock = answer(200);
    const { msg } = message();
    await handleEmail(msg, { ...env, ADDRESS_ALIASES: "reply+tok@supportseal.app=product_abc@supportseal.app" }, fetchMock as unknown as typeof fetch);
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }])[1];
    expect(init.headers["x-supportseal-envelope-to"]).toBe("product_abc%40supportseal.app");
  });

  it("carries non-ASCII (SMTPUTF8) envelope addresses in valid header values", async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      new Request(url, init); // throws on a non-Latin-1 header value
      return new Response("{}", { status: 200 });
    });
    const { msg } = message(undefined, undefined, "δοκιμή@example.gr");
    await handleEmail(msg, env, fetchMock as unknown as typeof fetch);
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit & { headers: Record<string, string> }])[1];
    expect(decodeEnvelopeHeader(init.headers["x-supportseal-envelope-from"])).toBe("δοκιμή@example.gr");
    expect(decodeEnvelopeHeader("%E0%A4%A")).toBeNull();
  });
});
