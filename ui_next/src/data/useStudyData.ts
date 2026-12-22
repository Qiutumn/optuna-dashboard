import { useCallback, useEffect, useRef, useState } from "react"
import type { Study } from "../types"
import { loadStudy, refreshStudy, reloadStudy } from "./source"

const POLL_MS = 4000

/** Loads a study and, on a live backend, keeps it up to date by polling for changes. */
export function useStudyData(id: number | null) {
  const [state, setState] = useState<{ id: number; study: Study | null; error: string | null } | null>(null)
  const latest = useRef<Study | null>(null)
  latest.current = state?.study ?? null
  const reload = useCallback(async () => {
    const cur = latest.current
    if (!cur) return
    const next = await reloadStudy(cur)
    setState({ id: cur.id, study: next, error: null })
  }, [])
  useEffect(() => {
    if (id === null) return
    let alive = true
    let timer: number | undefined
    setState({ id, study: null, error: null })
    const poll = async (study: Study, n: number) => {
      // Live backends: pick up new/finished trials; every 15th poll re-reads
      // everything in case old trials were edited elsewhere.
      if (!alive || !study.live) return
      if (!document.hidden) {
        try {
          const next = await refreshStudy(study, n % 15 === 14)
          if (!alive) return
          if (next !== study) {
            study = next
            setState({ id, study, error: null })
          }
        } catch {
          /* transient network error: keep the last good data and retry */
        }
      }
      timer = window.setTimeout(() => poll(study, n + 1), POLL_MS)
    }
    loadStudy(id).then(
      (study) => {
        if (!alive) return
        setState({ id, study, error: null })
        // first refresh runs immediately and also fetches parameter importances
        timer = window.setTimeout(() => poll(study, 0), 0)
      },
      (e: Error) => alive && setState({ id, study: null, error: e.message }),
    )
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [id])
  return state && state.id === id ? { ...state, reload } : null
}
