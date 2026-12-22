import { flattenAttrs } from "../lib/attrs"
import { constantParams, objectiveValue, quantiles, sign } from "../lib/stats"
import type { Study, Trial } from "../types"

/** Everything a trial can be placed or coloured by: objectives, parameters, attributes, time. */
export interface Field {
  id: string
  label: string
  group: "Trial" | "Objective" | "Parameter" | "User attribute"
  kind: "num" | "cat" | "time"
  /** categorical labels, in order */
  choices?: string[]
  /** value per trial (aligned with study.trials); choice index for categoricals, NaN = none */
  v: Float64Array
  /** drawn on a log axis unless switched off */
  log: boolean
  canLog: boolean
  int: boolean
}

const MAX_CHOICES = 14
const cache = new WeakMap<Study, { list: Field[]; by: Map<string, Field> }>()

function make(study: Study, id: string, label: string, group: Field["group"], get: (t: Trial, i: number) => unknown, extra: Partial<Field> = {}): Field | null {
  const raw = study.trials.map(get)
  const seen = raw.filter((x) => x !== null && x !== undefined)
  if (!seen.length) return null
  const numeric = extra.kind !== "cat" && seen.every((x) => typeof x === "number")
  const v = new Float64Array(raw.length).fill(Number.NaN)
  if (numeric) {
    let lo = Number.POSITIVE_INFINITY
    let hi = Number.NEGATIVE_INFINITY
    let int = true
    raw.forEach((x, i) => {
      if (typeof x !== "number" || !Number.isFinite(x)) return
      v[i] = x
      lo = Math.min(lo, x)
      hi = Math.max(hi, x)
      int &&= Number.isInteger(x)
    })
    const canLog = lo > 0 && hi > lo && extra.kind !== "time"
    return { id, label, group, kind: "num", v, canLog, int, log: canLog && hi / lo > 1000, ...extra } as Field
  }
  const choices = extra.choices ?? [...new Set(seen.map(String))].sort()
  if (choices.length > MAX_CHOICES && !extra.choices) return null
  const at = new Map(choices.map((c, i) => [c, i]))
  raw.forEach((x, i) => {
    if (x !== null && x !== undefined) v[i] = at.get(String(x)) ?? Number.NaN
  })
  return { id, label, group, kind: "cat", choices, v, log: false, canLog: false, int: true, ...extra }
}

function build(study: Study) {
  const list: Field[] = []
  const add = (f: Field | null) => f && list.push(f)
  study.objectiveNames.forEach((n, k) => add(make(study, `obj:${k}`, n, "Objective", (t) => objectiveValue(t, k))))
  add(make(study, "number", "trial number", "Trial", (t) => t.number, { log: false, canLog: false }))
  add(make(study, "start", "time started", "Trial", (t) => (t.start > 0 && t.state !== "Waiting" ? t.start : null), { kind: "time", log: false }))
  add(make(study, "duration", "duration", "Trial", (t) => (t.end !== null && t.start > 0 ? t.end - t.start : null)))
  add(make(study, "state", "state", "Trial", (t) => t.state, { kind: "cat" }))
  const constant = constantParams(study)
  const imp = new Map(study.importance[0] ?? [])
  study.params
    .map((def, i) => ({ def, i }))
    .filter(({ def }) => !constant.has(def.name))
    .sort((a, b) => (imp.get(b.def.name) ?? -1) - (imp.get(a.def.name) ?? -1))
    .forEach(({ def, i }) =>
      add(
        make(study, `param:${def.name}`, def.name, "Parameter", (t) => t.params[i], def.type === "categorical" ? { kind: "cat", choices: def.choices.map(String) } : { log: def.log, int: def.type === "int" }),
      ),
    )
  const flat = study.trials.map((t) => flattenAttrs(t.userAttrs))
  for (const k of study.userAttrKeys) {
    const f = make(study, `attr:${k}`, k, "User attribute", (_, i) => flat[i][k])
    if (f && (f.kind === "cat" ? (f.choices?.length ?? 0) > 1 : new Set(f.v).size > 2)) add(f)
  }
  return { list, by: new Map(list.map((f) => [f.id, f])) }
}

export function fieldsOf(study: Study) {
  let c = cache.get(study)
  if (!c) {
    c = build(study)
    cache.set(study, c)
  }
  return c
}

/** Share of completed trials that are at least as good (0 = the best), per trial; NaN without a result. */
const qcache = new WeakMap<Study, Map<number, Float32Array>>()
export function qualityOf(study: Study, obj: number): Float32Array {
  let m = qcache.get(study)
  if (!m) qcache.set(study, (m = new Map()))
  let q = m.get(obj)
  if (q) return q
  q = new Float32Array(study.trials.length).fill(Number.NaN)
  const s = sign(study.directions[obj])
  const done = study.trials.map((t, i) => [i, objectiveValue(t, obj)] as const).filter((x): x is readonly [number, number] => x[1] !== null)
  done.sort((a, b) => s * (a[1] - b[1]))
  done.forEach(([i], k) => {
    ;(q as Float32Array)[i] = done.length > 1 ? k / (done.length - 1) : 0
  })
  m.set(obj, q)
  return q
}

/** Ramp step 0 (worst) to 5 (best): half of all trials are pale, the best 2% are the strongest. */
export const stepOf = (q: number) => (q <= 0.02 ? 5 : q <= 0.08 ? 4 : q <= 0.2 ? 3 : q <= 0.4 ? 2 : q <= 0.65 ? 1 : 0)

