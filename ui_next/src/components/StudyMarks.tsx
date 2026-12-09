import { Check, Copy, Eye, EyeOff, FileCog, Highlighter, ListFilter, Lock, Pin, PinOff, RotateCcw, X } from "lucide-react"
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import {
  COLOR_VALUE,
  HIGHLIGHT_COLORS,
  type HighlightColor,
  markStudy,
  patternError,
  patternMatcher,
  prefsActions,
  type StudyMark,
  type StudyPrefs,
  type StudyRules,
  toToml,
} from "../data/studyPrefs"
import { cx } from "../lib/format"
import type { StudySummary } from "../types"

function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close()
    }
    const k = (e: KeyboardEvent) => e.key === "Escape" && close()
    window.addEventListener("mousedown", h)
    window.addEventListener("keydown", k)
    return () => {
      window.removeEventListener("mousedown", h)
      window.removeEventListener("keydown", k)
    }
  }, [open, close])
  return ref
}

/** Card/row background and border for a highlighted study. */
export function highlightStyle(color: HighlightColor | null): React.CSSProperties | undefined {
  if (!color) return undefined
  const c = COLOR_VALUE[color]
  return {
    borderColor: `color-mix(in oklab, ${c} 55%, var(--color-line))`,
    background: `color-mix(in oklab, ${c} 7%, var(--color-surface))`,
    boxShadow: `inset 3px 0 0 ${c}`,
  }
}

const iconBtn =
  "size-7 grid place-items-center rounded-md text-faint hover:text-fg hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-accent"

/** Pin / highlight / hide buttons for one study. Clicks never open the study. */
export function StudyActions({ s, mark, className }: { s: StudySummary; mark: StudyMark; className?: string }) {
  const [open, setOpen] = useState(false)
  const ref = useDismiss(open, () => setOpen(false))
  const stop = (e: React.SyntheticEvent) => {
    e.preventDefault()
    e.stopPropagation()
  }
  const ruleNote = (what: string, on: boolean) => (on ? ` (a rule in the config file ${what} it)` : "")
  return (
    <div className={cx("flex items-center gap-0.5", className)} onClick={stop} onMouseDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        className={cx(iconBtn, mark.pinned && "text-accent")}
        title={(mark.pinned ? "Unpin" : "Pin to the top") + ruleNote("pins", mark.rule.pinned)}
        aria-pressed={mark.pinned}
        onClick={(e) => {
          stop(e)
          prefsActions.setPinned(s.name, !mark.pinned, mark.rule.pinned)
        }}
      >
        {mark.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
      </button>
      <div ref={ref} className="relative">
        <button
          type="button"
          className={iconBtn}
          title={"Highlight" + ruleNote("highlights", mark.rule.color !== null)}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={(e) => {
            stop(e)
            setOpen((o) => !o)
          }}
          style={mark.color ? { color: COLOR_VALUE[mark.color] } : undefined}
        >
          <Highlighter className="size-3.5" />
        </button>
        {open && (
          <div role="menu" className="absolute z-30 right-0 bottom-full mb-1 p-1.5 rounded-lg border border-line-strong bg-surface shadow-xl flex items-center gap-1">
            {HIGHLIGHT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="menuitemradio"
                aria-checked={mark.color === c}
                title={c}
                onClick={(e) => {
                  stop(e)
                  prefsActions.setColor(s.name, c, mark.rule.color)
                  setOpen(false)
                }}
                className="size-6 grid place-items-center rounded-full hover:scale-110 transition-transform"
                style={{ background: COLOR_VALUE[c] }}
              >
                {mark.color === c && <Check className="size-3.5 text-white" />}
              </button>
            ))}
            <button
              type="button"
              role="menuitemradio"
              aria-checked={mark.color === null}
              title="No highlight"
              onClick={(e) => {
                stop(e)
                prefsActions.setColor(s.name, null, mark.rule.color)
                setOpen(false)
              }}
              className="size-6 grid place-items-center rounded-full border border-line-strong text-faint hover:text-fg"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}
      </div>
      <button
        type="button"
        className={iconBtn}
        title={
          mark.hidden
            ? "Show again" + (mark.rule.hidden ? ` (hidden by rule ${mark.rule.hiddenBy})` : "")
            : "Hide this study" + (mark.rule.hidden ? ` (overrides rule ${mark.rule.hiddenBy})` : "")
        }
        onClick={(e) => {
          stop(e)
          prefsActions.setHidden(s.name, !mark.hidden, mark.rule.hidden)
        }}
      >
        {mark.hidden ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
      </button>
    </div>
  )
}

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="px-3 py-2.5 border-t border-line first:border-t-0">
      <div className="flex items-center gap-2 mb-1.5">
        <div className="text-[11px] uppercase tracking-wider text-faint">{title}</div>
        <div className="ml-auto">{aside}</div>
      </div>
      {children}
    </div>
  )
}

