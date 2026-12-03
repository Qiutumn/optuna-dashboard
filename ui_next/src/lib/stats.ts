import type { ParamDef, ParamValue, Study, Trial } from "../types"
import { flattenAttrs } from "./attrs"

export const sign = (d: string) => (d === "minimize" ? 1 : -1)

export function objectiveValue(t: Trial, i: number): number | null {
  if (t.state !== "Complete" || !t.values) return null
  const v = t.values[i]
  return v === null || v === undefined || !Number.isFinite(v) ? null : v
}

export function completed(study: Study): Trial[] {
  return study.trials.filter((t) => t.state === "Complete" && t.values)
}

/** Best trial (single objective) or the Pareto front (multi-objective). */
export function computeBestTrials(study: Study): Trial[] {
  const done = completed(study)
  if (study.directions.length === 1) {
    const s = sign(study.directions[0])
    let best: Trial | null = null
    for (const t of done) {
      const v = objectiveValue(t, 0)
      if (v === null) continue
      if (!best || s * v < s * (objectiveValue(best, 0) as number)) best = t
    }
    return best ? [best] : []
  }
  return paretoFront(done, study.directions)
}

export function paretoFront(trials: Trial[], directions: string[]): Trial[] {
  const signs = directions.map(sign)
  const pts = trials
    .filter((t) => t.values?.every((v) => v !== null))
    .map((t) => ({ t, v: (t.values as number[]).map((x, i) => x * signs[i]) }))
  // Sort by first objective so dominance checks only look backwards.
  pts.sort((a, b) => a.v[0] - b.v[0])
  const front: typeof pts = []
  for (const p of pts) {
    let dominated = false
    for (const q of front) {
      if (q.v.every((x, i) => x <= p.v[i]) && q.v.some((x, i) => x < p.v[i])) {
        dominated = true
        break
      }
    }
    if (!dominated) front.push(p)
  }
  return front.map((p) => p.t).sort((a, b) => a.number - b.number)
}

/** Best-so-far series over trial number for one objective. */
export function bestSoFar(study: Study, i: number): [number, number][] {
  const s = sign(study.directions[i])
  let best: number | null = null
  const out: [number, number][] = []
  for (const t of study.trials) {
    const v = objectiveValue(t, i)
    if (v !== null && (best === null || s * v < s * best)) {
      best = v
      out.push([t.number, v])
    }
  }
  const last = study.trials[study.trials.length - 1]
  if (best !== null && last && out[out.length - 1][0] !== last.number) out.push([last.number, best])
  return out
}

export function paramIndex(study: Study, name: string): number {
  return study.params.findIndex((p) => p.name === name)
}

/** Numeric axis position for a param value; categoricals map to their index. */
export function paramNumeric(def: ParamDef, v: ParamValue): number | null {
  if (v === null || v === undefined) return null
  if (def.type === "categorical") return def.choices.indexOf(v as never)
  return v as number
}

export function quantiles(xs: number[], qs: number[]): number[] {
  if (!xs.length) return qs.map(() => Number.NaN)
  const s = [...xs].sort((a, b) => a - b)
  return qs.map((q) => {
    const pos = (s.length - 1) * q
    const lo = Math.floor(pos)
    const hi = Math.ceil(pos)
    return s[lo] + (s[hi] - s[lo]) * (pos - lo)
  })
}

/** Spearman rank correlation, used for the "effect direction" hint per param. */
export function spearman(xs: number[], ys: number[]): number {
  const n = xs.length
  if (n < 3) return 0
  const rank = (a: number[]) => {
    const idx = a.map((v, i) => [v, i] as const).sort((p, q) => p[0] - q[0])
    const r = new Array<number>(n)
    idx.forEach(([, i], k) => {
      r[i] = k
    })
    return r
  }
  const rx = rank(xs)
  const ry = rank(ys)
  const m = (n - 1) / 2
  let num = 0
  let dx = 0
  let dy = 0
  for (let i = 0; i < n; i++) {
    num += (rx[i] - m) * (ry[i] - m)
    dx += (rx[i] - m) ** 2
    dy += (ry[i] - m) ** 2
  }
  return num / Math.sqrt(dx * dy)
}

/** Histogram over [lo, hi] in `bins` buckets (log-spaced when log=true). */
export function histogram(xs: number[], lo: number, hi: number, bins: number, log = false): number[] {
  const out = new Array<number>(bins).fill(0)
  const f = log ? Math.log : (x: number) => x
  const a = f(lo)
  const b = f(hi)
  const w = (b - a) / bins || 1
  for (const x of xs) {
    const k = Math.min(bins - 1, Math.max(0, Math.floor((f(x) - a) / w)))
    out[k]++
  }
  return out
}

/** Parameters that hold one single value in every trial that has them (nothing to compare). */
export function constantParams(study: Study): Set<string> {
  const out = new Set<string>()
  study.params.forEach((def, i) => {
    if (def.type === "categorical" && def.choices.length === 1) return void out.add(def.name)
    let first: ParamValue = null
    let seen = false
    for (const t of study.trials) {
      const v = t.params[i]
      if (v === null || v === undefined) continue
      if (!seen) {
        first = v
        seen = true
      } else if (v !== first) return
    }
    if (seen) out.add(def.name)
  })
  return out
}

/** Same for flattened user attributes (dotted paths). */
export function constantAttrs(study: Study): Set<string> {
  const first = new Map<string, unknown>()
  const varying = new Set<string>()
  for (const t of study.trials) {
    for (const [k, v] of Object.entries(flattenAttrs(t.userAttrs))) {
      if (!first.has(k)) first.set(k, v)
      else if (first.get(k) !== v) varying.add(k)
    }
  }
  return new Set([...first.keys()].filter((k) => !varying.has(k)))
}
