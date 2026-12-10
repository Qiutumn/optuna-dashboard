import Fuse from "fuse.js"
import { ArrowDownRight, ArrowUpRight, Minus, Search } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { navigate } from "../app/router"
import { useStudy } from "../app/studyContext"
import { useViewState } from "../app/viewState"
import { RAMP } from "../app/theme"
import { axis, Chart } from "../components/Chart"
import { MigrateChoices } from "../components/MigrateChoices"
import { QueryBar } from "../components/QueryBar"
import { trialEditingAvailable } from "../data/api"
import { Card, Empty, Segmented, Tag } from "../components/ui"
import { cx, fmtNum, fmtParam } from "../lib/format"
import { histogram, objectiveValue, paramNumeric, quantiles, sign, spearman } from "../lib/stats"
import type { ParamDef, Study, Trial } from "../types"

interface ParamInfo {
  def: ParamDef
  index: number
  importance: number
  rho: number // Spearman correlation with objective (sign-adjusted: + means larger value is better)
  n: number
  hist: number[]
  goodHist: number[]
  goodRange: [number, number] | null
}

const BINS = 24

function analyse(study: Study, objective: number): ParamInfo[] {
  const imp = new Map(study.importance[objective] ?? [])
  const s = sign(study.directions[objective])
  const done = study.trials.filter((t) => objectiveValue(t, objective) !== null)
  const vals = done.map((t) => objectiveValue(t, objective) as number)
  const cut = quantiles(vals.map((v) => s * v), [0.1])[0]
  const good = done.filter((t) => s * (objectiveValue(t, objective) as number) <= cut)
  return study.params.map((def, index) => {
    const pick = (ts: Trial[]) =>
      ts.map((t) => paramNumeric(def, t.params[index])).filter((x): x is number => x !== null && (def.type !== "categorical" || x >= 0))
    const xs = pick(done)
    const gx = pick(good)
    const lo = def.type === "categorical" ? 0 : def.low
    const hi = def.type === "categorical" ? def.choices.length : def.high
    const bins = def.type === "categorical" ? def.choices.length : BINS
    const log = def.type !== "categorical" && def.log
    const ys = done.filter((t) => t.params[index] !== null).map((t) => -s * (objectiveValue(t, objective) as number))
    return {
      def,
      index,
      importance: imp.get(def.name) ?? 0,
      rho: def.type === "categorical" ? 0 : spearman(xs, ys),
      n: xs.length,
      hist: histogram(def.type === "categorical" ? xs.map((x) => x + 0.5) : xs, lo, hi, bins, log),
      goodHist: histogram(def.type === "categorical" ? gx.map((x) => x + 0.5) : gx, lo, hi, bins, log),
      goodRange: gx.length && def.type !== "categorical" ? (quantiles(gx, [0.1, 0.9]) as [number, number]) : null,
    }
  })
}

function MiniHist({ info, active }: { info: ParamInfo; active: boolean }) {
  const max = Math.max(1, ...info.hist)
  const w = 100 / info.hist.length
  return (
    <svg viewBox="0 0 100 20" preserveAspectRatio="none" className="w-full h-5" aria-hidden="true">
      {info.hist.map((h, i) => (
        <rect key={i} x={i * w + 0.3} width={w - 0.6} y={20 - (h / max) * 20} height={(h / max) * 20} fill={active ? "var(--color-line-strong)" : "var(--color-surface-3)"} />
      ))}
      {info.goodHist.map((h, i) => (
        <rect key={`g${i}`} x={i * w + 0.3} width={w - 0.6} y={20 - (h / max) * 20 * 3} height={Math.min(20, (h / max) * 20 * 3)} fill="var(--color-accent)" opacity={0.85} />
      ))}
    </svg>
  )
}

function RhoBadge({ rho }: { rho: number }) {
  if (Math.abs(rho) < 0.1) return <Minus className="size-3.5 text-faint" />
  const Icon = rho > 0 ? ArrowUpRight : ArrowDownRight
  return (
    <span className={cx("inline-flex items-center gap-0.5 num text-[11px]!", rho > 0 ? "text-ok" : "text-bad")} title="Spearman ρ: larger value → better objective (green) or worse (red)">
      <Icon className="size-3.5" />
      {Math.abs(rho).toFixed(2)}
    </span>
  )
}

