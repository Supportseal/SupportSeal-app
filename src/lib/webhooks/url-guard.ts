import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * SSRF guard for webhook targets (docs/agent-api-plan.md "SSRF protection",
 * AA14). A target must be HTTPS without credentials, on 443 or an
 * unprivileged port, and every address its hostname resolves to must be
 * public. Checked when an endpoint is saved and again, address by address,
 * when each delivery connects (src/lib/webhooks/send.ts pins the checked
 * address). WEBHOOK_ALLOWED_HOSTS (comma-separated hostnames) lets a
 * self-hosted operator reach named private receivers; there is no switch that
 * turns the guard off.
 */

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  // IPv4-mapped (::ffff:0:0/96) is left out on purpose: BlockList applies such a rule to every IPv4
  // address. isPublicAddress unwraps mapped addresses and judges the IPv4 inside instead.
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64],
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

const BLOCKED_HOSTNAMES = /^(localhost|metadata|metadata\.google\.internal|instance-data)$|\.(localhost|local|internal|localdomain|home\.arpa)$/u;

/** IPv4-mapped IPv6 (`::ffff:10.0.0.1`) is judged as the IPv4 address it carries. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 6) {
    // Canonical form first, so `::ffff:a00:1` and `::ffff:10.0.0.1` read the same.
    const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1).toLowerCase();
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/u.exec(canonical);
    if (hex) {
      const [hi, lo] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
      return isPublicAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/u.exec(canonical)?.[1];
    if (dotted) return isPublicAddress(dotted);
  }
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) return !blocked.check(address, "ipv6");
  return false;
}

function allowedPrivateHosts(): Set<string> {
  return new Set(
    (process.env.WEBHOOK_ALLOWED_HOSTS ?? "")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  );
}

export const MAX_WEBHOOK_URL_LENGTH = 2048;

export type UrlCheck = { ok: true; url: URL } | { ok: false; error: string };

/** Shape rules only (no DNS): scheme, credentials, port, hostname. */
export function checkWebhookUrlShape(raw: string): UrlCheck {
  if (raw.length > MAX_WEBHOOK_URL_LENGTH) return { ok: false, error: `The URL must be at most ${MAX_WEBHOOK_URL_LENGTH} characters.` };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "The URL is not valid." };
  }
  if (url.protocol !== "https:") return { ok: false, error: "The URL must use https." };
  if (url.username || url.password) return { ok: false, error: "The URL must not contain a user name or password." };
  if (url.port && Number(url.port) < 1024 && url.port !== "443") {
    return { ok: false, error: "The URL must use port 443 or a port from 1024 up." };
  }
  url.hash = "";
  const host = url.hostname.replace(/^\[|\]$/gu, "").toLowerCase();
  if (allowedPrivateHosts().has(host)) return { ok: true, url };
  if (isIP(host)) {
    return isPublicAddress(host) ? { ok: true, url } : { ok: false, error: "The URL must point to a public address." };
  }
  if (!host.includes(".") || BLOCKED_HOSTNAMES.test(host)) {
    return { ok: false, error: "The URL must point to a public address." };
  }
  return { ok: true, url };
}

export type Resolver = (hostname: string) => Promise<{ address: string; family: number }[]>;

const systemResolver: Resolver = (hostname) => lookup(hostname, { all: true, verbatim: true });

/**
 * The addresses a delivery may connect to: every resolved address must be
 * public (one private answer refuses the whole host), unless the host is on
 * the operator's allow-list.
 */
export async function resolvePublicAddresses(
  hostname: string,
  resolve: Resolver = systemResolver,
): Promise<{ ok: true; addresses: { address: string; family: number }[] } | { ok: false; error: string }> {
  const host = hostname.replace(/^\[|\]$/gu, "").toLowerCase();
  const family = isIP(host);
  if (family) {
    return isPublicAddress(host) || allowedPrivateHosts().has(host)
      ? { ok: true, addresses: [{ address: host, family }] }
      : { ok: false, error: "The URL must point to a public address." };
  }
  let addresses: { address: string; family: number }[];
  try {
    addresses = await resolve(host);
  } catch {
    return { ok: false, error: "The URL's host name could not be resolved." };
  }
  if (addresses.length === 0) return { ok: false, error: "The URL's host name could not be resolved." };
  if (!allowedPrivateHosts().has(host) && addresses.some((a) => !isPublicAddress(a.address))) {
    return { ok: false, error: "The URL must point to a public address." };
  }
  return { ok: true, addresses };
}

/** Full check used when an endpoint is saved: shape, then DNS. */
export async function checkWebhookUrl(raw: string, resolve?: Resolver): Promise<UrlCheck> {
  const shape = checkWebhookUrlShape(raw);
  if (!shape.ok) return shape;
  const resolved = await resolvePublicAddresses(shape.url.hostname, resolve);
  return resolved.ok ? shape : resolved;
}
