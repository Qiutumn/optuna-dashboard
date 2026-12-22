import { type PointerEvent as RPointer, useEffect, useMemo, useRef, useState } from "react"
import { useStudy } from "../app/studyContext"
import { cx, fmtDuration, fmtNum, fmtParam } from "../lib/format"
import type { Filter } from "../lib/query"
import { objectiveValue } from "../lib/stats"
import type { Trial } from "../types"
import { calm, context, FONT, type Paint, type Pins, setHover, useFonts, useHover, usePaint, useSize } from "./draw"
import { fieldsOf, qualityOf } from "./fields"
import { type Axis, buildScene, colourOf, drawLines, type Scene, tracePoly, type View } from "./scene"

const DUR = 620
const DELAY = 240
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

/** A round dot with a thin ring in the page colour, drawn once per colour. */
function sprite(color: string, ring: string, r: number): HTMLCanvasElement {
  const dpr = 2
  const cv = document.createElement("canvas")
  const s = Math.ceil((r + 1.5) * 2 * dpr)
  cv.width = cv.height = s
  const ctx = cv.getContext("2d") as CanvasRenderingContext2D
  ctx.fillStyle = ring
  ctx.beginPath()
  ctx.arc(s / 2, s / 2, (r + 0.8) * dpr, 0, 7)
  ctx.fill()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(s / 2, s / 2, r * dpr, 0, 7)
  ctx.fill()
  return cv
}

interface Dots {
  x: Float32Array
  y: Float32Array
  a: Float32Array
}
const grow = (d: Dots, n: number): Dots => {
  if (d.x.length === n) return d
  const more = (a: Float32Array) => {
    const b = new Float32Array(n)
    b.set(a.subarray(0, n))
    return b
  }
  return { x: more(d.x), y: more(d.y), a: more(d.a) }
}

