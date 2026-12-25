/** Heading of a settings tab, with the tab's one main action beside it. */
export function SettingsHeader({ title, tip, action }: { title: string; tip?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <header className="flex min-h-[38px] flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-1.5">
        <h2 className="text-lg font-medium text-heading">{title}</h2>
        {tip}
      </div>
      {action}
    </header>
  );
}
