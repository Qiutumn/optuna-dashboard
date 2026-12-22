import { Pin, Search } from "lucide-react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { BreakableName } from "../components/BreakableName"
import { RulesPanel, StudyActions } from "../components/StudyMarks"
import { loadStudy } from "../data/source"
import { COLOR_VALUE, markStudy, type StudyMark, useStudyPrefs } from "../data/studyPrefs"
import { useSummaries } from "../data/useSummaries"
import { cx, fmtNum, fmtRelative } from "../lib/format"
import { parseStudyQuery, SORTS, type SortKey, sortValue, stateCounts } from "../lib/studyQuery"
import { bestSoFar, objectiveValue, quantiles, sign } from "../lib/stats"
import type { Study, StudySummary } from "../types"
import { quality, step, verdict } from "./model"
import { canvasColors, context, usePalette, useSize } from "./paint"
import { hrefTo } from "./route"

/** All studies as strips from the recorder: each row is the study's own objective track. */

const MAX_STRIP = 20_000
// A few studies at a time: a strip is a preview and must not flood the backend.
const PARALLEL = 4
let active = 0
const waiting: (() => Promise<void>)[] = []
function pump() {
  while (active < PARALLEL && waiting.length) {
    active++
    waiting.shift()?.().finally(() => {
      active--
      pump()
    })
  }
}
const strips = new Map<string, Study>()
function useStrip(s: StudySummary, visible: boolean): Study | null {
  const key = `${s.id}|${s.nTrials}|${s.lastActivity}`
  const [, tick] = useState(0)
  useEffect(() => {
    if (!visible || strips.has(key) || s.nTrials === 0 || s.nTrials > MAX_STRIP) return
    let alive = true
    waiting.push(async () => {
      if (!alive) return
      try {
        const st = await loadStudy(s.id)
        for (const k of strips.keys()) if (k.startsWith(`${s.id}|`)) strips.delete(k)
        strips.set(key, st)
        if (alive) tick((n) => n + 1)
      } catch {
        /* the row keeps its summary numbers */
      }
    })
    pump()
    return () => {
      alive = false
    }
  }, [key, visible, s.id, s.nTrials])
  return strips.get(key) ?? [...strips].find(([k]) => k.startsWith(`${s.id}|`))?.[1] ?? null
}

function Strip({ study }: { study: Study | null }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const cv = useRef<HTMLCanvasElement>(null)
  const { mode } = usePalette()
  useEffect(() => {
    const ctx = context(cv.current, w, h)
    if (!ctx || !study) return
    const c = canvasColors(mode)
    const last = Math.max(1, study.trials[study.trials.length - 1]?.number ?? 1)
    const x = (n: number) => 4 + (n / last) * (w - 8)
    ctx.strokeStyle = c.line
    ctx.beginPath()
    for (let k = 0; k <= 10; k++) {
      const px = Math.round(4 + (k / 10) * (w - 8)) + 0.5
      ctx.moveTo(px, 0)
      ctx.lineTo(px, h)
    }
    ctx.stroke()
    const { ranked, top } = quality(study, 0)
    for (const t of study.trials) {
      if (t.state === "Complete") continue
      ctx.fillStyle = t.state === "Pruned" ? c.lineStrong : t.state === "Fail" ? c.bad : t.state === "Running" ? c.run : c.faint
      ctx.fillRect(x(t.number) - 0.5, h - 5, t.state === "Pruned" ? 1 : 2, 5)
    }
    if (!ranked.length) return
    const s = sign(study.directions[0])
    const vs = ranked.map((t) => s * (objectiveValue(t, 0) as number))
    const hi = Math.max(quantiles(vs, [0.93])[0], vs[0] + 1e-12)
    // Better is always up here, so strips can be read against each other.
    const y = (v: number) => 6 + (Math.min(1, Math.max(0, (s * v - vs[0]) / (hi - vs[0])))) * (h - 20)
    for (const t of [...ranked].reverse()) {
      ctx.fillStyle = c.ramp[step(top.get(t.number) ?? 1)]
      ctx.beginPath()
      ctx.arc(x(t.number), y(objectiveValue(t, 0) as number), 1.6, 0, 7)
      ctx.fill()
    }
    if (study.directions.length === 1) {
      ctx.strokeStyle = c.pen
      ctx.lineWidth = 2
      ctx.beginPath()
      let py = 0
      bestSoFar(study, 0).forEach(([n, v], k) => {
        if (k) ctx.lineTo(x(n), py)
        else ctx.moveTo(x(n), y(v))
        py = y(v)
        ctx.lineTo(x(n), py)
      })
      ctx.stroke()
    }
  }, [study, w, h, mode])
  return (
    <div ref={ref} className="h-[76px] min-w-0 relative">
      <canvas ref={cv} className="absolute inset-0 size-full" aria-hidden="true" />
    </div>
  )
}

