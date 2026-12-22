import type { Study, StudySummary, Trial, TrialState } from "../types"
import { flattenAttrs } from "../lib/attrs"
import { computeBestTrials } from "../lib/stats"
import indexJson from "./index.json"

// All data is embedded in the bundle. Each study is its own chunk, loaded on
// first use, so the study list stays instant even with many large studies.
const studyModules = import.meta.glob<{ default: RawStudy }>("./study-*.json")

export const studySummaries = indexJson as unknown as StudySummary[]

type RawTrial = {
  n: number
  s: "C" | "P" | "F" | "R" | "W"
  v: (number | null)[] | null
  p: Trial["params"]
  iv: [number, number | null][]
  ua: Record<string, unknown>
  t0: number
  t1: number | null
  w: number
}
type RawStudy = Omit<
  Study,
  "trials" | "stateCounts" | "bestTrials" | "userAttrKeys" | "nTrials" | "nParams" | "firstStart" | "lastActivity" | "hasIntermediate" | "live"
> & { trials: RawTrial[] }

const STATE: Record<RawTrial["s"], TrialState> = {
  C: "Complete",
  P: "Pruned",
  F: "Fail",
  R: "Running",
  W: "Waiting",
}

/** Queued (Waiting) trials keep their own state (shown grey, distinct from Running). */
export function presentState(s: TrialState): { state: TrialState; waiting?: true } {
  return s === "Waiting" ? { state: "Waiting", waiting: true } : { state: s }
}

const cache = new Map<number, Promise<Study>>()

export function loadStudy(id: number): Promise<Study> {
  let p = cache.get(id)
  if (!p) {
    const mod = studyModules[`./study-${id}.json`]
    if (!mod) return Promise.reject(new Error(`Study ${id} not found`))
    p = mod().then((m) => hydrate(m.default))
    cache.set(id, p)
  }
  return p
}

export function finalizeStudy(
  base: Omit<Study, "trials" | "stateCounts" | "bestTrials" | "userAttrKeys" | "nTrials" | "nParams" | "firstStart" | "lastActivity" | "hasIntermediate" | "live">,
  trials: Trial[],
  live: boolean,
): Study {
  const stateCounts: Record<TrialState, number> = { Complete: 0, Pruned: 0, Fail: 0, Running: 0, Waiting: 0 }
  const uaKeys = new Set<string>()
  let hasIntermediate = false
  let first = Number.POSITIVE_INFINITY
  let last = 0
  for (const t of trials) {
    stateCounts[t.state]++
    for (const k in flattenAttrs(t.userAttrs)) uaKeys.add(k)
    if (t.intermediate.length) hasIntermediate = true
    // A queued trial has no start time yet; the placeholder must not count as activity.
    if (t.state === "Waiting") continue
    if (t.start < first) first = t.start
    const e = t.end ?? t.start
    if (e > last) last = e
  }
  const study: Study = {
    ...base,
    trials,
    stateCounts,
    bestTrials: [],
    userAttrKeys: [...uaKeys],
    nTrials: trials.length,
    nParams: base.params.length,
    firstStart: Number.isFinite(first) ? first : 0,
    lastActivity: last,
    hasIntermediate,
    live,
  }
  study.bestTrials = computeBestTrials(study)
  return study
}

function hydrate(raw: RawStudy): Study {
  const trials: Trial[] = raw.trials.map((t) => ({
    number: t.n,
    ...presentState(STATE[t.s]),
    values: t.v,
    params: t.p,
    intermediate: t.iv,
    userAttrs: t.ua,
    start: t.t0,
    end: t.t1,
    worker: t.w,
  }))
  const { trials: _drop, ...base } = raw
  return finalizeStudy(base, trials, false)
}
