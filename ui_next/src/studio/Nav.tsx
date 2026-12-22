import { ArrowDownUp, LayoutGrid, Pin, Plus, Search, X } from "lucide-react"
import { href } from "../app/router"
import { BreakableName } from "../components/BreakableName"
import { RulesPanel, StudyActions } from "../components/StudyMarks"
import { COLOR_VALUE } from "../data/studyPrefs"
import { cx, fmtNum, fmtRelative } from "../lib/format"
import { SORTS, type SortKey, stateCounts } from "../lib/studyQuery"
import type { StudySummary } from "../types"
import { type StudyList, Thumb, usePreview } from "./studies"

export function Mark() {
  return (
    <svg viewBox="0 0 28 28" className="size-7 shrink-0" aria-hidden="true">
      <circle cx="6" cy="8" r="3" fill="#8aa6ea" />
      <circle cx="12.5" cy="15" r="3.4" fill="#b3c8fb" />
      <circle cx="6.5" cy="21" r="2.4" fill="#5c78bf" />
      <circle cx="21" cy="20" r="5" fill="#ff3d7f" />
      <circle cx="20" cy="7.5" r="2.4" fill="#5c78bf" />
    </svg>
  )
}

const best = (s: StudySummary) => (s.directions.length > 1 ? `${s.directions.length} objectives` : s.best === null ? "no result" : fmtNum(s.best, 5))

function SearchBox({ list, id, className }: { list: StudyList; id: string; className?: string }) {
  return (
    <label className={cx("flex items-center gap-2 h-9 px-3 rounded-lg bg-side-2 text-side-muted focus-within:ring-2 focus-within:ring-white/60", className)}>
      <Search className="size-4 shrink-0" />
      <input id={id} value={list.q} onChange={(e) => list.setQ(e.target.value)} placeholder="Name, or trials>100" aria-label="Search studies" className="flex-1 min-w-0 bg-transparent text-white placeholder:text-side-muted outline-none!" />
      {list.q && (
        <button type="button" onClick={() => list.setQ("")} aria-label="Clear search">
          <X className="size-4" />
        </button>
      )}
    </label>
  )
}

function SortBox({ list, id }: { list: StudyList; id: string }) {
  return (
    <span className="relative inline-flex items-center text-side-muted hover:text-white">
      <ArrowDownUp className="size-3.5 absolute left-2 pointer-events-none" />
      <select
        id={id}
        aria-label="Sort studies"
        value={`${list.sort.key}:${list.sort.desc}`}
        onChange={(e) => {
          const [key, desc] = e.target.value.split(":")
          list.setSort({ key: key as SortKey, desc: desc === "true" })
        }}
        className="appearance-none h-9 pl-7 pr-2 rounded-lg bg-transparent hover:bg-side-2 text-[13px] font-semibold cursor-pointer max-w-44 text-ellipsis [&>option]:bg-side [&>option]:text-white"
      >
        {SORTS.flatMap((x) =>
          [true, false].map((d) => (
            <option key={`${x.key}${d}`} value={`${x.key}:${d}`}>
              {x.label}, {x.key === "name" ? (d ? "Z to A" : "A to Z") : x.key === "id" ? (d ? "newest first" : "oldest first") : d ? "high to low" : "low to high"}
            </option>
          )),
        )}
      </select>
    </span>
  )
}

