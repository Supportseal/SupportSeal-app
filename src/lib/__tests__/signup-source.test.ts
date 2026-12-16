import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getAuth } from "@/lib/auth";
import {
  cleanSignupSourceDetail,
  parseSignupRef,
  parseSignupSource,
  recordSignupSource,
  shouldAskSignupSource,
  SIGNUP_SOURCE_DETAIL_MAX,
} from "@/lib/signup-source";
import { createTestUser, startTestDb, stopTestDb, type TestDb } from "@/test/integration-db";

const PUSHOVER_URL = "https://api.pushover.net/1/messages.json";
let db: TestDb;
let fetchMock: ReturnType<typeof vi.fn>;

/** Form fields of every Pushover request the code under test sent. */
function pushes(): Array<Record<string, string>> {
  return fetchMock.mock.calls
    .filter(([url]) => url === PUSHOVER_URL)
    .map(([, init]) => Object.fromEntries(new URLSearchParams(String((init as RequestInit).body))));
}

async function signUp(body: Record<string, string>) {
  const auth = await getAuth();
  await auth.api.signUpEmail({
    body: { name: "Jane", password: "correct-horse-battery", ...body } as never,
    headers: new Headers({ origin: "http://localhost:3000" }),
  });
  return db.prisma.user.findUniqueOrThrow({ where: { email: body.email } });
}

beforeAll(async () => {
  db = await startTestDb();
});

afterAll(async () => {
  await stopTestDb(db);
});

