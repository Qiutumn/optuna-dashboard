import type { Direction, ParamDef, ParamValue, Study, StudySummary, Trial, TrialState } from "../types"
import { finalizeStudy } from "./loader"

/**
 * Adapter for the stock optuna-dashboard REST API (`/api/...`). Nothing on the
 * backend has to change: studies are fetched once, then refreshed
 * incrementally with `?after=<first unfinished trial>` so a poll only moves the
 * trials that can still change.
 */

type Json = Record<string, any>

async function get(path: string): Promise<Json> {
  const r = await fetch(path, { headers: { accept: "application/json" } })
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`)
  return r.json()
}

/** True when a real optuna-dashboard backend answers on `api/meta`. */
let editingOn = false
/** Started with --allow-trial-editing and optuna-trial-admin installed. */
export const trialEditingAvailable = () => editingOn

export async function probeBackend(): Promise<boolean> {
  try {
    const r = await fetch("api/meta", { headers: { accept: "application/json" } })
    if (!r.ok) return false
    const j = await r.json()
    editingOn = !!j?.trial_editing_is_available
    return typeof j === "object" && j !== null && "allow_unsafe" in j
  } catch {
    return false
  }
}

const SHORT: Record<string, string> = { Complete: "C", Pruned: "P", Fail: "F", Running: "R", Waiting: "W" }
const epoch = (iso: string | undefined | null) => (iso ? Date.parse(iso) / 1000 : null)

export async function fetchSummaries(): Promise<StudySummary[]> {
  const [list, stats] = await Promise.all([
    get("api/studies"),
    get("api/studies/stats").catch(() => ({ study_stats: [] })),
  ])
  const byId = new Map<number, Json>((stats.study_stats as Json[]).map((s) => [s.study_id, s]))
  return (list.study_summaries as Json[]).map((s) => {
    const st = byId.get(s.study_id)
    const directions = s.directions as Direction[]
    const stateCounts: Record<string, number> = {}
    for (const [k, v] of Object.entries((st?.state_counts ?? {}) as Record<string, number>)) stateCounts[SHORT[k] ?? k] = v
    const attrs = attrsToRecord(s.user_attrs)
    return {
      id: s.study_id,
      name: s.study_name,
      description: typeof attrs.description === "string" ? attrs.description : "",
      tags: [],
      directions,
      objectiveNames: directions.map((_, i) => (directions.length > 1 ? `objective ${i}` : "value")),
      userAttrs: attrs,
      nTrials: st?.n_trials ?? 0,
      nParams: 0,
      stateCounts,
      best: directions.length === 1 ? (st?.best_value ?? null) : null,
      spark: [],
      firstStart: 0,
      lastActivity: epoch(st?.last_activity) ?? 0,
    } satisfies StudySummary
  })
}

function attrsToRecord(list: { key: string; value: string }[] | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const { key, value } of list ?? []) {
    const n = Number(value)
    out[key] = value.trim() !== "" && Number.isFinite(n) ? n : value
  }
  return out
}

function decodeChoice(c: { pytype: string; value: string }): string | number | boolean {
  if (c.pytype.includes("bool")) return c.value === "True"
  if (c.pytype.includes("int") || c.pytype.includes("float")) {
    const n = Number(c.value)
    return Number.isNaN(n) ? c.value : n
  }
  return c.value
}

function defFrom(name: string, d: Json): ParamDef {
  if (d.type === "CategoricalDistribution") {
    return { name, type: "categorical", choices: (d.choices as { pytype: string; value: string }[]).map(decodeChoice) }
  }
  return {
    name,
    type: d.type === "IntDistribution" ? "int" : "float",
    low: d.low,
    high: d.high,
    log: !!d.log,
    step: d.step ?? null,
  }
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)

function convertTrial(t: Json, defs: ParamDef[], index: Map<string, number>): Trial {
  const params: ParamValue[] = new Array(defs.length).fill(null)
  for (const p of t.params as Json[]) {
    let i = index.get(p.name)
    const dist = p.distribution as Json
    if (i === undefined) {
      i = defs.length
      defs.push(defFrom(p.name, dist))
      index.set(p.name, i)
      params.push(null)
    }
    const def = defs[i]
    if (def.type === "categorical") {
      const choices = (dist.choices as { pytype: string; value: string }[]).map(decodeChoice)
      const v = choices[Math.round(p.param_internal_value)] ?? String(p.param_external_value)
      // Distributions can differ per trial (e.g. edited trials): grow the def.
      if (!def.choices.includes(v)) def.choices.push(v)
      params[i] = v
    } else {
      const v = p.param_internal_value as number
      if (v < def.low) def.low = v
      if (v > def.high) def.high = v
      params[i] = v
    }
  }
  const state = t.state as TrialState
  const start = epoch(t.datetime_start) ?? Date.now() / 1000
  const end = epoch(t.datetime_complete)
  return {
    id: t.trial_id,
    number: t.number,
    state,
    values: t.values ? (t.values as unknown[]).map(num) : null,
    params,
    intermediate: (t.intermediate_values as Json[]).map((x) => [x.step, num(x.value)] as [number, number | null]),
    userAttrs: attrsToRecord(t.user_attrs),
    start,
    end,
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

function detailBase(id: number, d: Json, defs: ParamDef[], importance: Study["importance"]) {
  const directions = d.directions as Direction[]
  const names: string[] = d.objective_names?.length
    ? d.objective_names
    : directions.map((_, i) => (directions.length > 1 ? `objective ${i}` : "value"))
  const attrs = attrsToRecord(d.user_attrs)
  return {
    id,
    name: d.name as string,
    description: typeof attrs.description === "string" ? attrs.description : (d.note?.body ?? "").split("\n")[0] ?? "",
    tags: [] as string[],
    directions,
    objectiveNames: names,
    userAttrs: attrs,
    params: defs,
    importance,
  }
}

const importanceMemo = new Map<number, { nDone: number; value: Study["importance"] }>()

export const forgetImportance = (id: number) => importanceMemo.delete(id)

async function fetchImportance(id: number, nDone: number, nObj: number): Promise<Study["importance"]> {
  const memo = importanceMemo.get(id)
  if (memo && (memo.nDone === nDone || (memo.value.length && nDone - memo.nDone < Math.max(5, memo.nDone * 0.05)))) {
    return memo.value
  }
  try {
    const j = await get(`api/studies/${id}/param_importances`)
    const value = (j.param_importances as Json[][]).map((list) =>
      list.map((x) => [x.name, x.importance] as [string, number]).sort((a, b) => b[1] - a[1]),
    )
    importanceMemo.set(id, { nDone, value })
    return value
  } catch {
    // too few completed trials, or the evaluator failed: show no importance
    const value = Array.from({ length: nObj }, () => [] as [string, number][])
    importanceMemo.set(id, { nDone, value })
    return value
  }
}

export async function loadLiveStudy(id: number): Promise<Study> {
  const d = await get(`api/studies/${id}`)
  const defs: ParamDef[] = (d.union_search_space as Json[]).map((s) => defFrom(s.name, s.distribution))
  const index = new Map(defs.map((p, i) => [p.name, i]))
  const trials = (d.trials as Json[]).map((t) => convertTrial(t, defs, index))
  assignWorkers(trials)
  const base = detailBase(id, d, defs, [])
  return finalizeStudy(base, trials, true)
}

/** Incremental refresh. Returns `prev` itself when nothing changed. */
export async function refreshLiveStudy(prev: Study, full = false): Promise<Study> {
  const firstOpen = prev.trials.findIndex((t) => t.state === "Running" || t.state === "Waiting")
  const after = full ? 0 : firstOpen >= 0 ? firstOpen : prev.trials.length
  const d = await get(`api/studies/${prev.id}?after=${after}`)
  const defs = prev.params.map((p) => structuredClone(p))
  for (const s of d.union_search_space as Json[]) {
    if (!defs.some((p) => p.name === s.name)) defs.push(defFrom(s.name, s.distribution))
  }
  const index = new Map(defs.map((p, i) => [p.name, i]))
  const fresh = (d.trials as Json[]).map((t) => convertTrial(t, defs, index))
  const kept = full ? [] : prev.trials.slice(0, after)
  const trials = [...kept, ...fresh]
  const pad = (t: Trial) => (t.params.length < defs.length ? { ...t, params: [...t.params, ...new Array(defs.length - t.params.length).fill(null)] } : t)
  const merged = defs.length === prev.params.length ? trials : trials.map(pad)

  const nDone = merged.filter((t) => t.state === "Complete").length
  const importance = await fetchImportance(prev.id, nDone, prev.directions.length)

  const unchanged =
    !full &&
    fresh.length === prev.trials.length - after &&
    importance === prev.importance &&
    fresh.every((t, k) => sameTrial(t, prev.trials[after + k])) &&
    defs.length === prev.params.length
  if (unchanged) return prev
  assignWorkers(merged)
  return finalizeStudy(detailBase(prev.id, d, defs, importance), merged, true)
}

function sameTrial(a: Trial, b: Trial | undefined): boolean {
  return !!b && a.state === b.state && a.end === b.end && a.values?.join() === b.values?.join() && a.intermediate.length === b.intermediate.length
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
