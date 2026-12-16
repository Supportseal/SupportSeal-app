import { brand } from "@/lib/brand";
import { sendSystemEmail } from "@/lib/email/outbound";
import { isHostedMode } from "@/lib/hosting";
import { prisma } from "@/lib/prisma";

/**
 * A short personal note from the developer to the owner of a new hosted
 * Workspace. Plain text, one per account (an account creates one Workspace;
 * invited teammates get none), and a reply reaches a person.
 *
 * OFF unless WELCOME_EMAIL_REPLY_TO holds the address replies should go to:
 * without it nothing is sent, so merging or deploying this code emails
 * nobody. Hosted only; a self-hosted install never sends it.
 *
 * Known limit: email sign-up does not verify the address, so someone can
 * sign up with another person's address and that person gets this one
 * note. It is one fixed text per account, and the only sign-up input in it
 * is a first name reduced to letters (see firstName).
 */

const SENDER_FIRST_NAME = "Pieter";

/** The reply address that switches the email on, or null (off). */
export function welcomeEmailReplyTo(): string | null {
  if (!isHostedMode()) return null;
  const address = process.env.WELCOME_EMAIL_REPLY_TO?.trim() ?? "";
  return /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/u.test(address) ? address : null;
}

function firstName(name: string): string {
  // Letters, marks, apostrophes and hyphens only: a sign-up name is free
  // text and must not smuggle a link or a second line into the greeting.
  const first = name.trim().split(/\s+/u)[0] ?? "";
  return /^[\p{L}\p{M}'’-]{1,40}$/u.test(first) ? first : "there";
}

export function welcomeEmail(name: string): { subject: string; text: string } {
  return {
    subject: `Welcome to ${brand.name}, and one question`,
    text: [
      `Hi ${firstName(name)},`,
      ``,
      `I'm ${SENDER_FIRST_NAME}, the developer behind ${brand.name}. Thanks for signing up.`,
      ``,
      `If you get stuck adding the chat widget or setting up your support email, reply to this email and I'll help you sort it out. Your reply comes to me, not to a ticket queue.`,
      ``,
      `One question, if you have a minute: what made you look for a support tool right now? Your answer helps me decide what to build next.`,
      ``,
      SENDER_FIRST_NAME,
      brand.name,
    ].join("\n"),
  };
}

/** Sends the note to the account's address. Returns whether a provider accepted it. */
export async function sendWelcomeEmail(userId: string): Promise<boolean> {
  const replyTo = welcomeEmailReplyTo();
  if (!replyTo) return false;
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, email: true },
    });
    if (!user) return false;
    const result = await sendSystemEmail({
      to: user.email,
      ...welcomeEmail(user.name),
      fromName: `${SENDER_FIRST_NAME} from ${brand.name}`,
      replyTo,
    });
    if (!result.ok) console.error(`[welcome-email] send to user ${userId} failed: ${result.error}`);
    return result.ok && result.delivered;
  } catch (error) {
    console.error(`[welcome-email] send to user ${userId} failed:`, error);
    return false;
  }
}
