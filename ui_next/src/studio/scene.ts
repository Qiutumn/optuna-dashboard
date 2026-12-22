import { bestSoFar, objectiveValue, paretoFront, quantiles, sign } from "../lib/stats"
import type { Study, Trial } from "../types"
import { context, hash, type Paint } from "./draw"
import { type Field, fieldsOf, makeScale, qualityOf, type Scale, stepOf, tickLabel } from "./fields"

/** What the big chart shows. The same trials are only placed differently in each view. */
export interface View {
  kind: "scatter" | "parallel" | "curves"
  x: string
  y: string
  color: string
  logX?: boolean
  logY?: boolean
  /** show the long bad tail instead of squeezing it to the edge */
  full?: boolean
}

export interface Axis {
  field: Field
  scale: Scale
  /** parallel axes: horizontal position */
  px: number
}
export interface Rect {
  l: number
  t: number
  r: number
  b: number
}
export interface Scene {
  /** target position per trial index; place 0 = hidden, 1 = dot, 2 = tick on the bottom rail */
  tx: Float32Array
  ty: Float32Array
  place: Uint8Array
  rect: Rect
  rail: boolean
  axes: Axis[]
  /** polylines per trial index (parallel axes, curves), flat x,y pairs; NaN breaks the line */
  lines: Map<number, Float32Array> | null
  /** best-so-far steps, Pareto front or running median, in pixels */
  path: { kind: "best" | "front" | "median"; pts: [number, number][]; breaks?: boolean } | null
  heat: HTMLCanvasElement | null
  cut: number
  note: string
  empty: string | null
}

const L = 64
const T = 12
const R = 22
const B = 46

export function buildScene(study: Study, view: View, obj: number, w: number, h: number, paint: Paint): Scene {
  const n = study.trials.length
  const s: Scene = { tx: new Float32Array(n), ty: new Float32Array(n), place: new Uint8Array(n), rect: { l: L, t: T, r: w - R, b: h - B }, rail: false, axes: [], lines: null, path: null, heat: null, cut: 0, note: "", empty: null }
  if (view.kind === "parallel") parallel(s, study, view, obj, w, h)
  else if (view.kind === "curves") curves(s, study, view, obj)
  else scatter(s, study, view, obj, w, h, paint)
  return s
}

const trimOf = (study: Study, f: Field, view: View) => (f.group === "Objective" && !view.full ? study.directions[Number(f.id.slice(4))] : null)

/** Integers and choices pile up on a line: spread them a little so that counts are visible. */
function spread(f: Field, scale: Scale, i: number): number {
  if (f.kind === "cat") return ((hash(i) - 0.5) * 0.62) / Math.max(1, f.choices?.length ?? 1)
  if (f.int && f.group === "Parameter" && !scale.log && scale.hi - scale.lo <= 24) return ((hash(i + 0.5) - 0.5) * 0.4) / Math.max(1, scale.hi - scale.lo + 1)
  return 0
}