function PatternRow({ pattern, n, locked, onRemove, color }: { pattern: string; n: number; locked?: boolean; onRemove?: () => void; color?: HighlightColor }) {
  return (
    <div className="flex items-center gap-2 h-7 text-[12.5px]">
      {color && <span className="size-2.5 rounded-full shrink-0" style={{ background: COLOR_VALUE[color] }} />}
      <code className="font-mono truncate" title={pattern}>
        {pattern}
      </code>
      <span className="text-faint text-[11px] whitespace-nowrap">
        {n} {n === 1 ? "study" : "studies"}
      </span>
      <span className="ml-auto shrink-0">
        {locked ? (
          <span title="From the config file; edit the file to change it" className="inline-flex items-center gap-1 text-[11px] text-faint">
            <Lock className="size-3" /> file
          </span>
        ) : (
          <button type="button" onClick={onRemove} title="Remove rule" className="size-6 grid place-items-center rounded text-faint hover:text-bad hover:bg-surface-3">
            <X className="size-3.5" />
          </button>
        )}
      </span>
    </div>
  )
}

/** Header button + popover: config-file rules, this browser's hide rules, show-hidden, export. */
export function RulesPanel({
  studies,
  rules,
  prefs,
  showHidden,
  setShowHidden,
  nHidden,
}: {
  studies: StudySummary[]
  rules: StudyRules
  prefs: StudyPrefs
  showHidden: boolean
  setShowHidden: (v: boolean) => void
  nHidden: number
}) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState("")
  const [copied, setCopied] = useState(false)
  const ref = useDismiss(open, () => setOpen(false))
  const count = (p: string) => studies.filter(patternMatcher(p)).length
  const draftErr = draft.trim() ? patternError(draft) : null
  const preview = useMemo(() => (draft.trim() && !draftErr ? studies.filter(patternMatcher(draft.trim())) : []), [draft, draftErr, studies])
  const marks = useMemo(() => studies.map((s) => markStudy(s, rules, prefs)), [studies, rules, prefs])
  const nPinned = marks.filter((m) => m.pinned).length
  const nColored = marks.filter((m) => m.color).length
  const nChoices = Object.keys(prefs.pin).length + Object.keys(prefs.color).length + Object.keys(prefs.hidden).length + prefs.hideRules.length
  const add = () => {
    if (!draft.trim() || draftErr) return
    prefsActions.addHideRule(draft)
    setDraft("")
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title="Pin, highlight and hide rules"
        className={cx(
          "h-9 px-2.5 inline-flex items-center gap-1.5 rounded-md bg-surface border text-[13px] hover:border-line-strong",
          open ? "border-accent" : "border-line",
          rules.errors.length > 0 && "border-bad/60",
        )}
      >
        <ListFilter className="size-3.5 text-muted" />
        Rules
        {nHidden > 0 && <span className="num text-[11px] px-1.5 rounded bg-surface-3 text-muted">{nHidden} hidden</span>}
      </button>
      {open && (
        <div className="absolute z-40 right-0 top-full mt-1.5 w-[min(28rem,calc(100vw-2rem))] max-h-[70vh] overflow-y-auto rounded-xl border border-line-strong bg-surface shadow-2xl">
          <Section
            title="Hide rules"
            aside={
              <label className="inline-flex items-center gap-1.5 text-[12px] text-muted cursor-pointer select-none">
                <input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} className="accent-[var(--color-accent)]" />
                Show hidden ({nHidden})
              </label>
            }
          >
            {rules.hide.map((p) => (
              <PatternRow key={`f:${p}`} pattern={p} n={count(p)} locked />
            ))}
            {prefs.hideRules.map((p) => (
              <PatternRow key={`l:${p}`} pattern={p} n={count(p)} onRemove={() => prefsActions.removeHideRule(p)} />
            ))}
            <div className="mt-1.5 flex items-center gap-1.5">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && add()}
                placeholder="*test   tmp_*   #12   re:^scratch"
                spellCheck={false}
                className={cx(
                  "flex-1 min-w-0 h-8 px-2.5 rounded-md bg-surface-2 border font-mono text-[12.5px] outline-none placeholder:text-faint",
                  draftErr ? "border-bad" : "border-line focus:border-accent",
                )}
              />
              <button
                type="button"
                onClick={add}
                disabled={!draft.trim() || !!draftErr}
                className="h-8 px-3 rounded-md bg-accent text-white text-[12.5px] font-medium disabled:opacity-40"
              >
                Hide
              </button>
            </div>
            <div className="mt-1 text-[11.5px] text-faint min-h-4 line-clamp-2 [overflow-wrap:anywhere]">
              {draftErr ? (
                <span className="text-bad">{draftErr}</span>
              ) : draft.trim() ? (
                <span title={preview.map((s) => s.name).join("\n")}>
                  matches {preview.length}
                  {preview.length > 0 && ": " + preview.slice(0, 3).map((s) => s.name).join(", ") + (preview.length > 3 ? ", …" : "")}
                </span>
              ) : (
                <>Name glob (case-insensitive), <code>#id</code>, or <code>re:</code>regex. Saved in this browser.</>
              )}
            </div>
          </Section>

          {(rules.pin.length > 0 || Object.keys(rules.highlight).length > 0) && (
            <Section title="Pin & highlight rules">
              {rules.pin.map((p) => (
                <PatternRow key={`p:${p}`} pattern={p} n={count(p)} locked />
              ))}
              {Object.entries(rules.highlight).map(([p, c]) => (
                <PatternRow key={`h:${p}`} pattern={p} n={count(p)} locked color={c} />
              ))}
            </Section>
          )}

          <Section title="Config file">
            {rules.source ? (
              <div className="text-[12px] text-muted flex items-center gap-1.5 min-w-0">
                <FileCog className="size-3.5 shrink-0" />
                <code className="font-mono truncate" title={rules.source}>
                  {rules.source}
                </code>
                <span className="text-faint whitespace-nowrap">· re-read on change</span>
              </div>
            ) : (
              <div className="text-[12px] text-faint">
                None. Start the backend with <code className="text-muted">--config studies.toml</code> to share pin / highlight / hide rules with
                everyone.
              </div>
            )}
            {rules.errors.map((e) => (
              <div key={e} className="mt-1 text-[12px] text-bad">
                {e}
              </div>
            ))}
          </Section>

          <Section title="This browser">
            <div className="text-[12px] text-muted">
              {nPinned} pinned · {nColored} highlighted · {nHidden} hidden. Use the <Pin className="inline size-3" /> <Highlighter className="inline size-3" />{" "}
              <EyeOff className="inline size-3" /> buttons on a study; your choices override the file for that study.
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(toToml(studies, rules, prefs))
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1500)
                  } catch {
                    /* clipboard blocked */
                  }
                }}
                title="Copy the combined rules as a [studies] table for the config file"
                className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md border border-line text-[12px] hover:bg-surface-2"
              >
                {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
                {copied ? "Copied" : "Copy as TOML"}
              </button>
              <button
                type="button"
                disabled={nChoices === 0}
                onClick={() => prefsActions.reset()}
                className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md border border-line text-[12px] hover:bg-surface-2 disabled:opacity-40"
              >
                <RotateCcw className="size-3.5" /> Reset browser choices
              </button>
            </div>
          </Section>
        </div>
      )}
    </div>
  )
}