/** The studies stay one click away while you work in one of them. */
export function Side({ list, current, tab, onNavigate }: { list: StudyList; current: number; /** kept when switching studies */ tab: "overview" | "trials"; onNavigate: () => void }) {
  return (
    <nav className="side h-full w-[272px] shrink-0 flex flex-col" aria-label="Studies">
      <div className="px-3 pt-3 pb-2 flex flex-col gap-2">
        <a href={href({ page: "list" })} className="flex items-center gap-2.5 h-9 px-1 rounded-lg font-display font-bold text-[17px]">
          <Mark /> Optuna
          <span className="ml-auto inline-flex items-center gap-1.5 text-[13px] font-semibold text-side-muted hover:text-white">
            <LayoutGrid className="size-4" /> All studies
          </span>
        </a>
        <SearchBox list={list} id="side-search" />
        <div className="flex items-center justify-between -mx-1">
          <SortBox list={list} id="side-sort" />
          <span className="text-[13px] text-side-muted pr-2 num">{list.items.length}</span>
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-3">
        {list.items.map((s) => {
          const m = list.marks.get(s.id)
          const c = stateCounts(s)
          const on = s.id === current
          return (
            <div key={s.id} className="relative group">
              <a
                href={href({ page: "study", studyId: s.id, tab, trial: null, param: null })}
                onClick={onNavigate}
                aria-current={on ? "page" : undefined}
                title={s.name}
                className={cx("block pl-3.5 pr-2.5 py-2 rounded-lg relative", on ? "bg-white text-[#0b1631]" : "hover:bg-side-2", m?.hidden && "opacity-50")}
              >
                {m?.color && <span className="absolute left-1 top-2.5 bottom-2.5 w-1 rounded-full" style={{ background: COLOR_VALUE[m.color] }} />}
                <span className="font-semibold text-[14px] leading-[1.25] line-clamp-2 [overflow-wrap:anywhere]">
                  {m?.pinned && <Pin className="inline size-3 mr-1 -mt-0.5 fill-current" aria-label="Pinned" />}
                  <BreakableName name={s.name} />
                </span>
                <span className={cx("mt-0.5 flex items-center gap-2.5 text-[13px] num", on ? "text-[#4b5776]" : "text-side-muted")}>
                  <span className={cx("font-semibold", on ? "text-[#d8004f]" : "text-white/90")}>{best(s)}</span>
                  <span>{s.nTrials.toLocaleString()} {s.nTrials === 1 ? "trial" : "trials"}</span>
                  {!!c.Running && (
                    <span className="ml-auto inline-flex items-center gap-1">
                      <span className="size-1.5 rounded-full bg-current pulse-dot" /> {c.Running} running
                    </span>
                  )}
                </span>
              </a>
              <StudyActions s={s} mark={m as never} className={cx("absolute right-1 bottom-1 dark rounded-md bg-side-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-md:hidden", on && "hidden")} />
            </div>
          )
        })}
        {!list.items.length && !list.loading && <p className="px-3 py-6 text-side-muted">No study matches.</p>}
      </div>
    </nav>
  )
}

function Card({ s, list }: { s: StudySummary; list: StudyList }) {
  const { ref, study } = usePreview(s)
  const m = list.marks.get(s.id)
  const c = stateCounts(s)
  const color = m?.color ? COLOR_VALUE[m.color] : null
  return (
    <div className={cx("relative group", m?.hidden && "opacity-55")}>
      <a
        ref={ref}
        href={href({ page: "study", studyId: s.id, tab: "overview", trial: null, param: null })}
        className="flex flex-col h-full rounded-2xl bg-surface-2 hover:bg-accent-soft transition-colors overflow-hidden"
      >
        <div className="px-4 pt-3.5 flex items-start gap-3">
          <h2 className="min-w-0 flex-1 font-bold text-[16px] leading-[1.25] line-clamp-3 [overflow-wrap:anywhere]" title={s.name}>
            {color && <span className="inline-block size-2.5 rounded-full mr-1.5" style={{ background: color }} />}
            {m?.pinned && <Pin className="inline size-3.5 mr-1 -mt-0.5 fill-current text-accent" aria-label="Pinned" />}
            <BreakableName name={s.name} />
          </h2>
        </div>
        <div className="h-[136px] mt-auto pt-1 pb-1.5">
          {s.nTrials === 0 ? <div className="h-full grid place-items-center text-faint">No trials yet</div> : s.nTrials > 20_000 ? <div className="h-full grid place-items-center text-faint">Too large for a preview</div> : <Thumb study={study} />}
        </div>
        <div className="px-4 pb-3.5 flex items-end gap-3">
          <div className="min-w-0">
            <div className={cx("font-display font-bold text-[22px] leading-none num", s.best === null || s.directions.length > 1 ? "text-fg" : "text-hot")}>{s.directions.length > 1 ? (study ? `${study.bestTrials.length} on the front` : best(s)) : best(s)}</div>
            <div className="text-muted text-[13px] mt-1.5 truncate">{s.directions.length > 1 ? `${s.directions.length} objectives` : `${s.directions[0] === "minimize" ? "lowest" : "highest"} ${s.objectiveNames[0]}`}</div>
          </div>
          <div className="ml-auto text-right text-[13px] text-muted shrink-0">
            {c.Running ? (
              <span className="inline-flex items-center gap-1.5 text-run font-semibold">
                <span className="size-2 rounded-full bg-current pulse-dot" /> {c.Running} running
              </span>
            ) : s.lastActivity > 0 ? (
              fmtRelative(s.lastActivity)
            ) : (
              "not started"
            )}
            <div className="num">{s.nTrials.toLocaleString()} trials</div>
          </div>
        </div>
      </a>
      <StudyActions s={s} mark={m as never} className="absolute right-2 top-2 rounded-lg bg-surface shadow-md opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-md:hidden" />
    </div>
  )
}

