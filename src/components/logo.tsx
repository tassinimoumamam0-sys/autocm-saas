export function Logo({ subtitle = true }: { subtitle?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className="logo-mark inline-flex h-9 w-9 flex-none items-center justify-center rounded-[11px] text-white">
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path d="M9 7.2v9.6L16.5 12 9 7.2Z" fill="currentColor" />
          <path
            d="M18.6 3.6 19.4 6l2.4.8-2.4.8-.8 2.4-.8-2.4-2.4-.8 2.4-.8.8-2.4Z"
            fill="currentColor"
          />
        </svg>
      </span>
      <span className="flex flex-col leading-none">
        <span className="text-[17px] font-semibold tracking-tight text-ink">
          Auto<span className="text-accent">CM</span>
        </span>
        {subtitle ? (
          <span className="mt-1 text-[10px] font-medium uppercase tracking-[0.16em] text-muted">
            Studio YouTube
          </span>
        ) : null}
      </span>
    </span>
  );
}
