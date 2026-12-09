import { NO_RULES, type StudyRules } from "./studyPrefs"
import type { Direction, ParamDef, ParamValue, Study, StudySummary, Trial, TrialState } from "../types"
import { finalizeStudy, presentState } from "./loader"

/**
 * Client for the project's own backend (`python -m optuna_dashboard._next`, API v2).
 * A study is fetched once as compact rows; later polls send `epoch`/`version` and receive only
 * the rows that changed since, including edits made to old, finished trials.
 */

type Json = Record<string, any>

async function get(path: string): Promise<Json> {
  const r = await fetch(path, { headers: { accept: "application/json" } })
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`)
  return r.json()
}

let editingOn = false
/** Backend started with --allow-trial-editing and optuna-trial-admin installed. */
export const trialEditingAvailable = () => editingOn

/** True when the v2 backend answers on `api/meta`. */
export async function probeBackend(): Promise<boolean> {
  try {
    const r = await fetch("api/meta", { headers: { accept: "application/json" } })
    if (!r.ok) return false
    const j = await r.json()
    editingOn = !!j?.trial_editing_is_available
    return j?.api === 2
  } catch {
    return false
  }
}

const SHORT: Record<string, string> = { Complete: "C", Pruned: "P", Fail: "F", Running: "R", Waiting: "W" }

export async function fetchSummaries(): Promise<{ summaries: StudySummary[]; rules: StudyRules }> {
  const j = await get("api/v2/studies")
  const rules: StudyRules = { ...NO_RULES, ...(j.rules ?? {}) }
  const summaries = (j.studies as Json[]).map((s) => {
    const directions = s.directions as Direction[]
    const stateCounts: Record<string, number> = {}
    for (const [k, v] of Object.entries(s.stateCounts as Record<string, number>)) stateCounts[SHORT[k] ?? k] = v
    return {
      id: s.id,
      name: s.name,
      description: typeof s.userAttrs?.description === "string" ? s.userAttrs.description : "",
      tags: [],
      directions,
      objectiveNames: directions.map((_, i) => (directions.length > 1 ? `objective ${i}` : "value")),
      userAttrs: s.userAttrs ?? {},
      nTrials: s.nTrials,
      nParams: 0,
      stateCounts,
      best: directions.length === 1 ? s.best : null,
      spark: [],
      firstStart: 0,
      lastActivity: s.lastActivity,
    } satisfies StudySummary
  })
  return { summaries, rules }
}

// [trial_id, number, state, start, end, values, params, user_attrs, intermediate]
type Row = [number, number, string, number | null, number | null, (number | null)[] | null, ParamValue[], Record<string, unknown> | null, [number, number | null][] | null]
const STATE: Record<string, TrialState> = { C: "Complete", P: "Pruned", F: "Fail", R: "Running", W: "Waiting" }

function toTrial(r: Row, now: number, nParams: number): Trial {
  const params = r[6]
  while (params.length < nParams) params.push(null)
  return {
    id: r[0],
    number: r[1],
    ...presentState(STATE[r[2]] ?? "Fail"),
    start: r[3] ?? now, // queued trials have not started yet
    end: r[4],
    values: r[5],
    params,
    userAttrs: r[7] ?? {},
    intermediate: r[8] ?? [],
    worker: 0,
  }
}

/**
 * Optuna does not record which process ran a trial, so lanes are inferred:
 * a trial goes on the first lane that is free when it starts.
 */
function assignWorkers(trials: Trial[]) {
  const laneEnd: number[] = []
  const order = [...trials].sort((a, b) => a.start - b.start)
  const now = Date.now() / 1000
  for (const t of order) {
    let lane = laneEnd.findIndex((e) => e <= t.start)
    if (lane < 0) lane = laneEnd.push(0) - 1
    laneEnd[lane] = t.end ?? (t.state === "Running" ? now + 1e9 : t.start)
    t.worker = lane
  }
}

function build(w: Json, trials: Trial[], importance: Study["importance"]): Study {
  const defs = w.params as ParamDef[]
  assignWorkers(trials)
  const study = finalizeStudy(
    {
      id: w.id,
      name: w.name,
      description: w.description ?? "",
      tags: [],
      directions: w.directions,
      objectiveNames: w.objectiveNames,
      userAttrs: w.userAttrs ?? {},
      params: defs,
      importance,
    },
    trials,
    true,
  )
  study.sync = { epoch: w.epoch, version: w.version }
  return study
}

export async function loadLiveStudy(id: number): Promise<Study> {
  const w = await get(`api/v2/studies/${id}`)
  const now = w.now as number
  const trials = (w.rows as Row[]).map((r) => toTrial(r, now, w.params.length))
  return build(w, trials, w.directions.map(() => []))
}

const importanceMemo = new Map<number, { nDone: number; value: Study["importance"] }>()
export const forgetImportance = (id: number) => importanceMemo.delete(id)

async function fetchImportance(id: number, nDone: number, nObj: number): Promise<Study["importance"]> {
  const memo = importanceMemo.get(id)
  if (memo && (memo.nDone === nDone || (memo.value.some((v) => v.length) && nDone - memo.nDone < Math.max(5, memo.nDone * 0.05)))) {
    return memo.value
  }
  let value: Study["importance"]
  try {
    value = (await get(`api/v2/studies/${id}/importance`)).importance as Study["importance"]
  } catch {
    value = Array.from({ length: nObj }, () => [])
  }
  importanceMemo.set(id, { nDone, value })
  return value
}

/** Catch up with the backend. Returns `prev` itself when nothing changed. */
export async function refreshLiveStudy(prev: Study, full = false): Promise<Study> {
  const sync = full || !prev.sync ? { epoch: -1, version: 0 } : prev.sync
  const w = await get(`api/v2/studies/${prev.id}?epoch=${sync.epoch}&version=${sync.version}`)
  const rows = w.rows as Row[]
  const now = w.now as number
  const nParams = (w.params as ParamDef[]).length

  let trials: Trial[]
  if (w.reset) {
    trials = rows.map((r) => toTrial(r, now, nParams))
  } else {
    trials = prev.trials.slice()
    for (const r of rows) trials[r[1]] = toTrial(r, now, nParams)
    if (nParams !== prev.params.length) for (const t of trials) while (t.params.length < nParams) t.params.push(null)
  }
  const nDone = trials.reduce((n, t) => n + (t.state === "Complete" ? 1 : 0), 0)
  const importance = await fetchImportance(prev.id, nDone, prev.directions.length)
  if (!w.reset && rows.length === 0 && importance === prev.importance) return prev
  return build(w, trials, importance)
}

// ---- trial editing (needs the backend to run with --allow-trial-editing) ----

export class EditError extends Error {
  constructor(
    message: string,
    readonly applied: string[] = [],
  ) {
    super(message)
  }
}

async function send(method: string, path: string, body?: unknown): Promise<Json> {
  const r = await fetch(path, {
    method,
    headers: { accept: "application/json", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (r.status === 204) return {}
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new EditError(j.reason ?? `HTTP ${r.status}`, j.applied ?? [])
  return j
}

export interface TrialPatch {
  params?: Record<string, string | number | boolean>
  user_attrs?: Record<string, unknown>
  delete_user_attrs?: string[]
  state?: TrialState
  values?: number[]
}

export const patchTrial = (id: number, patch: TrialPatch) => send("PATCH", `api/trials/${id}`, patch)
export const resetTrial = (id: number, keepParams: boolean, keepIntermediate: boolean) =>
  send("POST", `api/trials/${id}/reset`, { keep_params: keepParams, keep_intermediate: keepIntermediate })
export const trialHistory = async (id: number) =>
  (await send("GET", `api/trials/${id}/history`)).history as { ts: string; op: string; before: Json; after: Json }[]

export interface MigrationReport {
  // the server lists trial numbers for each outcome
  remapped: number[]
  unchanged: number[]
  missing: [number, string][]
  dropped: number[]
  failed: number[]
  dry_run: boolean
}
export const migrateCategorical = (
  studyId: number,
  body: { param_name: string; new_choices: unknown[]; mapping: [unknown, unknown][]; on_missing: string; dry_run: boolean },
) => send("POST", `api/studies/${studyId}/migrate-categorical`, body) as Promise<MigrationReport>