const TREND: Record<string, { label: string; cls: string }> = {
  improving: { label: "Improving", cls: "text-ok" },
  slowing: { label: "Slowing down", cls: "text-warn" },
  flat: { label: "Stopped improving", cls: "text-muted" },
}

function Row({ s, mark }: { s: StudySummary; mark: StudyMark }) {
  const ref = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)
  // Rows on the first screen load at once; the observer only reports after a painted frame.
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect()
    if (r && r.top < window.innerHeight + 200 && r.bottom > -200) setSeen(true)
  }, [])
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "200px" })
    if (ref.current) io.observe(ref.current)
    return () => io.disconnect()
  }, [])
  const study = useStrip(s, seen)
  const c = stateCounts(s)
  const v = study && study.stateCounts.Complete ? verdict(study, 0) : null
  const trend = v ? TREND[v.trend] : undefined
  const names = study?.objectiveNames ?? s.objectiveNames
  const multi = s.directions.length > 1
  return (
    <div ref={ref} className={cx("relative group border-b border-line bg-surface hover:bg-surface-2", mark.hidden && "opacity-55")} style={mark.color ? { background: `color-mix(in oklab, ${COLOR_VALUE[mark.color]} 9%, var(--color-surface))` } : undefined}>
      <a href={hrefTo(s.id)} className="grid grid-cols-[minmax(220px,300px)_minmax(0,1fr)_minmax(190px,230px)] max-md:grid-cols-[minmax(0,1fr)_auto] gap-x-5 gap-y-2 px-5 max-md:px-4 py-3 items-center">
        <div className="min-w-0">
          <h2 className="font-semibold text-[16px] leading-tight [overflow-wrap:anywhere]" title={s.name}>
            {mark.pinned && <Pin className="inline size-3.5 mr-1 -mt-0.5 fill-current text-accent" aria-label="Pinned" />}
            <BreakableName name={s.name} />
          </h2>
          <div className="cond text-[13px] text-muted mt-0.5">
            <span className="num">#{s.id}</span> {s.directions.every((d) => d === s.directions[0]) ? `${s.directions[0]}s ${names.join(", ")}` : names.map((n, i) => `${s.directions[i] === "minimize" ? "min" : "max"} ${n}`).join(", ")}
          </div>
          <div className="cond text-[13px] text-muted mt-1 flex flex-wrap gap-x-2.5">
            <span className="num">{s.nTrials.toLocaleString()} trials</span>
            {!!c.Running && (
              <span className="inline-flex items-center gap-1 text-run font-semibold">
                <span className="size-1.5 rounded-full bg-run pulse-dot" />
                {c.Running} running
              </span>
            )}
            {!!c.Waiting && <span>{c.Waiting} queued</span>}
            {!!c.Fail && <span className="text-bad">{c.Fail} failed</span>}
          </div>
        </div>
        <div className="max-md:order-3 max-md:col-span-2">
          {s.nTrials > MAX_STRIP ? <div className="h-[76px] grid place-items-center text-muted text-[13px]">Too many trials for a preview</div> : s.nTrials === 0 ? <div className="h-[76px] grid place-items-center text-muted text-[13px]">No trials yet</div> : <Strip study={study} />}
        </div>
        <div className="text-right pr-1">
          <div className="num font-semibold text-[22px] leading-none">{multi ? (study ? `${study.bestTrials.length} on front` : `${s.directions.length} objectives`) : fmtNum(s.best, 5)}</div>
          {trend && <div className={cx("text-[13.5px] font-semibold mt-1.5", trend.cls)}>{trend.label}</div>}
          <div className="cond text-[13px] text-muted mt-0.5">{s.lastActivity > 0 ? `updated ${fmtRelative(s.lastActivity)}` : "not started"}</div>
        </div>
      </a>
      <StudyActions s={s} mark={mark} className="absolute right-3 top-1.5 bg-surface-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-md:hidden" />
    </div>
  )
}

const STORE = "optuna-next.studyList.sort"
const loadSort = (): { key: SortKey; desc: boolean } => {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? "null")
    if (v && SORTS.some((x) => x.key === v.key)) return { key: v.key, desc: !!v.desc }
  } catch {
    /* storage unavailable */
  }
  return { key: "id", desc: true }
}