export function Stage({ view, selected, pins, onPick }: { view: View; selected: number | null; pins: Pins; onPick: (n: number | null, add: boolean) => void }) {
  const { study, objective, matchingSet, isFiltered, setBrush } = useStudy()
  const paint = usePaint()
  const fonts = useFonts()
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const base = useRef<HTMLCanvasElement>(null)
  const over = useRef<HTMLCanvasElement>(null)
  const hover = useHover()
  const at = useRef<Dots>({ x: new Float32Array(0), y: new Float32Array(0), a: new Float32Array(0) })
  const lastKey = useRef("")
  const lastSize = useRef("")
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const down = useRef<{ x: number; y: number } | null>(null)

  const ready = w > 50 && h > 50
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const scene = useMemo(() => (ready ? buildScene(study, view, objective, w, h, paint) : null), [study, view, objective, w, h, paint.mode, ready])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const colour = useMemo(() => colourOf(study, view.color, objective, paint), [study, view.color, objective, paint.mode])
  const match = isFiltered ? matchingSet : null
  const lines = useMemo(() => (scene ? drawLines(scene, colour.idx, colour.table, match, study, w, h) : null), [scene, colour, match, study, w, h])
  const index = useMemo(() => new Map(study.trials.map((t, i) => [t.number, i])), [study])
  const best = useMemo(() => new Set(study.bestTrials.map((t) => index.get(t.number) as number)), [study, index])
  // Better trials are drawn later, so they are never buried.
  const order = useMemo(() => {
    const q = qualityOf(study, objective)
    return study.trials.map((_, i) => i).sort((a, b) => (Number.isNaN(q[b]) ? 2 : q[b]) - (Number.isNaN(q[a]) ? 2 : q[a]))
  }, [study, objective])
  const radius = useMemo(() => {
    const shown = scene ? scene.place.reduce((a, p) => a + (p === 1 ? 1 : 0), 0) : 1
    return Math.min(6.5, Math.max(2.7, 2.2 + 30 / Math.sqrt(Math.max(1, shown))))
  }, [scene])

  useEffect(() => {
    if (!scene || !ready) return
    const n = study.trials.length
    const old = at.current.x.length
    at.current = grow(at.current, n)
    const d = at.current
    const key = JSON.stringify([view, objective, study.id])
    const size = `${w}x${h}`
    const moved = key !== lastKey.current || n !== old
    const resized = lastSize.current !== "" && size !== lastSize.current && key === lastKey.current
    lastKey.current = key
    lastSize.current = size
    // New dots rise from the bottom of the chart.
    for (let i = old; i < n; i++) {
      d.x[i] = scene.tx[i]
      d.y[i] = scene.rect.b
    }
    const r = radius
    const sprites = colour.table.map((c) => sprite(c, paint.bg, r))
    const from = { x: d.x.slice(), y: d.y.slice(), a: d.a.slice() }
    const paintAll = (t: number) => {
      const ctx = context(base.current, w, h)
      if (!ctx) return
      const late = Math.min(1, Math.max(0, (t - 0.55) / 0.45))
      if (view.kind !== "parallel") drawAxes(ctx, scene, paint, w, h, study.directions, view.kind)
      if (scene.heat) {
        ctx.globalAlpha = late
        ctx.imageSmoothingEnabled = true
        ctx.drawImage(scene.heat, 0, 0, w, h)
      }
      if (lines) {
        ctx.globalAlpha = late
        ctx.drawImage(lines, 0, 0, w, h)
      }
      ctx.globalAlpha = 1
      // Here the axis labels sit between the lines, so they go on top of them.
      if (view.kind === "parallel") drawAxes(ctx, scene, paint, w, h, study.directions, view.kind)
      const p = scene.path
      if (p && p.pts.length > 1 && p.kind === "best") drawPath(ctx, scene, paint, late, w)
      const S = sprites[0].width / 2
      for (const pass of match ? [0, 1] : [1])
        for (const i of order) {
          const a = d.a[i]
          if (a < 0.01) continue
          const on = !match || match.has(study.trials[i].number)
          if (on !== (pass === 1)) continue
          const rail = scene.place[i] === 2
          ctx.globalAlpha = a * (on ? (colour.idx[i] === 0 && !rail ? 0.55 : 1) : rail ? 0.2 : 0.13)
          if (rail) {
            ctx.fillStyle = paint.states[study.trials[i].state]
            ctx.fillRect(d.x[i] - 1, d.y[i] - 5, n > 900 ? 1.4 : 2.4, 10)
          } else ctx.drawImage(sprites[colour.idx[i]], d.x[i] - S / 2, d.y[i] - S / 2, S, S)
        }
      ctx.globalAlpha = 1
      if (p && p.pts.length > 1 && p.kind !== "best") drawPath(ctx, scene, paint, late, w)
      // The best trial (or the front) wears the accent in every view.
      const many = best.size > 1
      for (const i of best) {
        if (i === undefined || scene.place[i] !== 1 || (match && !match.has(study.trials[i].number))) continue
        ctx.globalAlpha = d.a[i]
        ctx.fillStyle = paint.hot
        ctx.strokeStyle = paint.bg
        ctx.lineWidth = many ? 1.4 : 2
        ctx.beginPath()
        ctx.arc(d.x[i], d.y[i], many ? r + 0.8 : r + 2.6, 0, 7)
        ctx.fill()
        ctx.stroke()
        if (!many && late > 0.05) {
          ctx.globalAlpha = late
          const v = fmtNum(objectiveValue(study.trials[i], 0), 5)
          clearTag(ctx, `Best ${v}`, scene, i, r + 9, paint, w)
        }
      }
      ctx.globalAlpha = 1
    }
    const settle = () => {
      d.x.set(scene.tx)
      d.y.set(scene.ty)
      for (let i = 0; i < n; i++) d.a[i] = scene.place[i] ? 1 : 0
    }
    if (!moved || resized || calm() || document.hidden) {
      settle()
      paintAll(1)
      return
    }
    const t0 = performance.now()
    let raf = 0
    const tick = () => {
      const t = performance.now() - t0
      for (let i = 0; i < n; i++) {
        const lag = (i / n) * DELAY
        const e = ease(Math.min(1, Math.max(0, (t - lag) / DUR)))
        const show = scene.place[i] ? 1 : 0
        d.a[i] = from.a[i] + (show - from.a[i]) * e
        if (!show) continue
        if (from.a[i] < 0.01 && i < old) {
          d.x[i] = scene.tx[i]
          d.y[i] = scene.ty[i]
          continue
        }
        d.x[i] = from.x[i] + (scene.tx[i] - from.x[i]) * e
        d.y[i] = from.y[i] + (scene.ty[i] - from.y[i]) * e
      }
      const done = t >= DUR + DELAY
      if (done) settle()
      paintAll(done ? 1 : t / (DUR + DELAY))
      if (!done) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    // A hidden or throttled page may never get a frame: make sure it ends up right.
    const late = window.setTimeout(() => {
      cancelAnimationFrame(raf)
      settle()
      paintAll(1)
    }, DUR + DELAY + 400)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(late)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, colour, match, lines, order, radius, best, fonts])

  // Hover, selection, pins and the drag box live on their own layer.
  useEffect(() => {
    const ctx = context(over.current, w, h)
    if (!ctx || !scene) return
    const mark = (num: number, color: string, label: string | null, ring: number) => {
      const i = index.get(num)
      if (i === undefined || !scene.place[i]) return
      const line = scene.lines?.get(i)
      if (line) {
        ctx.strokeStyle = color
        ctx.lineWidth = 2.6
        ctx.lineJoin = "round"
        tracePoly(ctx, line)
        ctx.stroke()
      }
      const x = scene.tx[i]
      const y = scene.ty[i]
      ctx.lineWidth = 2.4
      ctx.strokeStyle = color
      ctx.beginPath()
      ctx.arc(x, y, radius + ring, 0, 7)
      ctx.stroke()
      if (label) tag(ctx, label, x, y, radius + ring + 7, paint, w)
    }
    pins.forEach((c, p) => (p !== selected || pins.size > 1) && mark(p, c, `${p}`, 3))
    if (selected !== null && !(pins.size > 1 && pins.has(selected))) {
      const i = index.get(selected)
      if (i !== undefined && scene.place[i] === 1 && view.kind === "scatter") {
        ctx.strokeStyle = paint.hot
        ctx.globalAlpha = 0.35
        ctx.lineWidth = 1
        ctx.setLineDash([4, 4])
        ctx.beginPath()
        ctx.moveTo(scene.tx[i], scene.rect.b)
        ctx.lineTo(scene.tx[i], scene.ty[i])
        ctx.lineTo(scene.rect.l, scene.ty[i])
        ctx.stroke()
        ctx.setLineDash([])
        ctx.globalAlpha = 1
      }
      mark(selected, paint.hot, study.bestTrials.length === 1 && study.bestTrials[0].number === selected ? null : `Trial ${selected}`, 4)
    }
    if (hover !== null && hover !== selected) mark(hover, paint.strong, null, 3)
    if (drag) {
      const x = Math.min(drag.x0, drag.x1)
      const y = Math.min(drag.y0, drag.y1)
      ctx.fillStyle = paint.mode === "dark" ? "rgba(143,176,255,.16)" : "rgba(36,80,191,.10)"
      ctx.strokeStyle = paint.ramp[3]
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.roundRect(x, y, Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0), 4)
      ctx.fill()
      ctx.stroke()
    }
  }, [scene, hover, selected, pins, drag, w, h, paint, index, radius, study, view.kind])

  const spot = (e: RPointer) => {
    const r = (ref.current as HTMLDivElement).getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const nearest = (x: number, y: number): number | null => {
    if (!scene) return null
    let hit = -1
    let d = 26 * 26
    for (let i = 0; i < study.trials.length; i++) {
      if (!scene.place[i] || (match && !match.has(study.trials[i].number))) continue
      const q = (scene.tx[i] - x) ** 2 + (scene.ty[i] - y) ** 2
      if (q < d) {
        d = q
        hit = i
      }
    }
    if (scene.lines && d > 60) {
      let dl = 10 * 10
      for (const [i, p] of scene.lines) {
        if (match && !match.has(study.trials[i].number)) continue
        for (let k = 0; k + 3 < p.length; k += 2) {
          if (x < p[k] - 1 || x > p[k + 2] + 1 || Number.isNaN(p[k + 1]) || Number.isNaN(p[k + 3])) continue
          const f = (x - p[k]) / (p[k + 2] - p[k] || 1)
          const q = (p[k + 1] + (p[k + 3] - p[k + 1]) * f - y) ** 2
          if (q < dl) {
            dl = q
            hit = i
          }
        }
      }
    }
    return hit < 0 ? null : study.trials[hit].number
  }

  /** Turns a dragged box into filters on the two axes. */
  const applyBox = (b: { x0: number; y0: number; x1: number; y1: number }) => {
    if (!scene) return
    const { l, t, r, b: bot } = scene.rect
    const put = (ax: Axis, u0: number, u1: number) => {
      const f = ax.field
      if (f.id.startsWith("~") || f.kind === "time") return
      const [a, c] = [Math.min(u0, u1), Math.max(u0, u1)]
      let out: Filter | null = null
      if (f.kind === "cat") {
        const n = f.choices?.length ?? 1
        const hit = (f.choices ?? []).filter((_, i) => (i + 0.5) / n >= a && (i + 0.5) / n <= c)
        const one = hit.length ? hit : [f.choices?.[ax.scale.inv((a + c) / 2)] as string]
        if (one.length === 1) out = { field: f.id, op: "=", value: one[0] }
        else return
      } else {
        const lo = a <= 0.002 ? Math.min(ax.scale.lo, ...f.v.filter((x) => !Number.isNaN(x))) : ax.scale.inv(a)
        const hi = c >= 0.998 ? Math.max(ax.scale.hi, ...f.v.filter((x) => !Number.isNaN(x))) : ax.scale.inv(c)
        out = { field: f.id, op: "range", value: [lo, hi] }
      }
      setBrush(f.id, out)
    }
    const uy = (y: number) => Math.min(1, Math.max(0, (bot - y) / (bot - t)))
    const ux = (x: number) => Math.min(1, Math.max(0, (x - l) / (r - l)))
    if (view.kind === "parallel") {
      const mid = (b.x0 + b.x1) / 2
      const ax = scene.axes.reduce((p, c) => (Math.abs(c.px - mid) < Math.abs(p.px - mid) ? c : p))
      put(ax, uy(b.y0), uy(b.y1))
    } else if (view.kind === "scatter") {
      // A flat drag means "this stretch of the axis", whatever the other one says.
      const flat = Math.abs(b.y1 - b.y0) < 14
      const thin = Math.abs(b.x1 - b.x0) < 14
      if (!thin && scene.axes[0]) put(scene.axes[0], ux(b.x0), ux(b.x1))
      if (!flat && scene.axes[1]) put(scene.axes[1], uy(b.y0), uy(b.y1))
    }
  }

  const tipTrial = hover !== null && !drag ? study.trials[index.get(hover) ?? -1] : undefined
  const ti = tipTrial ? (index.get(tipTrial.number) as number) : -1
  return (
    <div
      ref={ref}
      className={cx("relative size-full overflow-hidden touch-none select-none", hover !== null ? "cursor-pointer" : "cursor-crosshair")}
      onPointerDown={(e) => {
        if (e.button) return
        down.current = spot(e)
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const p = spot(e)
        const d = down.current
        if (d && (drag || Math.hypot(p.x - d.x, p.y - d.y) > 6)) {
          setHover(null)
          setDrag({ x0: d.x, y0: d.y, x1: p.x, y1: p.y })
        } else if (!d) setHover(nearest(p.x, p.y))
      }}
      onPointerUp={(e) => {
        const p = spot(e)
        if (drag) applyBox(drag)
        else if (down.current) onPick(nearest(p.x, p.y), e.shiftKey || e.metaKey)
        down.current = null
        setDrag(null)
      }}
      onPointerCancel={() => {
        down.current = null
        setDrag(null)
      }}
      onPointerLeave={() => !down.current && setHover(null)}
    >
      <canvas ref={base} className="absolute inset-0 size-full" role="img" aria-label={`${study.trials.length} trials of ${study.name}. The trials table below holds the same data.`} />
      <canvas ref={over} className="absolute inset-0 size-full pointer-events-none" aria-hidden="true" />
      {scene && !scene.empty && (scene.note || scene.cut > 0) && (
        <p className="absolute left-4 bottom-0.5 text-[13px] text-faint pointer-events-none max-w-[72%] truncate max-md:hidden">
          {[scene.cut > 0 && `${scene.cut.toLocaleString()} poor ${scene.cut === 1 ? "result" : "results"} squeezed to the edge`, scene.note].filter(Boolean).join(" · ")}
        </p>
      )}
      {scene?.empty && <div className="absolute inset-0 grid place-items-center text-muted text-[15px] pointer-events-none pb-16">{scene.empty}</div>}
      {tipTrial && scene && scene.place[ti] > 0 && <Tip t={tipTrial} x={scene.tx[ti]} y={scene.ty[ti]} w={w} h={h} view={view} paint={paint} />}
    </div>
  )
}

function Tip({ t, x, y, w, h, view, paint }: { t: Trial; x: number; y: number; w: number; h: number; view: View; paint: Paint }) {
  const { study, objective } = useStudy()
  const { by, list } = fieldsOf(study)
  const i = study.trials.indexOf(t)
  const q = qualityOf(study, objective)[i]
  const ids = new Set<string>()
  if (view.kind === "scatter") for (const id of [view.x, view.y, view.color]) if (id.startsWith("param:") || id.startsWith("attr:")) ids.add(id)
  for (const f of list) if (ids.size < 5 && f.group === "Parameter") ids.add(f.id)
  const rows = [...ids].map((id) => by.get(id)).filter((f) => f !== undefined && !Number.isNaN(f.v[i]))
  const right = x > w - 270
  const top = Math.min(Math.max(8, y - 40), Math.max(8, h - 210))
  const say: Record<string, string> = { Complete: "", Pruned: "Pruned", Fail: "Failed", Running: "Running", Waiting: "Queued" }
  return (
    <div className="absolute z-20 w-[240px] rounded-xl bg-surface shadow-[0_10px_34px_-8px_rgba(11,31,75,.4)] ring-1 ring-line p-3 pointer-events-none" style={{ top, ...(right ? { right: w - x + 16 } : { left: x + 16 }) }}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-bold">Trial {t.number}</span>
        <span className="text-faint text-[13px]">{Number.isNaN(q) ? say[t.state] : `top ${Math.max(0.1, q * 100) < 1 ? "1" : Math.ceil(q * 100)}%`}</span>
      </div>
      {t.state === "Complete" &&
        study.objectiveNames.map((n, k) => (
          <div key={n} className="flex justify-between gap-3 mt-1 text-[14px]">
            <span className="text-muted truncate">{n}</span>
            <span className="num font-bold" style={{ color: study.bestTrials.includes(t) ? paint.hot : undefined }}>
              {fmtNum(t.values?.[k], 5)}
            </span>
          </div>
        ))}
      <div className="mt-2 pt-2 border-t border-line grid gap-0.5 text-[13px]">
        {rows.map((f) => f && (
          <div key={f.id} className="flex justify-between gap-3">
            <span className="text-muted truncate">{f.label}</span>
            <span className="num shrink-0 max-w-[120px] truncate">{f.kind === "cat" ? f.choices?.[f.v[i]] : fmtParam(f.v[i])}</span>
          </div>
        ))}
        {t.end !== null && t.start > 0 && (
          <div className="flex justify-between gap-3">
            <span className="text-muted">duration</span>
            <span className="num">{fmtDuration(t.end - t.start)}</span>
          </div>
        )}
      </div>
    </div>
  )
}

/** Labels the best trial on whichever side hides the fewest other trials. */
function clearTag(ctx: CanvasRenderingContext2D, text: string, s: Scene, i: number, gap: number, paint: Paint, w: number) {
  ctx.font = `700 13px ${FONT}`
  const tw = ctx.measureText(text).width
  const [x, y] = [s.tx[i], s.ty[i]]
  const spots = [
    [x + gap, y],
    [x - gap - tw, y],
    [x - tw / 2, y - gap - 6],
    [x - tw / 2, y + gap + 6],
    [x + gap, y - gap - 4],
    [x - gap - tw, y - gap - 4],
  ].map(([l, cy]) => {
    if (l < 2 || l + tw > w - 2 || cy < 9 || cy > s.rect.b + 4) return { l, cy, hits: 1e9 }
    let hits = 0
    for (let k = 0; k < s.tx.length; k++) if (k !== i && s.place[k] && s.tx[k] > l - 5 && s.tx[k] < l + tw + 5 && Math.abs(s.ty[k] - cy) < 11) hits++
    return { l, cy, hits }
  })
  const at = spots.reduce((a, b) => (b.hits < a.hits ? b : a))
  ctx.textBaseline = "middle"
  ctx.textAlign = "left"
  ctx.lineWidth = 5
  ctx.lineJoin = "round"
  ctx.strokeStyle = paint.bg
  ctx.strokeText(text, at.l, at.cy)
  ctx.fillStyle = paint.strong
  ctx.fillText(text, at.l, at.cy)
}

function tag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, gap: number, paint: Paint, w: number) {
  ctx.font = `700 13px ${FONT}`
  ctx.textBaseline = "middle"
  const tw = ctx.measureText(text).width
  const flip = x + gap + tw + 10 > w
  const tx = flip ? x - gap - tw : x + gap
  const ty = y < 16 ? y + 14 : y
  ctx.lineWidth = 5
  ctx.lineJoin = "round"
  ctx.strokeStyle = paint.bg
  ctx.textAlign = "left"
  ctx.strokeText(text, tx, ty)
  ctx.fillStyle = paint.strong
  ctx.fillText(text, tx, ty)
}

