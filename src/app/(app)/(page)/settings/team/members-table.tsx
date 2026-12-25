type Member = {
  id: string;
  role: "ADMIN" | "AGENT";
  user: { id: string; name: string; email: string };
};

export function MembersTable({ members, currentUserId }: { members: Member[]; currentUserId: string }) {
  return (
    <ul className="divide-y divide-border">
      {members.map((member) => (
        <li key={member.id} className="flex items-center justify-between gap-3 py-3 text-sm">
          <div className="min-w-0">
            <p className="break-words font-medium text-heading">
              {member.user.name}
              {member.user.id === currentUserId ? (
                <span className="ml-2 text-xs font-normal text-muted">(you)</span>
              ) : null}
            </p>
            <p className="break-all text-body">{member.user.email}</p>
          </div>
          <span className="shrink-0 text-body">{member.role === "ADMIN" ? "Admin" : "Agent"}</span>
        </li>
      ))}
    </ul>
  );
}
