import Fuse from "fuse.js"
import { Plus, X } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { navigate } from "../app/router"
import { useStudy } from "../app/studyContext"
import { useViewState } from "../app/viewState"
import { RAMP } from "../app/theme"
import { axis, Chart } from "../components/Chart"
import { QueryBar } from "../components/QueryBar"
import { Card, Segmented } from "../components/ui"
import { fmtNum, fmtParam } from "../lib/format"
import { objectiveValue, paretoFront } from "../lib/stats"
import type { Trial } from "../types"

function AxisPicker({ chosen, setChosen }: { chosen: string[]; setChosen: (x: string[]) => void }) {
  const { study } = useStudy()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState("")
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener("mousedown", h)
    return () => window.removeEventListener("mousedown", h)
  }, [open])
  const rest = study.params.filter((p) => !chosen.includes(p.name))
  const fuse = useMemo(() => new Fuse(rest, { keys: ["name"], threshold: 0.4 }), [rest])
  const list = q ? fuse.search(q).map((r) => r.item) : rest
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {chosen.map((n) => (
        <span key={n} className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-md bg-surface-3 font-mono text-[11.5px]">
          {n}
          <button type="button" onClick={() => setChosen(chosen.filter((x) => x !== n))} className="size-4 grid place-items-center rounded hover:bg-line-strong text-faint hover:text-fg">
            <X className="size-3" />
          </button>
        </span>
      ))}
      <div className="relative" ref={ref}>
        <button type="button" onClick={() => setOpen(!open)} className="inline-flex items-center gap-1 h-6 px-2 rounded-md border border-dashed border-line-strong text-[11.5px] text-muted hover:text-fg">
          <Plus className="size-3" /> axis
        </button>
        {open && (
          <div className="absolute z-40 mt-1 w-64 rounded-lg border border-line-strong bg-surface shadow-xl p-1">
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search parameters…" className="w-full h-8 px-2 mb-1 rounded-md bg-surface-2 outline-none text-[12.5px]" />
            <div className="max-h-64 overflow-y-auto">
              {list.map((p) => (
                <button
                  type="button"
                  key={p.name}
                  onClick={() => {
                    setChosen([...chosen, p.name])
                    setQ("")
                  }}
                  className="w-full text-left h-8 px-2 rounded-md hover:bg-surface-3 font-mono text-[12px]"
                >
                  {p.name}
                </button>
              ))}
              {list.length === 0 && <div className="p-2 text-faint text-xs">Nothing left to add.</div>}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Parallel() {
  const { study, objective, brush, setBrush, matchingSet, isFiltered } = useStudy()
  const restoring = useRef(false)
  const [chosen, setChosen] = useViewState<string[]>(`s${study.id}.explore.axes.${objective}`, () => {
    const imp = study.importance[objective] ?? []
    return (imp.length ? imp.map(([n]) => n) : study.params.map((p) => p.name)).slice(0, 7)
  })
  const rows = useMemo(() => study.trials.filter((t) => objectiveValue(t, objective) !== null), [study, objective])
  const dims = useMemo(() => {
    const params = chosen
      .map((n) => {
        const i = study.params.findIndex((p) => p.name === n)
        return { name: n, i, def: study.params[i] }
      })
      .filter((d) => d.def)
    // Axis extent = distribution range widened to the plotted values, so no line leaves its axis
    // (trials from an older, wider distribution or enqueued out-of-range values would otherwise).
    return params.map((d) => {
      if (d.def.type === "categorical") {
        const cats = d.def.choices.map(String)
        for (const t of rows) {
          const v = t.params[d.i]
          if (v !== null && v !== undefined && !cats.includes(String(v))) cats.push(String(v))
        }
        return { ...d, cats, lo: 0, hi: 0 }
      }
      let lo = d.def.low
      let hi = d.def.high
      for (const t of rows) {
        const v = t.params[d.i]
        if (typeof v !== "number" || !Number.isFinite(v) || (d.def.log && v <= 0)) continue
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
      return { ...d, cats: [] as string[], lo, hi }
    })
  }, [chosen, study, rows])
  const values = rows.map((t) => objectiveValue(t, objective) as number)
  const vmin = Math.min(...values)
  const vmax = Math.max(...values)
  const minimize = study.directions[objective] === "minimize"
  // field id per parallel axis, so axis brushing maps onto the shared filter
  const axisFields = [...dims.map((d) => `param:${d.name}`), `obj:${objective}`]

  return (
    <Card
      title="Parallel coordinates"
      actions={<span className="text-[11px] text-faint">drag along any axis to filter · lines colored by {study.objectiveNames[objective]}</span>}
      className="h-[520px]"
      bodyClassName="p-0 flex flex-col"
    >
      <div className="px-4 pt-3">
        <AxisPicker chosen={chosen} setChosen={setChosen} />
      </div>
      <div className="flex-1 min-h-0">
        <Chart
          deps={[dims, rows, matchingSet, isFiltered]}
          afterSet={(chart) => {
            // A redraw (filter change, coming back to this tab) clears the axis selections;
            // draw the ranges that are still in the filter again.
            restoring.current = true
            try {
              for (const f of brush) {
                if (f.op !== "range" || !Array.isArray(f.value) || !axisFields.includes(f.field)) continue
                chart.dispatchAction({ type: "axisAreaSelect", parallelAxisId: f.field, intervals: [f.value] })
              }
              // ECharts leaves the targeted axis undrawn (it assumes the user's drag is on screen);
              // a no-op select on no axis redraws every axis with its restored band.
              chart.dispatchAction({ type: "axisAreaSelect", parallelAxisId: "__redraw__", intervals: [] })
            } finally {
              restoring.current = false
            }
          }}
          build={(c) => ({
            parallel: {
              left: 48,
              right: 110,
              top: 40,
              bottom: 28,
              parallelAxisDefault: {
                nameLocation: "start",
                nameGap: 18,
                nameTextStyle: { color: c.muted, fontSize: 11, fontFamily: "JetBrains Mono, monospace" },
                axisLine: { lineStyle: { color: c.lineStrong } },
                axisTick: { lineStyle: { color: c.lineStrong } },
                axisLabel: { color: c.faint, fontSize: 10 },
                areaSelectStyle: { width: 18, borderWidth: 1, borderColor: c.accent, color: c.accent, opacity: 0.25 },
              },
            },
            parallelAxis: [
              ...dims.map((d, k) =>
                d.def.type === "categorical"
                  ? { id: axisFields[k], dim: k, name: d.name, type: "category", data: d.cats }
                  : { id: axisFields[k], dim: k, name: d.name, type: d.def.log ? "log" : "value", min: d.lo, max: d.hi, axisLabel: { formatter: (v: number) => fmtNum(v, 2) } },
              ),
              { id: axisFields[dims.length], dim: dims.length, name: study.objectiveNames[objective], type: "value", ...(Number.isFinite(vmin) && vmax > vmin ? { min: vmin, max: vmax } : { scale: true }), axisLabel: { formatter: (v: number) => fmtNum(v, 3) }, nameTextStyle: { color: c.fg, fontWeight: 600 } },
            ],
            visualMap: {
              show: true,
              min: vmin,
              max: vmax,
              dimension: dims.length,
              inRange: { color: minimize ? RAMP : [...RAMP].reverse() },
              right: 8,
              top: "middle",
              itemHeight: 160,
              itemWidth: 8,
              textStyle: { color: c.faint, fontSize: 10 },
              formatter: (v: number) => fmtNum(v, 3),
              calculable: true,
            },
            series: [
              {
                type: "parallel",
                smooth: false,
                progressive: 600,
                lineStyle: { width: 1, opacity: 0.35 },
                inactiveOpacity: 0.03,
                activeOpacity: 0.85,
                emphasis: { lineStyle: { width: 2.5, opacity: 1 } },
                data: rows.map((t) => {
                  const row = dims.map((d) => {
                    const v = t.params[d.i]
                    return d.def.type === "categorical" ? (v === null ? null : String(v)) : v
                  })
                  return {
                    value: [...row, objectiveValue(t, objective)],
                    t,
                    lineStyle: isFiltered && !matchingSet.has(t.number) ? { opacity: 0.02 } : undefined,
                  }
                }),
              },
            ],
          })}
          events={{
            axisareaselected: (_p, chart) => {
              if (restoring.current) return
              // read back the selected intervals for every axis
              const opt = chart.getOption() as { parallelAxis: { areaSelectedIntervals?: unknown }[] }
              const model = (chart as unknown as { getModel: () => { getComponent: (t: string, i: number) => { activeIntervals?: [number, number][] } | undefined } }).getModel()
              opt.parallelAxis.forEach((_a, k) => {
                const ax = model.getComponent("parallelAxis", k)
                const iv = ax?.activeIntervals ?? []
                const field = axisFields[k]
                if (!field) return
                if (!iv.length || dims[k]?.def.type === "categorical") setBrush(field, null)
                else setBrush(field, { field, op: "range", value: [iv[0][0], iv[0][1]] })
              })
            },
            click: (p) => p.data?.t && navigate({ page: "study", studyId: study.id, tab: "trials", trial: p.data.t.number, param: null }),
          }}
        />
      </div>
    </Card>
  )
}

function Pareto() {
  const { study, matchingSet, isFiltered } = useStudy()
  const [xi, setXi] = useViewState(`s${study.id}.explore.pareto.x`, 0)
  const [yi, setYi] = useViewState(`s${study.id}.explore.pareto.y`, 1)
  const done = useMemo(() => study.trials.filter((t) => t.state === "Complete" && t.values), [study])
  const front = useMemo(() => {
    // Pareto front of the two shown objectives (a 2-D projection)
    const proj = paretoFront(
      done.map((t) => ({ ...t, values: [t.values?.[xi] ?? null, t.values?.[yi] ?? null] })),
      [study.directions[xi], study.directions[yi]],
    )
    return new Set(proj.map((t) => t.number))
  }, [done, study, xi, yi])
  const all = new Set(study.bestTrials.map((t) => t.number))
  const opts = study.objectiveNames.map((n, i) => ({ value: i, label: n }))
  return (
    <Card
      title="Pareto front"
      actions={
        <div className="flex items-center gap-1.5 text-[11px] text-faint">
          {(
            [
              ["x", xi, setXi],
              ["y", yi, setYi],
            ] as const
          ).map(([label, v, set]) => (
            <label key={label} className="flex items-center gap-1">
              {label}
              <select
                value={v}
                onChange={(e) => set(Number(e.target.value))}
                className="h-7 px-1.5 rounded-md bg-surface-2 border border-line text-xs text-fg font-mono outline-none"
              >
                {opts.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      }
      className="h-[480px]"
      bodyClassName="p-0"
    >
      <Chart
        deps={[done, front, xi, yi, matchingSet, isFiltered]}
        build={(c) => {
          const pt = (t: Trial) => ({
            value: [t.values?.[xi], t.values?.[yi]],
            t,
          })
          const frontPts = done.filter((t) => front.has(t.number)).sort((a, b) => (a.values?.[xi] ?? 0) - (b.values?.[xi] ?? 0))
          return {
            grid: { left: 60, right: 24, top: 36, bottom: 48 },
            legend: { top: 6, right: 12, textStyle: { color: c.muted, fontSize: 11 } },
            tooltip: {
              trigger: "item",
              formatter: (p: { data: { t: Trial } }) =>
                `<b>Trial #${p.data.t.number}</b><br/>` + study.objectiveNames.map((n, i) => `${n}: <b>${fmtNum(p.data.t.values?.[i] ?? null)}</b>`).join("<br/>"),
            },
            xAxis: axis(c, { type: "value", scale: true, name: study.objectiveNames[xi], nameLocation: "middle", nameGap: 28 }),
            yAxis: axis(c, { type: "value", scale: true, name: study.objectiveNames[yi] }),
            dataZoom: [{ type: "inside", xAxisIndex: 0, filterMode: "none" }, { type: "inside", yAxisIndex: 0, filterMode: "none" }],
            series: [
              {
                name: "Dominated",
                type: "scatter",
                symbolSize: 5,
                data: done.filter((t) => !front.has(t.number)).map((t) => ({ ...pt(t), itemStyle: { opacity: !isFiltered || matchingSet.has(t.number) ? (all.has(t.number) ? 0.7 : 0.35) : 0.05 } })),
                itemStyle: { color: c.faint },
              },
              {
                name: "Pareto (shown axes)",
                type: "scatter",
                symbolSize: 9,
                data: frontPts.map(pt),
                itemStyle: { color: c.accent, borderColor: c.surface, borderWidth: 1.5 },
                z: 5,
              },
              { name: "front", type: "line", step: "end", data: frontPts.map((t) => [t.values?.[xi], t.values?.[yi]]), symbol: "none", lineStyle: { color: c.accent, width: 1.5, type: "dashed" }, silent: true, legendHoverLink: false, tooltip: { show: false } },
            ],
          }
        }}
        events={{ click: (p) => p.data?.t && navigate({ page: "study", studyId: study.id, tab: "trials", trial: p.data.t.number, param: null }) }}
      />
    </Card>
  )
}

function ObjectiveVsDuration() {
  const { study, objective, matchingSet, isFiltered } = useStudy()
  const pts = useMemo(
    () => study.trials.filter((t) => objectiveValue(t, objective) !== null && t.end !== null).map((t) => ({ t, d: (t.end as number) - t.start, v: objectiveValue(t, objective) as number })),
    [study, objective],
  )
  return (
    <Card title="Cost vs. quality" actions={<span className="text-[11px] text-faint">trial duration vs {study.objectiveNames[objective]}</span>} className="h-[480px]" bodyClassName="p-0">
      <Chart
        deps={[pts, matchingSet, isFiltered]}
        build={(c) => ({
          grid: { left: 60, right: 24, top: 20, bottom: 48 },
          tooltip: { trigger: "item", formatter: (p: { data: { t: Trial; value: number[] } }) => `<b>Trial #${p.data.t.number}</b><br/>${fmtNum(p.data.value[0] / 60, 3)} min · ${fmtNum(p.data.value[1])}` },
          xAxis: axis(c, { type: "log", name: "duration (s)", nameLocation: "middle", nameGap: 28 }),
          yAxis: axis(c, { type: "value", scale: true, name: study.objectiveNames[objective] }),
          series: [{ type: "scatter", symbolSize: 5, data: pts.map((p) => ({ value: [p.d, p.v], t: p.t, itemStyle: { color: c.accent, opacity: !isFiltered || matchingSet.has(p.t.number) ? 0.6 : 0.05 } })) }],
        })}
        events={{ click: (p) => navigate({ page: "study", studyId: study.id, tab: "trials", trial: p.data.t.number, param: null }) }}
      />
    </Card>
  )
}

export function Explore() {
  const { study, objective, setObjective } = useStudy()
  return (
    <div className="h-full overflow-y-auto">
      <div className="p-4 space-y-4 max-w-[1800px] mx-auto">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[320px]">
            <QueryBar />
          </div>
          {study.directions.length > 1 && (
            <Segmented value={objective} onChange={setObjective} options={study.objectiveNames.map((n, i) => ({ value: i, label: n }))} />
          )}
        </div>
        <Parallel key={objective} />
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {study.directions.length > 1 ? <Pareto /> : <ObjectiveVsDuration />}
          <TopTrialsByParam />
        </div>
      </div>
    </div>
  )
}

/** Compact leaderboard of matching trials, sorted by the selected objective. */
function TopTrialsByParam() {
  const { study, objective, matching } = useStudy()
  const s = study.directions[objective] === "minimize" ? 1 : -1
  const top = matching
    .filter((t) => objectiveValue(t, objective) !== null)
    .sort((a, b) => s * ((objectiveValue(a, objective) as number) - (objectiveValue(b, objective) as number)))
    .slice(0, 12)
  const imp = (study.importance[objective] ?? []).slice(0, 4).map(([n]) => n)
  return (
    <Card title={`Leaderboard · ${study.objectiveNames[objective]}`} actions={<span className="text-[11px] text-faint">respects current filter</span>} className="h-[480px]" bodyClassName="p-0 overflow-y-auto">
      <table className="w-full text-[12.5px]">
        <thead className="text-faint text-[11px] sticky top-0 bg-surface">
          <tr className="[&>th]:px-3 [&>th]:h-8 [&>th]:font-medium [&>th]:text-left border-b border-line">
            <th className="w-10">Rank</th>
            <th>#</th>
            <th className="text-right!">{study.objectiveNames[objective]}</th>
            {imp.map((n) => (
              <th key={n} className="text-right! font-mono font-normal!">
                {n}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {top.map((t, k) => (
            <tr key={t.number} onClick={() => navigate({ page: "study", studyId: study.id, tab: "trials", trial: t.number, param: null })} className="cursor-pointer hover:bg-surface-2 border-b border-line/60 [&>td]:px-3 [&>td]:h-9 num">
              <td className="text-faint">{k + 1}</td>
              <td className="text-muted">{t.number}</td>
              <td className="text-right font-medium text-ok">{fmtNum(objectiveValue(t, objective))}</td>
              {imp.map((n) => (
                <td key={n} className="text-right text-muted">
                  {fmtParam(t.params[study.params.findIndex((p) => p.name === n)])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}
