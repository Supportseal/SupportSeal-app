import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { setTransportForTest } from "@/lib/email/outbound";
import { sendWelcomeEmail, welcomeEmail, welcomeEmailReplyTo } from "@/lib/welcome-email";
import { createWorkspace } from "@/lib/workspace";
import { createTestUser, startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";

type Sent = { from: string; to: string; subject: string; text: string; headers: Record<string, string> };

let db: TestDb;
let sent: Sent[] = [];
let failSends = false;

const transport = {
  sendMail(options: Sent) {
    if (failSends) return Promise.reject(new Error("provider down"));
    sent.push(options);
    return Promise.resolve({ messageId: "<x@managed>", response: "ok" });
  },
} as never;

beforeAll(async () => {
  db = await startTestDb();
  setTransportForTest(transport);
});

afterAll(async () => {
  setTransportForTest(null);
  await stopTestDb(db);
});

beforeEach(async () => {
  sent = [];
  failSends = false;
  vi.stubEnv("HOSTED_MODE", "1");
  // Off unless a test switches it on, whatever the shell exports.
  vi.stubEnv("WELCOME_EMAIL_REPLY_TO", "");
  await db.prisma.membership.deleteMany();
  await db.prisma.workspace.deleteMany();
  await db.prisma.user.deleteMany();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** createWorkspace does not wait for the email, so give a wrongly sent one time to land. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

describe("welcome email", () => {
  it("is off by default: a new hosted Workspace emails nobody", async () => {
    expect(welcomeEmailReplyTo()).toBeNull();
    const user = await createTestUser(db.prisma, { name: "Jane Doe", email: "jane@acme.io" });
    expect((await createWorkspace({ userId: user.id, name: "Acme Support" })).ok).toBe(true);
    await settle();
    expect(sent).toHaveLength(0);
    expect(await sendWelcomeEmail(user.id)).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it("stays off when the reply address is not an address", async () => {
    vi.stubEnv("WELCOME_EMAIL_REPLY_TO", "true");
    const user = await createTestUser(db.prisma, { email: "jane@acme.io" });
    expect(await sendWelcomeEmail(user.id)).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it("goes to the owner of a new hosted Workspace once a reply address is set", async () => {
    vi.stubEnv("WELCOME_EMAIL_REPLY_TO", "pieter@example.com");
    const user = await createTestUser(db.prisma, { name: "Jane Doe", email: "jane@acme.io" });
    expect((await createWorkspace({ userId: user.id, name: "Acme Support" })).ok).toBe(true);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const [mail] = sent;
    expect(mail.to).toBe("jane@acme.io");
    expect(mail.from).toContain('"Pieter from SupportSeal"');
    expect(mail.headers["Reply-To"]).toBe("pieter@example.com");
    expect(mail.subject).toBe("Welcome to SupportSeal, and one question");
    expect(mail.text.startsWith("Hi Jane,\n")).toBe(true);

    // One Workspace per account, so a second attempt creates nothing and sends nothing.
    expect((await createWorkspace({ userId: user.id, name: "Again" })).ok).toBe(false);
    await settle();
    expect(sent).toHaveLength(1);
  });

  it("is never sent by a self-hosted install", async () => {
    vi.stubEnv("HOSTED_MODE", "");
    vi.stubEnv("WELCOME_EMAIL_REPLY_TO", "pieter@example.com");
    const user = await createTestUser(db.prisma, { email: "jane@acme.io" });
    expect((await createWorkspace({ userId: user.id, name: "Acme Support" })).ok).toBe(true);
    await settle();
    expect(sent).toHaveLength(0);
  });

  it("does not fail Workspace creation when the provider is down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("WELCOME_EMAIL_REPLY_TO", "pieter@example.com");
    failSends = true;
    const user = await createTestUser(db.prisma, { email: "jane@acme.io" });
    expect((await createWorkspace({ userId: user.id, name: "Acme Support" })).ok).toBe(true);
    expect(await sendWelcomeEmail(user.id)).toBe(false);
  });

  it("greets by first name only when the name is plainly a name", () => {
    expect(welcomeEmail("Jane Doe").text.startsWith("Hi Jane,")).toBe(true);
    expect(welcomeEmail("José-María O’Neil").text.startsWith("Hi José-María,")).toBe(true);
    expect(welcomeEmail("https://spam.example click").text.startsWith("Hi there,")).toBe(true);
    expect(welcomeEmail("  ").text.startsWith("Hi there,")).toBe(true);
  });
});