function ParamList({ infos, selected, onSelect }: { infos: ParamInfo[]; selected: string; onSelect: (n: string) => void }) {
  const [q, setQ] = useState("")
  const [sortBy, setSortBy] = useViewState<"importance" | "name" | "effect">("params.list.sort", "importance")
  const [type, setType] = useViewState<"all" | "numeric" | "categorical">("params.list.type", "all")
  const fuse = useMemo(() => new Fuse(infos, { keys: ["def.name"], threshold: 0.4, ignoreLocation: true }), [infos])
  const list = useMemo(() => {
    let xs = q ? fuse.search(q).map((r) => r.item) : [...infos]
    if (type !== "all") xs = xs.filter((x) => (type === "categorical") === (x.def.type === "categorical"))
    if (!q) {
      if (sortBy === "importance") xs.sort((a, b) => b.importance - a.importance)
      else if (sortBy === "name") xs.sort((a, b) => a.def.name.localeCompare(b.def.name))
      else xs.sort((a, b) => Math.abs(b.rho) - Math.abs(a.rho))
    }
    return xs
  }, [infos, q, fuse, sortBy, type])
  const listRef = useRef<HTMLDivElement>(null)
  const maxImp = Math.max(0.0001, ...infos.map((i) => i.importance))

  useEffect(() => {
    listRef.current?.querySelector(`[data-name="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: "nearest" })
  }, [selected])

  const onKey = (e: React.KeyboardEvent) => {
    const i = list.findIndex((x) => x.def.name === selected)
    if (e.key === "ArrowDown" && list[i + 1]) {
      e.preventDefault()
      onSelect(list[i + 1].def.name)
    } else if (e.key === "ArrowUp" && list[i - 1]) {
      e.preventDefault()
      onSelect(list[i - 1].def.name)
    } else if (e.key === "Enter" && list[0] && i < 0) onSelect(list[0].def.name)
  }

  return (
    <div className="h-full flex flex-col border-r border-line bg-surface" onKeyDown={onKey}>
      <div className="p-3 space-y-2 border-b border-line">
        <label className="flex items-center gap-2 h-9 px-2.5 rounded-lg border border-line bg-surface-2 focus-within:border-accent">
          <Search className="size-4 text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${infos.length} parameters…`} className="flex-1 bg-transparent outline-none text-[13px]" />
        </label>
        <div className="flex items-center gap-2">
          <Segmented
            value={type}
            onChange={setType}
            options={[
              { value: "all", label: "All" },
              { value: "numeric", label: "Numeric" },
              { value: "categorical", label: "Categorical" },
            ]}
          />
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="ml-auto h-7 px-1.5 rounded-md bg-surface-2 border border-line text-xs text-muted outline-none"
            title="Sort by"
          >
            <option value="importance">Importance</option>
            <option value="effect">Correlation</option>
            <option value="name">Name</option>
          </select>
        </div>
      </div>
      <div ref={listRef} className="flex-1 overflow-y-auto p-1.5" tabIndex={-1}>
        {list.map((x) => {
          const on = x.def.name === selected
          return (
            <button
              type="button"
              key={x.def.name}
              data-name={x.def.name}
              onClick={() => onSelect(x.def.name)}
              className={cx("w-full text-left rounded-lg px-2.5 py-2 mb-0.5 transition-colors", on ? "bg-accent-soft ring-1 ring-accent/40" : "hover:bg-surface-2")}
            >
              <div className="flex items-center gap-2">
                <span className={cx("font-mono text-[12.5px] truncate", on && "text-accent")}>{x.def.name}</span>
                <span className="ml-auto shrink-0 flex items-center gap-2">
                  <RhoBadge rho={x.rho} />
                  <span className="text-[10px] uppercase tracking-wider text-faint w-7 text-right">{x.def.type === "categorical" ? "cat" : x.def.type}</span>
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-[1fr_auto] gap-2 items-end">
                <MiniHist info={x} active={on} />
                <div className="w-14 text-right">
                  <div className="h-1 rounded bg-surface-3 overflow-hidden">
                    <div className="h-full bg-accent" style={{ width: `${(x.importance / maxImp) * 100}%` }} />
                  </div>
                  <div className="num text-[10.5px]! text-muted mt-0.5">{(x.importance * 100).toFixed(1)}%</div>
                </div>
              </div>
            </button>
          )
        })}
        {list.length === 0 && <div className="p-6 text-center text-faint text-xs">No parameters match “{q}”.</div>}
      </div>
      <div className="px-3 h-8 flex items-center text-[11px] text-faint border-t border-line gap-1.5">
        <span className="inline-block w-2.5 h-2 bg-accent rounded-sm" /> top-10% trials
        <span className="inline-block w-2.5 h-2 bg-surface-3 rounded-sm ml-2" /> all
        <span className="ml-auto">↑↓ to browse</span>
      </div>
    </div>
  )
}

function SliceChart({ info }: { info: ParamInfo }) {
  const { study, objective, matchingSet, isFiltered, setBrush, brush } = useStudy()
  const def = info.def
  const isCat = def.type === "categorical"
  const pts = useMemo(() => {
    const out: { t: Trial; x: number; y: number }[] = []
    for (const t of study.trials) {
      const y = objectiveValue(t, objective)
      const x = paramNumeric(def, t.params[info.index])
      if (y === null || x === null) continue
      out.push({ t, x: isCat ? x + (Math.random() - 0.5) * 0.5 : x, y })
    }
    return out
  }, [study, objective, def, info.index, isCat])
  const active = brush.find((b) => b.field === `param:${def.name}`)

  return (
    <Chart
      deps={[pts, matchingSet, isFiltered, def.name]}
      build={(c) => ({
        grid: { left: 56, right: 64, top: 16, bottom: 40 },
        tooltip: {
          trigger: "item",
          formatter: (p: { data: { t: Trial } }) =>
            `<b>Trial #${p.data.t.number}</b><br/>${def.name}: <b>${fmtParam(p.data.t.params[info.index])}</b><br/>${study.objectiveNames[objective]}: <b>${fmtNum(objectiveValue(p.data.t, objective))}</b>`,
        },
        xAxis: isCat
          ? axis(c, { type: "value", min: -0.5, max: def.choices.length - 0.5, interval: 1, axisLabel: { color: c.muted, formatter: (v: number) => fmtParam(def.choices[Math.round(v)] ?? "") }, splitLine: { show: false } })
          : axis(c, { type: def.log ? "log" : "value", min: def.low, max: def.high, name: def.name, nameLocation: "middle", nameGap: 26, splitLine: { show: false }, axisLabel: { color: c.faint, fontSize: 10, formatter: (v: number) => fmtNum(v, 3) } }),
        yAxis: axis(c, { type: "value", scale: true, name: study.objectiveNames[objective], nameTextStyle: { color: c.faint, align: "left" } }),
        visualMap: {
          type: "continuous",
          dimension: 2,
          min: 0,
          max: study.trials.length,
          inRange: { color: RAMP },
          right: 4,
          top: "middle",
          itemHeight: 120,
          itemWidth: 8,
          text: ["late", "early"],
          textStyle: { color: c.faint, fontSize: 10 },
          calculable: false,
          seriesIndex: 0,
        },
        brush: isCat ? undefined : { xAxisIndex: 0, brushType: "lineX", brushMode: "single", throttleType: "debounce", throttleDelay: 250, brushStyle: { color: `${c.accent}18`, borderColor: c.accent } },
        series: [
          {
            type: "scatter",
            symbolSize: 5,
            large: pts.length > 5000,
            data: pts.map((p) => ({
              value: [p.x, p.y, p.t.number],
              t: p.t,
              itemStyle: { opacity: !isFiltered || matchingSet.has(p.t.number) ? 0.8 : 0.06 },
            })),
          },
        ],
      })}
      onReady={(chart) => {
        if (!isCat) chart.dispatchAction({ type: "takeGlobalCursor", key: "brush", brushOption: { brushType: "lineX", brushMode: "single" } })
      }}
      events={{
        click: (p) => navigate({ page: "study", studyId: study.id, tab: "params", trial: p.data.t.number, param: def.name }, true),
        brushEnd: (p) => {
          const area = p.areas?.[0]
          if (!area) return active && setBrush(`param:${def.name}`, null)
          setBrush(`param:${def.name}`, { field: `param:${def.name}`, op: "range", value: area.coordRange as [number, number] })
        },
      }}
    />
  )
}

function DistributionChart({ info }: { info: ParamInfo }) {
  const def = info.def
  const isCat = def.type === "categorical"
  const n = info.hist.length
  const labels = isCat
    ? def.choices.map((c) => String(c))
    : Array.from({ length: n }, (_, i) => {
        const f = (i + 0.5) / n
        return def.log ? Math.exp(Math.log(def.low) + f * (Math.log(def.high) - Math.log(def.low))) : def.low + f * (def.high - def.low)
      })
  const sumAll = info.hist.reduce((a, b) => a + b, 0) || 1
  const sumGood = info.goodHist.reduce((a, b) => a + b, 0) || 1
  return (
    <Chart
      deps={[info]}
      build={(c) => ({
        grid: { left: 44, right: 12, top: 30, bottom: 30 },
        legend: { top: 4, right: 8, textStyle: { color: c.muted, fontSize: 11 }, itemWidth: 10, itemHeight: 10 },
        tooltip: { trigger: "axis", valueFormatter: (v: number) => `${(v * 100).toFixed(1)}%` },
        xAxis: axis(c, { type: "category", data: labels.map((l) => (typeof l === "number" ? fmtNum(l, 3) : l)), axisLabel: { color: c.faint, fontSize: 10, hideOverlap: true } }),
        yAxis: axis(c, { type: "value", axisLabel: { formatter: (v: number) => `${Math.round(v * 100)}%`, color: c.faint, fontSize: 10 } }),
        series: [
          { name: "All completed", type: "bar", data: info.hist.map((h) => h / sumAll), itemStyle: { color: c.faint, opacity: 0.45, borderRadius: [3, 3, 0, 0] }, barGap: "-100%", barCategoryGap: "12%" },
          { name: "Top 10%", type: "bar", data: info.goodHist.map((h) => h / sumGood), itemStyle: { color: c.accent, opacity: 0.75, borderRadius: [3, 3, 0, 0] } },
        ],
      })}
    />
  )
}

/** Mean objective over a 2-D grid of two parameters (TPE-style interaction view). */
function InteractionChart({ a, b }: { a: ParamInfo; b: ParamInfo }) {
  const { study, objective } = useStudy()
  const G = 18
  const grid = useMemo(() => {
    const ax = (def: ParamDef, v: number) => {
      if (def.type === "categorical") return v
      const f = def.log ? (Math.log(v) - Math.log(def.low)) / (Math.log(def.high) - Math.log(def.low)) : (v - def.low) / (def.high - def.low)
      return Math.min(G - 1, Math.max(0, Math.floor(f * G)))
    }
    const na = a.def.type === "categorical" ? a.def.choices.length : G
    const nb = b.def.type === "categorical" ? b.def.choices.length : G
    const sum = new Float64Array(na * nb)
    const cnt = new Uint32Array(na * nb)
    for (const t of study.trials) {
      const y = objectiveValue(t, objective)
      const xa = paramNumeric(a.def, t.params[a.index])
      const xb = paramNumeric(b.def, t.params[b.index])
      if (y === null || xa === null || xb === null) continue
      const k = ax(a.def, xa) * nb + ax(b.def, xb)
      sum[k] += y
      cnt[k]++
    }
    const cells: [number, number, number, number][] = []
    for (let i = 0; i < na; i++) for (let j = 0; j < nb; j++) if (cnt[i * nb + j]) cells.push([i, j, sum[i * nb + j] / cnt[i * nb + j], cnt[i * nb + j]])
    const label = (def: ParamDef, n: number) =>
      def.type === "categorical"
        ? def.choices.map(String)
        : Array.from({ length: n }, (_, i) => {
            const f = (i + 0.5) / n
            return fmtNum(def.log ? Math.exp(Math.log(def.low) + f * (Math.log(def.high) - Math.log(def.low))) : def.low + f * (def.high - def.low), 3)
          })
    return { cells, xl: label(a.def, na), yl: label(b.def, nb) }
  }, [a, b, study, objective])
  const vals = grid.cells.map((c) => c[2])
  const [lo, hi] = quantiles(vals, [0.05, 0.95])
  const minimize = study.directions[objective] === "minimize"
  return (
    <Chart
      deps={[grid]}
      build={(c) => ({
        grid: { left: 64, right: 72, top: 12, bottom: 44 },
        tooltip: {
          formatter: (p: { data: [number, number, number, number] }) =>
            `${a.def.name} ≈ <b>${grid.xl[p.data[0]]}</b><br/>${b.def.name} ≈ <b>${grid.yl[p.data[1]]}</b><br/>mean ${study.objectiveNames[objective]}: <b>${fmtNum(p.data[2])}</b><br/><span style="opacity:.7">${p.data[3]} trials</span>`,
        },
        xAxis: axis(c, { type: "category", data: grid.xl, name: a.def.name, nameLocation: "middle", nameGap: 28, splitLine: { show: false } }),
        yAxis: axis(c, { type: "category", data: grid.yl, name: b.def.name, nameLocation: "end", splitLine: { show: false } }),
        visualMap: {
          dimension: 2,
          min: lo,
          max: hi,
          calculable: true,
          right: 4,
          top: "middle",
          itemHeight: 140,
          itemWidth: 8,
          inRange: { color: minimize ? RAMP : [...RAMP].reverse() },
          textStyle: { color: c.faint, fontSize: 10 },
          formatter: (v: number) => fmtNum(v, 3),
        },
        series: [{ type: "heatmap", data: grid.cells, itemStyle: { borderColor: c.surface, borderWidth: 1, borderRadius: 2 }, emphasis: { itemStyle: { borderColor: c.fg } } }],
      })}
    />
  )
}

export function ParamExplorer({ param }: { param: string | null }) {
  const { study, objective, setObjective } = useStudy()
  const infos = useMemo(() => analyse(study, objective), [study, objective])
  const byImp = useMemo(() => [...infos].sort((x, y) => y.importance - x.importance), [infos])
  // The tab link carries no parameter; come back to the one looked at last.
  const [lastParam, setLastParam] = useViewState<string | null>(`s${study.id}.params.selected`, null)
  const selected = infos.find((i) => i.def.name === (param ?? lastParam)) ?? byImp[0]
  useEffect(() => {
    if (param && param !== lastParam) setLastParam(param)
  }, [param, lastParam, setLastParam])
  const [partnerName, setPartnerName] = useViewState<string | null>(`s${study.id}.params.partner`, null)
  const [editChoices, setEditChoices] = useState(false)
  const partner = infos.find((i) => i.def.name === partnerName && i !== selected) ?? byImp.find((i) => i !== selected)
  const select = (n: string) => navigate({ page: "study", studyId: study.id, tab: "params", trial: null, param: n }, true)

  if (!selected) return <Empty>No parameters.</Empty>
  const def = selected.def
  return (
    <div className="h-full grid grid-cols-[300px_1fr] max-md:grid-cols-1 min-h-0">
      {editChoices && def.type === "categorical" && <MigrateChoices def={def} onClose={() => setEditChoices(false)} />}
      <div className="min-h-0 max-md:h-80">
        <ParamList infos={infos} selected={selected.def.name} onSelect={select} />
      </div>
      <div className="min-h-0 overflow-y-auto">
        <div className="p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-mono text-lg font-semibold">{def.name}</h2>
            <Tag>{def.type}</Tag>
            {def.type !== "categorical" ? (
              <span className="text-muted num">
                [{fmtNum(def.low)}, {fmtNum(def.high)}]{def.log && " · log"}
                {def.step !== null && ` · step ${def.step}`}
              </span>
            ) : (
              <span className="text-muted">
                {def.choices.length} choices
                {study.live && trialEditingAvailable() && (
                  <button type="button" onClick={() => setEditChoices(true)} className="ml-2 text-accent hover:underline">
                    edit…
                  </button>
                )}
              </span>
            )}
            <span className="text-muted">
              importance <b className="num text-fg">{(selected.importance * 100).toFixed(1)}%</b>
            </span>
            {selected.goodRange && (
              <span className="text-muted">
                top-10% range{" "}
                <b className="num text-accent">
                  {fmtNum(selected.goodRange[0], 3)} – {fmtNum(selected.goodRange[1], 3)}
                </b>
              </span>
            )}
            {study.directions.length > 1 && (
              <span className="ml-auto">
                <Segmented value={objective} onChange={setObjective} options={study.objectiveNames.map((n, i) => ({ value: i, label: n }))} />
              </span>
            )}
          </div>
          <QueryBar />
          <Card
            title={
              <>
                Slice · {study.objectiveNames[objective]} vs <span className="font-mono">{def.name}</span>
              </>
            }
            actions={<span className="text-[11px] text-faint">{def.type === "categorical" ? "click a point to open the trial" : "drag to filter by range · color = trial order"}</span>}
            className="h-[360px]"
            bodyClassName="p-0"
          >
            <SliceChart info={selected} />
          </Card>
          <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4">
            <Card title="Where the good trials are" actions={<span className="text-[11px] text-faint">density: top 10% vs all</span>} className="h-[320px]" bodyClassName="p-0">
              <DistributionChart info={selected} />
            </Card>
            <Card
              title="Interaction"
              actions={
                <select
                  value={partner?.def.name ?? ""}
                  onChange={(e) => setPartnerName(e.target.value)}
                  className="h-7 max-w-48 px-1.5 rounded-md bg-surface-2 border border-line text-xs font-mono outline-none"
                >
                  {byImp
                    .filter((i) => i !== selected)
                    .map((i) => (
                      <option key={i.def.name} value={i.def.name}>
                        × {i.def.name}
                      </option>
                    ))}
                </select>
              }
              className="h-[320px]"
              bodyClassName="p-0"
            >
              {partner ? <InteractionChart a={selected} b={partner} /> : <Empty>Only one parameter.</Empty>}
            </Card>
          </div>
        </div>
      </div>
    </div>
  )
}
