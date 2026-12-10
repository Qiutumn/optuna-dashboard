import { useMemo } from "react"
import { navigate } from "../app/router"
import { useStudy } from "../app/studyContext"
import { useViewState } from "../app/viewState"
import { SERIES } from "../app/theme"
import { axis, Chart } from "../components/Chart"
import { QueryBar } from "../components/QueryBar"
import { Card, Empty, Segmented, Stat, STATE_COLOR, StateBar } from "../components/ui"
import { fmtDate, fmtDuration, fmtNum, fmtParam } from "../lib/format"
import { rollingBands } from "../lib/insights"
import { bestSoFar, objectiveValue, quantiles } from "../lib/stats"
import type { Trial, TrialState } from "../types"

const openTrial = (studyId: number, n: number) => navigate({ page: "study", studyId, tab: "trials", trial: n, param: null })

function Kpis() {
  const { study } = useStudy()
  const done = study.stateCounts.Complete
  const durations = study.trials.filter((t) => t.end !== null && t.state === "Complete").map((t) => (t.end as number) - t.start)
  const [p50] = quantiles(durations, [0.5])
  const span = study.lastActivity - study.firstStart
  const best = study.bestTrials[0]
  const workers = new Set(study.trials.filter((t) => t.state === "Running").map((t) => t.worker)).size
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-px rounded-xl border border-line bg-line overflow-hidden">
      <div className="bg-surface p-4 col-span-2 md:col-span-1">
        {study.directions.length === 1 ? (
          <Stat
            label={`Best ${study.objectiveNames[0]}`}
            value={<span className="text-ok">{fmtNum(best?.values?.[0] ?? null, 6)}</span>}
            sub={
              best ? (
                <button type="button" className="hover:text-accent" onClick={() => openTrial(study.id, best.number)}>
                  trial #{best.number} →
                </button>
              ) : undefined
            }
          />
        ) : (
          <Stat label="Pareto front" value={`${study.bestTrials.length} trials`} sub={`${study.directions.length} objectives`} />
        )}
      </div>
      <div className="bg-surface p-4">
        <Stat label="Trials" value={fmtNum(study.trials.length)} sub={<StateBar counts={study.stateCounts} total={study.trials.length} className="mt-1.5" legend />} />
      </div>
      <div className="bg-surface p-4">
        <Stat label="Completed" value={`${Math.round((done / study.trials.length) * 100)}%`} sub={`${fmtNum(study.stateCounts.Pruned)} pruned · ${study.stateCounts.Fail} failed`} />
      </div>
      <div className="bg-surface p-4">
        <Stat label="Throughput" value={span > 0 ? `${fmtNum((study.trials.length / span) * 3600, 3)}/h` : "—"} sub={span > 0 ? `over ${fmtDuration(span)}` : "no finished trials yet"} />
      </div>
      <div className="bg-surface p-4">
        <Stat label="Median duration" value={fmtDuration(p50)} sub="completed trials" />
      </div>
      <div className="bg-surface p-4">
        <Stat
          label="Running"
          value={<span className={study.stateCounts.Running ? "text-run" : ""}>{study.stateCounts.Running}</span>}
          sub={`${workers ? `on ${workers} workers` : "idle"}${study.stateCounts.Waiting ? ` · ${study.stateCounts.Waiting} queued` : ""}`}
        />
      </div>
    </div>
  )
}

