import { afterEach, describe, expect, it } from "vitest";

import { checkWebhookUrl, checkWebhookUrlShape, isPublicAddress, resolvePublicAddresses } from "@/lib/webhooks/url-guard";

const answers = (...addresses: string[]) => async () => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

afterEach(() => {
  delete process.env.WEBHOOK_ALLOWED_HOSTS;
});

describe("isPublicAddress", () => {
  it.each([
    "127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.2", "169.254.169.254", "100.64.0.1", "0.0.0.0",
    "224.0.0.1", "255.255.255.255", "198.18.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:10.0.0.1",
    "::ffff:127.0.0.1", "::ffff:a00:1", "::ffff:7f00:1", "64:ff9b::a00:1", "2001:db8::1", "not-an-ip",
  ])("refuses %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(["93.184.215.14", "1.1.1.1", "2606:4700:4700::1111", "::ffff:93.184.215.14"])("accepts %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

describe("checkWebhookUrlShape", () => {
  it.each([
    ["http://hooks.example.com/x", "https"],
    ["https://user:pw@hooks.example.com/x", "user name"],
    ["https://hooks.example.com:22/x", "port"],
    ["https://localhost/x", "public"],
    ["https://printer.local/x", "public"],
    ["https://metadata.google.internal/x", "public"],
    ["https://intranet/x", "public"],
    ["https://10.0.0.5/x", "public"],
    ["https://[::1]/x", "public"],
    ["not a url", "not valid"],
  ])("refuses %s", (raw, message) => {
    const result = checkWebhookUrlShape(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain(message);
  });

  it("accepts a public https URL on 443 or a high port and drops the fragment", () => {
    const result = checkWebhookUrlShape("https://hooks.example.com:8443/in?x=1#frag");
    expect(result.ok && result.url.toString()).toBe("https://hooks.example.com:8443/in?x=1");
  });
});

describe("resolvePublicAddresses", () => {
  it("refuses a host when any answer is private (one bad record is enough)", async () => {
    expect((await resolvePublicAddresses("hooks.example.com", answers("93.184.215.14", "10.0.0.1"))).ok).toBe(false);
    expect((await resolvePublicAddresses("hooks.example.com", answers("93.184.215.14"))).ok).toBe(true);
  });

  it("refuses a host that does not resolve", async () => {
    const result = await resolvePublicAddresses("nowhere.example.com", async () => {
      throw new Error("ENOTFOUND");
    });
    expect(result).toEqual({ ok: false, error: "The URL's host name could not be resolved." });
  });

  it("lets an operator allow-list a named private host, and nothing else", async () => {
    process.env.WEBHOOK_ALLOWED_HOSTS = "receiver.lan, other.lan";
    expect((await resolvePublicAddresses("receiver.lan", answers("192.168.1.50"))).ok).toBe(true);
    expect((await resolvePublicAddresses("sneaky.lan", answers("192.168.1.50"))).ok).toBe(false);
    expect((await checkWebhookUrl("https://receiver.lan/hook", answers("192.168.1.50"))).ok).toBe(true);
    // Still https only.
    expect((await checkWebhookUrl("http://receiver.lan/hook", answers("192.168.1.50"))).ok).toBe(false);
  });
});
