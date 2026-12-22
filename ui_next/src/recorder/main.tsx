import "./recorder.css"
import { FlaskConical, Moon, Search, Sun, Table2, Waves, Wand2, Waypoints } from "lucide-react"
import { StrictMode, useEffect, useState } from "react"
import { createRoot } from "react-dom/client"
import { ReloadCtx } from "../app/reload"
import { setTheme, useThemeMode } from "../app/theme"
import { BreakableName } from "../components/BreakableName"
import { CommandPalette } from "../components/CommandPalette"
import { useStudyData } from "../data/useStudyData"
import type { Study } from "../types"
import { Home } from "./Home"
import { go, useRoute, type View } from "./route"
import { StudyView, viewsFor } from "./StudyView"

const ICON: Record<View, typeof Table2> = { record: Waves, whatif: FlaskConical, next: Wand2, tradeoffs: Waypoints, trials: Table2 }

function Header({ study, onSearch }: { study: Study | null; onSearch: () => void }) {
  const mode = useThemeMode()
  const route = useRoute()
  return (
    <header className="h-12 shrink-0 flex items-center gap-3 px-4 bg-surface border-b border-line-strong">
      <a href="#/" className="flex items-center gap-2 font-semibold text-[16px]" aria-label="All studies">
        <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true">
          <path d="M2 5h20M2 12h20M2 19h20" stroke="var(--color-line-strong)" strokeWidth="1.5" />
          <path d="M2 4.5h4v7h6v5h10" fill="none" stroke="var(--color-pen)" strokeWidth="2.6" />
          <circle cx="12" cy="16.5" r="2.6" fill="var(--color-accent)" />
        </svg>
        <span className="max-sm:hidden">Optuna</span>
      </a>
      {route.page === "study" && (
        <span className="min-w-0 flex items-baseline gap-2 before:content-['/'] before:text-faint">
          <span className="font-semibold truncate" title={study?.name}>
            {study ? <BreakableName name={study.name} /> : `Study ${route.studyId}`}
          </span>
        </span>
      )}
      <div className="ml-auto flex items-center gap-1">
        <button type="button" className="btn quiet" onClick={onSearch}>
          <Search className="size-4" />
          <span className="max-md:hidden">Jump to</span>
          <kbd className="cond text-[12px] text-faint max-md:hidden">⌘K</kbd>
        </button>
        <a className="btn quiet max-md:hidden" href={`./${window.location.hash}`} title="Open this page in the other dashboard UI">
          Classic view
        </a>
        <button type="button" className="btn quiet icon" onClick={() => setTheme(mode === "dark" ? "light" : "dark")} aria-label={mode === "dark" ? "Use light theme" : "Use dark theme"} title={mode === "dark" ? "Use light theme" : "Use dark theme"}>
          {mode === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </button>
      </div>
    </header>
  )
}

function App() {
  const route = useRoute()
  const [palette, setPalette] = useState(false)
  const data = useStudyData(route.page === "study" ? route.studyId : null)
  const study = data?.study ?? null
  useEffect(() => {
    document.title = study && route.page === "study" ? `${study.name} · Optuna` : "Optuna studies"
  }, [study, route.page])
  return (
    <div className="h-full flex flex-col">
      <Header study={study} onSearch={() => setPalette(true)} />
      <main className="flex-1 min-h-0">
        {route.page === "list" ? (
          <Home />
        ) : data?.error ? (
          <p className="p-10 text-center text-bad">This study could not be loaded: {data.error}</p>
        ) : study && data ? (
          <ReloadCtx.Provider value={data.reload}>
            <StudyView key={study.id} study={study} view={route.view} trial={route.trial} param={route.param} />
          </ReloadCtx.Provider>
        ) : (
          <div className="p-4 space-y-3">
            <div className="skeleton h-9 w-2/3" />
            <div className="skeleton h-52" />
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="skeleton h-14" />
            ))}
          </div>
        )}
      </main>
      <CommandPalette
        open={palette}
        setOpen={setPalette}
        study={route.page === "study" ? study : null}
        pages={viewsFor(study).map((v) => ({ label: v.label, icon: ICON[v.view], go: () => go({ view: v.view, param: null }) }))}
        onTrial={(n) => go({ trial: n })}
      />
    </div>
  )
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