function scatter(s: Scene, study: Study, view: View, obj: number, w: number, h: number, paint: Paint) {
  const { by } = fieldsOf(study)
  const fx = by.get(view.x)
  const fy = by.get(view.y)
  if (!fx || !fy) {
    s.empty = !study.trials.length ? "This study has no trials yet." : !fy || fy.group === "Objective" ? "No trial has a result yet. Dots appear as trials complete." : "None of the trials have a value for this axis."
    if (!fx) return
  }
  const other = study.trials.some((t, i) => t.state !== "Complete" && !Number.isNaN(fx.v[i]) && (!fy || Number.isNaN(fy.v[i])))
  s.rail = other && (!fy || fy.group === "Objective")
  if (s.rail) s.rect.b -= 20
  const { l, t, r, b } = s.rect
  const sx = makeScale(fx, (r - l) / 95, { log: view.logX, trim: trimOf(study, fx, view) })
  s.axes.push({ field: fx, scale: sx, px: 0 })
  const sy = fy ? makeScale(fy, (b - t) / 58, { log: view.logY, trim: trimOf(study, fy, view) }) : null
  if (fy && sy) s.axes.push({ field: fy, scale: sy, px: 0 })
  s.cut = sx.cut + (sy?.cut ?? 0)
  for (let i = 0; i < study.trials.length; i++) {
    const vx = fx.v[i]
    if (Number.isNaN(vx)) continue
    const vy = fy ? fy.v[i] : Number.NaN
    s.tx[i] = l + (sx.u(vx) + spread(fx, sx, i)) * (r - l)
    if (!sy || Number.isNaN(vy)) {
      if (!s.rail || study.trials[i].state === "Complete") continue
      s.ty[i] = b + 12
      s.place[i] = 2
    } else {
      s.ty[i] = b - (sy.u(vy) + (fy ? spread(fy, sy, i + 0.3) : 0)) * (b - t)
      s.place[i] = 1
    }
  }
  if (!fy || !sy) return
  const X = (v: number) => l + sx.u(v) * (r - l)
  const Y = (v: number) => b - sy.u(v) * (b - t)
  if (fy.group === "Objective") {
    const k = Number(fy.id.slice(4))
    if (fx.id === "number") {
      const pts: [number, number][] = []
      bestSoFar(study, k).forEach(([num, v], i) => {
        if (i) pts.push([X(num), pts[pts.length - 1][1]])
        pts.push([X(num), Y(v)])
      })
      s.path = { kind: "best", pts }
      s.note = "Line: best result so far"
    } else if (fx.group === "Objective" && fx !== fy) {
      const j = Number(fx.id.slice(4))
      const front = paretoFront(
        study.trials.filter((q) => objectiveValue(q, j) !== null && objectiveValue(q, k) !== null).map((q) => ({ ...q, values: [(q.values as number[])[j], (q.values as number[])[k]] })),
        [study.directions[j], study.directions[k]],
      )
      s.path = { kind: "front", pts: front.map((q): [number, number] => [X((q.values as number[])[0]), Y((q.values as number[])[1])]).sort((a, c) => a[0] - c[0]) }
      s.note = "Line: best trade-offs between these two"
    } else if (fx.kind !== "time") {
      s.path = median(study, fx, fy, X, Y)
      if (s.path) s.note = fx.kind === "cat" ? "Bars: median result of each choice" : "Line: typical (median) result nearby"
    }
  } else if (fx.group !== "Objective" && fx.kind === "num" && fy.kind === "num" && fx.id !== "number" && fy.id !== "number" && study.trials.length >= 30) {
    s.heat = heat(study, obj, s, paint, w, h)
    if (s.heat) s.note = "Shading: average result nearby, stronger is better"
  }
}

function median(study: Study, fx: Field, fy: Field, X: (v: number) => number, Y: (v: number) => number): Scene["path"] {
  const pts: [number, number][] = []
  study.trials.forEach((_, i) => {
    if (!Number.isNaN(fx.v[i]) && !Number.isNaN(fy.v[i])) pts.push([fx.v[i], fy.v[i]])
  })
  if (pts.length < 20) return null
  if (fx.kind === "cat") {
    const out: [number, number][] = []
    const half = Math.abs(X(1) - X(0)) * 0.36 || 60
    fx.choices?.forEach((_, c) => {
      const ys = pts.filter((p) => p[0] === c).map((p) => p[1])
      if (ys.length < 3) return
      const y = Y(quantiles(ys, [0.5])[0])
      out.push([X(c) - half, y], [X(c) + half, y])
    })
    return { kind: "median", pts: out, breaks: true }
  }
  // Few distinct values (whole numbers, a grid): each value has its own median.
  const values = [...new Set(pts.map((p) => p[0]))]
  if (values.length <= 16) {
    const at = values
      .sort((a, b) => a - b)
      .map((v) => [v, pts.filter((p) => p[0] === v).map((p) => p[1])] as const)
      .filter(([, ys]) => ys.length >= 3)
    return at.length > 1 ? { kind: "median", pts: at.map(([v, ys]) => [X(v), Y(quantiles(ys, [0.5])[0])]) } : null
  }
  pts.sort((a, b) => a[0] - b[0])
  const win = Math.max(9, Math.round(pts.length / 9))
  const out: [number, number][] = []
  const stepBy = Math.max(1, Math.round(pts.length / 80))
  for (let k = 0; k < pts.length; k += stepBy) {
    const a = Math.max(0, Math.min(pts.length - win, k - (win >> 1)))
    const part = pts.slice(a, a + win)
    out.push([X(pts[k][0]), Y(quantiles(part.map((p) => p[1]), [0.5])[0])])
  }
  // Even out the staircase a little; it is a guide, not data.
  const smooth = out.map((p, i): [number, number] => {
    const part = out.slice(Math.max(0, i - 2), i + 3)
    return [p[0], part.reduce((q, z) => q + z[1], 0) / part.length]
  })
  return { kind: "median", pts: smooth }
}

