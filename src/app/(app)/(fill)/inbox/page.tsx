export const metadata = { title: "Inbox" };

import { EmptyState } from "@/components/ui/empty-state";

export default function InboxPage() {
  return (
    <div className="hidden min-h-0 flex-1 items-center justify-center lg:flex">
      <EmptyState
        title="Select a conversation"
      />
    </div>
  );
}
