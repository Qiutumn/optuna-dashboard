import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useViewState } from "../app/viewState"
import { loadStudy } from "../data/source"
import { markStudy, useStudyPrefs } from "../data/studyPrefs"
import { useSummaries } from "../data/useSummaries"
import { bestSoFar } from "../lib/stats"
import { parseStudyQuery, type SortKey, sortValue } from "../lib/studyQuery"
import type { Study, StudySummary } from "../types"
import { context, usePaint, useSize } from "./draw"
import { fieldsOf, makeScale, qualityOf, stepOf } from "./fields"

/** Search, sort and marks for the study list; the side list and the front page share them. */
export function useStudyList() {
  const { summaries: all, rules, loading, error, live } = useSummaries()
  const prefs = useStudyPrefs()
  const [q, setQ] = useViewState("studio.q", "")
  const [sort, setSort] = useViewState<{ key: SortKey; desc: boolean }>("studio.sort", { key: "id", desc: true })
  const [showHidden, setShowHidden] = useViewState("studio.hidden", false)
  const marks = useMemo(() => new Map(all.map((s) => [s.id, markStudy(s, rules, prefs)])), [all, rules, prefs])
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
  const nHidden = all.filter((s) => marks.get(s.id)?.hidden).length
  return { all, items, marks, rules, prefs, loading, error, live, q, setQ, sort, setSort, showHidden, setShowHidden, nHidden }
}
export type StudyList = ReturnType<typeof useStudyList>

// Previews load a few at a time so that a long list does not flood the backend.
const PARALLEL = 3
const MAX = 20_000
let active = 0
const waiting: (() => Promise<void>)[] = []
const loaded = new Map<string, Study>()
function pump() {
  while (active < PARALLEL && waiting.length) {
    active++
    waiting.shift()?.().finally(() => {
      active--
      pump()
    })
  }
}

export function usePreview(s: StudySummary) {
  const ref = useRef<HTMLAnchorElement>(null)
  const [seen, setSeen] = useState(false)
  const [, tick] = useState(0)
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect()
    if (r && r.top < window.innerHeight + 200) setSeen(true)
  }, [])
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "200px" })
    if (ref.current) io.observe(ref.current)
    return () => io.disconnect()
  }, [])
  const key = `${s.id}|${s.nTrials}|${s.lastActivity}`
  useEffect(() => {
    if (!seen || loaded.has(key) || !s.nTrials || s.nTrials > MAX) return
    let alive = true
    waiting.push(async () => {
      if (!alive) return
      try {
        const st = await loadStudy(s.id)
        for (const k of loaded.keys()) if (k.startsWith(`${s.id}|`)) loaded.delete(k)
        loaded.set(key, st)
        if (alive) tick((n) => n + 1)
      } catch {
        /* the card keeps its summary numbers */
      }
    })
    pump()
    return () => {
      alive = false
    }
  }, [seen, key, s.id, s.nTrials])
  return { ref, study: loaded.get(key) ?? [...loaded].find(([k]) => k.startsWith(`${s.id}|`))?.[1] ?? null }
}

/** The study's history (or its first two objectives) as a small picture. */
export function Thumb({ study }: { study: Study | null }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const cv = useRef<HTMLCanvasElement>(null)
  const paint = usePaint()
  useEffect(() => {
    const ctx = context(cv.current, w, h)
    if (!ctx || !study) return
    const { by } = fieldsOf(study)
    const multi = study.directions.length > 1
    const fx = by.get(multi ? "obj:0" : "number")
    const fy = by.get(multi ? "obj:1" : "obj:0")
    const n = study.trials.length
    if (!fx) return
    const pad = 14
    const sx = makeScale(fx, 3, { trim: multi ? study.directions[0] : null })
    const X = (v: number) => pad + sx.u(v) * (w - 2 * pad)
    if (!multi)
      study.trials.forEach((t, i) => {
        if (t.state === "Complete") return
        ctx.fillStyle = paint.states[t.state]
        ctx.fillRect(X(fx.v[i]) - 0.75, h - 9, 1.5, 6)
      })
    if (!fy) return
    const sy = makeScale(fy, 3, { trim: study.directions[multi ? 1 : 0] })
    const Y = (v: number) => h - 18 - sy.u(v) * (h - 32)
    const q = qualityOf(study, 0)
    const r = Math.min(4.2, Math.max(1.7, 1.3 + 16 / Math.sqrt(n)))
    const front = new Set(study.bestTrials.map((t) => t.number))
    study.trials
      .map((_, i) => i)
      .filter((i) => !Number.isNaN(fx.v[i]) && !Number.isNaN(fy.v[i]))
      .sort((a, b) => q[b] - q[a])
      .forEach((i) => {
        ctx.fillStyle = multi && front.has(study.trials[i].number) ? paint.hot : paint.ramp[stepOf(q[i])]
        ctx.beginPath()
        ctx.arc(X(fx.v[i]), Y(fy.v[i]), r, 0, 7)
        ctx.fill()
      })
    if (multi) return
    ctx.strokeStyle = paint.hot
    ctx.lineWidth = 2
    ctx.lineJoin = "round"
    ctx.beginPath()
    let py = 0
    let last: [number, number] = [0, 0]
    bestSoFar(study, 0).forEach(([num, v], k) => {
      if (k) ctx.lineTo(X(num), py)
      else ctx.moveTo(X(num), Y(v))
      py = Y(v)
      ctx.lineTo(X(num), py)
      last = [X(num), py]
    })
    ctx.stroke()
    ctx.fillStyle = paint.hot
    ctx.beginPath()
    ctx.arc(last[0], last[1], 4, 0, 7)
    ctx.fill()
  }, [study, w, h, paint])
  return (
    <div ref={ref} className="relative size-full">
      <canvas ref={cv} className="absolute inset-0 size-full" aria-hidden="true" />
    </div>
  )
}
