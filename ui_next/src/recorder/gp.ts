import type { ParamDef, ParamValue, Study, Trial } from "../types"
import { objectiveValue, quantiles, sign } from "../lib/stats"
import { unit } from "../lib/insights"
import { quality } from "./model"

/**
 * A small Gaussian process (Matérn 5/2, one length scale per parameter) fitted in the browser.
 * It answers "what would these settings score?" with an error bar. Worst results are clipped so
 * that a few disasters don't flatten the region of interest.
 */

export const MAX_FIT = 220
const MISSING = -1

export interface GpData {
  n: number
  d: number
  /** row-major n×d; numeric in 0..1, categorical = choice index, -1 = not set */
  x: Float64Array
  cat: boolean[]
  y: Float64Array // standardised, smaller is better
}
export interface GpFit {
  inv2: number[] // 1 / lengthscale²
  amp: number
  noise: number
  alpha: Float64Array
  kinv: Float64Array
  /** leave-one-out R² on the standardised, clipped objective */
  r2: number
}
export interface Surrogate {
  study: Study
  obj: number
  data: GpData
  fit: GpFit
  mean: number
  sd: number
  /** predictions cannot go past this (clipped tail), in objective units */
  clip: number
}

export function encode(def: ParamDef, v: ParamValue | undefined): number {
  if (v === null || v === undefined) return MISSING
  if (def.type === "categorical") return def.choices.indexOf(v as never)
  return unit(def, v) ?? MISSING
}

export function trainingSet(study: Study, obj: number): { data: GpData; mean: number; sd: number; clip: number } | null {
  const { ranked } = quality(study, obj)
  if (ranked.length < 12) return null
  // Best trials for detail near the optimum, plus an even sweep of the rest for coverage.
  let pick: Trial[] = ranked
  if (ranked.length > MAX_FIT) {
    const head = ranked.slice(0, 90)
    const rest = ranked.slice(90)
    const m = MAX_FIT - 90
    pick = [...head, ...Array.from({ length: m }, (_, k) => rest[Math.floor((k * rest.length) / m)])]
  }
  const s = sign(study.directions[obj])
  const raw = pick.map((t) => s * (objectiveValue(t, obj) as number))
  const [hi] = quantiles(ranked.map((t) => s * (objectiveValue(t, obj) as number)), [0.9])
  const ys = raw.map((v) => Math.min(v, hi))
  const mean = ys.reduce((a, b) => a + b, 0) / ys.length
  const sd = Math.sqrt(ys.reduce((a, b) => a + (b - mean) ** 2, 0) / ys.length) || 1
  const d = study.params.length
  const x = new Float64Array(pick.length * d)
  pick.forEach((t, r) => study.params.forEach((def, c) => (x[r * d + c] = encode(def, t.params[c]))))
  return { data: { n: pick.length, d, x, cat: study.params.map((p) => p.type === "categorical"), y: Float64Array.from(ys, (v) => (v - mean) / sd) }, mean: s * mean, sd, clip: s * hi }
}

const diff2 = (a: number, b: number, cat: boolean) => (a === b ? 0 : cat || a === MISSING || b === MISSING ? 1 : (a - b) ** 2)

/** In-place Cholesky (lower); returns log-determinant / 2, or null if not positive definite. */
function chol(a: Float64Array, n: number): number | null {
  let ld = 0
  for (let j = 0; j < n; j++) {
    let s = a[j * n + j]
    for (let k = 0; k < j; k++) s -= a[j * n + k] ** 2
    if (!(s > 0)) return null
    const p = Math.sqrt(s)
    a[j * n + j] = p
    ld += Math.log(p)
    for (let i = j + 1; i < n; i++) {
      let t = a[i * n + j]
      for (let k = 0; k < j; k++) t -= a[i * n + k] * a[j * n + k]
      a[i * n + j] = t / p
    }
  }
  return ld
}

function inverseFromChol(l: Float64Array, n: number): Float64Array {
  // L⁻¹ by forward substitution, then K⁻¹ = L⁻ᵀ L⁻¹
  const li = new Float64Array(n * n)
  for (let j = 0; j < n; j++) {
    li[j * n + j] = 1 / l[j * n + j]
    for (let i = j + 1; i < n; i++) {
      let s = 0
      for (let k = j; k < i; k++) s -= l[i * n + k] * li[k * n + j]
      li[i * n + j] = s / l[i * n + i]
    }
  }
  const out = new Float64Array(n * n)
  for (let k = 0; k < n; k++)
    for (let i = 0; i <= k; i++) {
      const v = li[k * n + i]
      if (v === 0) continue
      for (let j = 0; j <= i; j++) out[i * n + j] += v * li[k * n + j]
    }
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) out[j * n + i] = out[i * n + j]
  return out
}

