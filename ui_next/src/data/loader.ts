import type { Study, StudySummary, Trial, TrialState } from "../types"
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
  "trials" | "stateCounts" | "bestTrials" | "userAttrKeys" | "nTrials" | "nParams" | "firstStart" | "lastActivity"
> & { trials: RawTrial[] }

const STATE: Record<RawTrial["s"], TrialState> = {
  C: "Complete",
  P: "Pruned",
  F: "Fail",
  R: "Running",
  W: "Waiting",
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

function hydrate(raw: RawStudy): Study {
  const stateCounts: Record<TrialState, number> = {
    Complete: 0,
    Pruned: 0,
    Fail: 0,
    Running: 0,
    Waiting: 0,
  }
  const uaKeys = new Set<string>()
  const trials: Trial[] = raw.trials.map((t) => {
    const state = STATE[t.s]
    stateCounts[state]++
    for (const k in t.ua) uaKeys.add(k)
    return {
      number: t.n,
      state,
      values: t.v,
      params: t.p,
      intermediate: t.iv,
      userAttrs: t.ua,
      start: t.t0,
      end: t.t1,
      worker: t.w,
    }
  })
  const study: Study = {
    ...raw,
    trials,
    stateCounts,
    bestTrials: [],
    userAttrKeys: [...uaKeys],
    nTrials: trials.length,
    nParams: raw.params.length,
    firstStart: Math.min(...trials.map((t) => t.start)),
    lastActivity: Math.max(...trials.map((t) => t.end ?? t.start)),
  }
  study.bestTrials = computeBestTrials(study)
  return study
}
