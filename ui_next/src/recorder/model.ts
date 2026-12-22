import { similarTrials, unit } from "../lib/insights"
import { fmtDuration, fmtNum } from "../lib/format"
import { computeBestTrials, constantParams, histogram, objectiveValue, quantiles, sign } from "../lib/stats"
import type { ParamDef, ParamValue, Study, Trial, TrialState } from "../types"

/** Everything the recorder computes from a study. Pure functions, no React. */

// ---------------------------------------------------------------- replay

/** The study as it stood right after trial `upTo` was created. */
export function asOf(study: Study, upTo: number): Study {
  const trials = study.trials.filter((t) => t.number <= upTo)
  if (trials.length === study.trials.length) return study
  const stateCounts: Record<TrialState, number> = { Complete: 0, Pruned: 0, Fail: 0, Running: 0, Waiting: 0 }
  let last = 0
  for (const t of trials) {
    stateCounts[t.state]++
    if (t.state !== "Waiting") last = Math.max(last, t.end ?? t.start)
  }
  const s: Study = { ...study, trials, stateCounts, nTrials: trials.length, lastActivity: last }
  s.bestTrials = computeBestTrials(s)
  return s
}

// ---------------------------------------------------------------- quality

export interface Quality {
  /** trial number -> share of completed trials that are strictly better (0 = best). Missing = not completed. */
  top: Map<number, number>
  /** completed trials, best first */
  ranked: Trial[]
}

const qualityMemo = new WeakMap<Study, Map<number, Quality>>()
export function quality(study: Study, obj: number): Quality {
  let m = qualityMemo.get(study)
  if (!m) qualityMemo.set(study, (m = new Map()))
  const hit = m.get(obj)
  if (hit) return hit
  const s = sign(study.directions[obj])
  const ranked = study.trials.filter((t) => objectiveValue(t, obj) !== null)
  ranked.sort((a, b) => s * ((objectiveValue(a, obj) as number) - (objectiveValue(b, obj) as number)))
  const top = new Map<number, number>()
  ranked.forEach((t, i) => top.set(t.number, i / ranked.length))
  const q = { top, ranked }
  m.set(obj, q)
  return q
}

/** Ramp steps: share of trials that are better → colour index, 5 = the best. */
export const STEPS = [0.02, 0.1, 0.25, 0.5, 0.75]
export const STEP_LABEL = ["the rest", "top 75%", "top 50%", "top 25%", "top 10%", "top 2%"]
export function step(top: number): number {
  for (let i = 0; i < STEPS.length; i++) if (top < STEPS[i]) return 5 - i
  return 0
}

export const topN = (n: number) => Math.min(n, Math.max(10, Math.ceil(n * 0.1)))

// ---------------------------------------------------------------- parameter lanes

/** Position inside a lane, 0 (low) .. 1 (high). Categorical choices are equal bands. */
export function lanePos(def: ParamDef, v: ParamValue | undefined): number | null {
  if (v === null || v === undefined) return null
  if (def.type === "categorical") {
    const i = def.choices.indexOf(v as never)
    return i < 0 ? null : (i + 0.5) / def.choices.length
  }
  return unit(def, v)
}

/** Categorical values are names, even when they look like numbers: no digit grouping. */
export const fmtValue = (def: ParamDef, v: ParamValue | undefined): string => (v === null || v === undefined ? "not set" : def.type === "categorical" ? String(v) : fmtNum(v as number))

/** Inverse of `lanePos` for numeric parameters, respecting int / step. */
export function valueAt(def: Extract<ParamDef, { low: number }>, u: number): number {
  const x = Math.min(1, Math.max(0, u))
  let v = def.log && def.low > 0 ? Math.exp(Math.log(def.low) + x * (Math.log(def.high) - Math.log(def.low))) : def.low + x * (def.high - def.low)
  const st = def.type === "int" ? (def.step ?? 1) : def.step
  if (st) v = def.low + Math.round((v - def.low) / st) * st
  return def.type === "int" ? Math.round(v) : Number(v.toPrecision(6))
}

export function orderedParams(study: Study, obj: number): { def: ParamDef; i: number; imp: number | null }[] {
  const imp = new Map(study.importance[obj] ?? [])
  return study.params
    .map((def, i) => ({ def, i, imp: imp.size ? (imp.get(def.name) ?? 0) : null }))
    .sort((a, b) => (b.imp ?? 0) - (a.imp ?? 0) || a.i - b.i)
}

