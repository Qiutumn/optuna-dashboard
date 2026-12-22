import type { StudySummary, TrialState } from "../types"

/** Sorting and `trials>=100 running>0` style filters for the list of studies. */

const STATE_KEYS: Record<string, TrialState> = { C: "Complete", P: "Pruned", F: "Fail", R: "Running", W: "Waiting" }
export const stateCounts = (s: StudySummary) => {
  const out: Partial<Record<TrialState, number>> = {}
  for (const [k, v] of Object.entries(s.stateCounts)) {
    const st = STATE_KEYS[k]
    out[st] = (out[st] ?? 0) + v
  }
  return out
}

export type SortKey = "id" | "trials" | "running" | "complete" | "best" | "updated" | "name"
export const SORTS: { key: SortKey; label: string }[] = [
  { key: "id", label: "ID" },
  { key: "trials", label: "Trials" },
  { key: "running", label: "Running" },
  { key: "complete", label: "Completed" },
  { key: "best", label: "Best value" },
  { key: "updated", label: "Last update" },
  { key: "name", label: "Name" },
]
export const sortValue = (s: StudySummary, k: SortKey): number | string | null => {
  const c = stateCounts(s)
  switch (k) {
    case "id":
      return s.id
    case "trials":
      return s.nTrials
    case "running":
      return c.Running ?? 0
    case "complete":
      return c.Complete ?? 0
    case "best":
      return s.best
    case "updated":
      return s.lastActivity
    case "name":
      return s.name.toLowerCase()
  }
}

/** `id>10`, `trials>=100`, `running>0`, `id:3..8` … in the search box; the rest is fuzzy text. */
const FILTER_RE = /^(id|trials|n|running|complete|completed|fail|failed|pruned|best)\s*(<=|>=|=|<|>|:)\s*(-?[\d.e+]+)(?:\.\.(-?[\d.e+]+))?$/i
const FILTER_FIELD: Record<string, SortKey | "fail" | "pruned"> = {
  id: "id",
  trials: "trials",
  n: "trials",
  running: "running",
  complete: "complete",
  completed: "complete",
  fail: "fail",
  failed: "fail",
  pruned: "pruned",
  best: "best",
}
export function parseStudyQuery(q: string) {
  const filters: ((s: StudySummary) => boolean)[] = []
  const words: string[] = []
  for (const tok of q.trim().split(/\s+/).filter(Boolean)) {
    const m = FILTER_RE.exec(tok)
    if (!m) {
      words.push(tok)
      continue
    }
    const field = FILTER_FIELD[m[1].toLowerCase()]
    const op = m[2]
    const a = Number(m[3])
    const b = m[4] !== undefined ? Number(m[4]) : null
    const get = (s: StudySummary): number | null => {
      if (field === "fail") return stateCounts(s).Fail ?? 0
      if (field === "pruned") return stateCounts(s).Pruned ?? 0
      return sortValue(s, field) as number | null
    }
    filters.push((s) => {
      const v = get(s)
      if (v === null) return false
      if (b !== null) return v >= Math.min(a, b) && v <= Math.max(a, b)
      return op === "<" ? v < a : op === "<=" ? v <= a : op === ">" ? v > a : op === ">=" ? v >= a : v === a
    })
  }
  return { filters, text: words.join(" ") }
}