function HistoryChart() {
  const { study, matchingSet, isFiltered, brush, setBrush, objective } = useStudy()
  const [logY, setLogY] = useViewState(`s${study.id}.history.log`, false)
  const data = useMemo(() => {
    const pts: { t: Trial; v: number }[] = []
    for (const t of study.trials) {
      const v = objectiveValue(t, objective)
      if (v !== null) pts.push({ t, v })
    }
    return pts
  }, [study, objective])
  const best = useMemo(() => bestSoFar(study, objective), [study, objective])
  const canLog = data.every((p) => p.v > 0)
  // Early random-search trials are often far off; frame the interesting band
  // by default (zoom out with the mouse wheel + shift to see everything).
  const [ylo, yhi] = useMemo(() => {
    // trim only the "bad" tail; the best trials must always stay in view
    const minimize = study.directions[objective] === "minimize"
    const vs = data.map((p) => p.v)
    const [a, b] = minimize ? [Math.min(...vs), quantiles(vs, [0.97])[0]] : [quantiles(vs, [0.03])[0], Math.max(...vs)]
    const pad = (b - a) * 0.08
    return [a - pad, b + pad]
  }, [data, study, objective])

  return (
    <Card
      title={
        <>
          Optimization history <span className="text-faint font-normal ml-1">{study.objectiveNames[objective]}</span>
          {study.stateCounts.Pruned > 0 && (
            <span className="text-faint font-normal text-[11px] ml-2" title="Pruned trials stop early; their last intermediate value is not a result, so they are left out">
              {fmtNum(study.stateCounts.Pruned)} pruned skipped
            </span>
          )}
        </>
      }
      actions={
        <>
          <span className="text-[11px] text-faint hidden lg:inline mr-1">drag to filter · pinch or ⌃+scroll to zoom</span>
          {canLog && (
            <Segmented
              value={logY ? "log" : "lin"}
              onChange={(v) => setLogY(v === "log")}
              options={[
                { value: "lin", label: "Linear" },
                { value: "log", label: "Log" },
              ]}
            />
          )}
        </>
      }
      className="h-[380px]"
      bodyClassName="p-0"
    >
      <Chart
        deps={[data, best, logY, matchingSet, isFiltered, ylo, yhi]}
        build={(c) => ({
          grid: { left: 56, right: 20, top: 16, bottom: 56 },
          tooltip: {
            trigger: "item",
            formatter: (p: { data: [number, number]; seriesName: string }) =>
              `<b>Trial #${p.data[0]}</b><br/>${study.objectiveNames[objective]}: <b>${fmtNum(p.data[1], 6)}</b>`,
          },
          xAxis: axis(c, { type: "value", name: "trial", nameLocation: "middle", nameGap: 26, min: 0, max: data.length ? data[data.length - 1].t.number + 1 : 1, splitLine: { show: false } }),
          yAxis: axis(c, { type: logY ? "log" : "value", scale: true, ...(logY ? {} : { min: (e: { min: number }) => Math.max(e.min, ylo), max: (e: { max: number }) => Math.min(e.max, yhi) }), axisLabel: { color: c.faint, fontSize: 10, formatter: (v: number) => fmtNum(v, 4) } }),
          dataZoom: [
            { type: "inside", xAxisIndex: 0, filterMode: "none" },
            { type: "inside", yAxisIndex: 0, filterMode: "none", zoomOnMouseWheel: "shift", moveOnMouseMove: false },
            {
              type: "slider",
              xAxisIndex: 0,
              height: 14,
              bottom: 8,
              borderColor: "transparent",
              backgroundColor: c.surface2,
              fillerColor: `${c.accent}22`,
              handleStyle: { color: c.accent, borderColor: c.accent },
              moveHandleSize: 0,
              dataBackground: { lineStyle: { color: c.lineStrong }, areaStyle: { color: c.line } },
              textStyle: { color: c.faint },
            },
          ],
          brush: { xAxisIndex: 0, brushType: "lineX", brushMode: "single", throttleType: "debounce", throttleDelay: 250, brushStyle: { color: `${c.accent}18`, borderColor: c.accent } },
          series: [
            {
              name: "trials",
              type: "scatter",
              large: data.length > 4000,
              symbolSize: 5,
              data: data.map((p) => ({
                value: [p.t.number, p.v],
                itemStyle: { color: c.accent, opacity: !isFiltered || matchingSet.has(p.t.number) ? 0.75 : 0.08 },
              })),
              emphasis: { scale: 1.8, itemStyle: { borderColor: c.fg, borderWidth: 1 } },
            },
            {
              name: "best",
              type: "line",
              step: "end",
              data: best,
              symbol: "none",
              lineStyle: { color: c.ok, width: 2 },
              silent: true,
              z: 3,
            },
          ],
        })}
        onReady={(chart) => {
          // Enable lineX brushing as the default drag gesture.
          chart.dispatchAction({ type: "takeGlobalCursor", key: "brush", brushOption: { brushType: "lineX", brushMode: "single" } })
        }}
        afterSet={(chart) => {
          // Show the trial-number range still in the filter (lost on redraw / tab switch).
          const f = brush.find((b) => b.field === "number" && b.op === "range" && Array.isArray(b.value))
          if (f) chart.dispatchAction({ type: "brush", areas: [{ brushType: "lineX", xAxisIndex: 0, coordRange: f.value as [number, number] }] })
        }}
        events={{
          click: (p) => {
            if (p.seriesName === "trials") openTrial(study.id, p.value[0])
          },
          brushEnd: (p) => {
            const area = p.areas?.[0]
            if (!area) return setBrush("number", null)
            const [a, b] = area.coordRange as [number, number]
            setBrush("number", { field: "number", op: "range", value: [Math.ceil(a), Math.floor(b)] })
          },
        }}
      />
    </Card>
  )
}

