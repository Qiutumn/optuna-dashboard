import "./index.css"
import { StrictMode, useCallback, useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { href, useRoute } from "./app/router"
import { StudyProvider } from "./app/studyContext"
import { CommandPalette } from "./components/CommandPalette"
import { Shell } from "./components/Shell"
import { loadStudy, refreshStudy, reloadStudy } from "./data/source"
import { ReloadCtx } from "./app/reload"
import { StudyList } from "./pages/StudyList"
import { StudyPage } from "./pages/StudyPage"
import type { Study } from "./types"

const POLL_MS = 4000

function useStudyData(id: number | null) {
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

function LoadingStudy() {
  return (
    <div className="p-4 space-y-4">
      <div className="skeleton h-20 w-full" />
      <div className="grid grid-cols-3 gap-4">
        <div className="skeleton h-80 col-span-2" />
        <div className="skeleton h-80" />
      </div>
    </div>
  )
}

function App() {
  const route = useRoute()
  const [palette, setPalette] = useState(false)
  const studyId = route.page === "study" ? route.studyId : null
  const data = useStudyData(studyId)
  const study = data?.study ?? null

  useEffect(() => {
    document.title = study && route.page === "study" ? `${study.name} · Optuna` : "Optuna Dashboard"
  }, [study, route.page])

  const crumbs =
    route.page === "list"
      ? [{ label: "Studies" }]
      : [{ label: "Studies", href: href({ page: "list" }) }, { label: study?.name ?? `Study #${studyId}` }]

  return (
    <>
      <Shell crumbs={crumbs} onOpenPalette={() => setPalette(true)}>
        {route.page === "list" ? (
          <StudyList />
        ) : data?.error ? (
          <div className="p-10 text-center text-bad">{data.error}</div>
        ) : study ? (
          <ReloadCtx.Provider value={data?.reload ?? (async () => {})}>
            <StudyProvider key={study.id} study={study}>
              <StudyPage tab={route.tab} trial={route.trial} param={route.param} />
            </StudyProvider>
          </ReloadCtx.Provider>
        ) : (
          <LoadingStudy />
        )}
      </Shell>
      <CommandPalette open={palette} setOpen={setPalette} study={route.page === "study" ? study : null} />
    </>
  )
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
