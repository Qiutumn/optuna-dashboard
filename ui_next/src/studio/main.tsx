import "@fontsource-variable/red-hat-text/wght.css"
import "@fontsource-variable/red-hat-display/wght.css"
import "./studio.css"
import { Moon, Search, Sun, Table2, Undo2 } from "lucide-react"
import { StrictMode, useCallback, useEffect, useState, useSyncExternalStore } from "react"
import { createRoot } from "react-dom/client"
import { ReloadCtx } from "../app/reload"
import { navigate, useRoute } from "../app/router"
import { StudyProvider, useStudy } from "../app/studyContext"
import { setTheme, useThemeMode } from "../app/theme"
import { useViewState } from "../app/viewState"
import { CommandPalette } from "../components/CommandPalette"
import { useStudyData } from "../data/useStudyData"
import { cx } from "../lib/format"
import { fieldsOf } from "./fields"
import { Gallery, Side } from "./Nav"
import type { View } from "./scene"
import { firstView, presetsOf, StudyScreen } from "./StudyScreen"
import { useStudyList } from "./studies"

function Actions({ onPalette }: { onPalette: () => void }) {
  const mode = useThemeMode()
  return (
    <>
      <button type="button" className="btn icon plain" onClick={onPalette} aria-label="Search everything" title="Jump to a study, parameter or trial (⌘K)">
        <Search className="size-[18px]" />
      </button>
      <button type="button" className="btn icon plain" onClick={() => setTheme(mode === "dark" ? "light" : "dark")} aria-label={`Use ${mode === "dark" ? "light" : "dark"} theme`} title={`Use ${mode === "dark" ? "light" : "dark"} theme`}>
        {mode === "dark" ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
      </button>
      <a className="btn icon plain" href={`./${window.location.hash}`} aria-label="Open the classic view" title="Classic view">
        <Undo2 className="size-[18px]" />
      </a>
    </>
  )
}

function OpenStudy({ table, trial, param, onMenu, palette, setPalette }: { table: boolean; trial: number | null; param: string | null; onMenu: () => void; palette: boolean; setPalette: (v: boolean) => void }) {
  const { study, objective } = useStudy()
  const [stored, setStored] = useViewState<View | null>(`s${study.id}.studio.view`, null)
  const { by } = fieldsOf(study)
  // Follow the defaults until the reader chooses; drop choices whose field has gone.
  const view = stored && (stored.kind === "parallel" || stored.kind === "scatter" && (by.has(stored.x) && (by.has(stored.y) || stored.y.startsWith("obj:")))) ? stored : firstView(study)
  const set = useCallback((v: Partial<View>) => setStored((p) => ({ ...(p ?? firstView(study)), ...v })), [setStored, study])
  return (
    <>
      <StudyScreen table={table} trial={trial} param={param} onMenu={onMenu} view={view} setViewState={set} actions={<Actions onPalette={() => setPalette(true)} />} />
      <CommandPalette
        open={palette}
        setOpen={setPalette}
        study={study}
        pages={[
          ...presetsOf(study, objective).map((p) => ({ label: p.label, icon: p.icon as never, go: () => { set(p.view); navigate({ page: "study", studyId: study.id, tab: "overview", trial, param: null }) } })),
          { label: "Trials table", icon: Table2, go: () => navigate({ page: "study", studyId: study.id, tab: "trials", trial, param: null }) },
        ]}
        onTrial={(n) => navigate({ page: "study", studyId: study.id, tab: table ? "trials" : "overview", trial: n, param: null })}
      />
    </>
  )
}

const WIDE = window.matchMedia("(min-width: 1100px)")
const onWidth = (f: () => void) => {
  WIDE.addEventListener("change", f)
  return () => WIDE.removeEventListener("change", f)
}

function App() {
  const route = useRoute()
  const id = route.page === "study" ? route.studyId : null
  const data = useStudyData(id)
  const study = data?.study ?? null
  const list = useStudyList()
  const [palette, setPalette] = useState(false)
  // Wide screens remember whether the list is shown; on narrow ones it is a drawer that starts closed.
  const wide = useSyncExternalStore(onWidth, () => WIDE.matches)
  const [docked, setDocked] = useViewState("studio.side", true)
  const [drawer, setDrawer] = useState(false)
  const side = wide ? docked : drawer
  const setSide = wide ? setDocked : setDrawer

  useEffect(() => {
    document.title = study ? `${study.name} · Optuna` : "Optuna studies"
  }, [study])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "[" && !/^(INPUT|SELECT|TEXTAREA)$/.test((e.target as HTMLElement).tagName)) setSide((v) => !v)
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [setSide])

  if (route.page === "list")
    return (
      <>
        <Gallery list={list} actions={<Actions onPalette={() => setPalette(true)} />} />
        <CommandPalette open={palette} setOpen={setPalette} study={null} />
      </>
    )
  return (
    <div className="h-full flex">
      {side && (
        <>
          <button type="button" className="hidden max-[1099px]:block fixed inset-0 z-40 bg-black/40" onClick={() => setSide(false)} aria-label="Close the study list" />
          <div className={cx("h-full shrink-0 max-[1099px]:fixed max-[1099px]:z-50 max-[1099px]:shadow-2xl")}>
            <Side list={list} tab={route.page === "study" && route.tab === "trials" ? "trials" : "overview"} current={id ?? -1} onNavigate={() => !wide && setSide(false)} />
          </div>
        </>
      )}
      {data?.error ? (
        <p className="flex-1 p-12 text-center text-bad">This study could not be loaded: {data.error}</p>
      ) : study ? (
        <ReloadCtx.Provider value={data?.reload ?? (async () => {})}>
          <StudyProvider key={study.id} study={study}>
            <OpenStudy table={route.page === "study" && route.tab === "trials"} trial={route.page === "study" ? route.trial : null} param={route.page === "study" ? route.param : null} onMenu={() => setSide(!side)} palette={palette} setPalette={setPalette} />
          </StudyProvider>
        </ReloadCtx.Provider>
      ) : (
        <div className="flex-1 p-5 grid gap-4 grid-rows-[40px_1fr_200px]">
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      )}
    </div>
  )
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
