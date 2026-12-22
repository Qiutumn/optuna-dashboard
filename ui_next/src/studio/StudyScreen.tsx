import { ChevronDown, Grid2x2, History, PanelLeft, Scale, ScatterChart, SlidersVertical, Table2 } from "lucide-react"
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { navigate } from "../app/router"
import { useStudy } from "../app/studyContext"
import { useViewState } from "../app/viewState"
import { BreakableName } from "../components/BreakableName"
import { QueryBar } from "../components/QueryBar"
import { cx } from "../lib/format"
import type { Study } from "../types"
import { type Pins, pinColour, usePaint } from "./draw"
import { Dock } from "./Dock"
import { fieldsOf } from "./fields"
import { Help } from "./Help"
import { Inspector } from "./Inspector"
import { better, colourOf, type View } from "./scene"
import { Stage } from "./Stage"
import { TableTab } from "./TableTab"

type Preset = { id: string; label: string; icon: typeof History; view: Partial<View>; on: (v: View) => boolean }

export function presetsOf(study: Study, obj: number): Preset[] {
  const { list, by } = fieldsOf(study)
  const ps = list.filter((f) => f.group === "Parameter")
  const nums = ps.filter((f) => f.kind === "num")
  const isObj = (id: string) => id.startsWith("obj:")
  const isAx = (id: string) => !isObj(id) && id !== "number"
  const out: Preset[] = []
  if (study.directions.length > 1) out.push({ id: "trade", label: "Trade-off", icon: Scale, view: { kind: "scatter", x: "obj:0", y: "obj:1" }, on: (v) => v.kind === "scatter" && isObj(v.x) && isObj(v.y) })
  out.push({ id: "history", label: "History", icon: History, view: { kind: "scatter", x: "number", y: `obj:${obj}` }, on: (v) => v.kind === "scatter" && v.x === "number" })
  if (ps.length) out.push({ id: "param", label: "One parameter", icon: ScatterChart, view: { kind: "scatter", x: ps[0].id, y: `obj:${obj}` }, on: (v) => v.kind === "scatter" && isAx(v.x) && isObj(v.y) })
  if (ps.length > 1) {
    const two = nums.length > 1 ? nums : ps
    out.push({ id: "pair", label: "Two parameters", icon: Grid2x2, view: { kind: "scatter", x: two[0].id, y: two[1].id }, on: (v) => v.kind === "scatter" && isAx(v.x) && isAx(v.y) })
    if (by.has(`obj:${obj}`)) out.push({ id: "parallel", label: "All parameters", icon: SlidersVertical, view: { kind: "parallel" }, on: (v) => v.kind === "parallel" })
  }
  return out
}

