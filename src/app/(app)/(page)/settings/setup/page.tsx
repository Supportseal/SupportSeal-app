import { redirect } from "next/navigation";

import { computeChecklist } from "@/lib/onboarding";
import { requireWorkspace } from "@/lib/workspace";
import { SettingsHeader } from "../settings-header";
import { SetupChecklistView } from "./setup-checklist";

export const metadata = { title: "Setup checklist" };

export default async function SetupChecklistPage() {
  const ctx = await requireWorkspace("/settings/setup");
  if (ctx.role !== "ADMIN") redirect("/settings/team");
  const checklist = await computeChecklist(ctx.workspace.id);

  return (
    <div className="space-y-6">
      <SettingsHeader title="Setup checklist" />
      <SetupChecklistView checklist={checklist} />
    </div>
  );
}