function ImportanceChart() {
  const { study, objective } = useStudy()
  const imp = (study.importance[objective] ?? []).slice(0, 12)
  return (
    <Card title="Parameter importance" actions={<span className="text-[11px] text-faint">{study.live ? "PED-ANOVA" : "fANOVA"} · click to explore</span>} className="h-[380px]" bodyClassName="p-0">
      {imp.length === 0 ? (
        <Empty>Not enough completed trials.</Empty>
      ) : (
        <Chart
          deps={[imp]}
          build={(c) => ({
            grid: { left: 130, right: 48, top: 12, bottom: 12 },
            tooltip: { trigger: "item", formatter: (p: { name: string; value: number }) => `<b>${p.name}</b><br/>${(p.value * 100).toFixed(1)}%` },
            xAxis: { type: "value", show: false, max: Math.max(...imp.map((x) => x[1])) * 1.15 },
            yAxis: axis(c, {
              type: "category",
              inverse: true,
              data: imp.map((x) => x[0]),
              axisLine: { show: false },
              axisLabel: { color: c.muted, fontFamily: "JetBrains Mono, monospace", fontSize: 11, width: 120, overflow: "truncate" },
            }),
            series: [
              {
                type: "bar",
                data: imp.map((x, i) => ({ value: x[1], itemStyle: { color: i < 3 ? c.accent : `${c.accent}88`, borderRadius: [0, 4, 4, 0] } })),
                barWidth: "62%",
                showBackground: true,
                backgroundStyle: { color: c.surface2, borderRadius: [0, 4, 4, 0] },
                label: { show: true, position: "right", color: c.muted, fontSize: 10, formatter: (p: { value: number }) => `${(p.value * 100).toFixed(1)}%` },
                cursor: "pointer",
              },
            ],
          })}
          events={{ click: (p) => navigate({ page: "study", studyId: study.id, tab: "params", trial: null, param: p.name }) }}
        />
      )}
    </Card>
  )
}

function yRange(medians: number[]) {
  const lo = Math.min(...medians)
  const hi = Math.max(...medians)
  const pad = (hi - lo) * 0.3 || 1
  // round the ends to a tidy step so the axis never shows raw floats
  const step = 10 ** Math.floor(Math.log10((hi - lo + 2 * pad) / 2)) / 2
  return { min: Math.floor((lo - pad) / step) * step, max: Math.ceil((hi + pad) / step) * step }
}

function SamplingProgress() {
  const { study, objective } = useStudy()
  const r = useMemo(() => rollingBands(study, objective), [study, objective])
  const title = "Sampling progress"
  if (!r) return <Card title={title} className="h-[340px]"><Empty>Needs at least 20 completed trials.</Empty></Card>
  return (
    <Card
      title={title}
      actions={<span className="text-[11px] text-faint">objective spread per {r.size} completed trials</span>}
      className="h-[340px]"
      bodyClassName="p-0"
    >
      <Chart
        deps={[r]}
        build={(c) => ({
          grid: { left: 52, right: 16, top: 30, bottom: 28 },
          legend: { top: 6, right: 12, textStyle: { color: c.muted, fontSize: 11 }, itemWidth: 14, itemHeight: 2, icon: "rect", data: ["median", "10–90%"] },
          tooltip: {
            trigger: "axis",
            formatter: (ps: { dataIndex: number }[]) => {
              const p = r.points[ps[0].dataIndex]
              return `around trial #${p.x}<br/>median <b>${fmtNum(p.q50)}</b><br/>10% ${fmtNum(p.q10)} · 90% ${fmtNum(p.q90)}`
            },
          },
          xAxis: axis(c, { type: "value", name: "trial", nameLocation: "middle", nameGap: 18, splitLine: { show: false }, min: "dataMin", max: "dataMax" }),
          // the first (random) trials can be far worse than everything after; frame the trend
          yAxis: axis(c, { type: "value", ...yRange(r.points.map((p) => p.q50)) }),
          series: [
            { name: "lo", type: "line", data: r.points.map((p) => [p.x, p.q10]), stack: "band", symbol: "none", lineStyle: { opacity: 0 }, tooltip: { show: false }, silent: true },
            { name: "10–90%", type: "line", data: r.points.map((p) => [p.x, p.q90 - p.q10]), stack: "band", symbol: "none", lineStyle: { opacity: 0 }, areaStyle: { color: SERIES[objective % SERIES.length], opacity: 0.18 }, itemStyle: { color: SERIES[objective % SERIES.length], opacity: 0.4 }, silent: true },
            { name: "median", type: "line", data: r.points.map((p) => [p.x, p.q50]), symbol: "circle", symbolSize: 4, lineStyle: { color: SERIES[objective % SERIES.length], width: 2 }, itemStyle: { color: SERIES[objective % SERIES.length] } },
          ],
        })}
      />
    </Card>
  )
}