function Pick({ id, label, value, onChange, groups, extra }: { id: string; label: string; value: string; onChange: (v: string) => void; groups: [string, { id: string; label: string }[]][]; extra?: ReactNode }) {
  return (
    <label className="pick" htmlFor={id}>
      {label}
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {extra}
        {groups.map(([g, fs]) =>
          fs.length ? (
            <optgroup key={g} label={g}>
              {fs.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </optgroup>
          ) : null,
        )}
      </select>
      <ChevronDown className="size-3.5" />
    </label>
  )
}

function Legend({ view }: { view: View }) {
  const { study, objective } = useStudy()
  const paint = usePaint()
  const { legend } = useMemo(() => colourOf(study, view.color, objective, paint), [study, view.color, objective, paint])
  // Nothing to grade until a trial has a result.
  if (legend.kind === "ramp" && !study.trials.some((t) => t.state === "Complete")) return null
  if (legend.kind === "ramp")
    return (
      <span className="inline-flex items-center gap-2 text-[13px] text-muted whitespace-nowrap num">
        {legend.from}
        <span className="flex">
          {paint.ramp.map((c, i) => (
            <span key={c} className={cx("w-4 h-2.5", i === 0 && "rounded-l-full", i === 5 && "rounded-r-full")} style={{ background: c }} />
          ))}
        </span>
        {legend.to}
      </span>
    )
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-muted">
      {legend.items.map((x) => (
        <span key={x.label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="size-2.5 rounded-full" style={{ background: x.color }} />
          {x.label}
        </span>
      ))}
    </span>
  )
}

export function StudyScreen({ table, trial, param, actions, onMenu, view, setViewState }: { table: boolean; trial: number | null; param: string | null; actions: ReactNode; onMenu: () => void; view: View; setViewState: (v: Partial<View>) => void }) {
  const { study, objective, setObjective, matching, source, query } = useStudy()
  const [ownH, setDockH] = useViewState<number | null>("studio.dockHeight", null)
  // Trials being compared, each with the colour slot it keeps while others come and go.
  const [cmp, setCmp] = useViewState<[number, number][]>(`s${study.id}.studio.compare`, [])
  const paint = usePaint()
  const pins = useMemo<Pins>(() => new Map(cmp.map(([n, k]) => [n, pinColour(paint, k)])), [cmp, paint])
  const { list, by } = fieldsOf(study)
  const presets = useMemo(() => presetsOf(study, objective), [study, objective])
  const nParams = list.filter((f) => f.group === "Parameter").length
  const dockH = ownH ?? (nParams <= 4 ? 0.3 : 0.36)
  // With a single parameter the tile would only repeat the chart.
  const docked = nParams > 1 || list.some((f) => f.group === "Parameter" && f.kind === "cat")
  const [info, setInfo] = useState(false)
  const mid = useRef<HTMLDivElement>(null)
  const tabs = useRef<HTMLDivElement>(null)
  // On a narrow screen the row of tabs scrolls: keep the active one in sight.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the tab changes
  useEffect(() => {
    const el = tabs.current?.querySelector<HTMLElement>("[aria-selected=true]")
    if (el && tabs.current) tabs.current.scrollLeft = el.offsetLeft - tabs.current.offsetLeft - 40
  }, [table, view])

  const setView = useCallback(
    (v: Partial<View>) => {
      const y = v.y ?? view.y
      if (v.y?.startsWith("obj:") && (v.x ?? view.x).startsWith("obj:") === false) setObjective(Number(y.slice(4)))
      // Axis options belong to the axis they were set for.
      setViewState({ ...v, ...(v.x && v.x !== view.x ? { logX: undefined } : {}), ...(v.y && v.y !== view.y ? { logY: undefined } : {}) })
    },
    [view, setObjective, setViewState],
  )
  const tab = table ? "trials" : "overview"
  const go = useCallback((n: number | null) => navigate({ page: "study", studyId: study.id, tab, trial: n, param: null }, true), [study.id, tab])
  const show = useCallback((t: "overview" | "trials") => navigate({ page: "study", studyId: study.id, tab: t, trial, param: null }), [study.id, trial])
  const chart = useCallback(
    (v: Partial<View>) => {
      setView(v)
      if (table) show("overview")
    },
    [setView, show, table],
  )
  const onPlot = useCallback((p: string) => chart({ kind: "scatter", x: `param:${p}`, y: `obj:${objective}` }), [chart, objective])
  const onPick = useCallback(
    (n: number | null, add: boolean) => {
      if (n !== null && add) {
        setCmp((p) => {
          if (p.some(([x]) => x === n)) return p.filter(([x]) => x !== n)
          // Start from the open trial, so one shift-click gives a comparison.
          const from: [number, number][] = !p.length && trial !== null && trial !== n ? [[trial, 0]] : p.slice(-4)
          return [...from, [n, [0, 1, 2, 3, 4].find((k) => !from.some((x) => x[1] === k)) ?? 0]]
        })
        return
      }
      go(n)
    },
    [go, setCmp, trial],
  )

  // Links to a parameter (command palette, classic UI) plot it.
  useEffect(() => {
    if (param && by.has(`param:${param}`)) {
      setView({ kind: "scatter", x: `param:${param}`, y: `obj:${objective}` })
      navigate({ page: "study", studyId: study.id, tab: "overview", trial, param: null }, true)
    }
  }, [param, by, objective, setView, study.id, trial])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || el.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return
      const k = Number(e.key)
      if (k >= 1 && k <= presets.length) chart(presets[k - 1].view)
      else if (e.key === "t" || k === presets.length + 1) show(table ? "overview" : "trials")
      else if (e.key === "Escape") {
        if (cmp.length) setCmp([])
        else go(null)
      } else if (trial !== null && !table && (e.key === "j" || e.key === "k")) {
        const i = study.trials.findIndex((t) => t.number === trial)
        const t = study.trials[i + (e.key === "j" ? 1 : -1)]
        if (t) go(t.number)
      }
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [presets, chart, show, table, go, trial, study, cmp, setCmp])

  const groups = (keep: (f: (typeof list)[number]) => boolean): [string, { id: string; label: string }[]][] =>
    (["Objective", "Parameter", "Trial", "User attribute"] as const).map((g) => [g === "User attribute" ? "User attributes" : g === "Trial" ? "Trial" : `${g}s`, list.filter((f) => f.group === g && keep(f))])
  const fx = by.get(view.x)
  const fy = by.get(view.y)
  const scatter = view.kind === "scatter"
  const goal = scatter ? (view.y.startsWith("obj:") ? Number(view.y.slice(4)) : null) : null
  const open = trial !== null || pins.size > 1 || info

  const grip = (e: React.PointerEvent) => {
    const box = mid.current?.getBoundingClientRect()
    if (!box) return
    e.preventDefault()
    const move = (ev: PointerEvent) => setDockH(Math.min(0.8, Math.max(0.12, (box.bottom - ev.clientY) / box.height)))
    const up = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  return (
    <div className="h-full flex-1 min-w-0 flex flex-col relative">
      <header className="flex flex-wrap md:flex-nowrap items-start gap-x-3 gap-y-2 px-4 py-2.5 border-b border-line">
        <button type="button" className="btn icon plain shrink-0 mt-0.5" onClick={onMenu} aria-label="Show or hide the studies" title="Studies ( [ )">
          <PanelLeft className="size-[18px]" />
        </button>
        <h1 className="font-bold text-[18px] leading-[1.2] min-w-0 flex-1 mt-[7px] line-clamp-2 [overflow-wrap:anywhere]" title={study.name}>
          <BreakableName name={study.name} />
        </h1>
        <div className="w-[min(560px,40vw)] shrink-0 max-md:w-full max-md:order-last">
          <QueryBar />
        </div>
        <div className="flex items-center shrink-0 mt-0.5">
          <Help />
          {actions}
        </div>
      </header>
      <div className="flex-1 min-h-0 flex relative">
        <div ref={mid} className="flex-1 min-w-0 flex flex-col">
          <div className="px-4 pt-3 flex flex-col gap-2 shrink-0">
            <div ref={tabs} className="flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Arrange the trials by">
              {presets.map((p) => {
                const on = !table && p.on(view)
                return (
                  <button key={p.id} type="button" role="tab" aria-selected={on} className={cx("btn", !on && "plain")} aria-pressed={on} onClick={() => !on && (table && p.on(view) ? show("overview") : chart(p.view))}>
                    <p.icon className="size-4" />
                    {p.label}
                  </button>
                )
              })}
              <span className="w-px my-1.5 mx-2 bg-line-strong shrink-0" />
              <button type="button" role="tab" aria-selected={table} className={cx("btn", !table && "plain")} aria-pressed={table} onClick={() => !table && show("trials")} title="All trials with their parameters (t)">
                <Table2 className="size-4" />
                Trials table
                <span className="num font-medium opacity-70">{matching.length.toLocaleString()}</span>
              </button>
            </div>
            {!table && (<>
            <div className="flex flex-wrap items-center gap-2">
              {scatter && (
                <>
                  <Pick id="axis-y" label="Y" value={view.y} onChange={(y) => setView({ y })} groups={groups((f) => f.id !== "number" && f.id !== "state")} extra={!fy && <option value={view.y}>{study.objectiveNames[objective]}</option>} />
                  <Pick id="axis-x" label="X" value={view.x} onChange={(x) => setView({ x })} groups={groups((f) => f.id !== "state")} />
                </>
              )}
              <Pick id="colour" label="Colour" value={view.color} onChange={(color) => setViewState({ color })} groups={groups((f) => f.group !== "Objective" || study.directions.length > 1)} extra={<option value="quality">result{study.directions.length > 1 ? ` (${study.objectiveNames[objective]})` : ""}</option>} />
              {study.directions.length > 1 && (
                <Pick id="rate" label="Rate by" value={`obj:${objective}`} onChange={(v) => setObjective(Number(v.slice(4)))} groups={[["Objectives", study.objectiveNames.map((label, i) => ({ id: `obj:${i}`, label }))]]} />
              )}
              {scatter && fy?.canLog && (
                <button type="button" className="btn" aria-pressed={view.logY ?? fy.log} onClick={() => setViewState({ logY: !(view.logY ?? fy.log) })}>
                  log Y
                </button>
              )}
              {scatter && fx?.canLog && (
                <button type="button" className="btn" aria-pressed={view.logX ?? fx.log} onClick={() => setViewState({ logX: !(view.logX ?? fx.log) })}>
                  log X
                </button>
              )}
              <button type="button" className="btn" aria-pressed={!!view.full} onClick={() => setViewState({ full: !view.full })} title="A long tail of bad results is squeezed to the edge unless this is on">
                Full range
              </button>
              <button type="button" className="btn lg:hidden!" aria-pressed={info} onClick={() => setInfo(!info)}>
                Summary
              </button>
            </div>
            <div className="flex items-baseline justify-between gap-6 text-[13px] min-h-5">
              <span className="min-w-0 truncate">
                {scatter && <b className="font-semibold">{fy?.label ?? study.objectiveNames[objective]}</b>}
                {goal !== null && <span className="text-faint ml-2">{better(study, goal)}</span>}
              </span>
              <Legend view={view} />
            </div>
            </>)}
          </div>
          {table ? (
            <TableTab selected={trial} pins={pins} onPick={onPick} onPlot={onPlot} />
          ) : (<>
          <div className="flex-1 min-h-0 min-w-0">
            <Stage view={view} selected={trial} pins={pins} onPick={onPick} />
          </div>
          {docked && (<>
          <div className="h-2 -mb-2 relative z-10 cursor-row-resize group touch-none" onPointerDown={grip} onDoubleClick={() => setDockH(null)} role="separator" aria-orientation="horizontal" aria-label="Resize the lower panel">
            <span className="absolute left-1/2 -translate-x-1/2 top-0.5 w-10 h-1 rounded-full bg-line-strong group-hover:bg-accent" />
          </div>
          <div className="shrink-0 border-t border-line pt-1" style={{ height: `${dockH * 100}%` }}>
            <Dock view={view} setView={setView} selected={trial} pins={pins} />
          </div>
          </>)}
          </>)}
        </div>
        <aside style={{ width: pins.size > 3 ? 90 + pins.size * 78 : 330 }} className={cx("shrink-0 border-l border-line bg-surface min-h-0", "max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-30 max-lg:shadow-2xl max-lg:max-w-full", !open && (table ? "hidden" : "max-lg:hidden"))}>
          <Inspector order={table ? source.matching(query) : undefined} selected={trial} pins={pins} onPick={onPick} clearPins={() => setCmp([])} />
        </aside>
      </div>
    </div>
  )
}

export const firstView = (study: Study): View =>
  study.directions.length > 1 && fieldsOf(study).by.has("obj:0") ? { kind: "scatter", x: "obj:0", y: "obj:1", color: "quality" } : { kind: "scatter", x: "number", y: "obj:0", color: "quality" }
