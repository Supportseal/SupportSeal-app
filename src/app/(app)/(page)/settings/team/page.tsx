import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import { listInvites, listMembers, requireWorkspace } from "@/lib/workspace";
import { SettingsHeader } from "../settings-header";
import { InviteForm } from "./invite-form";
import { InvitesTable } from "./invites-table";
import { MembersTable } from "./members-table";

export const metadata = { title: "Team" };

export default async function TeamPage() {
  const ctx = await requireWorkspace("/settings/team");
  const [members, invites] = await Promise.all([
    listMembers(ctx.workspace.id),
    listInvites(ctx.workspace.id),
  ]);
  // An accepted invite is a member, already in the list above.
  const openInvites = invites.filter((invite) => invite.status !== "accepted");

  return (
    <div className="space-y-6">
      <SettingsHeader
        title="Team"
        tip={
          <InfoTip label="About roles">
            Admins manage products and settings. Agents answer conversations.
          </InfoTip>
        }
      />

      <Card>
        <CardContent className="px-4 py-1 sm:px-6">
          <MembersTable members={members} currentUserId={ctx.user.id} />
        </CardContent>
      </Card>

      {ctx.role === "ADMIN" ? (
        <Card>
          <CardContent className="space-y-4 p-4 sm:p-6">
            <h3 className="font-medium text-heading">Invite a teammate</h3>
            <InviteForm />
            {openInvites.length > 0 ? <InvitesTable invites={openInvites} /> : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
