import { Filter as FilterIcon, Search, X } from "lucide-react"
import { useMemo, useRef, useState } from "react"
import { useStudy } from "../app/studyContext"
import { cx, fmtNum } from "../lib/format"
import { describeFilter, type FieldInfo } from "../lib/query"

const GROUP_ORDER: FieldInfo["group"][] = ["Objective", "Parameter", "Trial", "User attribute"]

/**
 * Search box with a structured query language, field autocomplete and chips
 * for filters coming from chart brushing. Shared by every study tab.
 */
export function QueryBar({ compact = false }: { compact?: boolean }) {
  const { fields, queryText, setQueryText, queryErrors, brush, setBrush, clearFilters, matching, study, isFiltered } = useStudy()
  const [focus, setFocus] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  // Autocomplete the token under the cursor (always the last token here).
  const lastToken = /(\S*)$/.exec(queryText)?.[1] ?? ""
  const typingField = lastToken.length > 0 && !/[<>=:!]/.test(lastToken)
  const suggestions = useMemo(() => {
    if (!typingField) return []
    const t = lastToken.replace(/^-/, "").toLowerCase()
    return fields
      .filter((f) => f.label.toLowerCase().includes(t))
      .sort((a, b) => Number(!a.label.toLowerCase().startsWith(t)) - Number(!b.label.toLowerCase().startsWith(t)))
      .slice(0, 8)
  }, [fields, lastToken, typingField])

  const apply = (f: FieldInfo) => {
    const neg = lastToken.startsWith("-") ? "-" : ""
    const op = f.kind === "number" ? "<" : ":"
    const next = queryText.slice(0, queryText.length - lastToken.length) + neg + f.label + op
    setQueryText(next)
    setActive(0)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const showSuggest = focus && suggestions.length > 0

  return (
    <div className={cx("flex flex-col gap-2", compact && "gap-1.5")}>
      <div className="relative">
        <div
          className={cx(
            "flex items-center gap-2 h-9 px-3 rounded-lg border bg-surface transition-colors",
            focus ? "border-accent" : "border-line",
            queryErrors.length > 0 && "border-bad!",
          )}
        >
          <Search className="size-4 text-faint shrink-0" />
          <input
            ref={inputRef}
            value={queryText}
            onChange={(e) => {
              setQueryText(e.target.value)
              setActive(0)
            }}
            onFocus={() => setFocus(true)}
            onBlur={() => setTimeout(() => setFocus(false), 120)}
            onKeyDown={(e) => {
              if (!showSuggest) return
              if (e.key === "ArrowDown") {
                e.preventDefault()
                setActive((a) => (a + 1) % suggestions.length)
              } else if (e.key === "ArrowUp") {
                e.preventDefault()
                setActive((a) => (a - 1 + suggestions.length) % suggestions.length)
              } else if (e.key === "Tab" || e.key === "Enter") {
                e.preventDefault()
                apply(suggestions[active])
              }
            }}
            spellCheck={false}
            placeholder={`Filter trials — e.g. ${study.objectiveNames[0]}<${fmtNum(study.bestTrials[0]?.values?.[0] ?? 1, 2)}  ${study.params[0] ? `${study.params[0].name}:…  ` : ""}state:complete  -pruned`}
            className="flex-1 min-w-0 bg-transparent outline-none font-mono text-[12.5px] placeholder:font-sans placeholder:text-faint"
          />
          <span className="text-xs text-muted whitespace-nowrap num">
            {isFiltered ? (
              <>
                <span className="text-fg">{fmtNum(matching.length)}</span> / {fmtNum(study.trials.length)}
              </>
            ) : (
              `${fmtNum(study.trials.length)} trials`
            )}
          </span>
          {isFiltered && (
            <button type="button" onClick={clearFilters} className="text-faint hover:text-fg" title="Clear all filters">
              <X className="size-4" />
            </button>
          )}
        </div>
        {showSuggest && (
          <div className="absolute z-40 mt-1 w-80 rounded-lg border border-line-strong bg-surface shadow-xl p-1">
            {GROUP_ORDER.flatMap((g) => suggestions.filter((s) => s.group === g)).map((s) => {
              const i = suggestions.indexOf(s)
              return (
                <button
                  key={s.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault()
                    apply(s)
                  }}
                  onMouseEnter={() => setActive(i)}
                  className={cx("w-full flex items-center gap-2 h-8 px-2 rounded-md text-left", i === active && "bg-surface-3")}
                >
                  <span className="font-mono text-[12px] truncate">{s.label}</span>
                  <span className="ml-auto text-[10px] uppercase tracking-wider text-faint">{s.group}</span>
                </button>
              )
            })}
            <div className="px-2 pt-1.5 pb-1 text-[11px] text-faint border-t border-line mt-1">
              Tab to complete · operators <span className="font-mono">{"< <= > >= = != :"}</span> · ranges <span className="font-mono">a..b</span>
            </div>
          </div>
        )}
      </div>
      {(brush.length > 0 || queryErrors.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {brush.map((f) => (
            <span
              key={f.field}
              className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-full bg-accent-soft text-accent text-[11.5px] font-medium"
            >
              <FilterIcon className="size-3" />
              <span className="font-mono">{describeFilter(f, fields)}</span>
              <button type="button" onClick={() => setBrush(f.field, null)} className="size-4 grid place-items-center rounded-full hover:bg-accent/20">
                <X className="size-3" />
              </button>
            </span>
          ))}
          {queryErrors.map((e) => (
            <span key={e} className="text-[11.5px] text-bad">
              {e}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
