import { betterAuth } from "better-auth";
import { APIError, getOAuthState } from "better-auth/api";
import { prismaAdapter } from "better-auth/adapters/prisma";

import {
  AGENT_SESSION_EXPIRES_IN_SECONDS,
  AGENT_SESSION_UPDATE_AGE_SECONDS,
} from "@/config/session-lifetimes";
import { brand } from "@/lib/brand";
import { appConfig } from "@/lib/config";
import { sendSystemEmail } from "@/lib/email/outbound";
import { EMAIL_NOT_VERIFIED, REGISTRATION_CLOSED, socialCredentials } from "@/lib/social-auth";
import { isHostedMode } from "@/lib/hosting";
import { resolvePrisma } from "@/lib/prisma";
import { notifyOwnerAccountCreated, type SignupMethod } from "@/lib/pushover";
import { parseSignupRef } from "@/lib/signup-source";

/** Which sign-up created the account; null for accounts made outside a sign-up route. */
export function signupMethod(
  context: { path?: string; params?: Record<string, string | undefined> } | null | undefined,
): SignupMethod | null {
  const path = context?.path ?? "";
  if (path === "/sign-up/email") return "email";
  if (!path.startsWith("/callback/")) return null;
  const provider = context?.params?.id ?? path.slice("/callback/".length);
  return provider === "github" || provider === "google" ? provider : null;
}

/**
 * The `?ref=` slug the register page sent along (docs/analytics.md): an extra
 * body field on email sign-up (better-auth ignores unknown sign-up fields),
 * `additionalData` carried through the OAuth state on social sign-up. Both
 * are client-supplied, so only a short slug survives.
 */
async function signupRef(
  method: SignupMethod,
  context: { body?: unknown } | null | undefined,
): Promise<string | null> {
  if (method === "email") {
    return parseSignupRef((context?.body as { ref?: unknown } | null | undefined)?.ref);
  }
  const state = (await getOAuthState().catch(() => null)) as { ref?: unknown } | null;
  return parseSignupRef(state?.ref);
}

