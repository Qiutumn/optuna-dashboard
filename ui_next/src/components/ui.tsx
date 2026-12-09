import type { ButtonHTMLAttributes, ReactNode } from "react"
import { cx } from "../lib/format"
import type { TrialState } from "../types"

export function Card({
  title,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
}) {
  return (
    <section className={cx("rounded-xl border border-line bg-surface flex flex-col min-w-0", className)}>
      {(title || actions) && (
        <header className="flex items-center gap-2 px-4 h-11 border-b border-line shrink-0">
          <h3 className="text-[13px] font-semibold tracking-tight truncate">{title}</h3>
          <div className="ml-auto flex items-center gap-1.5">{actions}</div>
        </header>
      )}
      <div className={cx("flex-1 min-h-0", bodyClassName ?? "p-4")}>{children}</div>
    </section>
  )
}

export function Button({
  variant = "ghost",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "ghost" | "outline" | "primary"; size?: "sm" | "md" }) {
  return (
    <button
      type="button"
      className={cx(
        "inline-flex items-center gap-1.5 rounded-md font-medium transition-colors select-none",
        "disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-accent",
        size === "sm" ? "h-7 px-2 text-xs" : "h-8 px-3 text-[13px]",
        variant === "ghost" && "text-muted hover:text-fg hover:bg-surface-3",
        variant === "outline" && "border border-line-strong text-fg hover:bg-surface-3",
        variant === "primary" && "bg-accent text-white dark:text-[#0b0d12] hover:opacity-90",
        className,
      )}
      {...props}
    />
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex items-center h-5 min-w-5 justify-center px-1 rounded border border-line-strong bg-surface-2 text-[10px] font-mono text-muted">
      {children}
    </kbd>
  )
}

export const STATE_COLOR: Record<TrialState, string> = {
  Complete: "var(--color-ok)",
  Pruned: "var(--color-warn)",
  Fail: "var(--color-bad)",
  Running: "var(--color-run)",
  Waiting: "var(--color-wait)",
}

export function StateDot({ state, className }: { state: TrialState; className?: string }) {
  return (
    <span
      title={state}
      className={cx("inline-block size-2 rounded-full shrink-0", state === "Running" && "pulse-dot", className)}
      style={{ background: STATE_COLOR[state] }}
    />
  )
}

export function StatePill({ state }: { state: TrialState }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 h-5 px-2 rounded-full text-[11px] font-medium"
      style={{
        color: STATE_COLOR[state],
        background: `color-mix(in oklab, ${STATE_COLOR[state]} 14%, transparent)`,
      }}
    >
      <StateDot state={state} className="size-1.5" />
      {state}
    </span>
  )
}

const BAR_ORDER: TrialState[] = ["Complete", "Pruned", "Fail", "Running", "Waiting"]
export const STATE_LABEL: Record<TrialState, string> = { Complete: "complete", Pruned: "pruned", Fail: "failed", Running: "running", Waiting: "queued" }

export function StateBar({
  counts,
  total,
  className,
  legend,
}: {
  counts: Partial<Record<TrialState, number>>
  total: number
  className?: string
  /** list each state with its colour and count under the bar */
  legend?: boolean
}) {
  const present = BAR_ORDER.filter((s) => counts[s])
  const summary = present.map((s) => `${counts[s]} ${STATE_LABEL[s]}`).join(" · ")
  const bar = (
    <div className={cx("flex h-1.5 rounded-full overflow-hidden bg-surface-3", !legend && className)} title={summary}>
      {present.map((s) => (
        <div key={s} title={`${counts[s]} ${STATE_LABEL[s]}`} style={{ width: `${((counts[s] ?? 0) / total) * 100}%`, background: STATE_COLOR[s] }} />
      ))}
    </div>
  )
  if (!legend) return bar
  return (
    <div className={className}>
      {bar}
      <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] text-muted">
        {present.map((s) => (
          <span key={s} className="inline-flex items-center gap-1 whitespace-nowrap">
            <span className="size-2 rounded-sm" style={{ background: STATE_COLOR[s] }} />
            <span className="num">{counts[s]}</span> {STATE_LABEL[s]}
          </span>
        ))}
      </div>
    </div>
  )
}

export function Tag({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "accent" }) {
  return (
    <span
      className={cx(
        "inline-flex items-center h-5 px-1.5 rounded text-[11px] font-medium whitespace-nowrap",
        tone === "accent" ? "bg-accent-soft text-accent" : "bg-surface-3 text-muted",
      )}
    >
      {children}
    </span>
  )
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: ReactNode }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="inline-flex p-0.5 rounded-md bg-surface-2 border border-line">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          onClick={() => onChange(o.value)}
          className={cx(
            "h-6 px-2.5 rounded text-xs font-medium transition-colors",
            o.value === value ? "bg-surface-3 text-fg shadow-sm" : "text-muted hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="h-full min-h-32 grid place-items-center text-faint text-[13px] text-center p-6">{children}</div>
}

export function Stat({ label, value, sub, mono = true }: { label: string; value: ReactNode; sub?: ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] uppercase tracking-wider text-faint font-medium">{label}</div>
      <div className={cx("mt-1 text-lg font-semibold truncate", mono && "font-mono tabular-nums")}>{value}</div>
      {sub && <div className="text-xs text-muted mt-0.5 truncate">{sub}</div>}
    </div>
  )
}
