import type { Study, Trial } from "../types"
import { type Filter, fieldValue, matchFilter, searchText } from "./query"

/**
 * Paginated access to trials, shaped like a server API
 * (`GET /trials?offset&limit&filter&sort`). The prototype answers from the
 * embedded data with a small simulated latency so the auto-loading table
 * behaves exactly as it would against a remote backend.
 */
export interface TrialQuery {
  filters: Filter[]
  text: { word: string; negate: boolean }[]
  sort: { field: string; desc: boolean }
}

export interface TrialPage {
  rows: Trial[]
  total: number
}

export const SIMULATED_LATENCY_MS = 90
export const PAGE_SIZE = 100

export class TrialSource {
  private readonly study: Study
  private readonly text: string[]
  private lastKey = ""
  private lastIndex: Trial[] = []

  constructor(study: Study) {
    this.study = study
    this.text = study.trials.map((t) => searchText(study, t))
  }

  /** Synchronous count, used for instant "N matches" feedback while typing. */
  count(q: TrialQuery): number {
    return this.resolve(q).length
  }

  /** All matching trials (for charts that highlight the filtered subset). */
  matching(q: TrialQuery): Trial[] {
    return this.resolve(q)
  }

  async page(q: TrialQuery, offset: number, limit = PAGE_SIZE, signal?: AbortSignal): Promise<TrialPage> {
    // Only the offline demo fakes latency; with a backend the data is already local.
    if (!this.study.live) await new Promise((r) => setTimeout(r, SIMULATED_LATENCY_MS * (0.6 + Math.random() * 0.8)))
    if (signal?.aborted) throw new DOMException("aborted", "AbortError")
    const idx = this.resolve(q)
    return { rows: idx.slice(offset, offset + limit), total: idx.length }
  }

  private resolve(q: TrialQuery): Trial[] {
    const key = JSON.stringify(q)
    if (key === this.lastKey) return this.lastIndex
    const { study } = this
    let rows = study.trials.filter((t, i) => {
      for (const f of q.filters) if (!matchFilter(fieldValue(study, t, f.field), f)) return false
      for (const w of q.text) if (this.text[i].includes(w.word) === w.negate) return false
      return true
    })
    const { field, desc } = q.sort
    if (!(field === "number" && !desc)) {
      const dir = desc ? -1 : 1
      const keyed = rows.map((t) => ({ t, k: fieldValue(study, t, field) }))
      keyed.sort((a, b) => {
        // nulls always last, regardless of direction
        if (a.k === null) return b.k === null ? a.t.number - b.t.number : 1
        if (b.k === null) return -1
        if (a.k < b.k) return -dir
        if (a.k > b.k) return dir
        return a.t.number - b.t.number
      })
      rows = keyed.map((x) => x.t)
    }
    this.lastKey = key
    this.lastIndex = rows
    return rows
  }
}