function LearningCurves() {
  const { study, matchingSet, isFiltered } = useStudy()
  // One line series per state, trials separated by nulls: draws thousands of
  // curves as a handful of polylines, which keeps the canvas fast.
  const series = useMemo(() => {
    const groups: Partial<Record<TrialState, (number | null)[][]>> = {}
    let any = false
    for (const t of study.trials) {
      if (!t.intermediate.length) continue
      if (isFiltered && !matchingSet.has(t.number)) continue
      any = true
      const g = (groups[t.state] ??= [])
      for (const [s, v] of t.intermediate) g.push([s, v])
      g.push([null, null])
    }
    return any ? groups : null
  }, [study, matchingSet, isFiltered])
  if (!series) return <Card title="Intermediate values" className="h-[340px]"><Empty>This study reports no intermediate values.</Empty></Card>
  const order: TrialState[] = ["Pruned", "Complete", "Running", "Fail"]
  return (
    <Card title="Intermediate values" actions={<span className="text-[11px] text-faint">intermediate values · pruned vs completed</span>} className="h-[340px]" bodyClassName="p-0">
      <Chart
        deps={[series]}
        build={(c) => ({
          grid: { left: 52, right: 16, top: 30, bottom: 28 },
          legend: { top: 6, right: 12, textStyle: { color: c.muted, fontSize: 11 }, itemWidth: 14, itemHeight: 2, icon: "rect" },
          tooltip: { show: false },
          xAxis: axis(c, { type: "value", splitLine: { show: false }, min: "dataMin", max: "dataMax" }),
          yAxis: axis(c, { type: "value", scale: true }),
          dataZoom: [{ type: "inside", filterMode: "none" }],
          series: order
            .filter((s) => series[s])
            .map((s) => ({
              name: s,
              type: "line",
              data: series[s],
              symbol: "none",
              connectNulls: false,
              silent: true,
              large: true,
              progressive: 4000,
              lineStyle: {
                width: s === "Running" ? 1.6 : 0.8,
                opacity: s === "Pruned" ? 0.25 : s === "Complete" ? 0.4 : 0.95,
                color: STATE_COLOR[s].startsWith("var(") ? c[s === "Complete" ? "ok" : s === "Pruned" ? "warn" : s === "Running" ? "run" : "bad"] : STATE_COLOR[s],
              },
              itemStyle: { color: c[s === "Complete" ? "ok" : s === "Pruned" ? "warn" : s === "Running" ? "run" : "bad"] },
            })),
        })}
      />
    </Card>
  )
}

