import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { StudyProvider, useStudy } from "../app/studyContext"
import { useViewState } from "../app/viewState"
import { clock, cx, DEMO_NOW, fmtRelative } from "../lib/format"
import { TrialsTable } from "../pages/TrialsTable"
import type { Study } from "../types"
import { Compare, Findings, TrialCard } from "./Inspector"
import { asOf, findings, verdict } from "./model"
import { NextRun } from "./NextRun"
import { type Playback, Record } from "./Record"
import { go, hrefTo, type View } from "./route"
import { Tradeoffs } from "./Tradeoffs"
import { WhatIf } from "./WhatIf"

export const VIEWS: { view: View; label: string; multi?: boolean }[] = [
  { view: "record", label: "Record" },
  { view: "tradeoffs", label: "Trade-offs", multi: true },
  { view: "whatif", label: "What if" },
  { view: "next", label: "Next run" },
  { view: "trials", label: "Trials" },
]
export const viewsFor = (study: Study | null) => VIEWS.filter((v) => !v.multi || (study?.directions.length ?? 1) > 1)

const REPLAY_MS = 9000

/** Holds the replay position; everything below sees the study as of that trial. */
export function StudyView({ study, view, trial, param }: { study: Study; view: View; trial: number | null; param: string | null }) {
  const last = study.trials.length ? study.trials[study.trials.length - 1].number : 0
  const [pos, setPos] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const at = pos === null ? last : Math.min(pos, last)
  const cut = useMemo(() => (at >= last ? study : asOf(study, at)), [study, at, last])

  const from = useRef(0)
  useEffect(() => {
    if (!playing) return
    let raf = 0
    const t0 = performance.now()
    const start = from.current
    const tick = (t: number) => {
      const n = Math.round(start + ((t - t0) / REPLAY_MS) * last)
      if (n >= last) {
        setPos(null)
        setPlaying(false)
        return
      }
      setPos(n)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, last])
  // Replay belongs to the recording; other views always use the whole study unless paused on a trial.
  useEffect(() => {
    if (view !== "record") setPlaying(false)
  }, [view])

  const play: Playback = {
    at,
    last,
    playing,
    seek: (n) => {
      setPlaying(false)
      const v = Math.max(0, Math.min(last, n))
      setPos(v >= last ? null : v)
    },
    toggle: () => {
      from.current = at >= last ? Math.min(5, last) : at
      setPlaying(!playing)
    },
  }
  return (
    <StudyProvider study={cut}>
      <Body view={view} trial={trial} param={param} play={play} whole={study} />
    </StudyProvider>
  )
}

function Tally({ study }: { study: Study }) {
  const c = study.stateCounts
  const part = (n: number, label: string, cls: string) =>
    n > 0 && (
      <span key={label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <span className={cx("size-2 rounded-full", cls)} />
        <b className="num font-semibold">{n.toLocaleString()}</b> {label}
      </span>
    )
  return (
    <div className="flex flex-wrap gap-x-3.5 gap-y-0.5 cond text-[13.5px] text-muted">
      {part(c.Complete, "completed", "bg-accent")}
      {part(c.Pruned, "pruned", "bg-line-strong")}
      {part(c.Fail, "failed", "bg-bad")}
      {part(c.Running, "running", "bg-run pulse-dot")}
      {part(c.Waiting, "queued", "border border-faint")}
      {study.lastActivity > 0 && <span className="whitespace-nowrap">updated {fmtRelative(study.lastActivity)}</span>}
    </div>
  )
}

function Body({ view, trial, param, play, whole }: { view: View; trial: number | null; param: string | null; play: Playback; whole: Study }) {
  const { study, objective, setQueryText } = useStudy()
  const slow = useDeferredValue(study)
  const v = useMemo(() => verdict(study, objective), [study, objective])
  const items = useMemo(() => findings(slow, objective, clock.live && slow === whole ? Date.now() / 1000 : slow === whole ? DEMO_NOW : slow.lastActivity), [slow, objective, whole])
  const [pins, setPins] = useViewState<number[]>(`s${study.id}.pins`, [])
  const [lit, setLit] = useState<string | null>(null)
  const sel = trial === null ? undefined : study.trials.find((t) => t.number === trial)
  const togglePin = useCallback((n: number) => setPins((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n].slice(-4))), [setPins])
  const light = (p: string | null) => {
    setLit(null)
    if (view !== "record") go({ view: "record" })
    if (p) requestAnimationFrame(() => setLit(p))
  }
  useEffect(() => {
    if (!lit) return
    const t = setTimeout(() => setLit(null), 2600)
    return () => clearTimeout(t)
  }, [lit])

  const views = viewsFor(study)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || e.metaKey || e.ctrlKey || e.altKey) return
      const k = Number(e.key)
      if (k >= 1 && k <= views.length) go({ view: views[k - 1].view, param: null })
      else if (e.key === "Escape" && trial !== null) go({ trial: null })
      else if (e.key === "p" && trial !== null) togglePin(trial)
      else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && trial !== null && view !== "trials") {
        const d = e.key === "ArrowRight" ? 1 : -1
        const i = study.trials.findIndex((t) => t.number === trial)
        const next = study.trials[i + d]
        if (i >= 0 && next) go({ trial: next.number }, true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  })

  const side = view === "record" || ((view === "trials" || view === "tradeoffs") && (sel || pins.length > 1))
  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="px-4 pt-3 pb-3 flex flex-wrap items-end gap-x-8 gap-y-2 border-b border-line">
        <div className="min-w-0 flex-1 basis-[520px]">
          <h1 className="verdict text-[clamp(19px,1.9vw,27px)] leading-[1.15]">
            {v.text}
          </h1>
        </div>
        <Tally study={study} />
      </div>
      <nav className="px-2 flex items-center border-b border-line bg-surface-2 overflow-x-auto shrink-0" aria-label="Study views">
        {views.map((x, i) => (
          <a key={x.view} href={hrefTo(study.id, x.view, trial)} aria-current={x.view === view ? "page" : undefined} title={`Press ${i + 1}`} className={cx("px-3 h-10 flex items-center font-semibold border-b-[3px] whitespace-nowrap", x.view === view ? "border-accent" : "border-transparent text-muted hover:text-fg")}>
            {x.label}
          </a>
        ))}
        {play.at < play.last ? (
          <span className="ml-auto px-2 text-[13px] font-semibold text-pen whitespace-nowrap num">
            Showing the study as of trial {play.at.toLocaleString()}
            <button type="button" className="ml-3 text-accent hover:underline" onClick={() => play.seek(play.last)}>
              Back to now
            </button>
          </span>
        ) : (
          study.description && <span className="ml-auto px-2 text-[13px] text-muted truncate max-md:hidden">{study.description}</span>
        )}
      </nav>
      <div className="flex-1 min-h-0 flex">
        <div className="flex-1 min-w-0 min-h-0">
          {view === "record" && <Record whole={whole} play={play} selected={trial} param={param} pins={pins} lit={lit} />}
          {view === "whatif" && <WhatIf trial={trial} />}
          {view === "next" && <NextRun />}
          {view === "tradeoffs" && <Tradeoffs selected={trial} pins={pins} togglePin={togglePin} />}
          {view === "trials" && <TrialsTable selected={trial} />}
        </div>
        {side && (
          <aside className={cx("w-[340px] shrink-0 border-l border-line-strong bg-surface-2 overflow-y-auto min-h-0", sel ? "max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:w-[min(360px,100vw)] max-lg:shadow-2xl" : "max-lg:hidden")}>
            {pins.length > 1 && <Compare study={study} obj={objective} pins={pins} setPins={setPins} />}
            {sel ? <TrialCard key={sel.number} trial={sel} pinned={pins.includes(sel.number)} onPin={() => togglePin(sel.number)} /> : view === "record" && <Findings items={items} onQuery={setQueryText} setLit={light} pinned={pins.length} />}
          </aside>
        )}
      </div>
    </div>
  )
}