/** Filled contours of the local average result; blank where no trial ran. */
function heat(study: Study, obj: number, s: Scene, paint: Paint, w: number, h: number): HTMLCanvasElement | null {
  const GX = 72
  const GY = 48
  const q = qualityOf(study, obj)
  const { l, t, r, b } = s.rect
  let cnt = new Float32Array(GX * GY)
  let sum = new Float32Array(GX * GY)
  let used = 0
  for (let i = 0; i < q.length; i++) {
    if (s.place[i] !== 1 || Number.isNaN(q[i])) continue
    const gx = Math.min(GX - 1, Math.max(0, Math.floor(((s.tx[i] - l) / (r - l)) * GX)))
    const gy = Math.min(GY - 1, Math.max(0, Math.floor(((s.ty[i] - t) / (b - t)) * GY)))
    cnt[gy * GX + gx]++
    sum[gy * GX + gx] += q[i]
    used++
  }
  if (used < 25) return null
  const blur = (a: Float32Array, sg: number, nx: number, ny: number, dx: number, dy: number) => {
    const rad = Math.ceil(sg * 2.6)
    const k = Array.from({ length: rad * 2 + 1 }, (_, i) => Math.exp(-((i - rad) ** 2) / (2 * sg * sg)))
    const out = new Float32Array(a.length)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        let v = 0
        for (let j = -rad; j <= rad; j++) {
          const xx = x + dx * j
          const yy = y + dy * j
          if (xx >= 0 && xx < nx && yy >= 0 && yy < ny) v += a[yy * nx + xx] * k[j + rad]
        }
        out[y * nx + x] = v
      }
    return out
  }
  const sg = Math.max(2.2, 5.5 - Math.log10(used))
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    cnt = blur(cnt, sg, GX, GY, dx, dy)
    sum = blur(sum, sg, GX, GY, dx, dy)
  }
  const FLOOR = 0.32
  const avg: number[] = []
  for (let i = 0; i < cnt.length; i++) if (cnt[i] > FLOOR) avg.push(sum[i] / cnt[i])
  if (!avg.length) return null
  const [lo, hi] = quantiles(avg, [0.02, 0.98])
  if (hi - lo < 0.08) return null
  const cv = document.createElement("canvas")
  cv.width = Math.round(w / 2)
  cv.height = Math.round(h / 2)
  const ctx = cv.getContext("2d")
  if (!ctx) return null
  const img = ctx.createImageData(cv.width, cv.height)
  const rgb = paint.ramp.map((c) => [1, 3, 5].map((k) => Number.parseInt(c.slice(k, k + 2), 16)))
  const at = (a: Float32Array, x: number, y: number) => {
    const x0 = Math.min(GX - 1, Math.max(0, Math.floor(x)))
    const y0 = Math.min(GY - 1, Math.max(0, Math.floor(y)))
    const x1 = Math.min(GX - 1, x0 + 1)
    const y1 = Math.min(GY - 1, y0 + 1)
    const fx = Math.min(1, Math.max(0, x - x0))
    const fy = Math.min(1, Math.max(0, y - y0))
    return (a[y0 * GX + x0] * (1 - fx) + a[y0 * GX + x1] * fx) * (1 - fy) + (a[y1 * GX + x0] * (1 - fx) + a[y1 * GX + x1] * fx) * fy
  }
  for (let y = Math.ceil(t / 2); y < b / 2; y++)
    for (let x = Math.ceil(l / 2); x < r / 2; x++) {
      const gx = ((x * 2 - l) / (r - l)) * GX - 0.5
      const gy = ((y * 2 - t) / (b - t)) * GY - 0.5
      const c = at(cnt, gx, gy)
      if (c < FLOOR) continue
      const g = 1 - (at(sum, gx, gy) / c - lo) / (hi - lo)
      const lvl = Math.min(8, Math.max(0, Math.floor(g * 9)))
      const p = (lvl / 8) * 4
      const a = rgb[Math.floor(p)]
      const d = rgb[Math.min(5, Math.floor(p) + 1)]
      const f = p - Math.floor(p)
      const o = (y * cv.width + x) * 4
      for (let j = 0; j < 3; j++) img.data[o + j] = a[j] + (d[j] - a[j]) * f
      img.data[o + 3] = (30 + lvl * 13) * Math.min(1, (c - FLOOR) / 0.25)
    }
  ctx.putImageData(img, 0, 0)
  return cv
}