/** Shares per bin along the lane for all completed trials and for the best tenth. */
export function profile(def: ParamDef, i: number, ranked: Trial[], bins = 26, [lo, hi]: [number, number] = [0, 1]): { all: number[]; top: number[] } {
  const n = def.type === "categorical" ? def.choices.length : bins
  const count = (ts: Trial[]) => {
    const us = ts.map((t) => lanePos(def, t.params[i])).filter((u): u is number => u !== null)
    const h = histogram(us.filter((u) => u >= lo && u <= hi), lo, hi, n)
    return h.map((c) => (us.length ? c / us.length : 0))
  }
  return { all: count(ranked), top: count(ranked.slice(0, topN(ranked.length))) }
}

// ---------------------------------------------------------------- next search space

export type Action = "keep" | "narrow" | "widen" | "fix"
export interface SpaceRow {
  def: ParamDef
  i: number
  imp: number | null
  action: Action
  low: number
  high: number
  choices: (string | number | boolean)[]
  value: ParamValue
  why: string
  /** "low" / "high" when the best trials pile up against that bound */
  edge: "low" | "high" | null
  /** share of trials that have this parameter at all */
  present: number
}

function nice(v: number, up: boolean): number {
  if (v === 0 || !Number.isFinite(v)) return v
  const m = 10 ** (Math.floor(Math.log10(Math.abs(v))) - 1)
  return Number(((up ? Math.ceil : Math.floor)(v / m - (up ? 1e-9 : -1e-9)) * m).toPrecision(4))
}

export const MIN_DONE = 20
/** A seed only adds noise: narrowing it would be fitting to luck. */
const isSeed = (def: ParamDef) => /(^|_)seed$/i.test(def.name)

export function proposeSpace(study: Study, obj: number): SpaceRow[] {
  const { ranked } = quality(study, obj)
  const top = ranked.slice(0, topN(ranked.length))
  const best = ranked[0]
  const constant = constantParams(study)
  const finished = study.trials.filter((t) => t.state !== "Waiting" && t.state !== "Running").length
  return orderedParams(study, obj).map(({ def, i, imp }): SpaceRow => {
    const has = (t: Trial) => t.params[i] !== null && t.params[i] !== undefined
    const present = finished ? study.trials.filter((t) => t.state !== "Waiting" && t.state !== "Running" && has(t)).length / finished : 1
    const row: SpaceRow = {
      def,
      i,
      imp,
      action: "keep",
      low: def.type === "categorical" ? 0 : def.low,
      high: def.type === "categorical" ? 0 : def.high,
      choices: def.type === "categorical" ? def.choices : [],
      value: best?.params[i] ?? (def.type === "categorical" ? def.choices[0] : def.low),
      why: "",
      edge: null,
      present,
    }
    if (isSeed(def)) return { ...row, why: "A random seed: there is nothing to tune" }
    if (constant.has(def.name)) return { ...row, action: "fix", why: "Never varied in this study" }
    const inTop = top.filter(has)
    if (ranked.length < MIN_DONE || inTop.length < 5) return { ...row, why: ranked.length < MIN_DONE ? "Too few completed trials to judge" : "Rarely used by the best trials" }

    if (def.type === "categorical") {
      const tried = new Map<string, number>()
      const good = new Map<string, number>()
      for (const t of ranked) if (has(t)) tried.set(String(t.params[i]), (tried.get(String(t.params[i])) ?? 0) + 1)
      for (const t of inTop) good.set(String(t.params[i]), (good.get(String(t.params[i])) ?? 0) + 1)
      const kept = def.choices.filter((c) => (good.get(String(c)) ?? 0) > 0 || (tried.get(String(c)) ?? 0) < 5)
      const [lead, nLead] = [...good].sort((a, b) => b[1] - a[1])[0]
      const share = nLead / inTop.length
      const others = def.choices.filter((c) => String(c) !== lead)
      const value = def.choices.find((c) => String(c) === lead) as ParamValue
      if (present > 0.99 && share >= 0.9 && others.every((c) => (tried.get(String(c)) ?? 0) >= 5))
        return { ...row, action: "fix", value, why: `${Math.round(share * 100)}% of the best trials use ${lead}` }
      if (kept.length < def.choices.length) {
        const gone = def.choices.filter((c) => !kept.includes(c)).map(String)
        return { ...row, action: "narrow", value, choices: kept, why: `No top trial uses ${gone.join(" or ")}` }
      }
      return { ...row, value, why: share >= 0.9 ? `${lead} leads, but some choices were barely tried` : "Several choices still compete" }
    }

    const us = inTop.map((t) => unit(def, t.params[i]) as number)
    const [q05, q95] = quantiles(us, [0.05, 0.95])
    const nearLow = us.filter((u) => u <= 0.04).length / us.length
    const nearHigh = us.filter((u) => u >= 0.96).length / us.length
    row.edge = def.type === "int" && def.high - def.low < 12 ? null : nearLow >= 0.25 ? "low" : nearHigh >= 0.25 ? "high" : null
    // Zero, or one for a whole number, is where the range has to end anyway.
    if (row.edge === "low" && (def.low === 0 || (def.type === "int" && def.low === 1))) row.edge = null
    const pad = Math.max(0.03, (q95 - q05) * 0.15)
    const a = Math.max(0, q05 - pad)
    const b = Math.min(1, q95 + pad)
    if (b - a > 0.8) return { ...row, why: "Good trials are spread over the whole range" }
    let low = a <= 0.02 ? def.low : valueAt(def, a)
    let high = b >= 0.98 ? def.high : valueAt(def, b)
    if (def.type === "float" && !def.step) {
      if (low !== def.low) low = Math.max(def.low, nice(low, false))
      if (high !== def.high) high = Math.min(def.high, nice(high, true))
    }
    if (high <= low) {
      low = def.low
      high = def.high
    }
    const why = row.edge
      ? `Best trials press against the ${row.edge === "low" ? "lower" : "upper"} bound`
      : `90% of the best trials lie in ${fmtNum(valueAt(def, q05), 3)} to ${fmtNum(valueAt(def, q95), 3)}`
    return { ...row, action: "narrow", low, high, why }
  })
}

