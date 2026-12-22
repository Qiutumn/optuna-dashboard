import { markStudy, useStudyPrefs } from "../data/studyPrefs"
import { BreakableName } from "./BreakableName"
import { Command } from "cmdk"
import { BarChart3, FlaskConical, Hash, LayoutDashboard, Moon, SlidersHorizontal, Table2, Waypoints } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { navigate, type Tab } from "../app/router"
import { setTheme, useThemeMode } from "../app/theme"
import { useSummaries } from "../data/useSummaries"
import { fmtNum } from "../lib/format"
import type { Study } from "../types"

const TAB_ITEMS: { tab: Tab; label: string; icon: typeof Table2 }[] = [
  { tab: "overview", label: "Overview", icon: LayoutDashboard },
  { tab: "trials", label: "Trials", icon: Table2 },
  { tab: "params", label: "Parameters", icon: SlidersHorizontal },
  { tab: "explore", label: "Explore", icon: Waypoints },
]

export function CommandPalette({
  open,
  setOpen,
  study,
  pages,
  onTrial,
}: {
  open: boolean
  setOpen: (o: boolean) => void
  study: Study | null
  /** study pages to list instead of this UI's own tabs */
  pages?: { label: string; icon: typeof Table2; go: () => void }[]
  /** opens a trial; by default in the trials tab */
  onTrial?: (n: number) => void
}) {
  const { summaries: allSummaries, rules } = useSummaries()
  const [search, setSearch] = useState("")
  const prefs = useStudyPrefs()
  // Hidden studies stay out of the palette unless searched for by name; pinned ones come first.
  const studySummaries = useMemo(() => {
    const marked = allSummaries.map((s) => [s, markStudy(s, rules, prefs)] as const)
    const q = search.trim().toLowerCase()
    return marked
      .filter(([s, m]) => !m.hidden || (q.length >= 3 && s.name.toLowerCase().includes(q)))
      .sort(([, a], [, b]) => Number(b.pinned) - Number(a.pinned))
      .map(([s]) => s)
  }, [allSummaries, rules, prefs, search])
  const mode = useThemeMode()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setOpen(!open)
      } else if (e.key === "Escape" && open) {
        setOpen(false)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, setOpen])

  useEffect(() => {
    if (!open) setSearch("")
  }, [open])

  if (!open) return null
  const go = (fn: () => void) => {
    fn()
    setOpen(false)
  }
  const trialNo = /^#?(\d+)$/.exec(search.trim())
  const trialHit = study && trialNo ? study.trials.find((t) => t.number === Number(trialNo[1])) : undefined

  const itemCls =
    "flex items-center gap-2.5 min-h-9 py-1.5 px-3 rounded-md text-[13px] leading-snug cursor-pointer text-fg [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted"
  const groupCls =
    "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-faint"

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-start justify-center pt-[12vh] px-4" onMouseDown={() => setOpen(false)}>
      <Command
        label="Command palette"
        className="w-full max-w-xl rounded-xl border border-line-strong bg-surface shadow-2xl overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
        loop
      >
        <Command.Input
          autoFocus
          value={search}
          onValueChange={setSearch}
          placeholder={study ? `Search ${study.name}: trial #, parameter, page…` : "Search studies and actions…"}
          className="w-full h-12 px-4 bg-transparent border-b border-line outline-none text-[14px] placeholder:text-faint"
        />
        <Command.List className="max-h-[60vh] overflow-y-auto p-1.5">
          <Command.Empty className="py-8 text-center text-faint text-[13px]">No results.</Command.Empty>
          {study && trialHit && (
            <Command.Group heading="Trial" className={groupCls}>
              <Command.Item
                value={`trial ${trialHit.number}`}
                className={itemCls}
                onSelect={() => go(() => (onTrial ? onTrial(trialHit.number) : navigate({ page: "study", studyId: study.id, tab: "trials", trial: trialHit.number, param: null })))}
              >
                <Hash />
                Open trial #{trialHit.number}
                <span className="ml-auto text-faint num">{trialHit.state}</span>
              </Command.Item>
            </Command.Group>
          )}
          {study && (
            <Command.Group heading={study.name} className={groupCls}>
              {(pages ?? TAB_ITEMS.map(({ tab, label, icon }) => ({ label, icon, go: () => navigate({ page: "study", studyId: study.id, tab, trial: null, param: null }) }))).map(({ label, icon: Icon, go: open }) => (
                <Command.Item key={label} value={`go ${label}`} className={itemCls} onSelect={() => go(open)}>
                  <Icon />
                  Go to {label}
                </Command.Item>
              ))}
            </Command.Group>
          )}
          {study && (
            <Command.Group heading="Parameters" className={groupCls}>
              {study.params.map((p) => (
                <Command.Item
                  key={p.name}
                  value={`param ${p.name}`}
                  className={itemCls}
                  onSelect={() => go(() => navigate({ page: "study", studyId: study.id, tab: "params", trial: null, param: p.name }))}
                >
                  <SlidersHorizontal />
                  <span className="font-mono text-[12px]">{p.name}</span>
                  <span className="ml-auto text-faint text-xs">{p.type}</span>
                </Command.Item>
              ))}
            </Command.Group>
          )}
          <Command.Group heading="Studies" className={groupCls}>
            {studySummaries.map((s) => (
              <Command.Item
                key={s.id}
                value={`study ${s.name} ${s.tags.join(" ")}`}
                className={itemCls}
                onSelect={() => go(() => navigate({ page: "study", studyId: s.id, tab: "overview", trial: null, param: null }))}
              >
                {s.directions.length > 1 ? <Waypoints /> : <FlaskConical />}
                <span title={s.name} className="min-w-0 [overflow-wrap:anywhere]">
                  <BreakableName name={s.name} />
                </span>
                <span className="ml-auto shrink-0 pl-2 text-faint num whitespace-nowrap">{fmtNum(s.nTrials)} trials</span>
              </Command.Item>
            ))}
          </Command.Group>
          <Command.Group heading="Actions" className={groupCls}>
            <Command.Item value="toggle theme dark light" className={itemCls} onSelect={() => go(() => setTheme(mode === "dark" ? "light" : "dark"))}>
              <Moon />
              Switch to {mode === "dark" ? "light" : "dark"} theme
            </Command.Item>
            <Command.Item value="all studies home" className={itemCls} onSelect={() => go(() => navigate({ page: "list" }))}>
              <BarChart3 />
              All studies
            </Command.Item>
          </Command.Group>
        </Command.List>
        <div className="flex items-center gap-3 h-9 px-3 border-t border-line text-[11px] text-faint">
          <span>↑↓ navigate</span>
          <span>↵ open</span>
          <span>esc close</span>
          <span className="ml-auto">Tip: type a trial number like 1203</span>
        </div>
      </Command>
    </div>
  )
}
