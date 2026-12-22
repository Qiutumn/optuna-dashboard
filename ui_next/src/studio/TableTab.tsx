import { Download } from "lucide-react"
import { useMemo, useState } from "react"
import { useStudy } from "../app/studyContext"
import { STATE_LABEL } from "../components/ui"
import { flattenAttrs } from "../lib/attrs"
import { cx, fmtParam } from "../lib/format"
import { constantParams } from "../lib/stats"
import { type TableLook, TrialsTable } from "../pages/TrialsTable"
import type { Study, Trial, TrialState } from "../types"
import { type Pins, usePaint } from "./draw"
import { qualityOf, stepOf } from "./fields"

const ORDER: TrialState[] = ["Complete", "Pruned", "Fail", "Running", "Waiting"]

function csv(study: Study, rows: Trial[]): string {
  const attrs = rows.map((t) => flattenAttrs(t.userAttrs))
  const keys = [...new Set(attrs.flatMap((a) => Object.keys(a)))]
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v)
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const head = ["number", "state", ...study.objectiveNames, ...study.params.map((p) => p.name), ...keys, "duration_seconds"]
  const body = rows.map((t, i) => [
    t.number,
    STATE_LABEL[t.state],
    ...study.objectiveNames.map((_, k) => t.values?.[k]),
    ...study.params.map((_, k) => t.params[k]),
    ...keys.map((k) => attrs[i][k]),
    t.end !== null && t.start > 0 ? t.end - t.start : null,
  ])
  return [head, ...body].map((r) => r.map(cell).join(",")).join("\n")
}

/** Every trial with all its parameters, on the full width. */
export function TableTab({ selected, pins, onPick, onPlot }: { selected: number | null; pins: Pins; onPick: (n: number | null, add: boolean) => void; onPlot: (param: string) => void }) {
  const { study, objective, sort, setSort, brush, setBrush, source, query, matching, isFiltered, clearFilters } = useStudy()
  const paint = usePaint()
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const dots = useMemo(() => {
    const q = qualityOf(study, objective)
    const best = new Set(study.bestTrials.map((t) => t.number))
    return new Map(study.trials.map((t, i) => [t.number, best.has(t.number) ? paint.hot : Number.isNaN(q[i]) ? paint.states[t.state] : paint.ramp[stepOf(q[i])]]))
  }, [study, objective, paint])
  const look = useMemo<TableLook>(() => ({ slot, dot: (t) => dots.get(t.number) ?? paint.none, choice: (i) => paint.cats[i] ?? paint.none, pins, onPick, onPlot }), [slot, dots, paint, pins, onPick, onPlot])

  const state = brush.find((f) => f.field === "state")?.value as TrialState | undefined
  const present = ORDER.filter((s) => study.stateCounts[s])
  const down = study.directions[objective] !== "minimize"
  const bestFirst = sort.field === `obj:${objective}` && sort.desc === down
  const newest = sort.field === "number" && sort.desc
  const fixed = useMemo(() => {
    const c = constantParams(study)
    return study.params.map((p, i) => [p.name, study.trials.find((t) => t.params[i] !== null && t.params[i] !== undefined)?.params[i]] as const).filter(([n]) => c.has(n))
  }, [study])

  const save = () => {
    const url = URL.createObjectURL(new Blob([csv(study, source.matching(query))], { type: "text/csv" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `${study.name.replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(0, 80)}-trials.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex flex-wrap items-center gap-2 px-4 pt-2 pb-3">
        <button type="button" className="btn" aria-pressed={bestFirst} onClick={() => setSort({ field: `obj:${objective}`, desc: down })}>
          Best first
        </button>
        <button type="button" className="btn" aria-pressed={newest} onClick={() => setSort({ field: "number", desc: true })}>
          Newest first
        </button>
        {present.length > 1 && (
          <div className="flex flex-wrap items-center gap-1 ml-3">
            {present.map((s) => (
              <button
                key={s}
                type="button"
                className={cx("btn", state !== s && "plain")}
                aria-pressed={state === s}
                onClick={() => setBrush("state", state === s ? null : { field: "state", op: "=", value: s })}
                title={state === s ? "Show every state" : `Show only ${STATE_LABEL[s]} trials`}
              >
                <span className="capitalize">{STATE_LABEL[s]}</span>
                <span className="num font-medium opacity-70">{(study.stateCounts[s] ?? 0).toLocaleString()}</span>
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className="btn" onClick={save} disabled={!matching.length} title="Save the listed trials with every parameter and attribute">
            <Download className="size-4" /> CSV
          </button>
          <div ref={setSlot} />
        </div>
      </div>
      <div className="flex-1 min-h-0 border-t border-line">
        <TrialsTable selected={selected} look={look} />
      </div>
      <footer className="flex items-center gap-5 px-4 h-9 border-t border-line text-[13px] text-faint whitespace-nowrap overflow-hidden shrink-0">
        <span className="num text-muted">
          {isFiltered ? `${matching.length.toLocaleString()} of ${study.trials.length.toLocaleString()} trials` : `${study.trials.length.toLocaleString()} ${study.trials.length === 1 ? "trial" : "trials"}`}
          {isFiltered && (
            <button type="button" className="ml-2 text-accent font-semibold cursor-pointer" onClick={clearFilters}>
              Clear filter
            </button>
          )}
        </span>
        {fixed.length > 0 && (
          <span className="truncate" title={fixed.map(([n, v]) => `${n} = ${fmtParam(v)}`).join("\n")}>
            Same in every trial, so hidden: {fixed.map(([n, v]) => `${n} = ${fmtParam(v)}`).join(", ")}
          </span>
        )}
        <span className="ml-auto max-lg:hidden">Click a row for details, shift-click to compare</span>
      </footer>
    </div>
  )
}
