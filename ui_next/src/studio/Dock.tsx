import { Pencil } from "lucide-react"
import { memo, useEffect, useMemo, useRef, useState } from "react"
import { useStudy } from "../app/studyContext"
import { MigrateChoices } from "../components/MigrateChoices"
import { trialEditingAvailable } from "../data/api"
import { cx } from "../lib/format"
import type { ParamDef, Study } from "../types"
import { context, hash, type Pins, usePaint, useSize } from "./draw"
import { type Field, fieldsOf, makeScale, qualityOf, stepOf } from "./fields"
import type { View } from "./scene"

const TILE_W = 178

/** One parameter against the result, small enough to scan all of them at once. */
const Mini = memo(function Mini({ study, f, obj, match, selected, pins }: { study: Study; f: Field; obj: number; match: Set<number> | null; selected: number | null; pins: Pins }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const cv = useRef<HTMLCanvasElement>(null)
  const paint = usePaint()
  useEffect(() => {
    const ctx = context(cv.current, w, h)
    const fy = fieldsOf(study).by.get(`obj:${obj}`)
    if (!ctx) return
    if (!fy) {
      // No results yet: the values that are queued or running, as a strip.
      const s = makeScale(f, 2)
      study.trials.forEach((t, i) => {
        if (Number.isNaN(f.v[i])) return
        ctx.beginPath()
        ctx.arc(8 + s.u(f.v[i]) * (w - 16), h * (0.32 + 0.36 * hash(i)), 4, 0, 7)
        ctx.fillStyle = paint.states[t.state]
        ctx.fill()
      })
      return
    }
    const sx = makeScale(f, 2)
    const sy = makeScale(fy, 2, { trim: study.directions[obj] })
    const q = qualityOf(study, obj)
    const idx = study.trials.map((_, i) => i).filter((i) => !Number.isNaN(f.v[i]) && !Number.isNaN(fy.v[i]))
    idx.sort((a, b) => q[b] - q[a])
    const r = Math.max(1.3, Math.min(5, h / 30, 1 + 14 / Math.sqrt(idx.length)))
    const n = f.choices?.length ?? 1
    const at = (i: number): [number, number] => {
      const j = f.kind === "cat" ? (((i * 7919) % 97) / 97 - 0.5) * (0.6 / n) : 0
      return [6 + (sx.u(f.v[i]) + j) * (w - 12), h - 5 - sy.u(fy.v[i]) * (h - 10)]
    }
    for (const pass of match ? [0, 1] : [1])
      for (const i of idx) {
        const on = !match || match.has(study.trials[i].number)
        if (on !== (pass === 1)) continue
        // Results squeezed to the edge only hint at where the poor ones are.
        const cut = sy.u(fy.v[i]) <= 0 || sy.u(fy.v[i]) >= 1
        ctx.globalAlpha = on ? (cut && q[i] > 0.5 ? 0.35 : 1) : 0.14
        ctx.fillStyle = paint.ramp[stepOf(q[i])]
        const [x, y] = at(i)
        ctx.beginPath()
        ctx.arc(x, y, r, 0, 7)
        ctx.fill()
      }
    ctx.globalAlpha = 1
    const dot = (num: number | undefined, ring: boolean, colour = paint.hot) => {
      const i = study.trials.findIndex((t) => t.number === num)
      if (i < 0 || Number.isNaN(f.v[i]) || Number.isNaN(fy.v[i])) return
      const [x, y] = at(i)
      ctx.beginPath()
      ctx.arc(x, y, ring ? r + 3.5 : r + 1.8, 0, 7)
      ctx.lineWidth = ring ? 2 : 1.5
      ctx.strokeStyle = ring ? colour : paint.bg
      if (!ring) {
        ctx.fillStyle = paint.hot
        ctx.fill()
      }
      ctx.stroke()
    }
    if (study.bestTrials.length === 1) dot(study.bestTrials[0].number, false)
    if (pins.size > 1) pins.forEach((c, n) => dot(n, true, c))
    else if (selected !== null) dot(selected, true)
  }, [study, f, obj, match, selected, pins, w, h, paint])
  return (
    <div ref={ref} className="relative flex-1 min-h-0">
      <canvas ref={cv} className="absolute inset-0 size-full" aria-hidden="true" />
    </div>
  )
})

