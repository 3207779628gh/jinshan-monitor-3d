const TAG_TONES = {
  neutral: {
    bg: "transparent",
    fg: "var(--kd-color-text-secondary)",
    line: "var(--kd-color-line-regular)",
  },
  brand: {
    bg: "var(--dt-accent-dim)",
    fg: "var(--kd-color-text-brand)",
    line: "transparent",
  },
  warning: {
    bg: "var(--kd-color-warning-light)",
    fg: "var(--kd-color-text-warning)",
    line: "transparent",
  },
  error: {
    bg: "var(--kd-color-error-light)",
    fg: "var(--kd-color-text-error)",
    line: "transparent",
  },
  success: {
    bg: "var(--kd-color-success-light)",
    fg: "var(--kd-color-text-success)",
    line: "transparent",
  },
};

export function IntroTag({ text, tone = "neutral" }) {
  const palette = TAG_TONES[tone];
  return (
    <span
      className="inline-flex shrink-0 items-center rounded-[2px] border px-1.5 py-[1px] text-[11px] leading-[16px] whitespace-nowrap"
      style={{
        background: palette.bg,
        color: palette.fg,
        borderColor: palette.line,
      }}
    >
      {text}
    </span>
  );
}

export function IntroCard({ en, title, aside, children, className = "" }) {
  return (
    <section
      className={`rounded-[var(--kd-border-radius-middle)] border border-[var(--kd-color-line-regular)] bg-[var(--kd-color-background-plate)] p-4 ${className}`}
    >
      <header className="mb-3 flex items-baseline gap-2">
        {en && (
          <span className="text-[10px] tracking-[0.14em] text-[var(--kd-color-text-secondary)]">
            {en}
          </span>
        )}
        <h3 className="text-[14px] font-medium leading-none text-[var(--kd-color-text-primary)]">
          {title}
        </h3>
        {aside && (
          <span className="ml-auto text-[11px] text-[var(--kd-color-text-secondary)]">{aside}</span>
        )}
      </header>
      {children}
    </section>
  );
}

export function IntroStat({ label, value, unit, hint }) {
  return (
    <div className="rounded-[var(--kd-border-radius-middle)] border border-[var(--kd-color-line-regular)] bg-[var(--kd-color-background-plate)] px-4 py-3">
      <p className="text-[12px] text-[var(--kd-color-text-secondary)]">{label}</p>
      <p className="mt-1.5 flex items-baseline gap-1">
        <span className="text-[26px] font-semibold leading-none text-[var(--kd-color-text-primary)]">
          {value}
        </span>
        {unit && <span className="text-[12px] text-[var(--kd-color-text-secondary)]">{unit}</span>}
      </p>
      <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--kd-color-text-secondary)]">
        {hint}
      </p>
    </div>
  );
}

export function IntroBulletList({ items }) {
  return (
    <ul className="space-y-1.5">
      {items.map((item) => (
        <li key={item} className="flex gap-2 text-[12px] leading-relaxed">
          <span
            className="mt-[7px] size-[4px] shrink-0 rounded-[1px] bg-[var(--kd-color-brand-normal)]"
            aria-hidden="true"
          />
          <span className="text-[var(--kd-color-text-secondary)]">{item}</span>
        </li>
      ))}
    </ul>
  );
}

export function IntroTable({ rows, columns }) {
  return (
    <div className="overflow-x-auto">
      {
        <table className="w-full border-collapse text-left">
          <thead>
            {
              <tr>
                {columns.map((column) => (
                  <th
                    key={column}
                    className="border-b border-[var(--kd-color-line-regular)] pb-2 pr-4 text-[11px] font-normal text-[var(--kd-color-text-secondary)] whitespace-nowrap"
                  >
                    {column}
                  </th>
                ))}
              </tr>
            }
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.join("|")} className="align-top">
                {row.map((cell, columnIndex) => (
                  <td
                    key={`${row[0]}-${columns[columnIndex]}`}
                    className={`border-b border-[var(--kd-color-line-light)] py-2.5 pr-4 text-[12px] leading-relaxed ${
                      columnIndex === 0
                        ? "font-medium whitespace-nowrap text-[var(--kd-color-text-primary)]"
                        : "text-[var(--kd-color-text-secondary)]"
                    }`}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      }
    </div>
  );
}

export function IntroSection({ meta, children }) {
  return (
    <section id={meta.id} className="scroll-mt-[84px]">
      <header className="mb-4">
        <div className="flex items-baseline gap-3">
          <span className="text-[13px] font-semibold tracking-[0.08em] text-[var(--kd-color-brand-normal)]">
            {meta.no}
          </span>
          <h2 className="text-[20px] font-semibold leading-none text-[var(--kd-color-text-primary)]">
            {meta.zh}
          </h2>
          <span className="text-[10px] tracking-[0.16em] text-[var(--kd-color-text-secondary)]">
            {meta.en}
          </span>
        </div>
        {meta.lead && (
          <p className="mt-2 text-[13px] leading-relaxed text-[var(--kd-color-text-secondary)]">
            {meta.lead}
          </p>
        )}
      </header>
      <div className="space-y-3">{children}</div>
    </section>
  );
}