function safeHost(url: string): string | undefined {
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

/**
 * Guards accounts created by an OAuth callback (Google or GitHub sign-up). Email
 * sign-up is gated in the auth route handler instead.
 */
async function beforeOAuthUserCreate(user: { emailVerified?: boolean }): Promise<void> {
  // An unverified provider email could belong to someone else: creating the
  // account would let its real owner later reset the password while the
  // social login stays attached (account pre-hijacking).
  if (!user.emailVerified) {
    throw new APIError("FORBIDDEN", {
      code: EMAIL_NOT_VERIFIED,
      message: "Verify your email address with the sign-in provider first.",
    });
  }
  // Self-hosted (FR-HOST-01): once the single Workspace exists, public
  // registration is closed — social sign-in must not open a side door.
  if (!isHostedMode() && (await resolvePrisma().workspace.count()) > 0) {
    throw new APIError("FORBIDDEN", {
      code: REGISTRATION_CLOSED,
      message: "Registration is closed on this installation.",
    });
  }
}

function createAuth() {
  const google = socialCredentials("google");
  const github = socialCredentials("github");
  return betterAuth({
    // The signing secret comes from BETTER_AUTH_SECRET (read automatically);
    // production refuses to boot without it — see getAuth().
    baseURL: appConfig.url,
    // Trust the deployment URL plus any same-origin request host, so the app
    // works on localhost, LAN hosts and production domains alike.
    trustedOrigins: (request) => {
      const origins = new Set<string>([appConfig.url]);
      const req = request as { headers?: Headers; url?: string } | undefined;
      const host =
        req?.headers?.get?.("host") ?? (req?.url ? safeHost(req.url) : undefined);
      if (host) {
        origins.add(`http://${host}`);
        origins.add(`https://${host}`);
      }
      return [...origins];
    },
    database: prismaAdapter(resolvePrisma(), { provider: "postgresql" }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      // Password reset (#22, ADR-0002): the link better-auth generates points
      // at its own callback route, which redirects to /reset-password with
      // the token. Delivery goes through the provider-neutral system email
      // boundary (ADR-0004) — SendGrid API or SMTP; record-only when no
      // provider is configured.
      sendResetPassword: async ({ user, url }) => {
        const result = await sendSystemEmail({
          to: user.email,
          subject: `Reset your ${brand.name} password`,
          text: [
            `Hi ${user.name},`,
            ``,
            `We received a request to reset the password for your ${brand.name} account (${user.email}).`,
            ``,
            `Reset your password: ${url}`,
            ``,
            `This link expires in one hour and can only be used once.`,
            `If you did not request this, you can ignore this email.`,
          ].join("\n"),
        });
        if (result.ok) {
          if (!result.delivered) {
            // better-auth's background runner swallows rejections and always
            // answers the request with success, so an undelivered reset email
            // can only be surfaced here. Dev logs the link itself (the only
            // way to exercise the flow without SMTP); production logs without
            // the bearer-token URL.
            if (process.env.NODE_ENV !== "production") {
              console.log(`[auth] password reset for ${user.email} (no SMTP, dev): ${url}`);
            } else {
              console.error(
                `password reset email to ${user.email} was not delivered (SMTP not configured) — token created but never sent`,
              );
            }
          }
        } else {
          console.error(`password reset email to ${user.email} failed: ${result.error}`);
        }
      },
      // A completed reset also sweeps every outstanding reset link for the
      // account (better-auth consumes only the submitted token).
      onPasswordReset: async ({ user }) => {
        await resolvePrisma()
          .verification.deleteMany({
            where: { identifier: { startsWith: "reset-password:" }, value: user.id },
          })
          .catch((error) => {
            console.error(`failed to sweep reset tokens for user ${user.id}:`, error);
          });
      },
      // A completed reset invalidates existing sessions (containment when the
      // reset follows an account compromise).
      revokeSessionsOnPasswordReset: true,
    },
    // Optional Google and GitHub sign-in (see social-auth.ts). Implicit
    // sign-up is off: only the register page (which shows the legal notice)
    // passes requestSignUp, so "Sign in with …" never creates an account.
    // Account linking keeps better-auth's defaults: an existing account is
    // linked automatically only when BOTH the provider email and the local
    // email are verified; otherwise the visitor signs in with the password
    // first and links explicitly (linkSocial), which proves ownership.
    socialProviders: {
      // select_account: people with several Google accounts pick one
      // instead of being signed in silently with whichever is active.
      ...(google ? { google: { ...google, prompt: "select_account", disableImplicitSignUp: true } } : {}),
      ...(github ? { github: { ...github, disableImplicitSignUp: true } } : {}),
    },
    // Pinned explicitly so a library default change cannot loosen linking.
    account: { accountLinking: { enabled: true, requireLocalEmailVerified: true } },
    databaseHooks: {
      user: {
        create: {
          before: async (user, context) => {
            if (context?.path?.startsWith("/callback/")) await beforeOAuthUserCreate(user);
          },
          after: async (user, context) => {
            const method = signupMethod(context);
            if (!method) return;
            const ref = isHostedMode() ? await signupRef(method, context) : null;
            if (ref) {
              // Best effort: the account exists already, and a failed write
              // here must not fail the sign-up.
              await resolvePrisma()
                .user.update({ where: { id: user.id }, data: { signupRef: ref } })
                .catch((error: unknown) => {
                  console.error(`failed to store the sign-up ref for user ${user.id}:`, error);
                });
            }
            notifyOwnerAccountCreated({ email: user.email, method, ref });
          },
        },
      },
    },
    session: {
      expiresIn: AGENT_SESSION_EXPIRES_IN_SECONDS,
      updateAge: AGENT_SESSION_UPDATE_AGE_SECONDS,
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

let authInstance: Auth | undefined;

/**
 * Authentication instance (ADR-0002): better-auth with the Prisma adapter,
 * email/password credentials and database-backed sessions. Constructed
 * lazily because the Prisma client must resolve first (dev PGlite) and
 * `next build` loads route modules without a database.
 */
export async function getAuth(): Promise<Auth> {
  if (process.env.NODE_ENV === "production" && !process.env.BETTER_AUTH_SECRET?.trim()) {
    throw new Error("BETTER_AUTH_SECRET is required in production");
  }
  authInstance ??= createAuth();
  return authInstance;
}
