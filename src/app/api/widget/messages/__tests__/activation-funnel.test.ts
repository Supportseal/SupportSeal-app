import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { GET as configGET } from "@/app/api/widget/config/route";
import { POST as messagesPOST } from "@/app/api/widget/messages/route";
import { POST as sessionPOST } from "@/app/api/widget/session/route";
import { recordHostSignal } from "@/lib/install-signals";
import { issueWidgetTestToken } from "@/lib/onboarding";
import { createProduct } from "@/lib/products";
import { startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";

/**
 * Activation funnel (issue #65, docs/analytics.md): the Admin's message from
 * the hosted test page during onboarding is not a customer's first
 * Conversation; a chat from the customer's own site is.
 */

let db: TestDb;
let workspaceId: string;
let productId: string;
let key: string;

const SERVICE = "http://localhost:3000";
let ipCounter = 0;
const freshIp = () => `10.65.0.${++ipCounter}`;

beforeAll(async () => {
  // Test tokens are only issued with a signing secret configured.
  process.env.BETTER_AUTH_SECRET ||= "activation-funnel-test-secret-0123456789";
  db = await startTestDb();
});
afterAll(async () => {
  await stopTestDb(db);
});

beforeEach(async () => {
  await db.prisma.widgetHostSignal.deleteMany();
  await db.prisma.chatVisitor.deleteMany();
  await db.prisma.message.deleteMany();
  await db.prisma.conversation.deleteMany();
  await db.prisma.contact.deleteMany();
  await db.prisma.productDomain.deleteMany();
  await db.prisma.product.deleteMany();
  await db.prisma.membership.deleteMany();
  await db.prisma.workspace.deleteMany();
  await db.prisma.user.deleteMany();
  const user = { id: `u_${Date.now()}`, name: "Founder", email: "founder@example.com" };
  await db.prisma.user.create({ data: { ...user, emailVerified: false } });
  const workspace = await db.prisma.workspace.create({ data: { name: "Acme" } });
  workspaceId = workspace.id;
  await db.prisma.membership.create({ data: { userId: user.id, workspaceId, role: "ADMIN" } });
  const created = await createProduct({
    ctx: { user, workspace: { id: workspaceId, name: "Acme" }, role: "ADMIN" },
    name: "PM Toolkit",
    domains: ["app.pmtoolkit.dev"],
  });
  if (!created.ok) throw new Error(created.error);
  productId = created.product.id;
  key = created.product.widgetPublicKey;
});

function widgetRequest(
  path: string,
  input: { ip: string; host: string; referer: string; testToken?: string; token?: string; body?: unknown },
) {
  const url = new URL(`${SERVICE}/api/widget/${path}?key=${key}&host=${encodeURIComponent(input.host)}`);
  if (input.testToken) url.searchParams.set("testToken", input.testToken);
  const headers = new Headers({ "x-forwarded-for": input.ip, referer: input.referer, host: "localhost:3000" });
  if (input.token) headers.set("x-ss-visitor-token", input.token);
  if (input.body !== undefined) headers.set("content-type", "application/json");
  return new NextRequest(url, {
    method: "POST",
    headers,
    ...(input.body !== undefined ? { body: JSON.stringify(input.body) } : {}),
  });
}

async function chat(input: { host: string; referer: string; testToken?: string }, body: string) {
  const ip = freshIp();
  const session = await sessionPOST(widgetRequest("session", { ...input, ip }));
  expect(session.status).toBe(200);
  const { token } = (await session.json()) as { token: string };
  const sent = await messagesPOST(widgetRequest("messages", { ...input, ip, token, body: { body } }));
  expect(sent.status).toBe(200);
}

const firstConversationAt = async () =>
  (await db.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } })).firstConversationAt;

describe("first Conversation stamp from the widget", () => {
  it("skips the onboarding test page's message, then stamps the first chat from the customer's site", async () => {
    const { token: testToken } = issueWidgetTestToken(productId);
    expect(testToken).not.toBe("");
    await chat({ host: SERVICE, referer: `${SERVICE}/widget-preview?product=${productId}`, testToken }, "Test message");
    expect(await db.prisma.conversation.count({ where: { workspaceId } })).toBe(1);
    expect(await firstConversationAt()).toBeNull();

    await chat({ host: "https://app.pmtoolkit.dev", referer: "https://app.pmtoolkit.dev/pricing" }, "Real question");
    expect(await db.prisma.conversation.count({ where: { workspaceId } })).toBe(2);
    expect(await firstConversationAt()).not.toBeNull();
  });

  it("does not treat a forged test token as the test page", async () => {
    await chat(
      { host: "https://app.pmtoolkit.dev", referer: "https://app.pmtoolkit.dev/", testToken: "forged.token" },
      "Hello",
    );
    expect(await firstConversationAt()).not.toBeNull();
  });
});

describe("widget first seen from the test page", () => {
  it("records no install signal for the test page, even when the Product covers the service host", async () => {
    await db.prisma.productDomain.create({ data: { productId, domain: "localhost" } });
    const { token: testToken } = issueWidgetTestToken(productId);
    const url = new URL(`${SERVICE}/api/widget/config?key=${key}&host=${encodeURIComponent(SERVICE)}`);
    url.searchParams.set("testToken", testToken);
    const response = await configGET(
      new NextRequest(url, {
        headers: { "x-forwarded-for": freshIp(), referer: `${SERVICE}/widget-preview`, host: "localhost:3000" },
      }),
    );
    expect(response.status).toBe(200);
    // The signal write runs after the response; give it a moment, then
    // prove the pipeline itself works with a real host.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await db.prisma.widgetHostSignal.count({ where: { productId } })).toBe(0);
    expect(
      (await db.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } })).widgetFirstSeenAt,
    ).toBeNull();
    expect(await recordHostSignal(productId, { host: "app.pmtoolkit.dev", outcome: "LOADED" })).toBe("written");
  });
});
