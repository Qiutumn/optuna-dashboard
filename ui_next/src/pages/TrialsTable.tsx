import { useVirtualizer } from "@tanstack/react-virtual"
import Fuse from "fuse.js"
import { ArrowDown, ArrowUp, Columns3, Crown, Loader2, Search } from "lucide-react"
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { navigate } from "../app/router"
import { useStudy } from "../app/studyContext"
import { QueryBar } from "../components/QueryBar"
import { Button, StateDot } from "../components/ui"
import { flattenAttrs } from "../lib/attrs"
import { cx, fmtDuration, fmtNum, fmtParam } from "../lib/format"
import { constantAttrs, constantParams } from "../lib/stats"
import { PAGE_SIZE } from "../lib/trialSource"
import type { ParamDef, Study, Trial } from "../types"

const ROW_H = 34

interface Column {
  id: string // also the sort field
  label: string
  width: number
  align?: "right"
  sticky?: number // left offset when pinned
  group: "Trial" | "Objective" | "Parameter" | "User attribute"
  render: (t: Trial) => ReactNode
}

/** Position of a value within a param's range, 0..1 (log-aware). */
function frac(def: ParamDef, v: number): number {
  if (def.type === "categorical") return 0
  if (def.log) return (Math.log(v) - Math.log(def.low)) / (Math.log(def.high) - Math.log(def.low) || 1)
  return (v - def.low) / (def.high - def.low || 1)
}

function ParamCell({ def, v }: { def: ParamDef; v: unknown }) {
  if (v === null || v === undefined) return <span className="text-faint">—</span>
  if (def.type === "categorical") {
    const i = def.choices.indexOf(v as never)
    return (
      <span className="inline-flex items-center gap-1.5 min-w-0">
        <span className="size-1.5 rounded-sm shrink-0" style={{ background: `hsl(${(i * 67) % 360} 70% 62%)` }} />
        <span className="truncate">{String(v)}</span>
      </span>
    )
  }
  const f = Math.min(1, Math.max(0, frac(def, v as number)))
  return (
    <span className="relative flex items-center justify-end w-full">
      <span className="absolute left-0 right-0 bottom-0.5 h-0.5 rounded bg-surface-3">
        <span className="absolute h-full rounded bg-accent/50" style={{ width: `${f * 100}%` }} />
      </span>
      <span className="relative">{fmtParam(v)}</span>
    </span>
  )
}

function buildColumns(study: Study, visibleParams: string[], visibleAttrs: string[], bestSet: Set<number>, numericAttrs: Set<string>): Column[] {
  const cols: Column[] = [
    {
      id: "number",
      label: "#",
      width: 72,
      sticky: 0,
      group: "Trial",
      render: (t) => (
        <span className="flex items-center gap-1.5">
          <StateDot state={t.state} />
          <span className="text-muted">{t.number}</span>
          {bestSet.has(t.number) && <Crown className="size-3 text-warn" />}
        </span>
      ),
    },
  ]
  study.objectiveNames.forEach((name, i) =>
    cols.push({
      id: `obj:${i}`,
      label: name,
      width: 112,
      align: "right",
      sticky: 72 + i * 112,
      group: "Objective",
      render: (t) => {
        const v = t.values?.[i]
        if (v === undefined || v === null) {
          // pruned trials: show last intermediate value, dimmed
          const last = t.intermediate[t.intermediate.length - 1]?.[1]
          return last !== undefined && last !== null && study.directions.length === 1 ? (
            <span className="text-faint" title="Last intermediate value">
              {fmtNum(last)}
            </span>
          ) : (
            <span className="text-faint">—</span>
          )
        }
        // Pruned trials keep their last reported value (Optuna behaviour): dim it.
        if (t.state !== "Complete")
          return (
            <span className="text-faint" title={`${t.state}: last reported value`}>
              {fmtNum(v)}
            </span>
          )
        return <span className={cx("font-medium", bestSet.has(t.number) && "text-ok")}>{fmtNum(v)}</span>
      },
    }),
  )
  cols.push({
    id: "duration",
    label: "duration",
    width: 84,
    align: "right",
    group: "Trial",
    render: (t) => (t.end === null ? <span className="text-run">running</span> : <span className="text-muted">{fmtDuration(t.end - t.start)}</span>),
  })
  for (const name of visibleParams) {
    const i = study.params.findIndex((p) => p.name === name)
    const def = study.params[i]
    cols.push({
      id: `param:${name}`,
      label: name,
      width: Math.max(def.type === "categorical" ? 112 : 108, name.length * 7.4 + 30),
      align: def.type === "categorical" ? undefined : "right",
      group: "Parameter",
      render: (t) => <ParamCell def={def} v={t.params[i]} />,
    })
  }
  for (const k of visibleAttrs) {
    cols.push({
      id: `attr:${k}`,
      label: k,
      width: Math.max(110, k.length * 7.4 + 30),
      group: "User attribute",
      align: numericAttrs.has(k) ? "right" : undefined,
      render: (t) => {
        const v = flattenAttrs(t.userAttrs)[k]
        return <span className={cx("truncate", v === null || v === undefined ? "text-faint" : "text-muted", typeof v === "number" && "num")}>{fmtParam(v)}</span>
      },
    })
  }
  return cols
}

