import { isHostedMode } from "@/lib/hosting";
import { prisma } from "@/lib/prisma";
import { notifyOwnerSignupSource } from "@/lib/pushover";

/**
 * Where a hosted sign-up came from (docs/analytics.md). Two signals, both
 * stored on the account:
 * - `signupRef`: the `?ref=` slug of the marketing link they followed,
 *   recorded when the account is created;
 * - `signupSource` (+ optional free-text detail): their own answer to "How
 *   did you find us?", asked once on the Product step of the setup wizard.
 * Hosted only: a self-hosted install has nobody to tell.
 */

export const SIGNUP_SOURCES = [
  { value: "search", label: "Search engine (Google, Bing, DuckDuckGo)" },
  { value: "ai", label: "AI assistant (ChatGPT, Claude, Perplexity)" },
  { value: "github", label: "GitHub" },
  { value: "hn", label: "Hacker News" },
  { value: "reddit", label: "Reddit" },
  { value: "social", label: "X, LinkedIn or other social media" },
  { value: "friend", label: "Friend or colleague" },
  { value: "article", label: "Blog post, newsletter or directory" },
  { value: "other", label: "Somewhere else" },
] as const;

export type SignupSource = (typeof SIGNUP_SOURCES)[number]["value"];

export const SIGNUP_SOURCE_DETAIL_MAX = 200;

export function parseSignupSource(value: unknown): SignupSource | null {
  return SIGNUP_SOURCES.find((source) => source.value === value)?.value ?? null;
}

export function signupSourceLabel(source: SignupSource): string {
  return SIGNUP_SOURCES.find((candidate) => candidate.value === source)?.label ?? source;
}

/** One line of plain text: control characters and runs of whitespace collapse to a space. */
export function cleanSignupSourceDetail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value
    .replace(/[\u0000-\u001f\u007f]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, SIGNUP_SOURCE_DETAIL_MAX);
  return clean || null;
}

/**
 * The `ref` slug a sign-up request carried, or null. Same shape the funnel
 * events accept (`refFromSearch` in analytics.ts): a short lowercase slug.
 * The value is client-supplied, so anything else is dropped.
 */
export function parseSignupRef(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ref = value.trim().toLowerCase();
  return /^[a-z0-9_.-]{1,40}$/.test(ref) && ref !== "none" ? ref : null;
}

/**
 * The account, when the question applies to it: hosted, not answered yet,
 * and the person who created their Workspace (its earliest member), or who
 * has none yet: the first setup step creates it in the same submit. An
 * invited teammate can reach the Product step too, in a Workspace whose
 * first Product does not exist yet, but they did not find us: a colleague
 * sent them. Membership order is used because an invite row can be deleted.
 */
async function unansweredSignup(
  userId: string,
): Promise<{ email: string; signupRef: string | null } | null> {
  if (!isHostedMode()) return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      email: true,
      signupRef: true,
      signupSource: true,
      memberships: { select: { workspaceId: true } },
    },
  });
  if (!user || user.signupSource !== null) return null;
  const workspaceId = user.memberships[0]?.workspaceId;
  if (!workspaceId) return { email: user.email, signupRef: user.signupRef };
  const creator = await prisma.membership.findFirst({
    where: { workspaceId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { userId: true },
  });
  return creator?.userId === userId ? { email: user.email, signupRef: user.signupRef } : null;
}

/** Whether the setup wizard asks the question. */
export async function shouldAskSignupSource(userId: string): Promise<boolean> {
  return (await unansweredSignup(userId)) !== null;
}

/**
 * Stores the answer and tells the owner. The question is optional: no
 * choice stores nothing. Only the first answer is kept, so a replayed form
 * post cannot rewrite it or send a second push.
 */
export async function recordSignupSource(input: {
  userId: string;
  source: unknown;
  detail: unknown;
}): Promise<boolean> {
  const source = parseSignupSource(input.source);
  if (!source) return false;
  const user = await unansweredSignup(input.userId);
  if (!user) return false;
  const detail = cleanSignupSourceDetail(input.detail);
  const { count } = await prisma.user.updateMany({
    where: { id: input.userId, signupSource: null },
    data: { signupSource: source, signupSourceDetail: detail },
  });
  if (count === 0) return false;
  notifyOwnerSignupSource({
    email: user.email,
    sourceLabel: signupSourceLabel(source),
    detail,
    ref: user.signupRef,
  });
  return true;
}