function drawPath(ctx: CanvasRenderingContext2D, s: Scene, paint: Paint, f: number, w: number) {
  const p = s.path
  if (!p) return
  ctx.save()
  // The line draws itself from left to right once the dots have landed.
  ctx.beginPath()
  ctx.rect(0, 0, s.rect.l + (w - s.rect.l) * f, 1e5)
  ctx.clip()
  ctx.lineJoin = "round"
  ctx.lineCap = "round"
  const trace = () => {
    ctx.beginPath()
    p.pts.forEach(([x, y], k) => (k === 0 || (p.breaks && k % 2 === 0) ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
    ctx.stroke()
  }
  if (p.kind === "median") {
    ctx.strokeStyle = paint.bg
    ctx.globalAlpha = 0.85
    ctx.lineWidth = 6
    trace()
  }
  ctx.globalAlpha = 1
  ctx.strokeStyle = p.kind === "median" ? paint.trend : paint.hot
  ctx.lineWidth = p.kind === "median" ? 2.5 : 2
  trace()
  ctx.restore()
}

function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text
  let s = text
  while (s.length > 2 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1)
  return `${s}…`
}

function drawAxes(ctx: CanvasRenderingContext2D, s: Scene, paint: Paint, w: number, h: number, dirs: string[], kind: View["kind"]) {
  const { l, t, r, b } = s.rect
  ctx.font = `500 12px ${FONT}`
  ctx.lineWidth = 1
  if (kind === "parallel") {
    const gap = s.axes.length > 1 ? s.axes[1].px - s.axes[0].px : w
    s.axes.forEach((ax, k) => {
      const last = k === s.axes.length - 1
      ctx.strokeStyle = paint.axis
      ctx.beginPath()
      ctx.moveTo(ax.px, t - 6)
      ctx.lineTo(ax.px, b + 6)
      ctx.stroke()
      ctx.fillStyle = paint.strong
      ctx.font = `700 13px ${FONT}`
      ctx.textBaseline = "alphabetic"
      ctx.textAlign = k === 0 ? "left" : last ? "right" : "center"
      const ex = k === 0 ? l - 44 : last ? w - 12 : ax.px
      ctx.fillText(fit(ctx, ax.field.label, gap - 12), ex, t - 28)
      if (last) {
        ctx.font = `500 12px ${FONT}`
        ctx.fillStyle = paint.text
        ctx.fillText(dirs[Number(ax.field.id.slice(4))] === "minimize" ? "lower is better" : "higher is better", ex, t - 12)
      }
      ctx.font = `500 12px ${FONT}`
      ctx.textBaseline = "middle"
      ctx.textAlign = last ? "left" : "right"
      for (const q of ax.scale.ticks) {
        const y = b - q.u * (b - t)
        const label = fit(ctx, q.label, last ? 62 : Math.min(gap * 0.55, k === 0 ? 48 : 90))
        const x = last ? ax.px + 9 : ax.px - 7
        ctx.lineWidth = 4
        ctx.strokeStyle = paint.bg
        ctx.strokeText(label, x, y)
        ctx.fillStyle = paint.text
        ctx.fillText(label, x, y)
        ctx.lineWidth = 1
      }
    })
    return
  }
  const [ax, ay] = s.axes
  if (ay) {
    ctx.textBaseline = "middle"
    ctx.textAlign = "right"
    for (const q of ay.scale.ticks) {
      const y = Math.round(b - q.u * (b - t)) + 0.5
      ctx.strokeStyle = paint.grid
      ctx.beginPath()
      ctx.moveTo(l, y)
      ctx.lineTo(r, y)
      ctx.stroke()
      ctx.fillStyle = paint.text
      ctx.fillText(fit(ctx, q.label, l - 12), l - 9, y)
    }
  }
  if (ax) {
    const bottom = s.rail ? b + 20 : b
    ctx.strokeStyle = paint.axis
    ctx.beginPath()
    ctx.moveTo(l, bottom + 0.5)
    ctx.lineTo(r, bottom + 0.5)
    ctx.stroke()
    ctx.textBaseline = "top"
    ctx.textAlign = "center"
    ctx.fillStyle = paint.text
    const per = ax.field.kind === "cat" ? (r - l) / Math.max(1, ax.scale.ticks.length) - 8 : 90
    for (const q of ax.scale.ticks) {
      const x = l + q.u * (r - l)
      if (ax.field.kind !== "cat") {
        ctx.strokeStyle = paint.grid
        ctx.beginPath()
        ctx.moveTo(Math.round(x) + 0.5, t)
        ctx.lineTo(Math.round(x) + 0.5, b)
        ctx.stroke()
      }
      ctx.fillText(fit(ctx, q.label, per), x, bottom + 8)
    }
    ctx.textAlign = "right"
    ctx.textBaseline = "alphabetic"
    ctx.fillStyle = paint.strong
    ctx.font = `600 12px ${FONT}`
    ctx.fillText(ax.field.label.startsWith("~") ? ax.field.label.slice(1) : ax.field.label, r, h - 6)
  }
}