function parallel(s: Scene, study: Study, view: View, obj: number, w: number, h: number) {
  const { list, by } = fieldsOf(study)
  const goal = by.get(`obj:${obj}`)
  if (!goal) {
    s.empty = "No trial has a result yet."
    return
  }
  const room = Math.max(2, Math.min(12, Math.floor((w - 150) / 112)))
  const fs = [...list.filter((f) => f.group === "Parameter").slice(0, room), goal]
  s.rect = { l: 56, t: 46, r: w - 78, b: h - 34 }
  const { l, t, r, b } = s.rect
  s.axes = fs.map((field, k) => ({ field, scale: makeScale(field, (b - t) / 70, { trim: trimOf(study, field, view) }), px: l + (k / Math.max(1, fs.length - 1)) * (r - l) }))
  s.cut = s.axes[s.axes.length - 1].scale.cut
  s.lines = new Map()
  study.trials.forEach((_, i) => {
    if (Number.isNaN(goal.v[i])) return
    const p = new Float32Array(fs.length * 2)
    s.axes.forEach((ax, k) => {
      const v = ax.field.v[i]
      p[k * 2] = ax.px
      p[k * 2 + 1] = Number.isNaN(v) ? Number.NaN : b - (ax.scale.u(v) + spread(ax.field, ax.scale, i) * 0.6) * (b - t)
    })
    s.lines?.set(i, p)
    s.tx[i] = p[p.length - 2]
    s.ty[i] = p[p.length - 1]
    s.place[i] = 1
  })
  const total = list.filter((f) => f.group === "Parameter").length
  s.note = total > room ? `The ${room} most important of ${total} parameters. Drag along an axis to filter` : "Drag along an axis to filter"
}

function curves(s: Scene, study: Study, view: View, obj: number) {
  const all: number[] = []
  let lo = Number.POSITIVE_INFINITY
  let hi = Number.NEGATIVE_INFINITY
  for (const t of study.trials)
    for (const [st, v] of t.intermediate) {
      lo = Math.min(lo, st)
      hi = Math.max(hi, st)
      if (v !== null) all.push(v)
    }
  if (!all.length) {
    s.empty = "No trial has reported steps."
    return
  }
  const { l, t, r, b } = s.rect
  const mk = (label: string, v: number[], int: boolean): Field => ({ id: `~${label}`, label, group: "Trial", kind: "num", v: Float64Array.from(v), log: false, canLog: false, int })
  const vals = all.length > 60_000 ? all.filter((_, i) => i % Math.ceil(all.length / 60_000) === 0) : all
  const sx = makeScale(mk("step", [lo, hi], true), (r - l) / 95)
  const sy = makeScale(mk("reported value", vals, false), (b - t) / 58, { trim: view.full ? null : study.directions[obj] })
  s.axes = [
    { field: mk("step", [lo, hi], true), scale: sx, px: 0 },
    { field: mk("reported value", vals, false), scale: sy, px: 0 },
  ]
  s.cut = sy.cut ? 1 : 0
  s.lines = new Map()
  study.trials.forEach((tr, i) => {
    const pts = tr.intermediate.filter((p) => p[1] !== null)
    if (!pts.length) return
    const p = new Float32Array(pts.length * 2)
    pts.forEach(([st, v], k) => {
      p[k * 2] = l + sx.u(st) * (r - l)
      p[k * 2 + 1] = b - sy.u(v as number) * (b - t)
    })
    s.lines?.set(i, p)
    s.tx[i] = p[p.length - 2]
    s.ty[i] = p[p.length - 1]
    s.place[i] = 1
  })
  s.note = "Each line is one trial's reported values; the dot is its last step"
}

