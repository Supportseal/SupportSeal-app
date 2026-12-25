import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { revokeInviteAction } from "./actions";

type Invite = {
  id: string;
  email: string;
  role: "ADMIN" | "AGENT";
  status: "pending" | "accepted" | "expired";
  createdAt: Date;
};

export function InvitesTable({ invites }: { invites: Invite[] }) {
  return (
    <ul className="divide-y divide-border border-t border-border" aria-label="Invites">
      {invites.map((invite) => (
        <li key={invite.id} className="flex items-center justify-between gap-3 py-3 text-sm">
          <div className="min-w-0">
            <p className="break-all text-body">{invite.email}</p>
            <div className="flex flex-wrap items-center gap-2 text-muted">
              {invite.role === "ADMIN" ? "Admin" : "Agent"}
              {invite.status === "expired" ? (
                <Badge variant="light" color="secondary">
                  Expired
                </Badge>
              ) : null}
            </div>
          </div>
          {invite.status === "pending" ? (
            <form action={revokeInviteAction} className="shrink-0">
              <input type="hidden" name="inviteId" value={invite.id} />
              <Button type="submit" variant="text" color="danger" size="sm">
                Revoke
              </Button>
            </form>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
