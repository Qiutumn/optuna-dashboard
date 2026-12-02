import type { ParamDef, ParamValue, Study, Trial } from "../types"
import { objectiveValue, quantiles } from "./stats"

/**
 * Trial-level diagnostics that work for any optimisation job: they only need
 * parameters and objective values, never intermediate (per-step) reports.
 */

/** Position of a numeric value inside its range, 0..1 (log-aware). */
export function unit(def: ParamDef, v: ParamValue): number | null {
  if (def.type === "categorical" || typeof v !== "number") return null
  const { low, high } = def
  if (high <= low) return 0.5
  const f = def.log && low > 0 ? Math.log : (x: number) => x
  return Math.min(1, Math.max(0, (f(v) - f(low)) / (f(high) - f(low))))
}

const sign = (s: Study, i: number) => (s.directions[i] === "minimize" ? 1 : -1)

export interface Rank {
  rank: number
  of: number
  /** fraction of completed trials that are at least as good (smaller = better) */
  top: number
  onFront: boolean
}

export function rankOf(study: Study, trial: Trial, obj: number): Rank | null {
  const v = objectiveValue(trial, obj)
  if (v === null || trial.state !== "Complete") return null
  const s = sign(study, obj)
  let better = 0
  let n = 0
  for (const t of study.trials) {
    if (t.state !== "Complete") continue
    const x = objectiveValue(t, obj)
    if (x === null) continue
    n++
    if (s * x < s * v) better++
  }
  return { rank: better + 1, of: n, top: (better + 1) / n, onFront: study.bestTrials.some((b) => b.number === trial.number) }
}

/** Histogram of completed-trial objective values with the bin of each marker. */
export function objectiveHistogram(study: Study, obj: number, bins = 36) {
  const xs: number[] = []
  for (const t of study.trials) {
    const v = t.state === "Complete" ? objectiveValue(t, obj) : null
    if (v !== null) xs.push(v)
  }
  if (xs.length < 2) return null
  // clip extreme outliers so one bad trial doesn't flatten the whole chart
  const [q01, q99] = quantiles(xs, [0.01, 0.99])
  const lo = q01
  const hi = q99 > q01 ? q99 : q01 + 1
  const w = (hi - lo) / bins
  const counts = new Array<number>(bins).fill(0)
  for (const x of xs) counts[Math.min(bins - 1, Math.max(0, Math.floor((x - lo) / w)))]++
  const bin = (v: number) => Math.min(bins - 1, Math.max(0, Math.floor((v - lo) / w)))
  const edge = (i: number) => lo + i * w
  return { counts, bin, edge, lo, hi, n: xs.length }
}

export interface ParamBand {
  /** numeric: p10..p90 of the top trials in unit space; categorical: choice -> share */
  lo?: number
  hi?: number
  shares?: Map<string, number>
}

/** Where the best ~10% of trials sit, per parameter. */
export function topBands(study: Study, obj: number): { bands: ParamBand[]; n: number } {
  const done = study.trials.filter((t) => t.state === "Complete" && objectiveValue(t, obj) !== null)
  const s = sign(study, obj)
  done.sort((a, b) => s * (objectiveValue(a, obj) as number) - s * (objectiveValue(b, obj) as number))
  const top = done.slice(0, Math.max(5, Math.ceil(done.length * 0.1)))
  const bands = study.params.map((def, i): ParamBand => {
    if (def.type === "categorical") {
      const shares = new Map<string, number>()
      let n = 0
      for (const t of top) {
        const v = t.params[i]
        if (v === null || v === undefined) continue
        shares.set(String(v), (shares.get(String(v)) ?? 0) + 1)
        n++
      }
      for (const [k, c] of shares) shares.set(k, c / n)
      return { shares }
    }
    const us = top.map((t) => unit(def, t.params[i])).filter((u): u is number => u !== null)
    if (us.length < 3) return {}
    const [lo, hi] = quantiles(us, [0.1, 0.9])
    return { lo, hi }
  })
  return { bands, n: top.length }
}

export interface Neighbor {
  trial: Trial
  /** 0 (identical) .. 1 (opposite corners of the search space) */
  distance: number
}

/** Nearest completed trials in (normalised) parameter space. */
export function similarTrials(study: Study, trial: Trial, k = 6): Neighbor[] {
  const defs = study.params
  const mine = trial.params.map((v, i) => unit(defs[i], v))
  const out: Neighbor[] = []
  for (const t of study.trials) {
    if (t === trial || t.state !== "Complete" || !t.values) continue
    let sum = 0
    let m = 0
    for (let i = 0; i < defs.length; i++) {
      const a = trial.params[i]
      const b = t.params[i]
      if (a === null || b === null || a === undefined || b === undefined) continue
      if (defs[i].type === "categorical") sum += a === b ? 0 : 1
      else sum += (((mine[i] as number) - (unit(defs[i], b) as number)) ** 2)
      m++
    }
    if (m === 0) continue
    out.push({ trial: t, distance: Math.sqrt(sum / m) })
  }
  out.sort((a, b) => a.distance - b.distance)
  return out.slice(0, k)
}

/** Rolling objective quantiles over completed trials, in trial order. */
export function rollingBands(study: Study, obj: number, windows = 40) {
  const done = study.trials.filter((t) => t.state === "Complete" && objectiveValue(t, obj) !== null)
  if (done.length < 20) return null
  const size = Math.max(10, Math.ceil(done.length / windows))
  const out: { x: number; q10: number; q50: number; q90: number }[] = []
  for (let a = 0; a < done.length; a += size) {
    const chunk = done.slice(a, a + size)
    if (chunk.length < Math.min(10, size)) break
    const vs = chunk.map((t) => objectiveValue(t, obj) as number)
    const [q10, q50, q90] = quantiles(vs, [0.1, 0.5, 0.9])
    const x = chunk[Math.floor(chunk.length / 2)].number
    out.push({ x, q10, q50, q90 })
  }
  return { points: out, size }
}
