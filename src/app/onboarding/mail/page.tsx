import { redirect } from "next/navigation";

export const metadata = { title: "Get started" };

export default function MailStepPage() {
  // Support email is set up in Product settings → Email (and tracked by the
  // setup checklist), not in the wizard; this route stays as a redirect for
  // old links.
  redirect("/onboarding/install");
}