/** Extends the crowded side of a range by a quarter of its (log-aware) width, never across zero. */
export function widened(def: Extract<ParamDef, { low: number }>, edge: "low" | "high"): { low: number; high: number } {
  let { low, high } = def
  if (def.log && low > 0) {
    const f = (high / low) ** 0.25
    if (edge === "low") low = nice(low / f, false)
    else high = nice(high * f, true)
  } else {
    const d = (high - low) * 0.25
    if (edge === "low") low = def.low >= 0 ? Math.max(0, nice(low - d, false)) : nice(low - d, false)
    else high = nice(high + d, true)
  }
  if (def.type === "int") {
    const st = def.step ?? 1
    low = Math.max(def.log ? 1 : Number.NEGATIVE_INFINITY, def.low - Math.round((def.low - low) / st) * st)
    high = def.high + Math.round((high - def.high) / st) * st
  }
  return { low, high }
}

/** Fraction of the original space one row keeps (1 = all, <0.05 counts as fixed). */
export function keptShare(r: SpaceRow): number {
  if (r.action === "fix") return r.def.type === "categorical" ? 1 / r.def.choices.length : 0.05
  if (r.def.type === "categorical") return r.choices.length / r.def.choices.length
  const f = r.def.log && r.low > 0 ? Math.log : (x: number) => x
  return Math.max(0.01, (f(r.high) - f(r.low)) / (f(r.def.high) - f(r.def.low) || 1))
}

const py = (v: unknown): string => (typeof v === "boolean" ? (v ? "True" : "False") : v === null || v === undefined ? "None" : typeof v === "string" ? JSON.stringify(v) : String(v))

export function pyDict(study: Study, params: (ParamValue | undefined)[], indent = "    "): string {
  const lines = study.params.map((p, i) => (params[i] === null || params[i] === undefined ? null : `${indent}${py(p.name)}: ${py(params[i])},`)).filter(Boolean)
  return `{\n${lines.join("\n")}\n${indent.slice(4)}}`
}