export function Home() {
  const { summaries: all, rules, loading, error, live } = useSummaries()
  const prefs = useStudyPrefs()
  const [q, setQ] = useState("")
  const [sort, setSort] = useState(loadSort)
  const [showHidden, setShowHidden] = useState(false)
  const marks = useMemo(() => new Map(all.map((s) => [s.id, markStudy(s, rules, prefs)])), [all, rules, prefs])
  const nHidden = all.filter((s) => marks.get(s.id)?.hidden).length
  const items = useMemo(() => {
    const p = parseStudyQuery(q)
    const words = p.text.toLowerCase().split(/\s+/).filter(Boolean)
    const d = sort.desc ? -1 : 1
    return all
      .filter((s) => (showHidden || !marks.get(s.id)?.hidden) && p.filters.every((f) => f(s)))
      .filter((s) => words.every((w) => `${s.name} ${s.description} ${s.tags.join(" ")} ${s.objectiveNames.join(" ")}`.toLowerCase().includes(w)))
      .sort((a, b) => {
        const pin = Number(marks.get(b.id)?.pinned) - Number(marks.get(a.id)?.pinned)
        if (pin) return pin
        const x = sortValue(a, sort.key)
        const y = sortValue(b, sort.key)
        if (x === null || y === null) return x === y ? b.id - a.id : x === null ? 1 : -1
        return x < y ? -d : x > y ? d : b.id - a.id
      })
  }, [all, marks, q, sort, showHidden])
  const running = all.reduce((a, s) => a + (stateCounts(s).Running ?? 0), 0)
  const save = (v: typeof sort) => {
    setSort(v)
    try {
      localStorage.setItem(STORE, JSON.stringify(v))
    } catch {
      /* storage unavailable */
    }
  }

  if (error) return <p className="p-10 text-center text-bad">The studies could not be loaded: {error}</p>
  return (
    <div className="h-full overflow-y-auto">
      <div className="px-5 max-md:px-4 pt-6 pb-4 flex flex-wrap items-end gap-x-6 gap-y-3 border-b border-line-strong">
        <div className="mr-auto">
          <h1 className="verdict text-[30px] leading-none">{loading ? "Studies" : `${all.length - nHidden} ${all.length - nHidden === 1 ? "study" : "studies"}, ${running ? `${running} trials running` : "nothing running"}`}</h1>
          <p className="text-muted mt-1.5">
            {live ? "" : "Demo data. "}Better results sit higher in every strip.
            {nHidden > 0 && (
              <button type="button" className="ml-2 text-accent font-semibold hover:underline" onClick={() => setShowHidden(!showHidden)}>
                {showHidden ? "Hide" : "Show"} {nHidden} hidden
              </button>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="field flex items-center gap-2 w-72 max-w-full">
            <Search className="size-3.5 text-faint shrink-0" />
            <input id="study-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, or trials>100 running>0" className="flex-1 min-w-0 bg-transparent outline-none" aria-label="Search studies" />
          </label>
          <select id="study-sort" className="field" aria-label="Sort studies" value={`${sort.key}:${sort.desc}`} onChange={(e) => { const [key, desc] = e.target.value.split(":"); save({ key: key as SortKey, desc: desc === "true" }) }}>
            {SORTS.flatMap((x) => [true, false].map((d) => (
              <option key={`${x.key}${d}`} value={`${x.key}:${d}`}>
                {x.label}, {x.key === "name" ? (d ? "Z to A" : "A to Z") : x.key === "id" ? (d ? "newest first" : "oldest first") : d ? "high to low" : "low to high"}
              </option>
            )))}
          </select>
          <RulesPanel studies={all} rules={rules} prefs={prefs} showHidden={showHidden} setShowHidden={setShowHidden} nHidden={nHidden} />
        </div>
      </div>
      {loading ? (
        [0, 1, 2].map((i) => (
          <div key={i} className="px-5 py-3 border-b border-line">
            <div className="skeleton h-[76px]" />
          </div>
        ))
      ) : items.length ? (
        items.map((s) => <Row key={s.id} s={s} mark={marks.get(s.id) ?? markStudy(s, rules, prefs)} />)
      ) : (
        <p className="p-12 text-center text-muted">{q ? `No study matches “${q}”.` : "This storage has no studies yet."}</p>
      )}
    </div>
  )
}