/** Maximum a posteriori fit with Adam on log length scales, amplitude and noise. */
export function fitGp({ n, d, x, cat, y }: GpData, iters = 45): GpFit {
  const D: Float32Array[] = []
  for (let c = 0; c < d; c++) {
    const m = new Float32Array(n * n)
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) m[i * n + j] = diff2(x[i * d + c], x[j * d + c], cat[c])
    D.push(m)
  }
  const ell0 = Math.log(0.5 * Math.sqrt(d))
  const th = new Float64Array(d + 2).fill(ell0)
  th[d] = 0 // log amplitude
  th[d + 1] = Math.log(0.1) // log noise variance
  const prior = Float64Array.from(th)
  const pvar = new Float64Array(d + 2).fill(1)
  const m1 = new Float64Array(d + 2)
  const m2 = new Float64Array(d + 2)

  const build = (t: Float64Array) => {
    const inv2 = Array.from({ length: d }, (_, c) => Math.exp(-2 * t[c]))
    const amp = Math.exp(t[d])
    const noise = Math.exp(t[d + 1]) + 1e-5
    const r2 = new Float64Array(n * n)
    for (let c = 0; c < d; c++) {
      const w = inv2[c]
      const m = D[c]
      for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) r2[i * n + j] += w * m[i * n + j]
    }
    const k = new Float64Array(n * n)
    const g = new Float64Array(n * n) // shared factor of dK/dlogℓ
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < i; j++) {
        const q = r2[i * n + j]
        const r = Math.sqrt(5 * q)
        const e = amp * Math.exp(-r)
        k[i * n + j] = (1 + r + (5 / 3) * q) * e
        g[i * n + j] = (5 / 3) * (1 + r) * e
      }
      k[i * n + i] = amp + noise
    }
    return { inv2, amp, noise, k, g }
  }
  const solve = (t: Float64Array) => {
    const b = build(t)
    const l = Float64Array.from(b.k)
    const ld = chol(l, n)
    if (ld === null) return null
    const kinv = inverseFromChol(l, n)
    const alpha = new Float64Array(n)
    let fitTerm = 0
    for (let i = 0; i < n; i++) {
      let s = 0
      for (let j = 0; j < n; j++) s += kinv[i * n + j] * y[j]
      alpha[i] = s
      fitTerm += s * y[i]
    }
    let lp = -0.5 * fitTerm - ld
    for (let c = 0; c < d + 2; c++) lp -= (t[c] - prior[c]) ** 2 / (2 * pvar[c])
    return { ...b, kinv, alpha, lp }
  }

  let best: { s: NonNullable<ReturnType<typeof solve>>; lp: number } | null = null
  for (let it = 1; it <= iters; it++) {
    const s = solve(th)
    if (!s) {
      th[d + 1] += 0.5
      continue
    }
    if (!best || s.lp > best.lp) best = { s, lp: s.lp }
    const grad = new Float64Array(d + 2)
    let trNoise = 0
    let gAmp = 0
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < i; j++) {
        const w = s.alpha[i] * s.alpha[j] - s.kinv[i * n + j]
        const wg = w * s.g[i * n + j]
        for (let c = 0; c < d; c++) {
          const dd = D[c][i * n + j]
          if (dd) grad[c] += wg * dd * s.inv2[c]
        }
        gAmp += w * s.k[i * n + j]
      }
      const wd = s.alpha[i] ** 2 - s.kinv[i * n + i]
      trNoise += wd
      gAmp += 0.5 * wd * s.amp
    }
    grad[d] = gAmp
    grad[d + 1] = 0.5 * trNoise * s.noise
    const lr = 0.18 * (1 - (it / iters) * 0.6)
    for (let c = 0; c < d + 2; c++) {
      const g = grad[c] - (th[c] - prior[c]) / pvar[c]
      m1[c] = 0.9 * m1[c] + 0.1 * g
      m2[c] = 0.99 * m2[c] + 0.01 * g * g
      th[c] += (lr * (m1[c] / (1 - 0.9 ** it))) / (Math.sqrt(m2[c] / (1 - 0.99 ** it)) + 1e-8)
      th[c] = Math.min(6, Math.max(-6, th[c]))
    }
  }
  if (!best) throw new Error("The model could not be fitted to these trials.")
  const { s } = best
  // Leave-one-out residuals come for free from K⁻¹.
  let press = 0
  let tot = 0
  const my = y.reduce((a, b) => a + b, 0) / n
  for (let i = 0; i < n; i++) {
    press += (s.alpha[i] / s.kinv[i * n + i]) ** 2
    tot += (y[i] - my) ** 2
  }
  return { inv2: s.inv2, amp: s.amp, noise: s.noise, alpha: s.alpha, kinv: s.kinv, r2: 1 - press / (tot || 1) }
}

