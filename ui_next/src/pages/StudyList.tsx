import Fuse from "fuse.js"
import { ArrowDown, ArrowDownRight, ArrowUp, ArrowUpRight, LayoutGrid, List, Pin, Search } from "lucide-react"
import { useMemo, useState } from "react"
import { href } from "../app/router"
import { BreakableName } from "../components/BreakableName"
import { highlightStyle, RulesPanel, StudyActions } from "../components/StudyMarks"
import { Segmented, StateBar, Tag } from "../components/ui"
import { COLOR_VALUE, markStudy, useStudyPrefs } from "../data/studyPrefs"
import { useSummaries } from "../data/useSummaries"
import { cx, fmtNum, fmtRelative } from "../lib/format"
import type { StudySummary, TrialState } from "../types"

const STATE_KEYS: Record<string, TrialState> = { C: "Complete", P: "Pruned", F: "Fail", R: "Running", W: "Waiting" }
const counts = (s: StudySummary) => {
  const out: Partial<Record<TrialState, number>> = {}
  for (const [k, v] of Object.entries(s.stateCounts)) {
    const st = STATE_KEYS[k]
    out[st] = (out[st] ?? 0) + v
  }
  return out
}

function Sparkline({ values, minimize }: { values: number[]; minimize: boolean }) {
  if (values.length < 2) return null
  // ignore the first 10% (random start-up trials) when framing the trend
  const tail = values.slice(Math.floor(values.length * 0.1))
  const lo = Math.min(...tail)
  const hi = Math.max(...tail)
  const w = 120
  const h = 32
  const pts = values.map((v0, i) => {
    let v = v0
    const x = (i / (values.length - 1)) * w
    v = Math.min(hi, Math.max(lo, v))
    const y = hi === lo ? h / 2 : minimize ? h - 2 - ((hi - v) / (hi - lo)) * (h - 4) : h - 2 - ((v - lo) / (hi - lo)) * (h - 4)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-8" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="spk" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-accent)" stopOpacity="0.35" />
          <stop offset="1" stopColor="var(--color-accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${h} ${pts.join(" ")} ${w},${h}`} fill="url(#spk)" />
      <polyline points={pts.join(" ")} fill="none" stroke="var(--color-accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function DirectionTags({ s }: { s: StudySummary }) {
  return (
    <div className="flex flex-wrap gap-1">
      {s.directions.map((d, i) => (
        <span key={i} className="inline-flex items-center gap-0.5 h-5 px-1.5 rounded bg-surface-3 text-[11px] text-muted font-mono whitespace-nowrap">
          {d === "minimize" ? <ArrowDownRight className="size-3" /> : <ArrowUpRight className="size-3" />}
          {s.objectiveNames[i]}
        </span>
      ))}
    </div>
  )
}

type SortKey = "id" | "trials" | "running" | "complete" | "best" | "updated" | "name"
const SORTS: { key: SortKey; label: string }[] = [
  { key: "id", label: "ID" },
  { key: "trials", label: "Trials" },
  { key: "running", label: "Running" },
  { key: "complete", label: "Completed" },
  { key: "best", label: "Best value" },
  { key: "updated", label: "Last update" },
  { key: "name", label: "Name" },
]
const sortValue = (s: StudySummary, k: SortKey): number | string | null => {
  const c = counts(s)
  switch (k) {
    case "id":
      return s.id
    case "trials":
      return s.nTrials
    case "running":
      return c.Running ?? 0
    case "complete":
      return c.Complete ?? 0
    case "best":
      return s.best
    case "updated":
      return s.lastActivity
    case "name":
      return s.name.toLowerCase()
  }
}

/** `id>10`, `trials>=100`, `running>0`, `id:3..8` … in the search box; the rest is fuzzy text. */
const FILTER_RE = /^(id|trials|n|running|complete|completed|fail|failed|pruned|best)\s*(<=|>=|=|<|>|:)\s*(-?[\d.e+]+)(?:\.\.(-?[\d.e+]+))?$/i
const FILTER_FIELD: Record<string, SortKey | "fail" | "pruned"> = {
  id: "id",
  trials: "trials",
  n: "trials",
  running: "running",
  complete: "complete",
  completed: "complete",
  fail: "fail",
  failed: "fail",
  pruned: "pruned",
  best: "best",
}
function parseStudyQuery(q: string) {
  const filters: ((s: StudySummary) => boolean)[] = []
  const words: string[] = []
  for (const tok of q.trim().split(/\s+/).filter(Boolean)) {
    const m = FILTER_RE.exec(tok)
    if (!m) {
      words.push(tok)
      continue
    }
    const field = FILTER_FIELD[m[1].toLowerCase()]
    const op = m[2]
    const a = Number(m[3])
    const b = m[4] !== undefined ? Number(m[4]) : null
    const get = (s: StudySummary): number | null => {
      if (field === "fail") return counts(s).Fail ?? 0
      if (field === "pruned") return counts(s).Pruned ?? 0
      return sortValue(s, field) as number | null
    }
    filters.push((s) => {
      const v = get(s)
      if (v === null) return false
      if (b !== null) return v >= Math.min(a, b) && v <= Math.max(a, b)
      return op === "<" ? v < a : op === "<=" ? v <= a : op === ">" ? v > a : op === ">=" ? v >= a : v === a
    })
  }
  return { filters, text: words.join(" ") }
}

const SORT_STORE = "optuna-next.studyList.sort"
function loadSort(): { key: SortKey; desc: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(SORT_STORE) ?? "null")
    if (v && SORTS.some((x) => x.key === v.key)) return { key: v.key, desc: !!v.desc }
  } catch {
    /* storage unavailable */
  }
  return { key: "id", desc: true }
}

function SortHeader({ k, label, sort, setSort, right }: { k: SortKey; label: string; sort: { key: SortKey; desc: boolean }; setSort: (s: { key: SortKey; desc: boolean }) => void; right?: boolean }) {
  const on = sort.key === k
  return (
    <button
      type="button"
      onClick={() => setSort({ key: k, desc: on ? !sort.desc : k !== "name" })}
      className={cx("inline-flex items-center gap-1 uppercase tracking-wider hover:text-fg", right && "flex-row-reverse", on && "text-accent")}
    >
      {label}
      {on && (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
    </button>
  )
}

export function StudyList() {
  const [q, setQ] = useState("")
  const [view, setView] = useState<"grid" | "table">("grid")
  const [sort, setSortState] = useState(loadSort)
  const setSort = (v: { key: SortKey; desc: boolean }) => {
    setSortState(v)
    try {
      localStorage.setItem(SORT_STORE, JSON.stringify(v))
    } catch {
      /* storage unavailable */
    }
  }
  const { summaries: allSummaries, rules, loading, error } = useSummaries()
  const prefs = useStudyPrefs()
  const [showHidden, setShowHidden] = useState(false)
  const marks = useMemo(() => new Map(allSummaries.map((s) => [s.id, markStudy(s, rules, prefs)])), [allSummaries, rules, prefs])
  const markOf = (s: StudySummary) => marks.get(s.id) ?? markStudy(s, rules, prefs)
  const hiddenCount = allSummaries.filter((s) => markOf(s).hidden).length
  const studySummaries = useMemo(
    () => (showHidden ? allSummaries : allSummaries.filter((s) => !marks.get(s.id)?.hidden)),
    [allSummaries, marks, showHidden],
  )
  const parsed = useMemo(() => parseStudyQuery(q), [q])
  const items = useMemo(() => {
    let xs = studySummaries.filter((s) => parsed.filters.every((f) => f(s)))
    if (parsed.text) {
      xs = new Fuse(xs, { keys: ["name", "tags", "description", "objectiveNames"], threshold: 0.35, ignoreLocation: true })
        .search(parsed.text)
        .map((r) => r.item)
    }
    const dir = sort.desc ? -1 : 1
    return [...xs].sort((a, b) => {
      const x = sortValue(a, sort.key)
      const y = sortValue(b, sort.key)
      if (x === null) return y === null ? b.id - a.id : 1 // missing values last
      if (y === null) return -1
      return x < y ? -dir : x > y ? dir : b.id - a.id
    })
  }, [studySummaries, parsed, sort])
  // Pinned studies come first (in the chosen sort order), then the rest.
  const pinned = items.filter((s) => marks.get(s.id)?.pinned)
  const others = items.filter((s) => !marks.get(s.id)?.pinned)
  const totalTrials = studySummaries.reduce((a, s) => a + s.nTrials, 0)
  const running = studySummaries.reduce((a, s) => a + (counts(s).Running ?? 0), 0)
  const studyHref = (s: StudySummary) => href({ page: "study", studyId: s.id, tab: "overview", trial: null, param: null })

  if (error) return <div className="p-10 text-center text-bad">Could not load studies: {error}</div>
  if (loading) return <div className="p-6 grid grid-cols-3 gap-4">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-40" />)}</div>

  const card = (s: StudySummary) => {
    const m = markOf(s)
    return (
      <div
        key={s.id}
        className={cx(
          "group relative rounded-xl border border-line bg-surface hover:border-accent/60 hover:shadow-[0_0_0_4px_color-mix(in_oklab,var(--color-accent)_10%,transparent)] transition-all",
          m.hidden && "opacity-55 border-dashed",
        )}
        style={highlightStyle(m.color)}
      >
        <a href={studyHref(s)} className="block p-4 rounded-xl">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                {m.pinned && <Pin className="size-3.5 shrink-0 self-center text-accent fill-current" aria-label="Pinned" />}
                <span className="text-faint num shrink-0">#{s.id}</span>
                <h2 title={s.name} className="min-w-0 font-semibold leading-snug [overflow-wrap:anywhere] group-hover:text-accent transition-colors">
                  <BreakableName name={s.name} />
                </h2>
              </div>
              <p className="text-muted text-xs mt-1 line-clamp-2 min-h-8">{s.description}</p>
            </div>
            {((counts(s).Running ?? 0) > 0 || (counts(s).Waiting ?? 0) > 0) && (
              <div className="ml-auto shrink-0 flex flex-col items-end gap-1">
                {(counts(s).Running ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-full bg-run/15 text-run text-[11px] font-medium">
                    <span className="size-1.5 rounded-full bg-run pulse-dot" />
                    {counts(s).Running} running
                  </span>
                )}
                {(counts(s).Waiting ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-full bg-surface-3 text-muted text-[11px] font-medium">
                    <span className="size-1.5 rounded-full bg-wait" />
                    {counts(s).Waiting} queued
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="mt-3">
            <Sparkline values={s.spark} minimize={s.directions[0] === "minimize"} />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-3">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-faint">Best</div>
              <div className="num text-[13px] font-medium mt-0.5">{s.best !== null ? fmtNum(s.best) : s.directions.length > 1 ? `${s.directions.length}-obj` : "—"}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-faint">Trials</div>
              <div className="num text-[13px] font-medium mt-0.5">{fmtNum(s.nTrials)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-faint">Updated</div>
              <div className="text-[13px] font-medium mt-0.5">{fmtRelative(s.lastActivity)}</div>
            </div>
          </div>
          <StateBar counts={counts(s)} total={s.nTrials} className="mt-3" />
          <div className="mt-3 flex items-center gap-1.5 flex-wrap min-h-7 pr-24">
            <DirectionTags s={s} />
            {m.hidden && <Tag>hidden{m.rule.hiddenBy && !(s.name in prefs.hidden) ? ` by ${m.rule.hiddenBy}` : ""}</Tag>}
            {s.tags.map((t) => (
              <Tag key={t} tone="accent">
                {t}
              </Tag>
            ))}
          </div>
        </a>
        <StudyActions
          s={s}
          mark={m}
          className="absolute right-3 bottom-3 opacity-40 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity"
        />
      </div>
    )
  }

  const row = (s: StudySummary) => {
    const m = markOf(s)
    return (
      <tr
        key={s.id}
        className={cx("group border-t border-line hover:bg-surface-2 cursor-pointer [&>td]:px-3 [&>td]:h-11", m.hidden && "opacity-55")}
        style={m.color ? { boxShadow: `inset 3px 0 0 ${COLOR_VALUE[m.color]}`, background: `color-mix(in oklab, ${COLOR_VALUE[m.color]} 7%, transparent)` } : undefined}
        onClick={() => {
          window.location.hash = studyHref(s)
        }}
      >
        <td className="num text-faint">
          <span className="inline-flex items-center gap-1">
            {m.pinned && <Pin className="size-3 text-accent fill-current" aria-label="Pinned" />}
            {s.id}
          </span>
        </td>
        <td>
          <div title={s.name} className="font-medium leading-snug py-1.5 min-w-56 [overflow-wrap:anywhere]">
            <BreakableName name={s.name} />
            {m.hidden && <span className="ml-2 text-[11px] font-normal text-faint">hidden</span>}
          </div>
        </td>
        <td>
          <DirectionTags s={s} />
        </td>
        <td>
          <StateBar counts={counts(s)} total={s.nTrials} />
        </td>
        <td className="num text-right whitespace-nowrap">
          <span className={counts(s).Running ? "text-run" : "text-faint"}>{fmtNum(counts(s).Running ?? 0)}</span>
          {(counts(s).Waiting ?? 0) > 0 && <div className="text-[11px] text-faint">+{fmtNum(counts(s).Waiting ?? 0)} queued</div>}
        </td>
        <td className="num text-right">{fmtNum(s.nTrials)}</td>
        <td className={cx("num text-right", s.best === null && "text-faint")}>{s.best !== null ? fmtNum(s.best) : s.directions.length > 1 ? "Pareto" : "—"}</td>
        <td>
          <Sparkline values={s.spark} minimize={s.directions[0] === "minimize"} />
        </td>
        <td className="text-muted whitespace-nowrap">{fmtRelative(s.lastActivity)}</td>
        <td className="w-0 !px-1">
          <StudyActions s={s} mark={m} className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100" />
        </td>
      </tr>
    )
  }

  const sectionTitle = (label: string, n: number) => (
    <div className="flex items-center gap-2 mb-2.5 text-[11px] uppercase tracking-wider text-faint">
      {label}
      <span className="num">{n}</span>
      <span className="flex-1 h-px bg-line" />
    </div>
  )

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-[1400px] mx-auto px-6 py-8">
        <div className="flex flex-wrap items-end gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Studies</h1>
            <p className="text-muted mt-1">
              {items.length !== studySummaries.length && <span className="text-accent">{items.length} of </span>}
              {studySummaries.length} studies · <span className="num">{fmtNum(totalTrials)}</span> trials ·{" "}
              <span className="text-run">{running} running</span>
              {hiddenCount > 0 && (
                <>
                  {" · "}
                  <button type="button" onClick={() => setShowHidden(!showHidden)} className="text-faint hover:text-fg underline decoration-dotted underline-offset-2">
                    {showHidden ? `hide ${hiddenCount} hidden` : `${hiddenCount} hidden`}
                  </button>
                </>
              )}
            </p>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:w-full">
            <label className="relative max-sm:w-full">
              <Search className="size-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search, or filter: id>10 trials>=100 running>0"
                title="Fuzzy text plus filters: id, trials, running, complete, fail, pruned, best with < <= > >= = or a range like id:3..8"
                className="h-9 w-80 max-sm:w-full pl-8 pr-3 rounded-md bg-surface border border-line focus:border-accent outline-none placeholder:text-faint"
              />
            </label>
            <label className="flex items-center gap-1 h-9 pl-2.5 pr-1 rounded-md bg-surface border border-line text-[13px]">
              <span className="text-faint">Sort</span>
              <select
                value={sort.key}
                onChange={(e) => {
                  const key = e.target.value as SortKey
                  setSort({ key, desc: key !== "name" })
                }}
                className="bg-transparent outline-none font-medium"
              >
                {SORTS.map((x) => (
                  <option key={x.key} value={x.key}>
                    {x.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setSort({ ...sort, desc: !sort.desc })}
                title={sort.desc ? "Descending" : "Ascending"}
                className="size-7 grid place-items-center rounded text-muted hover:text-fg hover:bg-surface-3"
              >
                {sort.desc ? <ArrowDown className="size-3.5" /> : <ArrowUp className="size-3.5" />}
              </button>
            </label>
            <RulesPanel studies={allSummaries} rules={rules} prefs={prefs} showHidden={showHidden} setShowHidden={setShowHidden} nHidden={hiddenCount} />
            <Segmented
              value={view}
              onChange={setView}
              options={[
                { value: "grid", label: <LayoutGrid className="size-3.5" /> },
                { value: "table", label: <List className="size-3.5" /> },
              ]}
            />
          </div>
        </div>

        {view === "grid" ? (
          <>
            {pinned.length > 0 && (
              <div className="mb-6">
                {sectionTitle("Pinned", pinned.length)}
                <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(320px,1fr))]">{pinned.map(card)}</div>
              </div>
            )}
            {pinned.length > 0 && others.length > 0 && sectionTitle("All studies", others.length)}
            <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(320px,1fr))]">{others.map(card)}</div>
          </>
        ) : (
          <div className="rounded-xl border border-line bg-surface overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="text-[11px] uppercase tracking-wider text-faint bg-surface-2">
                <tr className="[&>th]:text-left [&>th]:font-medium [&>th]:px-3 [&>th]:h-9">
                  <th className="w-16"><SortHeader k="id" label="ID" sort={sort} setSort={setSort} /></th>
                  <th className="w-[36%]"><SortHeader k="name" label="Name" sort={sort} setSort={setSort} /></th>
                  <th>Objectives</th>
                  <th className="w-36">Progress</th>
                  <th className="text-right!"><SortHeader k="running" label="Running" sort={sort} setSort={setSort} right /></th>
                  <th className="text-right!"><SortHeader k="trials" label="Trials" sort={sort} setSort={setSort} right /></th>
                  <th className="text-right!"><SortHeader k="best" label="Best" sort={sort} setSort={setSort} right /></th>
                  <th className="w-28">Trend</th>
                  <th><SortHeader k="updated" label="Updated" sort={sort} setSort={setSort} /></th>
                  <th className="w-0" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {pinned.map(row)}
                {pinned.length > 0 && others.length > 0 && (
                  <tr aria-hidden="true">
                    <td colSpan={10} className="h-1.5 p-0 bg-surface-2 border-t border-line" />
                  </tr>
                )}
                {others.map(row)}
              </tbody>
            </table>
          </div>
        )}
        {items.length === 0 && (
          <div className="py-20 text-center text-faint">
            {q ? <>No studies match “{q}”.</> : "No studies to show."}
            {hiddenCount > 0 && !showHidden && (
              <>
                {" "}
                <button type="button" onClick={() => setShowHidden(true)} className="text-accent hover:underline">
                  Show {hiddenCount} hidden
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