export function Dock({ view, setView, selected, pins }: { pins: Pins; view: View; setView: (v: Partial<View>) => void; selected: number | null }) {
  const { study, objective, matchingSet, isFiltered } = useStudy()
  const [editing, setEditing] = useState<Extract<ParamDef, { type: "categorical" }> | null>(null)
  const params = useMemo(() => {
    const imp = new Map(study.importance[objective] ?? study.importance[0] ?? [])
    return fieldsOf(study)
      .list.filter((f) => f.group === "Parameter")
      .map((f) => ({ f, imp: imp.get(f.label) ?? null }))
      .sort((a, b) => (b.imp ?? -1) - (a.imp ?? -1))
  }, [study, objective])
  const top = Math.max(0.0001, ...params.map((p) => p.imp ?? 0))
  const canEdit = study.live && trialEditingAvailable()
  const pair = view.kind === "scatter" && view.x.startsWith("param:") && view.y.startsWith("param:")
  const show = (f: Field, axis: "x" | "y") => {
    if (axis === "y") setView({ kind: "scatter", y: f.id, x: view.x === f.id || !view.x.startsWith("param:") ? (params.find((p) => p.f.id !== f.id)?.f.id ?? view.x) : view.x })
    else setView({ kind: "scatter", x: f.id, y: pair && view.y !== f.id ? view.y : `obj:${objective}` })
  }
  return (
    <section className="h-full flex flex-col min-h-0 bg-surface">
      <div className="flex items-baseline gap-2 px-4 pt-2.5 shrink-0">
        <h2 className="font-bold text-[16px]">Parameters</h2>
        <span className="num text-[13px] text-faint">{params.length}</span>
        {params.length > 0 && <span className="ml-auto text-[13px] text-faint max-md:hidden">{study.trials.some((t) => t.state === "Complete") ? "Most important first. Click one to plot it." : "No results yet: these are the values to be tried."}</span>}
      </div>
      {params.length ? (
        <div className="flex-1 min-h-0 overflow-auto p-3 grid gap-2.5" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${TILE_W}px, 1fr))`, gridAutoRows: "minmax(138px, 1fr)" }}>
          {params.map(({ f, imp }) => {
            const onX = view.kind === "scatter" && view.x === f.id
            const onY = view.kind === "scatter" && view.y === f.id
            const def = study.params.find((p) => p.name === f.label)
            return (
              <div key={f.id} className={cx("group relative flex flex-col rounded-xl overflow-hidden", onX || onY ? "bg-accent-soft ring-2 ring-accent" : "bg-surface-2 hover:bg-surface-3")}>
                <button type="button" onClick={() => show(f, "x")} className="absolute inset-0 rounded-xl cursor-pointer" aria-label={`Plot ${f.label} on the horizontal axis`} />
                <div className="px-3 pt-2 flex items-baseline gap-2 pointer-events-none">
                  <span className="font-semibold text-[13.5px] truncate flex-1" title={f.label}>
                    {f.label}
                  </span>
                  <span className="num text-[13px] text-muted">{imp === null ? "" : `${imp * 100 < 1 ? "<1" : Math.round(imp * 100)}%`}</span>
                </div>
                <div className="mx-3 mt-1 h-1 rounded-full bg-line-strong/50 pointer-events-none" title="Share of the variation in results explained by this parameter">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${((imp ?? 0) / top) * 100}%` }} />
                </div>
                <Mini study={study} f={f} obj={objective} match={isFiltered ? matchingSet : null} selected={selected} pins={pins} />
                <div className="absolute right-1.5 bottom-1.5 flex gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
                  {canEdit && def?.type === "categorical" && (
                    <button type="button" className="size-7 grid place-items-center rounded-md bg-surface shadow-sm cursor-pointer hover:text-accent" title="Edit choices for the whole study" onClick={() => setEditing(def)}>
                      <Pencil className="size-3.5" />
                    </button>
                  )}
                  <button type="button" className="h-7 px-2 rounded-md bg-surface shadow-sm text-[13px] font-semibold cursor-pointer hover:text-accent" title="Plot against another parameter" onClick={() => show(f, "y")}>
                    Use as Y
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <p className="p-8 text-center text-muted">No parameter varies in this study yet.</p>
      )}
      {editing && <MigrateChoices def={editing} onClose={() => setEditing(null)} />}
    </section>
  )
}
