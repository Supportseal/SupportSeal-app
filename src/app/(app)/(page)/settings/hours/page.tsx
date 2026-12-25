import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { parseWeeklyHours, summarizeWeeklyHours } from "@/lib/business-hours";
import { prisma } from "@/lib/prisma";
import { getAvailability, getBusinessHours, requireWorkspace } from "@/lib/workspace";
import { SettingsHeader } from "../settings-header";
import { BusinessHoursForm } from "./business-hours-form";
import { UseAutoButton } from "./use-auto-button";

export const metadata = { title: "Business hours" };

export default async function BusinessHoursPage() {
  const ctx = await requireWorkspace("/settings/hours");
  const [mine, availability, members] = await Promise.all([
    getBusinessHours({ workspaceId: ctx.workspace.id, userId: ctx.user.id }),
    getAvailability(ctx.workspace.id),
    prisma.membership.findMany({
      where: { workspaceId: ctx.workspace.id },
      select: {
        id: true,
        userId: true,
        businessHours: true,
        businessHoursTimeZone: true,
        user: { select: { name: true, email: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const team = members.map((m) => {
    const hours = parseWeeklyHours(m.businessHours);
    return {
      id: m.id,
      name: m.user.name || m.user.email,
      you: m.userId === ctx.user.id,
      summary: hours ? summarizeWeeklyHours(hours) : null,
      timeZone: hours ? m.businessHoursTimeZone : null,
    };
  });

  return (
    <div className="space-y-6">
      <SettingsHeader
        title="Business hours"
        tip={
          <InfoTip label="About business hours">
            On Auto, chat is Live while at least one person is inside their hours, and Away otherwise.
          </InfoTip>
        }
      />

      {availability.mode === "AUTO" ? null : (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-info-label px-4 py-3 text-sm text-heading"
          data-testid="availability-mode"
        >
          Business hours are not in use, because availability is set to {availability.mode === "LIVE" ? "Live" : "Away"}.
          {ctx.role === "ADMIN" ? <UseAutoButton /> : null}
        </div>
      )}

      <Card>
        <CardContent className="space-y-4 p-4 sm:p-6">
          <h3 className="font-medium text-heading">Your hours</h3>
          <BusinessHoursForm initialHours={mine.hours} initialTimeZone={mine.timeZone} />
        </CardContent>
      </Card>

      {team.length > 1 ? (
        <Card>
          <CardContent className="p-4 sm:p-6">
            <h3 className="font-medium text-heading">Team hours</h3>
            <ul className="mt-2 divide-y divide-border" aria-label="Team business hours">
              {team.map((member) => (
                <li key={member.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-sm">
                  <span className="min-w-0 flex-1 truncate font-medium text-heading">
                    {member.name}
                    {member.you ? <span className="font-normal text-muted"> (you)</span> : null}
                  </span>
                  <span className="w-full text-body sm:w-auto">
                    {member.summary ? (
                      <>
                        {member.summary} <span className="text-muted">({member.timeZone?.replaceAll("_", " ")})</span>
                      </>
                    ) : (
                      <span className="text-muted">No hours set</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
