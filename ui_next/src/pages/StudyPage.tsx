import { BreakableName } from "../components/BreakableName"
import { LayoutDashboard, SlidersHorizontal, Table2, Waypoints } from "lucide-react"
import { useEffect } from "react"
import { navigate, type Tab } from "../app/router"
import { useStudy } from "../app/studyContext"
import { TrialDrawer } from "../components/TrialDrawer"
import { Tag } from "../components/ui"
import { cx, fmtNum, fmtRelative } from "../lib/format"
import { Explore } from "./Explore"
import { Overview } from "./Overview"
import { ParamExplorer } from "./ParamExplorer"
import { TrialsTable } from "./TrialsTable"

const TABS: { tab: Tab; label: string; icon: typeof Table2; key: string }[] = [
  { tab: "overview", label: "Overview", icon: LayoutDashboard, key: "1" },
  { tab: "trials", label: "Trials", icon: Table2, key: "2" },
  { tab: "params", label: "Parameters", icon: SlidersHorizontal, key: "3" },
  { tab: "explore", label: "Explore", icon: Waypoints, key: "4" },
]

export function StudyPage({ tab, trial, param }: { tab: Tab; trial: number | null; param: string | null }) {
  const { study, isFiltered, matching } = useStudy()
  const selectedTrial = trial !== null ? study.trials.find((t) => t.number === trial) : undefined
  const close = () => navigate({ page: "study", studyId: study.id, tab, trial: null, param }, true)

  // 1-4 switch tabs, esc closes the drawer
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el.tagName === "INPUT" || el.tagName === "SELECT" || el.tagName === "TEXTAREA" || e.metaKey || e.ctrlKey) return
      const t = TABS.find((x) => x.key === e.key)
      if (t) navigate({ page: "study", studyId: study.id, tab: t.tab, trial: null, param: null })
      if (e.key === "Escape" && trial !== null) close()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  return (
    <div className="h-full flex flex-col">
      <div className="shrink-0 border-b border-line bg-surface">
        <div className="px-4 pt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 title={study.name} className="min-w-0 text-[17px] font-semibold tracking-tight leading-snug [overflow-wrap:anywhere]">
            <BreakableName name={study.name} />
          </h1>
          {study.stateCounts.Running > 0 && (
            <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-full bg-run/15 text-run text-[11px] font-medium">
              <span className="size-1.5 rounded-full bg-run pulse-dot" /> live
            </span>
          )}
          <span className="text-muted text-xs">{study.description}</span>
          <div className="ml-auto flex items-center gap-1.5 flex-wrap">
            {Object.entries(study.userAttrs).map(([k, v]) => (
              <Tag key={k}>
                <span className="text-faint mr-1">{k}</span>
                {typeof v === "object" ? JSON.stringify(v) : String(v)}
              </Tag>
            ))}
            <span className="text-faint text-xs ml-1">updated {fmtRelative(study.lastActivity)}</span>
          </div>
        </div>
        <nav className="px-2 mt-2 flex items-center gap-0.5">
          {TABS.map(({ tab: t, label, icon: Icon, key }) => (
            <button
              type="button"
              key={t}
              onClick={() => navigate({ page: "study", studyId: study.id, tab: t, trial: null, param: null })}
              className={cx(
                "relative flex items-center gap-1.5 h-9 px-3 text-[13px] font-medium transition-colors",
                t === tab ? "text-fg" : "text-muted hover:text-fg",
              )}
              title={`${label} (${key})`}
            >
              <Icon className="size-4" />
              {label}
              {t === "trials" && <span className="text-faint num text-[11px]!">{fmtNum(isFiltered ? matching.length : study.trials.length)}</span>}
              {t === "params" && <span className="text-faint num text-[11px]!">{study.params.length}</span>}
              {t === tab && <span className="absolute left-2 right-2 -bottom-px h-0.5 rounded-full bg-accent" />}
            </button>
          ))}
        </nav>
      </div>
      <div className="flex-1 min-h-0 flex">
        <div className="flex-1 min-w-0 min-h-0">
          {tab === "overview" && <Overview />}
          {tab === "trials" && <TrialsTable selected={trial} />}
          {tab === "params" && <ParamExplorer param={param} />}
          {tab === "explore" && <Explore />}
        </div>
        {selectedTrial && (
          <div className="w-[440px] max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:w-[min(440px,100vw)] max-lg:shadow-2xl shrink-0 min-h-0">
            <TrialDrawer key={selectedTrial.number} trial={selectedTrial} onClose={close} />
          </div>
        )}
      </div>
    </div>
  )
}