function ColumnPicker({
  study,
  params,
  setParams,
  attrs,
  setAttrs,
  constant,
}: {
  study: Study
  params: string[]
  setParams: (p: string[]) => void
  attrs: string[]
  setAttrs: (a: string[]) => void
  constant: Set<string>
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState("")
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener("mousedown", h)
    return () => window.removeEventListener("mousedown", h)
  }, [open])
  const imp = new Map(study.importance[0] ?? [])
  const all = useMemo(
    () => [
      ...study.params.map((p) => ({ name: p.name, kind: "param" as const, type: p.type })),
      ...study.userAttrKeys.map((k) => ({ name: k, kind: "attr" as const, type: "attr" })),
    ],
    [study],
  )
  const fuse = useMemo(() => new Fuse(all, { keys: ["name"], threshold: 0.4 }), [all])
  const list = q ? fuse.search(q).map((r) => r.item) : all
  const toggle = (x: (typeof all)[number]) => {
    if (x.kind === "param") setParams(params.includes(x.name) ? params.filter((p) => p !== x.name) : [...params, x.name])
    else setAttrs(attrs.includes(x.name) ? attrs.filter((p) => p !== x.name) : [...attrs, x.name])
  }
  return (
    <div className="relative" ref={ref}>
      <Button variant="outline" onClick={() => setOpen(!open)}>
        <Columns3 className="size-4" />
        Columns
        <span className="text-faint num">{params.length + attrs.length}</span>
      </Button>
      {open && (
        <div className="absolute right-0 z-40 mt-1 w-80 rounded-lg border border-line-strong bg-surface shadow-xl">
          <div className="p-2 border-b border-line">
            <label className="flex items-center gap-2 h-8 px-2 rounded-md bg-surface-2">
              <Search className="size-3.5 text-faint" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search columns…" className="flex-1 bg-transparent outline-none text-[13px]" />
            </label>
            <div className="flex gap-1 mt-2">
              <Button size="sm" onClick={() => { setParams(study.params.map((p) => p.name)); setAttrs(study.userAttrKeys) }}>
                All params
              </Button>
              <Button size="sm" onClick={() => { setParams([]); setAttrs([]) }}>
                None
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  setParams(
                    [...study.params]
                      .filter((p) => !constant.has(p.name))
                      .sort((a, b) => (imp.get(b.name) ?? 0) - (imp.get(a.name) ?? 0))
                      .slice(0, 8)
                      .map((p) => p.name),
                  )
                }
              >
                Top 8 by importance
              </Button>
            </div>
          </div>
          <div className="max-h-80 overflow-y-auto p-1">
            {list.map((x) => {
              const on = x.kind === "param" ? params.includes(x.name) : attrs.includes(x.name)
              return (
                <label key={`${x.kind}:${x.name}`} className="flex items-center gap-2 h-8 px-2 rounded-md hover:bg-surface-3 cursor-pointer">
                  <input type="checkbox" checked={on} onChange={() => toggle(x)} className="accent-[var(--color-accent)]" />
                  <span className="font-mono text-[12px] truncate">{x.name}</span>
                  {x.kind === "param" && imp.has(x.name) && (
                    <span className="ml-auto flex items-center gap-1.5">
                      <span className="w-12 h-1 rounded bg-surface-3 overflow-hidden">
                        <span className="block h-full bg-accent" style={{ width: `${(imp.get(x.name) ?? 0) * 100 * 2.5}%` }} />
                      </span>
                    </span>
                  )}
                  <span className={cx("text-[10px] uppercase tracking-wider text-faint text-right", constant.has(x.name) ? "ml-auto" : "w-14", !(x.kind === "param" && imp.has(x.name)) && !constant.has(x.name) && "ml-auto")}>
                    {constant.has(x.name) ? "constant" : x.type}
                  </span>
                </label>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Infinite trials table. Rows are virtualized; pages are fetched from the
 * TrialSource as they scroll into view (no pagination controls), and
 * sorting/filtering happen at the source like a real paginated API.
 */
export function TrialsTable({ selected }: { selected: number | null }) {
  const { study, source, query, sort, setSort, matching } = useStudy()
  // Parameters / attributes that never vary carry no information: hidden until picked by hand.
  const constParams = useMemo(() => constantParams(study), [study])
  const constAttrs = useMemo(() => constantAttrs(study), [study])
  const defaultParams = useMemo(() => {
    const imp = (study.importance[0] ?? []).map(([n]) => n).filter((n) => !constParams.has(n))
    const rest = study.params.map((p) => p.name).filter((n) => !constParams.has(n) && !imp.includes(n))
    return [...imp, ...rest].slice(0, 8)
  }, [study, constParams])
  const defaultAttrs = useMemo(() => study.userAttrKeys.filter((k) => !constAttrs.has(k)).slice(0, 6), [study, constAttrs])
  // null = follow the defaults (they sharpen as importances arrive); an array = the user's choice
  const [pickedParams, setParams] = useState<string[] | null>(null)
  const [pickedAttrs, setAttrs] = useState<string[] | null>(null)
  const params = pickedParams ?? defaultParams
  const attrs = pickedAttrs ?? defaultAttrs
  const numericAttrs = useMemo(() => {
    const out = new Set<string>()
    for (const k of study.userAttrKeys) {
      const t = study.trials.find((x) => flattenAttrs(x.userAttrs)[k] != null)
      if (t && typeof flattenAttrs(t.userAttrs)[k] === "number") out.add(k)
    }
    return out
  }, [study])
  const bestSet = useMemo(() => new Set(study.bestTrials.map((t) => t.number)), [study])
  const columns = useMemo(() => buildColumns(study, params, attrs, bestSet, numericAttrs), [study, params, attrs, bestSet, numericAttrs])
  const totalWidth = columns.reduce((a, c) => a + c.width, 0)

  // ---- windowed page loading -------------------------------------------------
  const total = matching.length
  const queryKey = JSON.stringify(query)
  const [pages, setPages] = useState<{ key: string; map: Map<number, Trial[]> }>({ key: queryKey, map: new Map() })
  const inflight = useRef(new Set<string>())
  const pageMap = pages.key === queryKey ? pages.map : new Map<number, Trial[]>()
  const loadedRows = [...pageMap.values()].reduce((a, p) => a + p.length, 0)

  const scrollRef = useRef<HTMLDivElement>(null)
  const virt = useVirtualizer({
    count: total,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_H,
    overscan: 20,
  })
  const items = virt.getVirtualItems()
  const firstPage = items.length ? Math.floor(items[0].index / PAGE_SIZE) : 0
  const lastPage = items.length ? Math.floor(items[items.length - 1].index / PAGE_SIZE) : 0

  const latestKey = useRef(queryKey)
  latestKey.current = queryKey
  useEffect(() => {
    // Fetch every page overlapping the viewport (plus one ahead). Requests are
    // de-duplicated per query; responses for an outdated query are dropped.
    for (let p = firstPage; p <= Math.min(lastPage + 1, Math.ceil(total / PAGE_SIZE) - 1); p++) {
      const k = `${queryKey}#${p}`
      if (pageMap.has(p) || inflight.current.has(k)) continue
      inflight.current.add(k)
      source
        .page(query, p * PAGE_SIZE, PAGE_SIZE)
        .then((res) => {
          if (latestKey.current !== queryKey) return
          setPages((prev) => {
            const map = prev.key === queryKey ? new Map(prev.map) : new Map<number, Trial[]>()
            map.set(p, res.rows)
            return { key: queryKey, map }
          })
        })
        .finally(() => inflight.current.delete(k))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstPage, lastPage, queryKey, total, pages])

  // Reset scroll on new query.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run on query change only
  useEffect(() => {
    virt.scrollToOffset(0)
  }, [queryKey])

  const rowAt = useCallback((i: number) => pageMap.get(Math.floor(i / PAGE_SIZE))?.[i % PAGE_SIZE], [pageMap])

  // ---- keyboard navigation (j/k or ↑/↓ while a trial is open) ----------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (selected === null || (e.target as HTMLElement).tagName === "INPUT") return
      const dir = e.key === "j" || e.key === "ArrowDown" ? 1 : e.key === "k" || e.key === "ArrowUp" ? -1 : 0
      if (!dir) return
      e.preventDefault()
      let idx = -1
      for (const [p, rows] of pageMap) {
        const j = rows.findIndex((r) => r.number === selected)
        if (j >= 0) idx = p * PAGE_SIZE + j
      }
      const next = rowAt(idx + dir)
      if (next) {
        virt.scrollToIndex(idx + dir, { align: "auto" })
        navigate({ page: "study", studyId: study.id, tab: "trials", trial: next.number, param: null }, true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [selected, pageMap, rowAt, virt, study.id])

  const onSort = (id: string) => {
    if (sort.field === id) setSort({ field: id, desc: !sort.desc })
    else setSort({ field: id, desc: id === "number" })
  }

  const stickyCls = "sticky z-10 bg-inherit"

  return (
    <div className="h-full flex flex-col gap-3 p-4 min-h-0">
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <QueryBar />
        </div>
        <ColumnPicker study={study} params={params} setParams={setParams} attrs={attrs} setAttrs={setAttrs} constant={new Set([...constParams, ...constAttrs])} />
      </div>

      <div className="flex-1 min-h-0 rounded-xl border border-line bg-surface overflow-hidden flex flex-col">
        <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto relative">
          <div style={{ width: totalWidth, minWidth: "100%" }}>
            {/* header */}
            <div className="sticky top-0 z-20 flex h-9 bg-surface-2 border-b border-line text-[11px] uppercase tracking-wider text-faint font-medium">
              {columns.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSort(c.id)}
                  title={`${c.label} · ${c.group} · click to sort`}
                  className={cx(
                    "flex items-center gap-1 px-3 h-full hover:text-fg shrink-0 normal-case tracking-normal text-[11.5px]",
                    c.align === "right" && "justify-end",
                    c.sticky !== undefined && cx(stickyCls, "bg-surface-2"),
                    c.group === "Objective" && "text-muted font-semibold",
                    sort.field === c.id && "text-accent",
                  )}
                  style={{ width: c.width, left: c.sticky }}
                >
                  <span className={cx("truncate", c.group === "Parameter" && "font-mono")}>{c.label}</span>
                  {sort.field === c.id && (sort.desc ? <ArrowDown className="size-3 shrink-0" /> : <ArrowUp className="size-3 shrink-0" />)}
                </button>
              ))}
            </div>
            {/* body */}
            <div style={{ height: virt.getTotalSize(), position: "relative" }}>
              {items.map((vi) => {
                const t = rowAt(vi.index)
                const isSel = t && t.number === selected
                return (
                  <div
                    key={vi.key}
                    onClick={() => t && navigate({ page: "study", studyId: study.id, tab: "trials", trial: t.number, param: null }, true)}
                    className={cx(
                      "absolute left-0 flex items-center border-b border-line/60 num cursor-pointer",
                      isSel ? "bg-accent-soft" : vi.index % 2 ? "bg-surface" : "bg-surface hover:bg-surface-2",
                      "hover:bg-surface-2",
                    )}
                    style={{ top: 0, transform: `translateY(${vi.start}px)`, height: ROW_H, width: Math.max(totalWidth, scrollRef.current?.clientWidth ?? 0) }}
                  >
                    {columns.map((c) => (
                      <div
                        key={c.id}
                        className={cx(
                          "px-3 h-full flex items-center shrink-0 overflow-hidden whitespace-nowrap",
                          c.align === "right" && "justify-end",
                          c.sticky !== undefined && stickyCls,
                          c.sticky !== undefined && (isSel ? "bg-accent-soft" : "bg-surface"),
                        )}
                        style={{ width: c.width, left: c.sticky }}
                      >
                        {t ? c.render(t) : <span className="skeleton h-3 w-full max-w-16" />}
                      </div>
                    ))}
                  </div>
                )
              })}
            </div>
            {total === 0 && <div className="py-16 text-center text-faint">No trials match this filter.</div>}
          </div>
        </div>
        <footer className="h-8 shrink-0 flex items-center gap-3 px-3 border-t border-line text-[11.5px] text-muted bg-surface-2">
          <span className="num">
            {fmtNum(total)} rows · {fmtNum(Math.min(loadedRows, total))} loaded
          </span>
          {loadedRows < total && items.some((vi) => !rowAt(vi.index)) && (
            <span className="flex items-center gap-1 text-accent">
              <Loader2 className="size-3 animate-spin" /> loading
            </span>
          )}
          <span className="ml-auto hidden md:inline text-faint">
            Scroll to auto-load · click a row to inspect · <span className="font-mono">j/k</span> to step through trials
          </span>
        </footer>
      </div>
    </div>
  )
}
