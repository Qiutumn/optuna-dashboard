import { createContext, type ReactNode, useCallback, useContext, useDeferredValue, useMemo } from "react"
import { type FieldInfo, type Filter, parseQuery, studyFields } from "../lib/query"
import { type TrialQuery, TrialSource } from "../lib/trialSource"
import type { Study, Trial } from "../types"
import { useViewState } from "./viewState"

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
  // Kept per study across tab switches, trial pages and visits to other studies.
  const k = `s${study.id}`
  const [queryText, setQueryText] = useViewState(`${k}.query`, "")
  const [brush, setBrushList] = useViewState<Filter[]>(`${k}.brush`, [])
  const [sort, setSort] = useViewState<TrialQuery["sort"]>(`${k}.sort`, { field: "number", desc: true })
  const [storedObjective, setObjective] = useViewState(`${k}.objective`, 0)
  const objective = storedObjective < study.directions.length ? storedObjective : 0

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

  const setBrush = useCallback(
    (field: string, f: Filter | null) => {
      setBrushList((prev) => {
        const old = prev.find((x) => x.field === field)
        // Charts re-apply their saved selection after a redraw; an unchanged range is a no-op.
        if (!f) return old ? prev.filter((x) => x.field !== field) : prev
        if (old && old.op === f.op && JSON.stringify(old.value) === JSON.stringify(f.value) && !old.negate === !f.negate) return prev
        return [...prev.filter((x) => x.field !== field), { ...f, source: "brush" }]
      })
    },
    [setBrushList],
  )
  const clearFilters = useCallback(() => {
    setBrushList([])
    setQueryText("")
  }, [setBrushList, setQueryText])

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