function Timeline() {
  const { study, matchingSet, isFiltered } = useStudy()
  const nWorkers = Math.max(...study.trials.map((t) => t.worker)) + 1
  const end = study.lastActivity + 60
  return (
    <Card title="Worker timeline" actions={<span className="text-[11px] text-faint">{nWorkers} workers · pinch or ⌃+scroll to zoom</span>} className="h-[340px]" bodyClassName="p-0">
      <Chart
        deps={[matchingSet, isFiltered]}
        build={(c) => {
          const col: Record<TrialState, string> = { Complete: c.ok, Pruned: c.warn, Fail: c.bad, Running: c.run, Waiting: c.faint }
          return {
            grid: { left: 40, right: 16, top: 12, bottom: 48 },
            tooltip: {
              trigger: "item",
              formatter: (p: { data: { t: Trial } }) => {
                const t = p.data.t
                return `<b>Trial #${t.number}</b> · ${t.state}<br/>${fmtDate(t.start)}<br/>${t.end ? fmtDuration(t.end - t.start) : "running"}`
              },
            },
            xAxis: axis(c, { type: "time", min: study.firstStart * 1000, max: end * 1000, splitLine: { show: false } }),
            yAxis: axis(c, { type: "category", data: Array.from({ length: nWorkers }, (_, i) => `w${i}`), inverse: true, splitLine: { show: false }, axisLabel: { color: c.faint, fontSize: 9 } }),
            dataZoom: [
              { type: "inside", xAxisIndex: 0, filterMode: "weakFilter" },
              { type: "slider", xAxisIndex: 0, height: 14, bottom: 8, borderColor: "transparent", backgroundColor: c.surface2, fillerColor: `${c.accent}22`, handleStyle: { color: c.accent }, moveHandleSize: 0, showDataShadow: false, labelFormatter: "" },
            ],
            series: [
              {
                type: "custom",
                renderItem: (
                  params: { coordSys: { x: number; y: number; width: number; height: number } },
                  api: { value: (i: number) => number; coord: (v: [number, number]) => [number, number]; size: (v: [number, number]) => [number, number]; style: (o: object) => object },
                ) => {
                  const w = api.value(0)
                  const s = api.coord([api.value(1), w])
                  const e = api.coord([api.value(2), w])
                  const h = api.size([0, 1])[1] * 0.7
                  const cs = params.coordSys
                  const x = Math.max(s[0], cs.x)
                  const width = Math.min(e[0], cs.x + cs.width) - x
                  if (width <= 0) return null
                  return { type: "rect", shape: { x, y: s[1] - h / 2, width: Math.max(width - 0.5, 0.5), height: h, r: 1.5 }, style: api.style({}) }
                },
                encode: { x: [1, 2], y: 0 },
                data: study.trials.filter((t) => t.state !== "Waiting").map((t) => ({
                  value: [t.worker, t.start * 1000, (t.end ?? end) * 1000],
                  t,
                  itemStyle: { color: col[t.state], opacity: !isFiltered || matchingSet.has(t.number) ? 0.85 : 0.1 },
                })),
              },
            ],
          }
        }}
        events={{ click: (p) => openTrial(study.id, p.data.t.number) }}
      />
    </Card>
  )
}

function BestTrials() {
  const { study } = useStudy()
  const best = study.bestTrials.slice(0, 6)
  const imp = study.importance[0] ?? []
  const keyParams = (imp.length ? imp.map(([n]) => n) : study.params.map((p) => p.name)).slice(0, 6)
  return (
    <Card title={study.directions.length > 1 ? `Pareto front · ${study.bestTrials.length} trials` : "Best trial"} bodyClassName="p-0">
      <div className="overflow-x-auto">
        <table className="w-full text-[12.5px]">
          <thead className="text-faint text-[11px]">
            <tr className="[&>th]:px-3 [&>th]:h-8 [&>th]:font-medium [&>th]:text-left border-b border-line">
              <th>#</th>
              {study.objectiveNames.map((n) => (
                <th key={n} className="text-right!">
                  {n}
                </th>
              ))}
              {keyParams.map((p) => (
                <th key={p} className="font-mono font-normal! text-right!">
                  {p}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {best.map((t) => (
              <tr key={t.number} onClick={() => openTrial(study.id, t.number)} className="cursor-pointer hover:bg-surface-2 border-b border-line/60 last:border-0 [&>td]:px-3 [&>td]:h-9 num">
                <td className="text-muted">{t.number}</td>
                {study.objectiveNames.map((n, i) => (
                  <td key={n} className="text-right text-ok font-medium">
                    {fmtNum(t.values?.[i] ?? null)}
                  </td>
                ))}
                {keyParams.map((p) => (
                  <td key={p} className="text-right text-muted">
                    {fmtParam(t.params[study.params.findIndex((d) => d.name === p)])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

export function Overview() {
  const { study, objective, setObjective } = useStudy()
  return (
    <div className="h-full overflow-y-auto">
      <div className="p-4 space-y-4 max-w-[1800px] mx-auto">
        <Kpis />
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[320px]">
            <QueryBar />
          </div>
          {study.directions.length > 1 && (
            <Segmented
              value={objective}
              onChange={setObjective}
              options={study.objectiveNames.map((n, i) => ({ value: i, label: <span style={{ color: SERIES[i] }}>{n}</span> }))}
            />
          )}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-2">
            <HistoryChart />
          </div>
          <ImportanceChart />
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <SamplingProgress />
          <Timeline />
        </div>
        {study.hasIntermediate && <LearningCurves />}
        <BestTrials />
      </div>
    </div>
  )
}
