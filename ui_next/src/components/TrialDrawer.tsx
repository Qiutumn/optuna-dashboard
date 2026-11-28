import { Check, ChevronDown, ChevronUp, Copy, Search, X } from "lucide-react"
import { useMemo, useState } from "react"
import { navigate } from "../app/router"
import { useStudy } from "../app/studyContext"
import { cx, fmtDate, fmtDuration, fmtNum, fmtParam } from "../lib/format"
import { quantiles } from "../lib/stats"
import type { Trial } from "../types"
import { axis, Chart } from "./Chart"
import { Button, StatePill } from "./ui"

/** Slide-over panel with everything about one trial. */
export function TrialDrawer({ trial, onClose }: { trial: Trial; onClose: () => void }) {
  const { study } = useStudy()
  const [q, setQ] = useState("")
  const [copied, setCopied] = useState(false)
  const imp = useMemo(() => new Map(study.importance[0] ?? []), [study])

  // Percentile of each numeric param value among completed trials: shows at
  // a glance whether this trial sits at the edge of the explored range.
  const done = useMemo(() => study.trials.filter((t) => t.state === "Complete"), [study])
  const rows = study.params
    .map((p, i) => ({ def: p, v: trial.params[i], i, imp: imp.get(p.name) ?? 0 }))
    .filter((r) => r.v !== null && r.v !== undefined)
    .filter((r) => !q || r.def.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.imp - a.imp)

  const intermediate = useMemo(() => {
    if (!trial.intermediate.length) return null
    // reference band: median / 25-75% of completed trials at each step
    const steps = trial.intermediate.map(([s]) => s)
    const byStep = new Map<number, number[]>()
    for (const t of done)
      for (const [s, v] of t.intermediate)
        if (v !== null) {
          let a = byStep.get(s)
          if (!a) byStep.set(s, (a = []))
          a.push(v)
        }
    const band = steps.map((s) => quantiles(byStep.get(s) ?? [], [0.25, 0.5, 0.75]))
    return { steps, band }
  }, [trial, done])

  const idx = study.trials.indexOf(trial)
  const go = (d: number) => {
    const t = study.trials[idx + d]
    if (t) navigate({ page: "study", studyId: study.id, tab: "trials", trial: t.number, param: null }, true)
  }
  const copy = async () => {
    const obj = Object.fromEntries(study.params.map((p, i) => [p.name, trial.params[i]]).filter(([, v]) => v !== null))
    try {
      await navigator.clipboard.writeText(JSON.stringify(obj, null, 2))
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    } catch {
      /* clipboard blocked */
    }
  }
  const isBest = study.bestTrials.some((t) => t.number === trial.number)

  return (
    <aside className="h-full w-full flex flex-col bg-surface border-l border-line">
      <header className="h-12 shrink-0 flex items-center gap-2 px-4 border-b border-line">
        <h2 className="font-semibold num text-[14px]">Trial #{trial.number}</h2>
        <StatePill state={trial.state} />
        {isBest && <span className="text-[11px] font-medium text-warn">★ {study.directions.length > 1 ? "Pareto" : "Best"}</span>}
        <div className="ml-auto flex items-center">
          <Button size="sm" onClick={() => go(-1)} title="Previous (k)" disabled={idx <= 0}>
            <ChevronUp className="size-4" />
          </Button>
          <Button size="sm" onClick={() => go(1)} title="Next (j)" disabled={idx >= study.trials.length - 1}>
            <ChevronDown className="size-4" />
          </Button>
          <Button size="sm" onClick={onClose} title="Close (esc)">
            <X className="size-4" />
          </Button>
        </div>
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
        <div className="grid grid-cols-2 gap-3">
          {study.objectiveNames.map((n, i) => (
            <div key={n} className="rounded-lg bg-surface-2 p-3">
              <div className="text-[11px] text-faint">{n}</div>
              <div className="num text-[16px]! font-semibold mt-0.5">{fmtNum(trial.values?.[i] ?? null, 6)}</div>
            </div>
          ))}
          <div className="rounded-lg bg-surface-2 p-3">
            <div className="text-[11px] text-faint">Duration</div>
            <div className="num text-[16px]! font-semibold mt-0.5">{trial.end ? fmtDuration(trial.end - trial.start) : "running…"}</div>
          </div>
          <div className="rounded-lg bg-surface-2 p-3">
            <div className="text-[11px] text-faint">Started · worker</div>
            <div className="text-[13px] mt-1">
              {fmtDate(trial.start)} · <span className="num">w{trial.worker}</span>
            </div>
          </div>
        </div>

        {intermediate && (
          <section>
            <h3 className="text-[12px] font-semibold mb-2">
              Learning curve <span className="text-faint font-normal">vs. completed-trial median & IQR</span>
            </h3>
            <div className="h-44 rounded-lg border border-line">
              <Chart
                deps={[trial.number, intermediate]}
                build={(c) => ({
                  grid: { left: 44, right: 12, top: 12, bottom: 24 },
                  tooltip: { trigger: "axis", valueFormatter: (v: number) => fmtNum(v) },
                  xAxis: axis(c, { type: "value", min: "dataMin", max: "dataMax", splitLine: { show: false } }),
                  yAxis: axis(c, { type: "value", scale: true }),
                  series: [
                    {
                      name: "q25",
                      type: "line",
                      data: intermediate.steps.map((s, k) => [s, intermediate.band[k][0]]),
                      stack: "band",
                      lineStyle: { opacity: 0 },
                      symbol: "none",
                      tooltip: { show: false },
                    },
                    {
                      name: "IQR",
                      type: "line",
                      data: intermediate.steps.map((s, k) => [s, intermediate.band[k][2] - intermediate.band[k][0]]),
                      stack: "band",
                      lineStyle: { opacity: 0 },
                      areaStyle: { color: c.faint, opacity: 0.15 },
                      symbol: "none",
                      tooltip: { show: false },
                    },
                    {
                      name: "median",
                      type: "line",
                      data: intermediate.steps.map((s, k) => [s, intermediate.band[k][1]]),
                      lineStyle: { color: c.faint, type: "dashed", width: 1 },
                      symbol: "none",
                    },
                    {
                      name: `#${trial.number}`,
                      type: "line",
                      data: trial.intermediate,
                      lineStyle: { color: c.accent, width: 2 },
                      itemStyle: { color: c.accent },
                      symbolSize: 4,
                    },
                  ],
                })}
              />
            </div>
          </section>
        )}

        <section>
          <div className="flex items-center gap-2 mb-2">
            <h3 className="text-[12px] font-semibold">Parameters</h3>
            <span className="text-faint text-[11px]">sorted by importance</span>
            <Button size="sm" className="ml-auto" onClick={copy}>
              {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
              {copied ? "Copied" : "Copy JSON"}
            </Button>
          </div>
          <label className="flex items-center gap-2 h-8 px-2 mb-2 rounded-md bg-surface-2">
            <Search className="size-3.5 text-faint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter parameters…" className="flex-1 bg-transparent outline-none text-[12.5px]" />
          </label>
          <div className="rounded-lg border border-line divide-y divide-line">
            {rows.map(({ def, v, i, imp: im }) => {
              let pct: number | null = null
              if (def.type !== "categorical") {
                const xs = done.map((t) => t.params[i]).filter((x): x is number => typeof x === "number")
                pct = xs.length ? xs.filter((x) => x < (v as number)).length / xs.length : null
              }
              return (
                <button
                  type="button"
                  key={def.name}
                  onClick={() => navigate({ page: "study", studyId: study.id, tab: "params", trial: trial.number, param: def.name })}
                  className="w-full flex items-center gap-3 h-9 px-3 text-left hover:bg-surface-2"
                  title="Open in parameter explorer"
                >
                  <span className="w-1 h-4 rounded-full bg-accent shrink-0" style={{ opacity: 0.15 + Math.min(1, im * 3) * 0.85 }} />
                  <span className="font-mono text-[12px] truncate flex-1">{def.name}</span>
                  {pct !== null && (
                    <span className="w-16 h-1 rounded bg-surface-3 relative shrink-0" title={`${Math.round(pct * 100)}th percentile among completed trials`}>
                      <span className="absolute -top-[3px] size-2.5 rounded-full bg-accent border-2 border-surface" style={{ left: `calc(${pct * 100}% - 5px)` }} />
                    </span>
                  )}
                  <span className={cx("num text-right w-24 truncate", def.type === "categorical" && "font-sans text-[12.5px]")}>{fmtParam(v)}</span>
                </button>
              )
            })}
            {rows.length === 0 && <div className="p-3 text-faint text-xs">No parameters match.</div>}
          </div>
        </section>

        {Object.keys(trial.userAttrs).length > 0 && (
          <section>
            <h3 className="text-[12px] font-semibold mb-2">User attributes</h3>
            <div className="rounded-lg border border-line divide-y divide-line">
              {Object.entries(trial.userAttrs).map(([k, v]) => (
                <div key={k} className="flex items-center h-8 px-3">
                  <span className="font-mono text-[12px] text-muted">{k}</span>
                  <span className="ml-auto num">{fmtParam(v)}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </aside>
  )
}