export interface Scale {
  /** 0..1 along the axis, clamped */
  u: (v: number) => number
  inv: (u: number) => number
  lo: number
  hi: number
  log: boolean
  ticks: { u: number; label: string }[]
  /** how many values lie outside [lo, hi] */
  cut: number
  /** the clamped end is open: a selection reaching it includes everything beyond */
  openLo: boolean
  openHi: boolean
}

const NICE = [1, 2, 2.5, 5, 10]
function linTicks(lo: number, hi: number, n: number, int: boolean) {
  const raw = (hi - lo) / Math.max(1, n)
  const p = 10 ** Math.floor(Math.log10(raw))
  let st = p * (NICE.find((k) => k * p >= raw) ?? 10)
  if (int) st = Math.max(1, Math.round(st))
  const out: number[] = []
  for (let k = Math.ceil(lo / st); k * st <= hi + st * 1e-9; k++) out.push(Number((k * st).toPrecision(12)))
  return out
}
export function tickLabel(v: number): string {
  const a = Math.abs(v)
  if (a !== 0 && (a < 1e-3 || a >= 1e6)) return v.toExponential(1).replace(".0e", "e").replace("e+", "e")
  return Number(v.toPrecision(5)).toLocaleString("en-US", { maximumFractionDigits: 6 })
}
const secs = (v: number) => (v < 1 ? `${Math.round(v * 1000)}ms` : v < 90 ? `${Number(v.toPrecision(2))}s` : v < 5400 ? `${Number((v / 60).toPrecision(2))}m` : `${Number((v / 3600).toPrecision(2))}h`)

/** An axis for a field. `trim` = which direction is better: a long bad tail is squeezed to the edge. */
export function makeScale(f: Field, px: number, opt: { log?: boolean; trim?: "minimize" | "maximize" | null } = {}): Scale {
  if (f.kind === "cat") {
    const n = f.choices?.length ?? 1
    return { u: (v) => (v + 0.5) / n, inv: (u) => Math.min(n - 1, Math.max(0, Math.floor(u * n))), lo: 0, hi: n - 1, log: false, cut: 0, openLo: true, openHi: true, ticks: (f.choices ?? []).map((label, i) => ({ u: (i + 0.5) / n, label })) }
  }
  const xs = Array.from(f.v).filter((x) => !Number.isNaN(x))
  let lo = xs.reduce((a, b) => Math.min(a, b), Number.POSITIVE_INFINITY)
  let hi = xs.reduce((a, b) => Math.max(a, b), Number.NEGATIVE_INFINITY)
  const log = (opt.log ?? f.log) && lo > 0
  let openLo = false
  let openHi = false
  if (opt.trim && xs.length >= 20 && !log) {
    const [a, b] = quantiles(xs, [0.08, 0.92])
    if (opt.trim === "minimize" && hi - b > 1.2 * (b - lo)) {
      hi = b + (b - lo) * 0.15
      openHi = true
    }
    if (opt.trim === "maximize" && a - lo > 1.2 * (hi - a)) {
      lo = a - (hi - a) * 0.15
      openLo = true
    }
  }
  const g = log ? Math.log : (x: number) => x
  const h = log ? Math.exp : (x: number) => x
  let a = g(lo)
  let b = g(hi)
  if (a === b) {
    a -= Math.abs(a) * 0.05 || 1
    b += Math.abs(b) * 0.05 || 1
  }
  const cut = openLo || openHi ? xs.filter((x) => x < lo || x > hi).length : 0
  const pad = (b - a) * 0.035
  a -= openLo ? 0 : pad
  b += openHi ? 0 : pad
  const u = (v: number) => Math.min(1, Math.max(0, (g(v) - a) / (b - a)))
  const n = Math.max(2, Math.floor(px))
  let ticks: { u: number; label: string }[]
  if (f.kind === "time") {
    const span = h(b) - h(a)
    ticks = Array.from({ length: Math.min(n, 5) }, (_, k) => h(a) + ((k + 0.5) / Math.min(n, 5)) * span).map((v) => ({
      u: u(v),
      label: new Date(v * 1000).toLocaleString("en-US", span > 4 * 86400 ? { month: "short", day: "numeric" } : span > 86400 ? { weekday: "short", hour: "2-digit", hour12: false } : { hour: "2-digit", minute: "2-digit", hour12: false, ...(span < 300 ? { second: "2-digit" } : {}) }),
    }))
  } else if (log && h(b) / h(a) > 8) {
    const d0 = Math.ceil(a / Math.LN10 - 1e-9)
    const d1 = Math.floor(b / Math.LN10 + 1e-9)
    const every = Math.max(1, Math.ceil((d1 - d0 + 1) / n))
    const vs: number[] = []
    for (let d = d0; d <= d1; d += every) vs.push(10 ** d)
    if (vs.length < 3) for (let d = d0 - 1; d <= d1; d++) for (const k of [2, 5]) if (k * 10 ** d >= h(a) && k * 10 ** d <= h(b)) vs.push(k * 10 ** d)
    ticks = vs.map((v) => ({ u: u(v), label: f.id === "duration" ? secs(v) : tickLabel(v) }))
  } else ticks = linTicks(h(a), h(b), n, f.int).map((v) => ({ u: u(v), label: f.id === "duration" ? secs(v) : tickLabel(v) }))
  return { u, inv: (x) => h(a + x * (b - a)), lo, hi, log, ticks, cut, openLo, openHi }
}