/** Colour index per trial into a table; 0 = no value. */
export function colourOf(study: Study, id: string, obj: number, paint: Paint): { idx: Uint8Array; table: string[]; legend: { kind: "ramp"; from: string; to: string } | { kind: "cats"; items: { label: string; color: string }[] } } {
  const n = study.trials.length
  const idx = new Uint8Array(n)
  const f = id === "quality" ? undefined : fieldsOf(study).by.get(id)
  if (f?.id === "state") {
    const order = f.choices ?? []
    study.trials.forEach((_, i) => {
      idx[i] = f.v[i] + 1
    })
    const cols = order.map((c) => paint.states[c as Trial["state"]])
    const say: Record<string, string> = { Complete: "completed", Pruned: "pruned", Fail: "failed", Running: "running", Waiting: "queued" }
    return { idx, table: [paint.none, ...cols], legend: { kind: "cats", items: order.map((c, i) => ({ label: say[c] ?? c, color: cols[i] })) } }
  }
  if (f?.kind === "cat") {
    study.trials.forEach((_, i) => {
      if (!Number.isNaN(f.v[i])) idx[i] = f.v[i] < 8 ? f.v[i] + 1 : 0
    })
    const items = (f.choices ?? []).slice(0, 8).map((label, i) => ({ label, color: paint.cats[i] }))
    if ((f.choices?.length ?? 0) > 8) items.push({ label: "other", color: paint.none })
    return { idx, table: [paint.none, ...paint.cats], legend: { kind: "cats", items } }
  }
  if (f) {
    const vs = Array.from(f.v).filter((x) => !Number.isNaN(x))
    const qs = quantiles(vs, [1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 0, 1])
    study.trials.forEach((_, i) => {
      if (!Number.isNaN(f.v[i])) idx[i] = 1 + qs.slice(0, 5).filter((x) => f.v[i] > x).length
    })
    const say = (v: number) => (f.kind === "time" ? new Date(v * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : tickLabel(Number(v.toPrecision(3))))
    return { idx, table: [paint.none, ...paint.ramp], legend: { kind: "ramp", from: say(qs[5]), to: say(qs[6]) } }
  }
  const q = qualityOf(study, obj)
  for (let i = 0; i < n; i++) if (!Number.isNaN(q[i])) idx[i] = 1 + stepOf(q[i])
  return { idx, table: [paint.none, ...paint.ramp], legend: { kind: "ramp", from: "worst", to: "best" } }
}

export const better = (study: Study, k: number) => (sign(study.directions[k]) === 1 ? "lower is better" : "higher is better")

/** Lines are drawn once into their own layer; animation only fades that layer. */
export function drawLines(s: Scene, idx: Uint8Array, table: string[], match: Set<number> | null, study: Study, w: number, h: number): HTMLCanvasElement | null {
  if (!s.lines) return null
  const cv = document.createElement("canvas")
  const ctx = context(cv, w, h)
  if (!ctx) return null
  const nl = s.lines.size
  const strong = nl > 1500 ? 0.3 : nl > 500 ? 0.42 : nl > 120 ? 0.6 : 0.85
  ctx.lineJoin = "round"
  for (let c = 0; c < table.length; c++)
    for (const [i, p] of s.lines) {
      if (idx[i] !== c) continue
      const on = !match || match.has(study.trials[i].number)
      ctx.strokeStyle = table[c]
      ctx.globalAlpha = on ? (c === 0 ? strong * 0.6 : strong * (0.55 + c * 0.09)) : 0.035
      ctx.lineWidth = c >= 5 ? 1.8 : 1.1
      tracePoly(ctx, p)
      ctx.stroke()
    }
  return cv
}
export function tracePoly(ctx: CanvasRenderingContext2D, p: Float32Array) {
  ctx.beginPath()
  let pen = false
  for (let k = 0; k < p.length; k += 2) {
    if (Number.isNaN(p[k + 1])) {
      pen = false
      continue
    }
    if (pen) ctx.lineTo(p[k], p[k + 1])
    else ctx.moveTo(p[k], p[k + 1])
    pen = true
  }
}
