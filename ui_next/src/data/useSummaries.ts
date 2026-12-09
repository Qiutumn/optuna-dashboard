import { useEffect, useState } from "react"
import type { StudySummary } from "../types"
import { isLive, loadSummaries } from "./source"
import { NO_RULES, type StudyRules } from "./studyPrefs"

export function useSummaries() {
  const [state, setState] = useState<{
    summaries: StudySummary[]
    rules: StudyRules
    loading: boolean
    error: string | null
    live: boolean
  }>({
    summaries: [],
    rules: NO_RULES,
    loading: true,
    error: null,
    live: false,
  })
  useEffect(() => {
    let alive = true
    let timer: number | undefined
    const tick = async () => {
      try {
        const [{ summaries, rules }, live] = await Promise.all([loadSummaries(), isLive()])
        if (!alive) return
        setState({ summaries, rules, loading: false, error: null, live })
        if (live) timer = window.setTimeout(tick, 10_000)
      } catch (e) {
        if (alive) setState((s) => ({ ...s, loading: false, error: (e as Error).message }))
      }
    }
    tick()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [])
  return state
}