export function Gallery({ list, actions }: { list: StudyList; actions: React.ReactNode }) {
  const running = list.all.reduce((a, s) => a + (stateCounts(s).Running ?? 0), 0)
  const n = list.all.length - list.nHidden
  return (
    <div className="h-full overflow-y-auto">
      <header className="side px-[max(20px,3vw)] pt-4 pb-6">
        <div className="flex items-center gap-2.5 h-9">
          <Mark />
          <span className="font-display font-bold text-[17px]">Optuna</span>
          <div className="ml-auto dark flex items-center gap-1">{actions}</div>
        </div>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4 mt-7">
          <div className="mr-auto">
            <h1 className="font-bold text-[40px] leading-none tracking-[-0.02em]">{list.loading ? "Studies" : `${n} ${n === 1 ? "study" : "studies"}`}</h1>
            <p className="text-side-muted text-[15px] mt-2.5">
              {list.live ? "" : "Demo data. "}
              {running ? `${running.toLocaleString()} trials running now.` : "Nothing is running."}
              {list.nHidden > 0 && (
                <button type="button" className="ml-2 underline underline-offset-3 hover:text-white" onClick={() => list.setShowHidden(!list.showHidden)}>
                  {list.showHidden ? "Hide" : "Show"} {list.nHidden} hidden
                </button>
              )}
            </p>
          </div>
          <div className="dark flex flex-wrap items-center gap-2 text-fg">
            <SearchBox list={list} id="study-search" className="w-72 max-w-full" />
            <SortBox list={list} id="study-sort" />
            <RulesPanel studies={list.all} rules={list.rules} prefs={list.prefs} showHidden={list.showHidden} setShowHidden={list.setShowHidden} nHidden={list.nHidden} />
          </div>
        </div>
      </header>
      <div className="px-[max(20px,3vw)] py-6 grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,290px),1fr))]">
        {list.loading && [0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="skeleton h-[250px]" />)}
        {list.items.map((s) => (
          <Card key={s.id} s={s} list={list} />
        ))}
      </div>
      {list.error && <p className="px-8 text-bad">The studies could not be loaded: {list.error}</p>}
      {!list.loading && !list.items.length && !list.error && (
        <p className="py-16 text-center text-muted text-[15px]">
          {list.q ? (
            `No study matches “${list.q}”.`
          ) : (
            <>
              <Plus className="inline size-4 -mt-0.5" /> This storage has no studies yet. They appear here once a script creates one.
            </>
          )}
        </p>
      )}
    </div>
  )
}
