import { clock } from "../lib/format"
import type { Study, StudySummary } from "../types"
import { fetchSummaries, forgetImportance, loadLiveStudy, probeBackend, refreshLiveStudy } from "./api"
import { NO_RULES, type StudyRules } from "./studyPrefs"
import { loadStudy as loadDemoStudy, studySummaries as demoSummaries } from "./loader"

/**
 * One entry point for data. If a real optuna-dashboard backend answers on
 * `api/meta` the app talks to it; otherwise it falls back to the embedded demo
 * studies so the static build keeps working on its own.
 */
let probe: Promise<boolean> | null = null
export const isLive = () =>
  (probe ??= probeBackend().then((ok) => {
    clock.live = ok
    return ok
  }))

export async function loadSummaries(): Promise<{ summaries: StudySummary[]; rules: StudyRules }> {
  return (await isLive()) ? fetchSummaries() : { summaries: demoSummaries, rules: NO_RULES }
}

export async function loadStudy(id: number): Promise<Study> {
  return (await isLive()) ? loadLiveStudy(id) : loadDemoStudy(id)
}

/** Live backends only; demo studies never change. Returns `prev` when unchanged. */
export async function refreshStudy(prev: Study, full = false): Promise<Study> {
  return prev.live ? refreshLiveStudy(prev, full) : prev
}

/** Full re-read after an edit; importances are recomputed too. */
export async function reloadStudy(prev: Study): Promise<Study> {
  if (!prev.live) return prev
  forgetImportance(prev.id)
  return refreshLiveStudy(prev, true)
}
