/** Small one-tap percentage shortcuts that sit beside a field label; the field stays typeable. */
export function PercentChips({
  options,
  value,
  onPick,
}: {
  options: number[];
  value: number | string | null | undefined;
  onPick: (next: string) => void;
}) {
  const current = value === "" || value == null ? null : Number(value);
  return (
    <div className="flex shrink-0 gap-1">
      {options.map((option) => {
        const active = current === option;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={active}
            onClick={() => onPick(String(option))}
            className={`h-7 min-w-9 rounded-full border px-2 text-xs font-semibold transition-colors ${
              active
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background text-foreground hover:bg-muted"
            }`}
          >
            {option}%
          </button>
        );
      })}
    </div>
  );
}
