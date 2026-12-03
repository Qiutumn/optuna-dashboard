export type Direction = "minimize" | "maximize"
export type TrialState = "Complete" | "Pruned" | "Fail" | "Running" | "Waiting"

export type ParamDef =
  | {
      name: string
      type: "float" | "int"
      low: number
      high: number
      log: boolean
      step: number | null
    }
  | { name: string; type: "categorical"; choices: (string | number | boolean)[] }

export type ParamValue = number | string | boolean | null

export interface Trial {
  /** backend trial id (live backends only); needed for edits */
  id?: number
  number: number
  /** Optuna's Waiting (queued) is presented as Running; this keeps the real state */
  waiting?: boolean
  state: TrialState
  values: (number | null)[] | null
  /** aligned with Study.params; null when the parameter was not sampled */
  params: ParamValue[]
  intermediate: [number, number | null][]
  userAttrs: Record<string, unknown>
  start: number // epoch seconds
  end: number | null
  worker: number
}

export interface StudySummary {
  id: number
  name: string
  description: string
  tags: string[]
  directions: Direction[]
  objectiveNames: string[]
  userAttrs: Record<string, unknown>
  nTrials: number
  nParams: number
  stateCounts: Record<string, number>
  best: number | null
  spark: number[]
  firstStart: number
  lastActivity: number
}

export interface Study extends Omit<StudySummary, "spark" | "stateCounts" | "best"> {
  params: ParamDef[]
  /** per objective: [paramName, importance] sorted desc */
  importance: [string, number][][]
  trials: Trial[]
  /** derived */
  stateCounts: Record<TrialState, number>
  bestTrials: Trial[]
  userAttrKeys: string[]
  /** true when any trial reports intermediate values (pruning-style objectives) */
  hasIntermediate: boolean
  /** true when served by a real Optuna backend (can be refreshed) */
  live: boolean
  /** (epoch, version) of the data held; lets a live backend send only what changed */
  sync?: { epoch: number; version: number }
}
