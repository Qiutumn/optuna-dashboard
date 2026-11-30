import { StudyDetail, Trial } from "./types/optuna"

const sameJSON = (a: unknown, b: unknown): boolean => {
  if (a === b) {
    return true
  }
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

/**
 * Merges a (partial) study detail fetched from the server into the current one.
 *
 * The server only returns trials after `nLocalFixedTrials`. Objects that did not change
 * keep their previous references (structural sharing), so React components and memoized
 * computations (plots, tables, filters, ...) do not re-render or re-compute on every poll.
 * If nothing changed at all, `prev` itself is returned.
 */
export const mergeStudyDetail = (
  prev: StudyDetail | null,
  fetched: StudyDetail,
  nLocalFixedTrials: number
): StudyDetail => {
  if (prev === null || prev.trials.length < nLocalFixedTrials) {
    return fetched
  }

  let changed = prev.trials.length !== nLocalFixedTrials + fetched.trials.length
  const tail: Trial[] = fetched.trials.map((t, i) => {
    const old = prev.trials[nLocalFixedTrials + i]
    if (old !== undefined && sameJSON(old, t)) {
      return old
    }
    changed = true
    return t
  })
  const trials = changed
    ? prev.trials.slice(0, nLocalFixedTrials).concat(tail)
    : prev.trials

  const merged: StudyDetail = { ...fetched, trials }
  const prevRecord = prev as unknown as Record<string, unknown>
  const mergedRecord = merged as unknown as Record<string, unknown>
  for (const key of Object.keys(mergedRecord)) {
    if (key === "trials") {
      continue
    }
    if (sameJSON(prevRecord[key], mergedRecord[key])) {
      mergedRecord[key] = prevRecord[key]
    } else {
      changed = true
    }
  }
  if (Object.keys(prevRecord).length !== Object.keys(mergedRecord).length) {
    changed = true
  }
  return changed ? merged : prev
}

/**
 * Returns the number of leading trials which cannot change anymore (i.e. the index of the
 * first Running or Waiting trial).
 */
export const countFixedTrials = (study: StudyDetail | null | undefined) => {
  if (!study) {
    return 0
  }
  const firstUpdatable = study.trials.findIndex(
    (trial) => trial.state === "Running" || trial.state === "Waiting"
  )
  return firstUpdatable === -1 ? study.trials.length : firstUpdatable
}
