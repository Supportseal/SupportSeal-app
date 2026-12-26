import Link from "next/link";
import { IconCheck, IconCircle } from "@tabler/icons-react";

import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { ChecklistState } from "@/lib/onboarding";

export function SetupChecklistView({ checklist }: { checklist: ChecklistState }) {
  return (
    <Card>
      <CardContent className="space-y-4 p-4 sm:p-6">
        <div className="space-y-2">
          <p className="text-sm text-heading">
            {checklist.doneCount} of {checklist.total} complete
          </p>
          <Progress value={(checklist.doneCount / checklist.total) * 100} />
        </div>
        <ol className="divide-y divide-border">
          {checklist.items.map((item) => (
            <li key={item.id} className="flex items-center gap-3 py-3">
              {item.done ? (
                <IconCheck className="size-5 shrink-0 text-success" aria-hidden />
              ) : (
                <IconCircle className="size-5 shrink-0 text-muted" aria-hidden />
              )}
              {item.done ? (
                <p className="text-sm text-muted line-through">
                  {item.title}
                  <span className="sr-only"> (completed)</span>
                </p>
              ) : (
                <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
                  <p className="min-w-0 text-sm font-medium text-heading">{item.title}</p>
                  <Link
                    href={item.actionHref}
                    className="inline-flex h-9 shrink-0 items-center rounded-md border border-border-strong px-3 text-sm font-medium text-heading hover:bg-hover"
                  >
                    {item.actionLabel}
                  </Link>
                </div>
              )}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
