import { createContext, type ReactNode, useCallback, useContext, useDeferredValue, useMemo, useState } from "react"
import { type FieldInfo, type Filter, parseQuery, studyFields } from "../lib/query"
import { type TrialQuery, TrialSource } from "../lib/trialSource"
import type { Study, Trial } from "../types"

/**
 * Per-study view state shared by every tab: the search query, filters set by
 * brushing charts, sort order and the selected objective. Charts and the
 * trials table all read the same filter, so brushing a range on any plot
 * narrows the table and vice versa.
 */
interface StudyState {
  study: Study
  fields: FieldInfo[]
  source: TrialSource
  queryText: string
  setQueryText: (q: string) => void
  queryErrors: string[]
  brush: Filter[]
  setBrush: (field: string, f: Filter | null) => void
  clearFilters: () => void
  sort: TrialQuery["sort"]
  setSort: (s: TrialQuery["sort"]) => void
  query: TrialQuery
  /** trials matching the current query (deferred, for charts) */
  matching: Trial[]
  matchingSet: Set<number>
  isFiltered: boolean
  objective: number
  setObjective: (i: number) => void
}

const Ctx = createContext<StudyState | null>(null)

export function StudyProvider({ study, children }: { study: Study; children: ReactNode }) {
  const fields = useMemo(() => studyFields(study), [study])
  const source = useMemo(() => new TrialSource(study), [study])
  const [queryText, setQueryText] = useState("")
  const [brush, setBrushList] = useState<Filter[]>([])
  const [sort, setSort] = useState<TrialQuery["sort"]>({ field: "number", desc: true })
  const [objective, setObjective] = useState(0)

  const deferredText = useDeferredValue(queryText)
  const parsed = useMemo(() => parseQuery(deferredText, fields), [deferredText, fields])

  const query = useMemo<TrialQuery>(
    () => ({ filters: [...parsed.filters, ...brush], text: parsed.text, sort }),
    [parsed, brush, sort],
  )
  const isFiltered = query.filters.length > 0 || query.text.length > 0

  const matching = useMemo(
    () => (isFiltered ? source.matching({ ...query, sort: { field: "number", desc: false } }) : study.trials),
    [source, query, isFiltered, study],
  )
  const matchingSet = useMemo(() => new Set(matching.map((t) => t.number)), [matching])

  const setBrush = useCallback((field: string, f: Filter | null) => {
    setBrushList((prev) => {
      const rest = prev.filter((x) => x.field !== field)
      return f ? [...rest, { ...f, source: "brush" }] : rest
    })
  }, [])
  const clearFilters = useCallback(() => {
    setBrushList([])
    setQueryText("")
  }, [])

  const value: StudyState = {
    study,
    fields,
    source,
    queryText,
    setQueryText,
    queryErrors: parsed.errors,
    brush,
    setBrush,
    clearFilters,
    sort,
    setSort,
    query,
    matching,
    matchingSet,
    isFiltered,
    objective,
    setObjective,
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useStudy(): StudyState {
  const v = useContext(Ctx)
  if (!v) throw new Error("useStudy outside StudyProvider")
  return v
}