beforeEach(async () => {
  fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("PUSHOVER_API_TOKEN", "app-token");
  vi.stubEnv("PUSHOVER_USER_KEY", "user-key");
  vi.stubEnv("HOSTED_MODE", "1");
  await db.prisma.workspace.deleteMany();
  await db.prisma.session.deleteMany();
  await db.prisma.account.deleteMany();
  await db.prisma.user.deleteMany();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("parsing", () => {
  it("accepts only the listed sources", () => {
    expect(parseSignupSource("hn")).toBe("hn");
    expect(parseSignupSource("HN")).toBeNull();
    expect(parseSignupSource("")).toBeNull();
    expect(parseSignupSource(null)).toBeNull();
    expect(parseSignupSource("<script>")).toBeNull();
  });

  it("keeps the detail to one short line", () => {
    expect(cleanSignupSourceDetail("  a thread\non r/selfhosted\t ")).toBe("a thread on r/selfhosted");
    expect(cleanSignupSourceDetail("   ")).toBeNull();
    expect(cleanSignupSourceDetail(undefined)).toBeNull();
    expect(cleanSignupSourceDetail("x".repeat(500))).toHaveLength(SIGNUP_SOURCE_DETAIL_MAX);
  });

  it("keeps a ref only when it is a short slug", () => {
    expect(parseSignupRef("hn")).toBe("hn");
    expect(parseSignupRef(" DM-x ")).toBe("dm-x");
    expect(parseSignupRef("none")).toBeNull();
    expect(parseSignupRef("a b")).toBeNull();
    expect(parseSignupRef("https://evil.example/")).toBeNull();
    expect(parseSignupRef("x".repeat(41))).toBeNull();
    expect(parseSignupRef(42)).toBeNull();
  });
});

describe("ref on a new account", () => {
  it("stores the ref of an email sign-up and names it in the account push", async () => {
    const user = await signUp({ email: "jane.doe@acme.io", ref: "hn" });
    expect(user.signupRef).toBe("hn");
    await vi.waitFor(() => expect(pushes()).toHaveLength(1));
    expect(pushes()[0].message).toContain("Ref link: hn");
  });

  it("stores nothing for a sign-up without a ref, or with one that is not a slug", async () => {
    expect((await signUp({ email: "a@acme.io" })).signupRef).toBeNull();
    expect((await signUp({ email: "b@acme.io", ref: "none" })).signupRef).toBeNull();
    expect((await signUp({ email: "c@acme.io", ref: "Ref link: x\nEmail: y" })).signupRef).toBeNull();
    await vi.waitFor(() => expect(pushes()).toHaveLength(3));
    for (const push of pushes()) expect(push.message).not.toContain("Ref link");
  });

  it("stores no ref on a self-hosted install", async () => {
    vi.stubEnv("HOSTED_MODE", "");
    expect((await signUp({ email: "jane.doe@acme.io", ref: "hn" })).signupRef).toBeNull();
  });
});

/** A user who created a Workspace, as the setup wizard leaves them before the Product step. */
async function founder(email = "founder@acme.io") {
  const user = await createTestUser(db.prisma, { email });
  const workspace = await db.prisma.workspace.create({ data: { name: "Acme" } });
  await db.prisma.membership.create({
    data: { userId: user.id, workspaceId: workspace.id, role: "ADMIN", createdAt: new Date("2026-12-01T10:00:00Z") },
  });
  return { user, workspace };
}

describe("recordSignupSource", () => {
  it("stores the answer and tells the owner, with the ref", async () => {
    const { user } = await founder();
    await db.prisma.user.update({ where: { id: user.id }, data: { signupRef: "dm-x" } });
    expect(await shouldAskSignupSource(user.id)).toBe(true);

    expect(
      await recordSignupSource({ userId: user.id, source: "reddit", detail: " a thread on\nr/selfhosted " }),
    ).toBe(true);

    const stored = await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.signupSource).toBe("reddit");
    expect(stored.signupSourceDetail).toBe("a thread on r/selfhosted");
    expect(await shouldAskSignupSource(user.id)).toBe(false);
    await vi.waitFor(() => expect(pushes()).toHaveLength(1));
    const [push] = pushes();
    expect(push.title).toBe("How a new account found SupportSeal");
    expect(push.message).toContain("Email: f******@acme.io");
    expect(push.message).toContain("Found us through: Reddit");
    expect(push.message).toContain("In their words: a thread on r/selfhosted");
    expect(push.message).toContain("Ref link: dm-x");
    expect(push.message).not.toContain("founder@");
  });

  it("keeps the first answer and pushes once", async () => {
    const { user } = await founder();
    expect(await recordSignupSource({ userId: user.id, source: "hn", detail: null })).toBe(true);
    expect(await recordSignupSource({ userId: user.id, source: "github", detail: "again" })).toBe(false);
    const stored = await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.signupSource).toBe("hn");
    expect(stored.signupSourceDetail).toBeNull();
    await vi.waitFor(() => expect(pushes()).toHaveLength(1));
  });

  it("stores nothing when the question is skipped or the value is not an option", async () => {
    const { user } = await founder();
    expect(await recordSignupSource({ userId: user.id, source: "", detail: "typed anyway" })).toBe(false);
    expect(await recordSignupSource({ userId: user.id, source: "made-up", detail: null })).toBe(false);
    const stored = await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.signupSource).toBeNull();
    expect(stored.signupSourceDetail).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks and records for a new account that has no Workspace yet", async () => {
    // The first setup step creates the Workspace in the same submit.
    const user = await createTestUser(db.prisma, { email: "new@acme.io" });
    expect(await shouldAskSignupSource(user.id)).toBe(true);
    expect(await recordSignupSource({ userId: user.id, source: "hn", detail: "" })).toBe(true);
    expect((await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).signupSource).toBe("hn");
  });

  it("neither asks nor records for a teammate who joined the Workspace later", async () => {
    const { user: owner, workspace } = await founder();
    // No invite row on purpose: revoking can delete an accepted invite.
    const teammate = await createTestUser(db.prisma, { email: "teammate@acme.io" });
    await db.prisma.membership.create({
      data: { userId: teammate.id, workspaceId: workspace.id, role: "ADMIN", createdAt: new Date("2026-12-02T10:00:00Z") },
    });
    expect(await shouldAskSignupSource(teammate.id)).toBe(false);
    expect(await recordSignupSource({ userId: teammate.id, source: "hn", detail: null })).toBe(false);
    expect((await db.prisma.user.findUniqueOrThrow({ where: { id: teammate.id } })).signupSource).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    // The person who created the Workspace is still asked.
    expect(await shouldAskSignupSource(owner.id)).toBe(true);
  });

  it("does nothing on a self-hosted install", async () => {
    vi.stubEnv("HOSTED_MODE", "");
    const { user } = await founder();
    expect(await shouldAskSignupSource(user.id)).toBe(false);
    expect(await recordSignupSource({ userId: user.id, source: "hn", detail: null })).toBe(false);
    expect((await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).signupSource).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