export function spaceCode(study: Study, rows: SpaceRow[], best: Trial | undefined): string {
  const byIndex = [...rows].sort((a, b) => a.i - b.i)
  const line = (r: SpaceRow) => {
    const n = py(r.def.name)
    const note = r.present < 0.99 ? `  # conditional: set in ${Math.round(r.present * 100)}% of trials` : ""
    if (r.action === "fix") return `        ${n}: ${py(r.value)},  # fixed${note.replace("  #", ";")}`
    if (r.def.type === "categorical") return `        ${n}: trial.suggest_categorical(${n}, [${r.choices.map(py).join(", ")}]),${note}`
    const low = r.action === "keep" ? r.def.low : r.low
    const high = r.action === "keep" ? r.def.high : r.high
    const extra = [r.def.log ? "log=True" : "", r.def.step && !(r.def.type === "int" && r.def.step === 1) && !r.def.log ? `step=${r.def.step}` : ""].filter(Boolean)
    return `        ${n}: trial.suggest_${r.def.type}(${[n, py(low), py(high), ...extra].join(", ")}),${note}`
  }
  const inside = (r: SpaceRow, v: ParamValue) => (r.action === "fix" ? false : r.def.type === "categorical" ? r.choices.includes(v as never) : typeof v === "number" && (r.action === "keep" || (v >= r.low && v <= r.high)))
  const seed = best ? study.params.map((_, i) => {
    const r = rows.find((x) => x.i === i)
    return r && inside(r, best.params[i]) ? best.params[i] : null
  }) : null
  const dirs = study.directions.length === 1 ? `direction=${py(study.directions[0])}` : `directions=[${study.directions.map(py).join(", ")}]`
  return [
    "import optuna",
    "",
    "",
    "def suggest(trial: optuna.Trial) -> dict:",
    "    return {",
    ...byIndex.map(line),
    "    }",
    "",
    "",
    "study = optuna.create_study(",
    "    storage=STORAGE,",
    `    study_name=${py(`${study.name}-next`)},`,
    `    ${dirs},`,
    ")",
    ...(seed?.some((v) => v !== null) ? [`# start from trial ${best?.number}, the best so far`, `study.enqueue_trial(${pyDict(study, seed)})`] : []),
    "study.optimize(lambda trial: objective(suggest(trial)), n_trials=200)",
    "",
  ].join("\n")
}

// ---------------------------------------------------------------- verdict and findings

export interface Verdict {
  text: string
  /** improving = still finding better trials; flat = has stopped */
  trend: "none" | "improving" | "slowing" | "flat"
  since: number
  bestNumber: number | null
}

export function verdict(study: Study, obj: number): Verdict {
  const { ranked } = quality(study, obj)
  const name = study.objectiveNames[obj]
  const sc = study.stateCounts
  if (!ranked.length) {
    const text = !study.trials.length
      ? "No trials yet"
      : sc.Running || sc.Waiting
        ? `No trial has completed yet: ${[sc.Running && `${sc.Running} running`, sc.Waiting && `${sc.Waiting} queued`].filter(Boolean).join(", ")}`
        : `None of the ${study.trials.length.toLocaleString()} trials completed`
    return { text, trend: "none", since: 0, bestNumber: null }
  }
  if (study.directions.length > 1) {
    const front = study.bestTrials
    const lastJoin = Math.max(...front.map((t) => t.number))
    const since = ranked.filter((t) => t.number > lastJoin).length
    const flat = since > Math.max(50, ranked.length * 0.3)
    return {
      text:
        front.length === 1
          ? `Trial ${lastJoin.toLocaleString()} is alone on the Pareto front after ${ranked.length.toLocaleString()} completed ${ranked.length === 1 ? "trial" : "trials"}`
          : `${front.length} of ${ranked.length.toLocaleString()} trials are on the Pareto front, ${since === 0 ? "including the latest" : `and the last one joined ${since.toLocaleString()} ${since === 1 ? "trial" : "trials"} ago`}`,
      trend: ranked.length < MIN_DONE ? "none" : flat ? "flat" : since > Math.max(10, ranked.length * 0.12) ? "slowing" : "improving",
      since,
      bestNumber: null,
    }
  }
  const best = study.bestTrials[0]
  const since = ranked.filter((t) => t.number > best.number).length
  const v = fmtNum(objectiveValue(best, obj), 5)
  const trend = ranked.length < MIN_DONE ? "none" : since > Math.max(40, ranked.length * 0.3) ? "flat" : since > Math.max(10, ranked.length * 0.12) ? "slowing" : "improving"
  const text =
    ranked.length < MIN_DONE
      ? `Best ${name} after ${ranked.length} completed ${ranked.length === 1 ? "trial" : "trials"} is ${v}, from trial ${best.number.toLocaleString()}`
      : since === 0
      ? `${name} is at its best yet: ${v}, from the latest completed trial`
      : `${name} reached ${v} at trial ${best.number.toLocaleString()} and ${since === 1 ? "the one trial completed since did not beat it" : `has not improved in the ${since.toLocaleString()} completed since`}`
  return { text, trend, since, bestNumber: best.number }
}

