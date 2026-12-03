import Fuse from "fuse.js"
import { ArrowDownRight, ArrowUpRight, LayoutGrid, List, Search } from "lucide-react"
import { useMemo, useState } from "react"
import { href } from "../app/router"
import { Segmented, StateBar, Tag } from "../components/ui"
import { useSummaries } from "../data/useSummaries"
import { cx, fmtNum, fmtRelative } from "../lib/format"
import type { StudySummary, TrialState } from "../types"

const STATE_KEYS: Record<string, TrialState> = { C: "Complete", P: "Pruned", F: "Fail", R: "Running", W: "Waiting" }
// Waiting (queued) trials are presented as Running.
const counts = (s: StudySummary) => {
  const out: Partial<Record<TrialState, number>> = {}
  for (const [k, v] of Object.entries(s.stateCounts)) {
    const st = k === "W" ? "Running" : STATE_KEYS[k]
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
        <span key={i} className="inline-flex items-center gap-0.5 h-5 px-1.5 rounded bg-surface-3 text-[11px] text-muted font-mono">
          {d === "minimize" ? <ArrowDownRight className="size-3" /> : <ArrowUpRight className="size-3" />}
          {s.objectiveNames[i]}
        </span>
      ))}
    </div>
  )
}

export function StudyList() {
  const [q, setQ] = useState("")
  const [view, setView] = useState<"grid" | "table">("grid")
  const { summaries: studySummaries, loading, error } = useSummaries()
  const fuse = useMemo(
    () => new Fuse(studySummaries, { keys: ["name", "tags", "description", "objectiveNames"], threshold: 0.35, ignoreLocation: true }),
    [studySummaries],
  )
  const items = q.trim() ? fuse.search(q).map((r) => r.item) : [...studySummaries].sort((a, b) => b.id - a.id)
  const totalTrials = studySummaries.reduce((a, s) => a + s.nTrials, 0)
  const running = studySummaries.reduce((a, s) => a + (s.stateCounts.R ?? 0) + (s.stateCounts.W ?? 0), 0)

  if (error) return <div className="p-10 text-center text-bad">Could not load studies: {error}</div>
  if (loading) return <div className="p-6 grid grid-cols-3 gap-4">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-40" />)}</div>

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-[1400px] mx-auto px-6 py-8">
        <div className="flex flex-wrap items-end gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Studies</h1>
            <p className="text-muted mt-1">
              {studySummaries.length} studies · <span className="num">{fmtNum(totalTrials)}</span> trials ·{" "}
              <span className="text-run">{running} running</span>
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <label className="relative">
              <Search className="size-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Fuzzy search name, tag, objective…"
                className="h-9 w-72 pl-8 pr-3 rounded-md bg-surface border border-line focus:border-accent outline-none placeholder:text-faint"
              />
            </label>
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
          <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(320px,1fr))]">
            {items.map((s) => (
              <a
                key={s.id}
                href={href({ page: "study", studyId: s.id, tab: "overview", trial: null, param: null })}
                className="group rounded-xl border border-line bg-surface p-4 hover:border-accent/60 hover:shadow-[0_0_0_4px_color-mix(in_oklab,var(--color-accent)_10%,transparent)] transition-all"
              >
                <div className="flex items-start gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-faint num">#{s.id}</span>
                      <h2 className="font-semibold truncate group-hover:text-accent transition-colors">{s.name}</h2>
                    </div>
                    <p className="text-muted text-xs mt-1 line-clamp-2 min-h-8">{s.description}</p>
                  </div>
                  {(s.stateCounts.R ?? 0) + (s.stateCounts.W ?? 0) > 0 && (
                    <span className="ml-auto shrink-0 inline-flex items-center gap-1.5 h-5 px-2 rounded-full bg-run/15 text-run text-[11px] font-medium">
                      <span className="size-1.5 rounded-full bg-run pulse-dot" />
                      {(s.stateCounts.R ?? 0) + (s.stateCounts.W ?? 0)} running
                    </span>
                  )}
                </div>
                <div className="mt-3">
                  <Sparkline values={s.spark} minimize={s.directions[0] === "minimize"} />
                </div>
                <div className="mt-3 grid grid-cols-3 gap-3">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-faint">Best</div>
                    <div className="num text-[13px] font-medium mt-0.5">{s.best !== null ? fmtNum(s.best) : `${s.directions.length}-obj`}</div>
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
                <div className="mt-3 flex items-center gap-1.5 flex-wrap">
                  <DirectionTags s={s} />
                  <span className="mx-0.5" />
                  {s.tags.map((t) => (
                    <Tag key={t} tone="accent">
                      {t}
                    </Tag>
                  ))}
                </div>
              </a>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-line bg-surface overflow-hidden">
            <table className="w-full text-[13px]">
              <thead className="text-[11px] uppercase tracking-wider text-faint bg-surface-2">
                <tr className="[&>th]:text-left [&>th]:font-medium [&>th]:px-3 [&>th]:h-9">
                  <th className="w-12">ID</th>
                  <th>Name</th>
                  <th>Objectives</th>
                  <th className="w-36">Progress</th>
                  <th className="text-right!">Trials</th>
                  <th className="text-right!">Best</th>
                  <th className="w-32">Trend</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {items.map((s) => (
                  <tr
                    key={s.id}
                    className="border-t border-line hover:bg-surface-2 cursor-pointer [&>td]:px-3 [&>td]:h-11"
                    onClick={() => {
                      window.location.hash = href({ page: "study", studyId: s.id, tab: "overview", trial: null, param: null })
                    }}
                  >
                    <td className="num text-faint">{s.id}</td>
                    <td>
                      <div className="font-medium">{s.name}</div>
                    </td>
                    <td>
                      <DirectionTags s={s} />
                    </td>
                    <td>
                      <StateBar counts={counts(s)} total={s.nTrials} />
                    </td>
                    <td className="num text-right">{fmtNum(s.nTrials)}</td>
                    <td className={cx("num text-right", s.best === null && "text-faint")}>{s.best !== null ? fmtNum(s.best) : "Pareto"}</td>
                    <td>
                      <Sparkline values={s.spark} minimize={s.directions[0] === "minimize"} />
                    </td>
                    <td className="text-muted">{fmtRelative(s.lastActivity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {items.length === 0 && <div className="py-20 text-center text-faint">No studies match “{q}”.</div>}
      </div>
    </div>
  )
}
