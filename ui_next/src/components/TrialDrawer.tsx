import { Check, ChevronDown, ChevronUp, Copy, Pencil, Search, X } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { navigate } from "../app/router"
import { trialEditingAvailable } from "../data/api"
import { useStudy } from "../app/studyContext"
import { flattenAttrs } from "../lib/attrs"
import { cx, fmtDate, fmtDuration, fmtNum, fmtParam } from "../lib/format"
import { objectiveHistogram, rankOf, similarTrials, topBands, unit } from "../lib/insights"
import { objectiveValue } from "../lib/stats"
import type { Trial } from "../types"
import { axis, Chart } from "./Chart"
import { TrialEditPanel } from "./TrialEditPanel"
import { Button, Segmented, StatePill } from "./ui"

/**
 * Slide-over panel with everything about one trial. Nothing here assumes the
 * job reports per-step values: it explains a trial by where it sits among all
 * other trials (objective rank, parameter ranges of the best trials, nearest
 * neighbours in parameter space).
 */
export function TrialDrawer({ trial, onClose }: { trial: Trial; onClose: () => void }) {
  const { study, objective } = useStudy()
  const [q, setQ] = useState("")
  const [sortBy, setSortBy] = useState<"importance" | "deviation">("importance")
  const [copied, setCopied] = useState(false)
  const [editing, setEditing] = useState(false)
  const canEdit = study.live && trialEditingAvailable() && trial.id !== undefined
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setEditing(false), [trial.number])
  const imp = useMemo(() => new Map(study.importance[objective] ?? study.importance[0] ?? []), [study, objective])

  const rank = useMemo(() => rankOf(study, trial, objective), [study, trial, objective])
  const { bands, n: nTop } = useMemo(() => topBands(study, objective), [study, objective])
  const neighbors = useMemo(() => similarTrials(study, trial), [study, trial])
  const hist = useMemo(() => objectiveHistogram(study, objective), [study, objective])
  const best = study.bestTrials[0]

  const rows = useMemo(() => {
    const out = study.params
      .map((def, i) => {
        const v = trial.params[i]
        const band = bands[i]
        const u = unit(def, v)
        const bu = best ? unit(def, best.params[i]) : null
        let outside = false
        let share: number | null = null
        if (def.type === "categorical") {
          share = v === null || v === undefined ? null : (band.shares?.get(String(v)) ?? 0)
          outside = share !== null && band.shares !== undefined && band.shares.size > 0 && share === 0
        } else if (u !== null && band.lo !== undefined && band.hi !== undefined) {
          outside = u < band.lo - 0.02 || u > band.hi + 0.02
        }
        const gap = u !== null && band.lo !== undefined && band.hi !== undefined ? Math.max(0, band.lo - u, u - band.hi) : outside ? 1 : 0
        return { def, v, i, u, bu, band, outside, share, gap, imp: imp.get(def.name) ?? 0 }
      })
      .filter((r) => r.v !== null && r.v !== undefined)
      .filter((r) => !q || r.def.name.toLowerCase().includes(q.toLowerCase()))
    out.sort((a, b) => (sortBy === "deviation" ? b.gap - a.gap || b.imp - a.imp : b.imp - a.imp))
    return out
  }, [study, trial, bands, best, imp, q, sortBy])

  const nOutside = rows.filter((r) => r.outside).length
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
  const myValue = objectiveValue(trial, objective)
  const bestValue = best ? objectiveValue(best, objective) : null

  return (
    <aside className="h-full w-full flex flex-col bg-surface border-l border-line">
      <header className="h-12 shrink-0 flex items-center gap-2 px-4 border-b border-line">
        <h2 className="font-semibold num text-[14px]">Trial #{trial.number}</h2>
        <StatePill state={trial.state} />
        {isBest && <span className="text-[11px] font-medium text-warn">★ {study.directions.length > 1 ? "Pareto" : "Best"}</span>}
        <div className="ml-auto flex items-center">
          {canEdit && (
            <Button size="sm" variant={editing ? "outline" : "ghost"} onClick={() => setEditing((e) => !e)} title="Edit this trial">
              <Pencil className="size-3.5" /> {editing ? "Editing" : "Edit"}
            </Button>
          )}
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
      {editing ? (
        <TrialEditPanel key={trial.number} trial={trial} onDone={() => setEditing(false)} />
      ) : (
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
        <div className="grid grid-cols-2 gap-3">
          {study.objectiveNames.map((n, i) => (
            <div key={n} className="rounded-lg bg-surface-2 p-3">
              <div className="text-[11px] text-faint">{n}</div>
              <div className="num text-[16px]! font-semibold mt-0.5">{fmtNum(trial.values?.[i] ?? null, 6)}</div>
            </div>
          ))}
          <div className="rounded-lg bg-surface-2 p-3">
            <div className="text-[11px] text-faint">Rank{study.directions.length > 1 ? ` · ${study.objectiveNames[objective]}` : ""}</div>
            <div className="num text-[16px]! font-semibold mt-0.5">
              {rank ? (
                <>
                  #{rank.rank.toLocaleString()} <span className="text-faint text-[12px] font-normal">of {rank.of.toLocaleString()}</span>
                </>
              ) : (
                "—"
              )}
            </div>
            {rank && <div className="text-[11px] text-muted mt-0.5">top {fmtTop(rank.top)}</div>}
          </div>
          <div className="rounded-lg bg-surface-2 p-3">
            <div className="text-[11px] text-faint">Duration</div>
            <div className="num text-[16px]! font-semibold mt-0.5">{trial.waiting ? "–" : trial.end ? fmtDuration(trial.end - trial.start) : "running…"}</div>
            <div className="text-[11px] text-muted mt-0.5">{trial.waiting ? "queued" : fmtDate(trial.start)}</div>
          </div>
        </div>

        {hist && myValue !== null && (
          <section>
            <h3 className="text-[12px] font-semibold mb-2">
              Objective among all trials <span className="text-faint font-normal">{hist.n.toLocaleString()} completed</span>
            </h3>
            <div className="h-28 rounded-lg border border-line">
              <Chart
                deps={[trial.number, hist, objective]}
                build={(c) => ({
                  grid: { left: 8, right: 8, top: 18, bottom: 22 },
                  tooltip: {
                    trigger: "axis",
                    axisPointer: { type: "shadow" },
                    formatter: (p: { dataIndex: number; value: number }[]) => {
                      const i = p[0].dataIndex
                      return `${fmtNum(hist.edge(i), 4)} – ${fmtNum(hist.edge(i + 1), 4)}<br/><b>${p[0].value}</b> trials`
                    },
                  },
                  xAxis: axis(c, {
                    type: "category",
                    data: hist.counts.map((_, i) => fmtNum(hist.edge(i), 3)),
                    axisLabel: { color: c.faint, fontSize: 9, interval: Math.floor(hist.counts.length / 4) },
                    splitLine: { show: false },
                  }),
                  yAxis: { type: "value", show: false },
                  series: [
                    {
                      type: "bar",
                      data: hist.counts,
                      barCategoryGap: "12%",
                      itemStyle: { color: c.lineStrong, borderRadius: [2, 2, 0, 0] },
                      markLine: {
                        symbol: "none",
                        animation: false,
                        silent: true,
                        data: [
                          { xAxis: hist.bin(myValue), lineStyle: { color: c.accent, width: 2, type: "solid" }, label: { formatter: `#${trial.number}`, color: c.accent, fontSize: 10, position: "end", offset: [bestValue !== null && hist.bin(bestValue) >= hist.bin(myValue) ? -16 : 16, 0] } },
                          ...(bestValue !== null && !isBest
                            ? [{ xAxis: hist.bin(bestValue), lineStyle: { color: c.warn, width: 1.5, type: "dashed" }, label: { formatter: "best", color: c.warn, fontSize: 10, position: "end", offset: [hist.bin(bestValue) >= hist.bin(myValue) ? 16 : -16, 0] } }]
                            : []),
                        ],
                      },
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
            <span className="text-faint text-[11px]">vs. top {nTop} trials</span>
            {nOutside > 0 && <span className="text-[11px] text-warn">{nOutside} outside</span>}
            <Button size="sm" className="ml-auto" onClick={copy}>
              {copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
              {copied ? "Copied" : "Copy JSON"}
            </Button>
          </div>
          <div className="flex items-center gap-2 mb-2">
            <label className="flex-1 flex items-center gap-2 h-8 px-2 rounded-md bg-surface-2">
              <Search className="size-3.5 text-faint" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter parameters…" className="flex-1 bg-transparent outline-none text-[12.5px]" />
            </label>
            <Segmented
              value={sortBy}
              onChange={setSortBy}
              options={[
                { value: "importance", label: "Importance" },
                { value: "deviation", label: "Deviation" },
              ]}
            />
          </div>
          <div className="rounded-lg border border-line divide-y divide-line">
            {rows.map(({ def, v, u, bu, band, outside, share, imp: im }) => (
              <button
                type="button"
                key={def.name}
                onClick={() => navigate({ page: "study", studyId: study.id, tab: "params", trial: trial.number, param: def.name })}
                className="w-full flex items-center gap-3 h-9 px-3 text-left hover:bg-surface-2"
                title="Open in parameter explorer"
              >
                <span className="w-1 h-4 rounded-full bg-accent shrink-0" style={{ opacity: 0.15 + Math.min(1, im * 3) * 0.85 }} />
                <span className="font-mono text-[12px] truncate flex-1">{def.name}</span>
                {def.type === "categorical" ? (
                  <span className={cx("text-[11px] shrink-0", outside ? "text-warn" : "text-faint")} title="Share of the top trials that used this value">
                    {share !== null ? `${Math.round(share * 100)}% of top` : ""}
                  </span>
                ) : (
                  u !== null && (
                    <span
                      className="w-20 h-1.5 rounded bg-surface-3 relative shrink-0"
                      title={outside ? "Outside the range spanned by the best trials" : "Inside the range spanned by the best trials"}
                    >
                      {band.lo !== undefined && band.hi !== undefined && (
                        <span className="absolute inset-y-0 rounded bg-ok/35" style={{ left: `${band.lo * 100}%`, width: `${Math.max(2, (band.hi - band.lo) * 100)}%` }} />
                      )}
                      {bu !== null && !(best && best.number === trial.number) && (
                        <span className="absolute -top-[2px] h-2.5 w-0.5 rounded bg-warn" style={{ left: `calc(${bu * 100}% - 1px)` }} />
                      )}
                      <span
                        className={cx("absolute -top-[3px] size-3 rounded-full border-2 border-surface", outside ? "bg-warn" : "bg-accent")}
                        style={{ left: `calc(${u * 100}% - 6px)` }}
                      />
                    </span>
                  )
                )}
                <span className={cx("num text-right w-24 truncate", def.type === "categorical" && "font-sans text-[12.5px]")}>{fmtParam(v)}</span>
              </button>
            ))}
            {rows.length === 0 && <div className="p-3 text-faint text-xs">No parameters match.</div>}
          </div>
          <p className="text-[11px] text-faint mt-1.5">
            <span className="inline-block w-3 h-1.5 rounded bg-ok/35 align-middle" /> middle 80% of the best trials ·{" "}
            <span className="inline-block w-0.5 h-2.5 rounded bg-warn align-middle" /> best trial · dot = this trial
          </p>
        </section>

        {neighbors.length > 0 && (
          <section>
            <h3 className="text-[12px] font-semibold mb-2">
              Closest trials <span className="text-faint font-normal">by parameters</span>
            </h3>
            <div className="rounded-lg border border-line divide-y divide-line">
              {neighbors.map(({ trial: t, distance }) => {
                const v = objectiveValue(t, objective)
                const delta = v !== null && myValue !== null ? v - myValue : null
                const better = delta !== null && (study.directions[objective] === "minimize" ? delta < 0 : delta > 0)
                return (
                  <button
                    type="button"
                    key={t.number}
                    onClick={() => navigate({ page: "study", studyId: study.id, tab: "trials", trial: t.number, param: null }, true)}
                    className="w-full flex items-center gap-3 h-9 px-3 text-left hover:bg-surface-2"
                  >
                    <span className="num w-14 text-muted">#{t.number}</span>
                    <span className="num text-[11px] text-faint w-12" title="Closeness in normalised parameter space">{(100 - distance * 100).toFixed(1)}%</span>
                    <span className="num text-right flex-1">{fmtNum(v, 5)}</span>
                    {delta !== null && (
                      <span className={cx("num text-[11px] w-16 text-right", better ? "text-ok" : "text-bad")}>
                        {delta > 0 ? "+" : "−"}
                        {fmtNum(Math.abs(delta), 2)}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </section>
        )}

        {Object.keys(flattenAttrs(trial.userAttrs)).length > 0 && (
          <section>
            <h3 className="text-[12px] font-semibold mb-2">User attributes</h3>
            <div className="rounded-lg border border-line divide-y divide-line">
              {Object.entries(flattenAttrs(trial.userAttrs)).map(([k, v]) => (
                <div key={k} className="flex items-center gap-3 min-h-8 px-3 py-1">
                  <span className="font-mono text-[12px] text-muted shrink-0">{k}</span>
                  <span className="num ml-auto text-right break-all">{fmtParam(v)}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {trial.intermediate.length > 1 && (
          <section>
            <h3 className="text-[12px] font-semibold mb-2">
              Reported steps <span className="text-faint font-normal">{trial.intermediate.length} intermediate values</span>
            </h3>
            <div className="h-24 rounded-lg border border-line">
              <Chart
                deps={[trial.number]}
                build={(c) => ({
                  grid: { left: 40, right: 12, top: 10, bottom: 20 },
                  tooltip: { trigger: "axis", valueFormatter: (x: number) => fmtNum(x) },
                  xAxis: axis(c, { type: "value", min: "dataMin", max: "dataMax", splitLine: { show: false } }),
                  yAxis: axis(c, { type: "value", scale: true }),
                  series: [{ type: "line", data: trial.intermediate, lineStyle: { color: c.accent, width: 1.5 }, itemStyle: { color: c.accent }, symbolSize: 3 }],
                })}
              />
            </div>
          </section>
        )}
      </div>
      )}
    </aside>
  )
}

function fmtTop(f: number): string {
  const p = f * 100
  return `${p < 1 ? p.toFixed(2) : p < 10 ? p.toFixed(1) : Math.round(p)}%`
}
