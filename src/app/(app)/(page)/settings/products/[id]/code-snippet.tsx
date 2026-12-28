import { CopyButton } from "@/components/copy-button";

/** Code to paste, with its copy button above it. */
export function CodeSnippet({ title, tip, code }: { title: string; tip?: React.ReactNode; code: string }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <h3 className="text-sm font-medium text-heading">{title}</h3>
        {tip}
        <span className="ms-auto">
          <CopyButton value={code} />
        </span>
      </div>
      <pre
        tabIndex={0}
        aria-label={title}
        className="overflow-x-auto rounded-md bg-brand-ink p-3 text-xs leading-relaxed text-ink-text"
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}
