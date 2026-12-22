import { ChevronDown, ChevronRight, Pause, Pencil, Play } from "lucide-react"
import { memo, type PointerEvent as RPointerEvent, type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { useStudy } from "../app/studyContext"
import { useViewState } from "../app/viewState"
import { MigrateChoices } from "../components/MigrateChoices"
import { QueryBar } from "../components/QueryBar"
import { trialEditingAvailable } from "../data/api"
import { cx, fmtNum, fmtParam } from "../lib/format"
import type { Filter } from "../lib/query"
import { constantParams, histogram, objectiveValue, quantiles, sign } from "../lib/stats"
import type { ParamDef, Study, Trial } from "../types"
import { lanePos, MIN_DONE, orderedParams, profile, proposeSpace, quality, type SpaceRow, step, valueAt } from "./model"
import { canvasColors, context, setHover, ticks, useHover, usePalette, useSize } from "./paint"
import { go } from "./route"

/**
 * The study as a recording: trials run left to right, the objective is the top track and every
 * parameter is a lane below it on the same trial axis. The right margin turns each lane sideways
 * and shows where the best tenth of trials landed.
 */

const PAD = 6
export interface Playback {
  /** last trial shown; equals `last` when live */
  at: number
  last: number
  playing: boolean
  seek: (n: number) => void
  toggle: () => void
}

interface Point {
  t: Trial
  /** 0..1 up the lane */
  y: number
  /** ramp step 0..5, -1 = pruned or failed, -2 = running or queued */
  s: number
}

const hash = (n: number) => {
  const x = Math.sin(n * 12.9898) * 43758.5453
  return x - Math.floor(x)
}

function useX(last: number, w: number) {
  const span = Math.max(1, last)
  return useMemo(() => ({ of: (n: number) => 8 + (n / span) * (w - 16), inv: (px: number) => Math.round(((px - 8) / (w - 16)) * span) }), [span, w])
}
type X = ReturnType<typeof useX>

const trialTicks = (last: number, w: number) => ticks(0, last, Math.max(2, Math.min(last, w / 90))).filter(Number.isInteger)

function drawGrid(ctx: CanvasRenderingContext2D, h: number, x: X, last: number, w: number, color: string) {
  ctx.strokeStyle = color
  ctx.lineWidth = 1
  ctx.beginPath()
  for (const t of trialTicks(last, w)) {
    const px = Math.round(x.of(t)) + 0.5
    ctx.moveTo(px, 0)
    ctx.lineTo(px, h)
  }
  ctx.stroke()
}

function drawPoints(ctx: CanvasRenderingContext2D, pts: Point[], x: X, h: number, c: ReturnType<typeof canvasColors>, match: Set<number> | null, big: boolean) {
  const yy = (u: number) => h - PAD - u * (h - 2 * PAD)
  const r = pts.length > 1500 ? 1.7 : pts.length > 400 ? 2.1 : 3
  // Worst first, so good trials end up on top.
  for (let s = -2; s <= 5; s++) {
    for (const p of pts) {
      if (p.s !== s) continue
      const on = !match || match.has(p.t.number)
      const px = x.of(p.t.number)
      const py = yy(p.y)
      ctx.globalAlpha = on ? (s === -1 ? 0.55 : 1) : 0.13
      if (s === -2) {
        ctx.strokeStyle = p.t.state === "Running" ? c.run : c.faint
        ctx.lineWidth = 1.4
        ctx.beginPath()
        ctx.arc(px, py, r + 0.8, 0, 7)
        ctx.stroke()
      } else if (s === -1) {
        ctx.fillStyle = p.t.state === "Fail" ? c.bad : c.lineStrong
        const q = p.t.state === "Fail" ? 1.6 : 1
        ctx.fillRect(px - q, py - q, q * 2, q * 2)
      } else {
        ctx.fillStyle = on ? c.ramp[s] : c.faint
        ctx.beginPath()
        ctx.arc(px, py, r + (s === 5 ? 0.6 : 0) + (big ? 0.3 : 0), 0, 7)
        ctx.fill()
      }
    }
  }
  ctx.globalAlpha = 1
}

/** Pointer behaviour shared by all lanes: hover the nearest trial, click to open, drag to filter. */
function useLanePointer(pts: Point[], x: X, h: number, onDrag: ((a: number, b: number) => void) | null) {
  const [drag, setDrag] = useState<[number, number] | null>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const at = (e: RPointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const u = (y: number) => Math.min(1, Math.max(0, (h - PAD - y) / (h - 2 * PAD)))
  const nearest = (p: { x: number; y: number }) => {
    let best: Trial | null = null
    let bd = 26 ** 2
    for (const q of pts) {
      const dx = x.of(q.t.number) - p.x
      if (dx > 26 || dx < -26) continue
      const d = dx * dx + (h - PAD - q.y * (h - 2 * PAD) - p.y) ** 2 + (q.s < 0 ? 30 : 0)
      if (d < bd) {
        bd = d
        best = q.t
      }
    }
    return best
  }
  return {
    drag,
    props: {
      onPointerDown: (e: RPointerEvent) => {
        if (e.button !== 0) return
        start.current = at(e)
        ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
      },
      onPointerMove: (e: RPointerEvent) => {
        const p = at(e)
        if (start.current && onDrag && (drag || Math.abs(p.y - start.current.y) > 5)) {
          setDrag([u(start.current.y), u(p.y)])
          setHover(null)
        } else if (!start.current) setHover(nearest(p)?.number ?? null)
      },
      onPointerUp: (e: RPointerEvent) => {
        if (drag && onDrag) onDrag(Math.min(...drag), Math.max(...drag))
        else if (start.current) {
          const t = nearest(at(e))
          go({ trial: t ? t.number : null })
        }
        start.current = null
        setDrag(null)
      },
      onPointerCancel: () => {
        start.current = null
        setDrag(null)
      },
      onPointerLeave: () => !start.current && setHover(null),
    },
  }
}

function Marks({ pts, x, h, selected, pins }: { pts: Point[]; x: X; h: number; selected: number | null; pins: number[] }) {
  const hover = useHover()
  const { ramp } = usePalette()
  const byN = useMemo(() => new Map(pts.map((p) => [p.t.number, p])), [pts])
  const ring = (n: number, cls: string, size: number) => {
    const p = byN.get(n)
    if (!p) return null
    return (
      <span
        key={`${cls}${n}`}
        className={cx("absolute rounded-full pointer-events-none border-2", cls)}
        style={{ left: x.of(n) - size / 2, top: h - PAD - p.y * (h - 2 * PAD) - size / 2, width: size, height: size, background: p.s >= 0 ? ramp[p.s] : "var(--color-surface)" }}
      />
    )
  }
  return (
    <>
      {[...new Set([hover, selected, ...pins])].map((n) =>
        n === null ? null : (
          <span key={`v${n}`} className={cx("absolute inset-y-0 w-px pointer-events-none", n === hover ? "bg-fg/45" : "bg-pen/60")} style={{ left: x.of(n) }} />
        ),
      )}
      {pins.map((n) => n !== selected && ring(n, "border-pen", 9))}
      {selected !== null && ring(selected, "border-pen", 12)}
      {hover !== null && hover !== selected && ring(hover, "border-fg", 11)}
    </>
  )
}

function Band({ range, h, strong }: { range: [number, number]; h: number; strong?: boolean }) {
  const y = (u: number) => h - PAD - u * (h - 2 * PAD)
  return <span className={cx("absolute inset-x-0 pointer-events-none border-y border-accent", strong ? "bg-accent/20" : "bg-accent/10")} style={{ top: y(range[1]), height: Math.max(2, y(range[0]) - y(range[1])) }} />
}

// ---------------------------------------------------------------- objective track

interface Shared {
  /** the complete study: scales come from it, so they hold still during a replay */
  whole: Study
  x: X
  w: number
  last: number
  at: number
  match: Set<number> | null
  selected: number | null
  pins: number[]
}

const ObjectiveTrack = memo(function ObjectiveTrack({ study, obj, h, full, active, onPick, ...sh }: Shared & { study: Study; obj: number; h: number; full: boolean; active: boolean; onPick?: () => void }) {
  const { whole, x, w, last, at, match, selected, pins } = sh
  const { mode } = usePalette()
  const cv = useRef<HTMLCanvasElement>(null)
  const pv = useRef<HTMLCanvasElement>(null)
  const { setBrush, brush } = useStudy()
  const hover = useHover()
  const minimize = study.directions[obj] === "minimize"

  const model = useMemo(() => {
    const { ranked, top } = quality(study, obj)
    if (!ranked.length) return null
    const vals = quality(whole, obj).ranked.map((t) => objectiveValue(t, obj) as number)
    const s = sign(study.directions[obj])
    const bestV = vals[0]
    // Focus on the useful end: a few disastrous start-up trials would flatten everything else.
    const worst = full ? vals[vals.length - 1] : s * quantiles(vals.map((v) => s * v), [0.95])[0]
    const pad = Math.abs(worst - bestV) * 0.06 || Math.abs(bestV) * 0.05 || 1
    const lo = Math.min(bestV, worst) - pad
    const hi = Math.max(bestV, worst) + pad
    const u = (v: number) => (v - lo) / (hi - lo)
    let clipped = 0
    const pts: Point[] = []
    for (const t of study.trials) {
      const v = objectiveValue(t, obj)
      if (v === null) continue
      const y = u(v)
      if (y < 0 || y > 1) clipped++
      pts.push({ t, y: Math.min(1, Math.max(0, y)), s: step(top.get(t.number) ?? 1) })
    }
    const line: [number, number][] = []
    let b: number | null = null
    for (const p of pts) {
      const v = objectiveValue(p.t, obj) as number
      if (b === null || s * v < s * b) {
        b = v
        line.push([p.t.number, Math.min(1, Math.max(0, u(v)))])
      }
    }
    line.push([pts[pts.length - 1].t.number, line[line.length - 1][1]])
    return { lo, hi, u, pts, line, clipped }
  }, [study, whole, obj, full])

  useEffect(() => {
    const ctx = context(cv.current, w, h)
    if (!ctx) return
    const c = canvasColors(mode)
    drawGrid(ctx, h, x, last, w, c.line)
    if (!model) return
    ctx.strokeStyle = c.line
    ctx.beginPath()
    for (const v of ticks(model.lo, model.hi, h / 42)) {
      const y = Math.round(h - PAD - model.u(v) * (h - 2 * PAD)) + 0.5
      ctx.moveTo(0, y)
      ctx.lineTo(w, y)
    }
    ctx.stroke()
    // Trials without a result, as ticks along the floor of the track.
    for (const t of study.trials) {
      if (t.state === "Complete") continue
      ctx.globalAlpha = match && !match.has(t.number) ? 0.2 : 1
      ctx.fillStyle = t.state === "Pruned" ? c.lineStrong : t.state === "Fail" ? c.bad : t.state === "Running" ? c.run : c.faint
      ctx.fillRect(x.of(t.number) - 0.5, h - 5, t.state === "Pruned" ? 1 : 2, 5)
    }
    ctx.globalAlpha = 1
    drawPoints(ctx, model.pts, x, h, c, match, true)
    if (study.directions.length === 1) {
      const y = (u: number) => h - PAD - u * (h - 2 * PAD)
      ctx.strokeStyle = c.pen
      ctx.lineWidth = 2
      ctx.lineJoin = "round"
      ctx.beginPath()
      model.line.forEach(([n, u], k) => {
        if (k) ctx.lineTo(x.of(n), y(model.line[k - 1][1]))
        else ctx.moveTo(x.of(n), y(u))
        ctx.lineTo(x.of(n), y(u))
      })
      ctx.stroke()
    }
  }, [model, study, w, h, x, last, match, mode])

  useEffect(() => {
    const ctx = context(pv.current, 132, h)
    if (!ctx || !model) return
    const c = canvasColors(mode)
    const counts = histogram(model.pts.map((p) => p.y), 0, 1, Math.round(h / 6))
    const m = Math.max(...counts, 1)
    const bh = (h - 2 * PAD) / counts.length
    ctx.fillStyle = c.ramp[2]
    counts.forEach((n, k) => n && ctx.fillRect(0, h - PAD - (k + 1) * bh + 1, Math.max(1, (n / m) * 116), bh - 1))
  }, [model, h, mode])

  const { drag, props } = useLanePointer(model?.pts ?? [], x, h, model ? (a, b) => setBrush(`obj:${obj}`, { field: `obj:${obj}`, op: "range", value: [model.lo + a * (model.hi - model.lo), model.lo + b * (model.hi - model.lo)] }) : null)
  const f = brush.find((b) => b.field === `obj:${obj}` && b.op === "range")
  const band = f && model ? ((f.value as [number, number]).map((v) => Math.min(1, Math.max(0, model.u(v)))) as [number, number]) : null
  const ht = hover !== null ? study.trials.find((t) => t.number === hover) : undefined

  return (
    <div className="flex border-b border-line-strong bg-surface" style={{ height: h }}>
      <div className="w-(--gut) shrink-0 pl-4 pr-2 relative">
        <button type="button" disabled={!onPick} onClick={onPick} aria-pressed={onPick ? active : undefined} className={cx("mt-2 block max-w-[calc(100%-52px)] text-left cond font-semibold text-[15px] leading-tight break-words", onPick && !active && "text-muted hover:text-fg")}>
          {study.objectiveNames[obj]}
        </button>
        <div className="cond text-[12px] text-muted">
          {minimize ? "lower is better" : "higher is better"}
          {onPick && active && ", colors the lanes"}
        </div>
        {ht && h > 90 && (
          <div className="absolute left-4 bottom-2 cond">
            <div className="text-[12px] text-muted">
              Trial {ht.number.toLocaleString()}
              {ht.state !== "Complete" && `, ${ht.waiting ? "queued" : ht.state.toLowerCase()}`}
            </div>
            <div className="num text-[20px] font-semibold leading-none mt-0.5">{fmtNum(objectiveValue(ht, obj), 5)}</div>
          </div>
        )}
        {model &&
          ticks(model.lo, model.hi, h / 42).map((v) => {
            const y = h - PAD - model.u(v) * (h - 2 * PAD)
            return y > 8 && y < h - 8 ? (
              <span key={v} className="absolute right-2 -translate-y-1/2 num text-[11.5px] text-faint" style={{ top: y }}>
                {fmtNum(v, 4)}
              </span>
            ) : null
          })}
      </div>
      <div className="flex-1 min-w-0 relative touch-pan-y cursor-crosshair" {...props}>
        <canvas ref={cv} className="absolute inset-0 size-full" />
        {!model && <div className="absolute inset-0 grid place-items-center text-muted">No completed trials yet</div>}
        {at < last && <span className="absolute inset-y-0 right-0 bg-bg/80" style={{ left: x.of(at) + 1 }} />}
        {band && !drag && <Band range={band} h={h} />}
        {drag && <Band range={[Math.min(...drag), Math.max(...drag)]} h={h} strong />}
        {model && <Marks pts={model.pts} x={x} h={h} selected={selected} pins={pins} />}
        {model && !full && model.clipped > 0 && h > 90 && <span className={cx("absolute right-2 cond text-[12px] text-muted bg-surface/85 px-1 pointer-events-none", minimize ? "top-1" : "bottom-2")}>{model.clipped} off the scale, drawn at the edge</span>}
      </div>
      <canvas ref={pv} className="w-[132px] shrink-0 border-l border-line max-lg:hidden" style={{ height: h }} aria-hidden="true" />
    </div>
  )
})

// ---------------------------------------------------------------- parameter lane

const Lane = memo(function Lane({
  study,
  obj,
  def,
  i,
  imp,
  maxImp,
  h,
  open,
  lit,
  space,
  onToggle,
  onEdit,
  ...sh
}: Shared & { study: Study; obj: number; def: ParamDef; i: number; imp: number | null; maxImp: number; h: number; open: boolean; lit: boolean; space: SpaceRow | undefined; onToggle: () => void; onEdit?: () => void }) {
  const { whole, x, w, last, at, match, selected, pins } = sh
  const { mode } = usePalette()
  const { setBrush, brush } = useStudy()
  const cv = useRef<HTMLCanvasElement>(null)
  const pv = useRef<HTMLCanvasElement>(null)
  const hover = useHover()
  const { ranked, top } = quality(study, obj)
  const cat = def.type === "categorical"

  // An open numeric lane zooms to the part of the range that was really explored.
  const [w0, w1] = useMemo((): [number, number] => {
    if (!open || cat) return [0, 1]
    const us = whole.trials.map((t) => lanePos(def, t.params[i])).filter((u): u is number => u !== null)
    if (us.length < 20) return [0, 1]
    const [a, b] = quantiles(us, [0.02, 0.98])
    const pad = Math.max(0.01, (b - a) * 0.12)
    return b - a > 0.75 ? [0, 1] : [Math.max(0, a - pad), Math.min(1, b + pad)]
  }, [open, cat, whole, def, i])
  const zoomed = w0 > 0 || w1 < 1
  const inLane = (u: number) => Math.min(1, Math.max(0, (u - w0) / (w1 - w0)))
  const fromLane = (y: number) => w0 + y * (w1 - w0)

  const pts = useMemo(() => {
    const out: Point[] = []
    for (const t of study.trials) {
      const raw = lanePos(def, t.params[i])
      if (raw === null || raw < w0 || raw > w1) continue
      const p = (raw - w0) / (w1 - w0)
      // Categorical bands: spread trials inside the band so that density is visible.
      const y = cat ? p + ((hash(t.number) - 0.5) * 0.62) / def.choices.length : p
      const q = top.get(t.number)
      out.push({ t, y, s: q !== undefined ? step(q) : t.state === "Running" || t.state === "Waiting" ? -2 : -1 })
    }
    return out
  }, [study, def, i, top, cat, w0, w1])

  useEffect(() => {
    const ctx = context(cv.current, w, h)
    if (!ctx) return
    const c = canvasColors(mode)
    drawGrid(ctx, h, x, last, w, c.line)
    if (cat && def.choices.length <= 12) {
      ctx.strokeStyle = c.line
      ctx.beginPath()
      for (let k = 1; k < def.choices.length; k++) {
        const y = Math.round(h - PAD - (k / def.choices.length) * (h - 2 * PAD)) + 0.5
        ctx.moveTo(0, y)
        ctx.lineTo(w, y)
      }
      ctx.stroke()
    }
    drawPoints(ctx, pts, x, h, c, match, open)
  }, [pts, w, h, x, last, match, mode, open, cat, def])

  useEffect(() => {
    const ctx = context(pv.current, 132, h)
    if (!ctx) return
    const c = canvasColors(mode)
    const { all, top: best } = profile(def, i, ranked, Math.max(12, Math.min(40, Math.round(h / 4))), [w0, w1])
    const m = Math.max(...all, ...best, 1e-9)
    const bh = (h - 2 * PAD) / all.length
    const gap = bh > 6 ? 2 : 1
    const bar = (k: number, v: number, color: string, inset: number) => {
      if (!v) return
      ctx.fillStyle = color
      ctx.fillRect(0, h - PAD - (k + 1) * bh + gap / 2 + inset, Math.max(1, (v / m) * 112), Math.max(1, bh - gap - 2 * inset))
    }
    all.forEach((v, k) => bar(k, v, c.lineStrong, 0))
    ctx.globalAlpha = 0.9
    best.forEach((v, k) => bar(k, v, c.ramp[4], bh > 8 ? 2 : 0.5))
    ctx.globalAlpha = 1
    // Bracket: the range proposed for the next run.
    if (space && space.action === "narrow" && def.type !== "categorical") {
      const y = (v: number) => h - PAD - Math.min(1, Math.max(0, ((lanePos(def, v) ?? 0) - w0) / (w1 - w0))) * (h - 2 * PAD)
      ctx.strokeStyle = c.pen
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(120, y(space.high))
      ctx.lineTo(126, y(space.high))
      ctx.lineTo(126, y(space.low))
      ctx.lineTo(120, y(space.low))
      ctx.stroke()
    }
  }, [def, i, ranked, h, mode, space, w0, w1])

  const field = `param:${def.name}`
  const onDrag = (a: number, b: number) => {
    if (def.type === "categorical") {
      const c = def.choices[Math.min(def.choices.length - 1, Math.floor(((a + b) / 2) * def.choices.length))]
      setBrush(field, { field, op: "=", value: String(c) })
    } else setBrush(field, { field, op: "range", value: [valueAt(def, fromLane(a)), valueAt(def, fromLane(b))] })
  }
  const { drag, props } = useLanePointer(pts, x, h, onDrag)
  const f: Filter | undefined = brush.find((b) => b.field === field)
  let band: [number, number] | null = null
  if (f?.op === "range" && !cat) band = (f.value as [number, number]).map((v) => inLane(lanePos(def, v) ?? 0)) as [number, number]
  else if (f && cat) {
    const k = def.choices.findIndex((c) => String(c) === String(f.value))
    if (k >= 0) band = [k / def.choices.length, (k + 1) / def.choices.length]
  }

  const shown = hover ?? selected
  const st = shown !== null ? study.trials.find((t) => t.number === shown) : undefined
  const ref = st ?? ranked[0]
  const val = ref?.params[i]
  const labelChoices = cat && (h - 2 * PAD) / def.choices.length >= 11
  const yOf = (u: number) => h - PAD - u * (h - 2 * PAD)

  return (
    <div id={`lane-${def.name}`} className={cx("group flex border-b border-line", lit ? "bg-accent-soft" : "bg-surface")} style={{ height: h }}>
      <div className="w-(--gut) shrink-0 pl-1.5 pr-2 relative flex">
        <button type="button" onClick={onToggle} aria-expanded={open} title={open ? "Make this lane smaller" : "Make this lane taller"} className="self-start mt-1.5 size-4 shrink-0 grid place-items-center text-faint group-hover:text-fg">
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>
        <div className="min-w-0 flex-1 pt-1 pl-0.5">
          <button type="button" onClick={onToggle} title={def.name} className="block max-w-[calc(100%-58px)] truncate text-left cond font-semibold text-[14px] leading-[1.25]">
            {def.name}
          </button>
          <div className={cx("cond num text-[13px] truncate max-w-[calc(100%-58px)] leading-[1.25]", st ? "text-fg" : "text-muted")} title={st ? `Trial ${st.number}` : ranked[0] ? `Best trial, ${ranked[0].number}` : undefined}>
            {ref ? (cat ? String(val ?? "not set") : fmtParam(val)) : "no result yet"}
          </div>
          {imp !== null && (
            <div className="mt-[3px] h-[3px] w-[calc(100%-62px)] bg-surface-3" title={`Importance ${(imp * 100).toFixed(1)}%`}>
              <div className="h-full bg-fg/70" style={{ width: `${(imp / maxImp) * 100}%` }} />
            </div>
          )}
          {open && (
            <div className="mt-2 space-y-1 cond text-[12.5px] text-muted leading-snug max-w-[calc(100%-50px)]">
              {imp !== null && <div>{(imp * 100).toFixed(1)}% of the variation</div>}
              {space?.why && <div>{space.why}</div>}
              {zoomed && def.type !== "categorical" && (
                <div>
                  Zoomed; the full range is {fmtNum(def.low, 3)} to {fmtNum(def.high, 3)}
                </div>
              )}
              {onEdit && (
                <button type="button" className="inline-flex items-center gap-1 text-accent font-semibold" onClick={onEdit}>
                  <Pencil className="size-3" /> Edit choices
                </button>
              )}
            </div>
          )}
        </div>
        {def.type === "categorical" ? (
          labelChoices ? (
            def.choices.map((c, k) => (
              <button
                type="button"
                key={String(c)}
                onClick={() => setBrush(field, f && String(f.value) === String(c) ? null : { field, op: "=", value: String(c) })}
                title={`Show only ${def.name} = ${String(c)}`}
                className={cx("absolute right-2 -translate-y-1/2 max-w-[56px] truncate cond text-[11.5px] leading-none hover:text-fg hover:underline", f && String(f.value) === String(c) ? "text-accent font-semibold" : "text-faint")}
                style={{ top: yOf((k + 0.5) / def.choices.length) }}
              >
                {String(c)}
              </button>
            ))
          ) : (
            <span className="absolute right-2 top-1.5 cond text-[11.5px] text-faint">{def.choices.length} choices</span>
          )
        ) : (
          <>
            <span className="absolute right-2 top-[3px] num text-[11.5px] leading-none text-faint">{fmtNum(zoomed ? valueAt(def, w1) : def.high, 3)}</span>
            {open && [0.25, 0.5, 0.75].map((u) => (
              <span key={u} className="absolute right-2 -translate-y-1/2 num text-[11.5px] leading-none text-faint" style={{ top: yOf(u) }}>
                {fmtNum(valueAt(def, fromLane(u)), 3)}
              </span>
            ))}
            <span className="absolute right-2 bottom-[3px] num text-[11.5px] leading-none text-faint">{fmtNum(zoomed ? valueAt(def, w0) : def.low, 3)}</span>
          </>
        )}
      </div>
      <div className="flex-1 min-w-0 relative touch-pan-y cursor-crosshair" {...props}>
        <canvas ref={cv} className="absolute inset-0 size-full" />
        {at < last && <span className="absolute inset-y-0 right-0 bg-bg/80" style={{ left: x.of(at) + 1 }} />}
        {band && !drag && <Band range={band} h={h} />}
        {drag && <Band range={[Math.min(...drag), Math.max(...drag)]} h={h} strong />}
        <Marks pts={pts} x={x} h={h} selected={selected} pins={pins} />
      </div>
      <canvas ref={pv} className="w-[132px] shrink-0 border-l border-line max-lg:hidden" style={{ height: h }} aria-hidden="true" />
    </div>
  )
})

// ---------------------------------------------------------------- ruler

function Ruler({ x, w, play }: { x: X; w: number; play: Playback }) {
  const drag = useRef(false)
  const seek = (e: RPointerEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    play.seek(x.inv(e.clientX - r.left))
  }
  const live = play.at >= play.last
  return (
    <div className="flex h-8 border-b border-line-strong bg-surface-2">
      <div className="w-(--gut) shrink-0 pl-2 pr-2 flex items-center gap-1.5">
        <button type="button" className="btn quiet !h-6 !px-1.5" onClick={play.toggle} title="Play the study back from the start">
          {play.playing ? <Pause className="size-3.5 fill-current" /> : <Play className="size-3.5 fill-current" />}
          {play.playing ? "Pause" : live ? "Replay" : "Play"}
        </button>
        {!live && (
          <button type="button" className="btn quiet !h-6 !px-1.5 !text-pen" onClick={() => play.seek(play.last)}>
            Show all
          </button>
        )}
      </div>
      <div
        className="flex-1 min-w-0 relative cursor-ew-resize touch-none select-none"
        role="slider"
        tabIndex={0}
        aria-label="Show the study as of trial"
        aria-valuemin={0}
        aria-valuemax={play.last}
        aria-valuenow={play.at}
        onKeyDown={(e) => {
          const d = { ArrowLeft: -1, ArrowRight: 1, PageDown: -Math.ceil(play.last / 20), PageUp: Math.ceil(play.last / 20) }[e.key]
          if (d) {
            e.preventDefault()
            e.stopPropagation()
            play.seek(play.at + d)
          }
        }}
        onPointerDown={(e) => {
          drag.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          seek(e)
        }}
        onPointerMove={(e) => drag.current && seek(e)}
        onPointerUp={() => (drag.current = false)}
        onPointerCancel={() => (drag.current = false)}
      >
        {trialTicks(play.last, w).map((t) => {
          const px = x.of(t)
          return px < w - 26 && Math.abs(px - x.of(play.at)) > 34 ? (
            <span key={t} className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 num text-[12px] text-muted" style={{ left: Math.max(12, px) }}>
              {t.toLocaleString()}
            </span>
          ) : null
        })}
        <span className="absolute bottom-0 h-[3px] left-0 bg-pen/50" style={{ width: x.of(play.at) }} />
        <span className="absolute inset-y-0 flex items-center" style={{ left: x.of(play.at), transform: `translateX(${-Math.min(100, Math.max(0, (x.of(play.at) / w) * 100))}%)` }}>
          <span className="num text-[12px] font-semibold px-1.5 h-[22px] rounded-[3px] bg-pen text-surface flex items-center">{play.at.toLocaleString()}</span>
        </span>
      </div>
      <div className="w-[132px] shrink-0 border-l border-line px-2 flex items-center cond text-[12px] text-muted leading-none max-lg:hidden">Where the best 10% land</div>
    </div>
  )
}

function Legend({ study, suggested }: { study: Study; suggested: boolean }) {
  const n = study.stateCounts
  const { ramp } = usePalette()
  const item = (mark: ReactNode, label: string) => (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {mark}
      {label}
    </span>
  )
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 cond text-[12.5px] text-muted">
      <span className="inline-flex items-center gap-1.5">
        worst
        <span className="inline-flex gap-[2px]">
          {ramp.map((c) => (
            <span key={c} className="size-2.5 rounded-full" style={{ background: c }} />
          ))}
        </span>
        top 2%
      </span>
      {study.directions.length === 1 && item(<span className="w-4 h-0.5 bg-pen" />, "best so far")}
      {!!n.Pruned && item(<span className="size-1 bg-line-strong" />, "pruned")}
      {!!n.Fail && item(<span className="size-1.5 bg-bad" />, "failed")}
      {!!n.Running && item(<span className="size-2.5 rounded-full border-[1.5px] border-run" />, "running")}
      {!!n.Waiting && item(<span className="size-2.5 rounded-full border-[1.5px] border-faint" />, "queued")}
      {suggested && item(<span className="w-1.5 h-3 border-2 border-l-0 border-pen" />, "suggested range")}
    </div>
  )
}

// ---------------------------------------------------------------- page

export function Record({ whole, play, selected: opened, param, pins: pinned, lit }: { whole: Study; play: Playback; selected: number | null; param: string | null; pins: number[]; lit: string | null }) {
  const { study, objective, setObjective, matchingSet, isFiltered } = useStudy()
  const slow = useDeferredValue(study)
  const pins = useMemo(() => pinned.filter((n) => n <= play.at), [pinned, play.at])
  const selected = opened !== null && opened <= play.at ? opened : null
  const [ref, size] = useSize<HTMLDivElement>()
  const [tall, setTall] = useViewState<string[]>(`s${study.id}.record.tall`, [])
  const [full, setFull] = useViewState(`s${study.id}.record.full`, false)
  const [showConst, setShowConst] = useState(false)
  const [editing, setEditing] = useState<Extract<ParamDef, { type: "categorical" }> | null>(null)
  const narrow = size.w > 0 && size.w < 900
  const gut = narrow ? 158 : 214
  const w = Math.max(0, size.w - gut - (size.w > 0 && window.innerWidth >= 1024 ? 132 : 0))
  const x = useX(play.last, w)
  const match = isFiltered ? matchingSet : null

  const constant = useMemo(() => constantParams(slow), [slow])
  const space = useMemo(() => new Map(proposeSpace(slow, objective).map((r) => [r.def.name, r])), [slow, objective])
  const params = useMemo(() => orderedParams(study, objective), [study, objective])
  const shown = params.filter((p) => showConst || !constant.has(p.def.name))
  const maxImp = Math.max(0.0001, ...params.map((p) => p.imp ?? 0))
  const nObj = study.directions.length
  // With few parameters the tracks grow to use the page: the objective first, then the lanes.
  const baseH = nObj === 1 ? (narrow ? 170 : 212) : nObj === 2 ? 128 : 96
  const room = Math.max(0, size.h - 92 - nObj * baseH - shown.reduce((a, p) => a + (tall.includes(p.def.name) ? 190 : 60), 0))
  const objH = baseH + Math.floor(Math.min(baseH * 0.9, (room * 0.6) / nObj))
  const laneH = 60 + Math.floor(Math.min(50, (room - nObj * (objH - baseH)) / Math.max(1, shown.length)))
  // Clipping the worst 5% only makes sense once there are enough results.
  const few = quality(whole, objective).ranked.length < MIN_DONE

  const focus = param ?? lit
  useEffect(() => {
    if (focus) document.getElementById(`lane-${focus}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" })
  }, [focus])
  useEffect(() => {
    if (param) setTall((t) => (t.includes(param) ? t : [...t, param]))
  }, [param, setTall])

  const shared: Shared = { whole, x, w, last: play.last, at: play.at, match, selected, pins }
  const canEdit = study.live && trialEditingAvailable() && play.at >= play.last

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="px-4 py-2 flex flex-wrap items-start gap-x-4 gap-y-2 border-b border-line">
        <div className="flex-1 min-w-64">
          <QueryBar />
        </div>
        {!few && (
          <button type="button" className="btn !h-9" aria-pressed={full} onClick={() => setFull(!full)} title="The worst 5% of results are squeezed against the edge by default">
            {full ? "Focus on good results" : "Show full scale"}
          </button>
        )}
      </div>
      <div ref={ref} className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden" style={{ "--gut": `${gut}px` } as React.CSSProperties}>
        {size.w > 0 && (
          <>
            <div className="sticky top-0 z-10">
              <Ruler x={x} w={w} play={play} />
              {study.directions.map((_, k) => (
                <ObjectiveTrack key={study.objectiveNames[k]} {...shared} study={study} obj={k} h={objH} full={full || few} active={k === objective} onPick={nObj > 1 ? () => setObjective(k) : undefined} />
              ))}
            </div>
            {shown.map(({ def, i, imp }) => {
              const open = tall.includes(def.name)
              return (
                <Lane
                  key={def.name}
                  {...shared}
                  study={study}
                  obj={objective}
                  def={def}
                  i={i}
                  imp={imp}
                  maxImp={maxImp}
                  h={open ? 190 : laneH}
                  open={open}
                  lit={lit === def.name}
                  space={space.get(def.name)}
                  onToggle={() => setTall(open ? tall.filter((n) => n !== def.name) : [...tall, def.name])}
                  onEdit={canEdit && def.type === "categorical" ? () => setEditing(def) : undefined}
                />
              )
            })}
            <div className="px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-2">
              <Legend study={whole} suggested={[...space.values()].some((r) => r.action === "narrow")} />
              {constant.size > 0 && (
                <button type="button" className="btn quiet !h-7" onClick={() => setShowConst(!showConst)}>
                  {showConst ? "Hide" : "Show"} {constant.size} {constant.size === 1 ? "parameter that never varies" : "parameters that never vary"}
                </button>
              )}
            </div>
          </>
        )}
      </div>
      {editing && <MigrateChoices def={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