export interface Finding {
  id: string
  title: string
  body: string
  /** lane to light up */
  param?: string
  /** trial to open */
  trial?: number
  /** filter to apply, as query text */
  query?: string
  action?: { label: string; to: "next" | "whatif" }
}

const pct = (x: number) => (x > 0 && x < 0.01 ? "under 1%" : `${Math.round(x * 100)}%`)

export function findings(study: Study, obj: number, now: number): Finding[] {
  const out: Finding[] = []
  const { ranked, top } = quality(study, obj)
  const v = verdict(study, obj)
  const name = study.objectiveNames[obj]
  const dur = (t: Trial) => (t.end === null ? 0 : t.end - t.start)
  const done = ranked.length
  const val = (t: Trial) => objectiveValue(t, obj) as number

  // Stuck workers matter most: they need someone to act now.
  const [p95] = quantiles(ranked.map(dur), [0.95])
  const stuck = study.trials.filter((t) => t.state === "Running" && now - t.start > Math.max(600, 5 * p95))
  if (stuck.length && done >= 5)
    out.push({
      id: "stuck",
      title: `${stuck.length} running ${stuck.length === 1 ? "trial looks" : "trials look"} abandoned`,
      body: `Started ${fmtDuration(now - stuck[0].start)} ago, while 95% of trials finish within ${fmtDuration(p95)}. The worker may have died.`,
      trial: stuck[0].number,
      query: "state:running",
    })

  if (done >= MIN_DONE && v.trend === "flat") {
    const cut = v.bestNumber ?? Math.max(...study.bestTrials.map((t) => t.number))
    const total = study.trials.reduce((a, t) => a + dur(t), 0)
    const late = study.trials.reduce((a, t) => a + (t.number > cut ? dur(t) : 0), 0)
    out.push({
      id: "flat",
      title: "The search has stopped paying off",
      body: `${pct(late / total)} of all compute (${fmtDuration(late)}) went into trials after the last improvement at trial ${cut.toLocaleString()}. Stop here, or restart in a tighter space.`,
      trial: cut,
      action: { label: "Plan the next run", to: "next" },
    })
  } else if (done >= 60 && v.trend === "improving" && study.directions.length === 1) {
    out.push({ id: "improving", title: "Still finding better trials", body: `The best trial arrived ${v.since ? `${v.since} completed trials ago` : "just now"}, so more trials from this search are likely to pay off.`, trial: v.bestNumber ?? undefined })
  }

  if (done >= MIN_DONE) {
    const rows = proposeSpace(study, obj)
    for (const r of rows.filter((x) => x.edge).slice(0, 2)) {
      const d = r.def as Extract<ParamDef, { low: number }>
      out.push({
        id: `edge:${r.def.name}`,
        title: `${r.def.name} is pinned to its ${r.edge === "low" ? "lower" : "upper"} bound`,
        body: `The best trials crowd against ${fmtNum(r.edge === "low" ? d.low : d.high, 4)}. If that limit is not a hard one, better values may lie beyond it.`,
        param: r.def.name,
        action: { label: "Widen it", to: "next" },
      })
    }
    const settled = rows.filter((r) => r.def.type === "categorical" && r.action === "fix" && !r.why.startsWith("Never"))
    if (settled.length)
      out.push({
        id: "settled",
        title: settled.length === 1 ? `${settled[0].def.name} is settled: ${String(settled[0].value)}` : `${settled.length} choices are settled`,
        body: `${settled.map((r) => `${r.def.name} = ${String(r.value)}`).join(", ")}. At least nine in ten of the best trials agree, and every alternative was tried.`,
        param: settled[0].def.name,
        action: { label: "Fix in next run", to: "next" },
      })

    // Where do the parameters concentrate? The one that narrowed the most and matters.
    const focus = rows
      .filter((r) => r.action === "narrow" && r.def.type !== "categorical" && !r.edge && (r.imp ?? 0) > 0.04)
      .sort((a, b) => keptShare(a) - keptShare(b))[0]
    if (focus)
      out.push({ id: `focus:${focus.def.name}`, title: `${focus.def.name} works in ${fmtNum(focus.low, 3)} to ${fmtNum(focus.high, 3)}`, body: `${focus.why}. That is ${pct(keptShare(focus))} of the range being searched.`, param: focus.def.name })

    const inert = rows.filter((r) => r.imp !== null && r.imp < 0.02 && !isSeed(r.def))
    if (inert.length)
      out.push({
        id: "inert",
        title: `${inert.length} ${inert.length === 1 ? "parameter barely matters" : "parameters barely matter"}`,
        body: `${inert.map((r) => r.def.name).join(", ")}: each explains under 2% of the variation in ${name}.`,
        param: inert[0].def.name,
      })

    // Both compare the best trial with its peers, which says little until there are plenty of them.
    if (study.directions.length === 1 && done >= 80) {
      const best = ranked[0]
      const near = similarTrials(study, best, 8)
      if (near.length === 8) {
        const share = near.reduce((a, n) => a + (top.get(n.trial.number) ?? 1), 0) / near.length
        const [m] = quantiles(near.map((n) => val(n.trial)), [0.5])
        out.push(
          share < 0.2
            ? { id: "robust", title: "The best result looks repeatable", body: `The 8 trials with the closest settings have a median ${name} of ${fmtNum(m, 4)} and rank in the top ${pct(share)} on average.`, trial: best.number }
            : { id: "fragile", title: "The best result stands alone", body: `The 8 trials with the closest settings have a median ${name} of ${fmtNum(m, 4)}, against ${fmtNum(val(best), 4)}. Re-run trial ${best.number.toLocaleString()} before trusting it.`, trial: best.number },
        )
      }
      // A nearly-as-good trial that is much cheaper.
      const [mid] = quantiles(ranked.map(val), [0.5])
      const tol = Math.abs(mid - val(best)) * 0.15
      const cheap = ranked.filter((t) => Math.abs(val(t) - val(best)) <= tol && (top.get(t.number) ?? 1) <= 0.05 && dur(t) > 0).sort((a, b) => dur(a) - dur(b))[0]
      if (cheap && dur(best) >= 1 && dur(cheap) < dur(best) * 0.6)
        out.push({
          id: "cheap",
          title: `Trial ${cheap.number.toLocaleString()} is almost as good and ${(dur(best) / dur(cheap)).toFixed(1)}× faster`,
          body: `${name} ${fmtNum(val(cheap), 5)} in ${fmtDuration(dur(cheap))}, against ${fmtNum(val(best), 5)} in ${fmtDuration(dur(best))}.`,
          trial: cheap.number,
        })
    }
  }

  const fails = study.trials.filter((t) => t.state === "Fail")
  if (fails.length >= 3 && fails.length / study.trials.length > 0.02) {
    let hit: { name: string; choice: string; rate: number } | null = null
    const base = fails.length / study.trials.length
    study.params.forEach((def, i) => {
      if (def.type !== "categorical") return
      for (const c of def.choices) {
        const all = study.trials.filter((t) => t.params[i] === c)
        const bad = all.filter((t) => t.state === "Fail").length
        if (all.length >= 8 && bad >= 3 && bad / all.length > Math.max(2 * base, hit?.rate ?? 0)) hit = { name: def.name, choice: String(c), rate: bad / all.length }
      }
    })
    const h = hit as { name: string; choice: string; rate: number } | null
    out.push({
      id: "fails",
      title: `${fails.length} trials failed`,
      body: h ? `${pct(h.rate)} of trials with ${h.name} = ${h.choice} fail, against ${pct(base)} overall.` : `That is ${pct(base)} of all trials, with no single setting to blame.`,
      param: h?.name,
      query: "state:fail",
    })
  }

  const pruned = study.trials.filter((t) => t.state === "Pruned" && t.end !== null)
  if (pruned.length >= 10 && done >= 10) {
    const [mc] = quantiles(ranked.map(dur), [0.5])
    const saved = pruned.reduce((a, t) => a + Math.max(0, mc - dur(t)), 0)
    if (saved > 60)
      out.push({ id: "pruned", title: `Pruning saved about ${fmtDuration(saved)}`, body: `${pct(pruned.length / (pruned.length + done))} of finished trials were stopped early. Estimated from the median full trial, ${fmtDuration(mc)}.`, query: "state:pruned" })
  }
  return out
}