/** Prediction in objective units. `sd` is the uncertainty of the mean; skip it when only colouring. */
export function predict(sg: Surrogate, q: ArrayLike<number>, withSd = true): { mean: number; sd: number } {
  const { data, fit } = sg
  const { n, d, x, cat } = data
  const k = new Float64Array(n)
  let mu = 0
  for (let i = 0; i < n; i++) {
    let r2 = 0
    for (let c = 0; c < d; c++) r2 += fit.inv2[c] * diff2(x[i * d + c], q[c], cat[c])
    const r = Math.sqrt(5 * r2)
    k[i] = fit.amp * (1 + r + (5 / 3) * r2) * Math.exp(-r)
    mu += k[i] * fit.alpha[i]
  }
  let v = 0
  if (withSd) {
    v = fit.amp
    for (let i = 0; i < n; i++) {
      let s = 0
      for (let j = 0; j < n; j++) s += fit.kinv[i * n + j] * k[j]
      v -= s * k[i]
    }
  }
  const s = sign(sg.study.directions[sg.obj])
  return { mean: sg.mean + s * mu * sg.sd, sd: Math.sqrt(Math.max(0, v)) * sg.sd }
}

const erf = (z: number) => {
  const t = 1 / (1 + 0.3275911 * Math.abs(z))
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z)
  return z >= 0 ? y : -y
}

/** Spread of a single trial around the predicted mean: model uncertainty plus the noise between repeats. */
export const trialSd = (sg: Surrogate, sd: number) => Math.sqrt(sd ** 2 + sg.fit.noise * sg.sd ** 2)

/**
 * Searches for settings worth trying, by random + local search. `best` takes the safest good
 * prediction; `explore` maximises expected improvement over the best trial so far.
 */
export function suggestPoint(sg: Surrogate, mode: "best" | "explore", seedParams: ParamValue[], valueOf: (i: number, u: number) => ParamValue, iters = 1400): ParamValue[] {
  const { study, obj } = sg
  const s = sign(study.directions[obj])
  const best = s * (objectiveValue(quality(study, obj).ranked[0], obj) as number)
  const score = (p: ParamValue[]) => {
    const { mean, sd } = predict(sg, study.params.map((def, i) => encode(def, p[i])))
    if (mode === "best") return -(s * mean + sd)
    const gap = best - s * mean
    const z = gap / (sd || 1e-9)
    return gap * 0.5 * (1 + erf(z / Math.SQRT2)) + (sd * Math.exp(-0.5 * z * z)) / Math.sqrt(2 * Math.PI)
  }
  const pool = quality(study, obj).ranked.slice(0, 25)
  let cur = seedParams
  let curScore = Number.NEGATIVE_INFINITY
  for (let it = 0; it < iters; it++) {
    const local = it > iters * 0.4
    const base = local ? cur : pool[it % Math.max(1, pool.length)].params
    const rate = local ? 0.25 : 0.4
    const p = base.map((v, i) => {
      const def = study.params[i]
      if (v === null || v === undefined || Math.random() > rate) return v
      if (def.type === "categorical") return def.choices[Math.floor(Math.random() * def.choices.length)]
      const u = unit(def, v) as number
      return valueOf(i, u + (Math.random() - 0.5) * (local ? 0.12 : 0.6))
    })
    const e = score(p)
    if (e > curScore) {
      curScore = e
      cur = p
    }
  }
  return cur
}
