import { useVirtualizer } from "@tanstack/react-virtual"
import Fuse from "fuse.js"
import { ArrowDown, ArrowUp, ChartScatter, ChevronRight, ChevronsLeftRight, ChevronsRightLeft, Columns3, Crown, Loader2, Search } from "lucide-react"
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { navigate } from "../app/router"
import { useStudy } from "../app/studyContext"
import { useViewState } from "../app/viewState"
import { QueryBar } from "../components/QueryBar"
import { Button, STATE_LABEL, StateDot } from "../components/ui"
import { type AttrNode, attrTree, getAttr, summarizeAttr } from "../lib/attrs"
import { cx, fmtDuration, fmtNum, fmtParam } from "../lib/format"
import { constantParams } from "../lib/stats"
import { PAGE_SIZE } from "../lib/trialSource"
import type { ParamDef, Study, Trial } from "../types"

const ROW_H = 34

/** What the Studio changes when it shows this table on its own tab. */
export interface TableLook {
  /** where the column picker goes; the tab has its own filter bar and controls */
  slot: HTMLElement | null
  /** colour of a trial, as in the chart */
  dot: (t: Trial) => string
  choice: (i: number) => string
  /** trials being compared, with their colour */
  pins: Map<number, string>
  onPick: (n: number, add: boolean) => void
  onPlot: (param: string) => void
}

interface Column {
  id: string // also the sort field
  label: string
  width: number
  align?: "right"
  /** second line of the header */
  hint?: string
  sticky?: number // left offset when pinned
  group: "Trial" | "Objective" | "Parameter" | "User attribute"
  render: (t: Trial) => ReactNode
  /** dictionary-valued attribute: can be split into one column per key */
  expandable?: boolean
  /** part of an expanded dictionary: can be folded back into it */
  collapsible?: boolean
  sortable?: boolean
}

/** Position of a value within a param's range, 0..1 (log-aware). */
function frac(def: ParamDef, v: number): number {
  if (def.type === "categorical") return 0
  if (def.log) return (Math.log(v) - Math.log(def.low)) / (Math.log(def.high) - Math.log(def.low) || 1)
  return (v - def.low) / (def.high - def.low || 1)
}

function ParamCell({ def, v, bar, choice }: { def: ParamDef; v: unknown; bar?: string; choice?: (i: number) => string }) {
  if (v === null || v === undefined) return <span className="text-faint">—</span>
  if (def.type === "categorical") {
    const i = def.choices.indexOf(v as never)
    return (
      <span className="inline-flex items-center gap-1.5 min-w-0">
        <span className="size-1.5 rounded-sm shrink-0" style={{ background: choice ? choice(i) : `hsl(${(i * 67) % 360} 70% 62%)` }} />
        <span className="truncate">{String(v)}</span>
      </span>
    )
  }
  const f = Math.min(1, Math.max(0, frac(def, v as number)))
  return (
    <span className="relative flex items-center justify-end w-full">
      <span className={cx("absolute left-0 right-0 h-0.5 rounded bg-surface-3", bar ? "-bottom-1" : "bottom-0.5")}>
        <span className="absolute h-full rounded bg-accent/50" style={{ width: `${f * 100}%`, ...(bar ? { background: bar } : {}) }} />
      </span>
      <span className="relative">{fmtParam(v)}</span>
    </span>
  )
}

function buildColumns(study: Study, visibleParams: string[], visibleAttrs: string[], bestSet: Set<number>, nodes: Map<string, AttrNode>, look?: TableLook): Column[] {
  const numW = look ? 92 : 72
  const objW = (name: string) => (look ? Math.min(190, Math.max(124, name.length * 7.8 + 34)) : 112)
  let left = numW
  const cols: Column[] = [
    {
      id: "number",
      label: look ? "Trial" : "#",
      width: numW,
      sticky: 0,
      group: "Trial",
      render: (t) => (
        <span className="flex items-center gap-1.5">
          {look ? <span className="size-2.5 rounded-full shrink-0" title={t.state} style={{ background: look.dot(t), ...(look.pins.has(t.number) ? { boxShadow: `0 0 0 2px var(--color-surface), 0 0 0 4.5px ${look.pins.get(t.number)}` } : {}) }} /> : <StateDot state={t.state} />}
          <span className="text-muted">{t.number}</span>
          {bestSet.has(t.number) && <Crown className={cx("size-3", look ? "text-hot" : "text-warn")} />}
        </span>
      ),
    },
  ]
  study.objectiveNames.forEach((name, i) => {
    const at = left
    left += objW(name)
    cols.push({
      id: `obj:${i}`,
      label: name,
      width: objW(name),
      hint: study.directions[i] === "minimize" ? "lower is better" : "higher is better",
      align: "right",
      sticky: at,
      group: "Objective",
      render: (t) => {
        const v = t.values?.[i]
        // Only finished results count as a value in the Studio.
        if (look && t.state !== "Complete") return i ? <span className="text-faint">—</span> : <span className={t.state === "Running" ? "text-run" : "text-faint"}>{STATE_LABEL[t.state]}</span>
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
        return <span className={cx(look ? "font-bold" : "font-medium", bestSet.has(t.number) && (look ? "text-hot" : "text-ok"))}>{fmtNum(v)}</span>
      },
    })
  })
  const duration: Column = {
    id: "duration",
    label: "duration",
    width: look ? 96 : 84,
    align: "right",
    group: "Trial",
    render: (t) => (look && t.end === null ? <span className="text-faint">—</span> : t.state === "Waiting" ? <span className="text-faint">queued</span> : t.end === null ? <span className="text-run">running</span> : <span className="text-muted">{fmtDuration(t.end - t.start)}</span>),
  }
  // The Studio puts the parameters right after the result; how long it took comes last.
  if (!look) cols.push(duration)
  for (const name of visibleParams) {
    const i = study.params.findIndex((p) => p.name === name)
    const def = study.params[i]
    cols.push({
      id: `param:${name}`,
      label: name,
      width: Math.max(def.type === "categorical" ? 112 : 108, name.length * (look ? 7.9 : 7.4) + (look ? 54 : 30)),
      hint: def.type === "categorical" ? `${def.choices.length} ${def.choices.length === 1 ? "choice" : "choices"}` : `${fmtNum(def.low, 3)} to ${fmtNum(def.high, 3)}`,
      align: def.type === "categorical" ? undefined : "right",
      group: "Parameter",
      render: (t) => <ParamCell def={def} v={t.params[i]} bar={look?.dot(t)} choice={look?.choice} />,
    })
  }
  for (const k of visibleAttrs) {
    const node = nodes.get(k)
    if (!node) continue
    const leafNumeric = node.numeric && !node.isObject
    cols.push({
      id: `attr:${k}`,
      label: k,
      width: Math.min(260, Math.max(node.isObject ? 180 : 110, k.length * 7.4 + (node.isObject || node.parent ? 52 : 30))),
      group: "User attribute",
      align: leafNumeric ? "right" : undefined,
      expandable: node.isObject,
      collapsible: node.parent !== null,
      sortable: !node.isObject,
      render: (t) => {
        const v = getAttr(t.userAttrs, node.segs)
        if (v === undefined || v === null) return <span className="text-faint">—</span>
        if (typeof v === "object")
          return (
            <span className="truncate text-muted font-mono text-[11.5px]" title={JSON.stringify(v, null, 2)}>
              {summarizeAttr(v)}
            </span>
          )
        return <span className={cx("truncate text-muted", typeof v === "number" && "num")}>{fmtParam(v)}</span>
      },
    })
  }
  if (look) cols.push(duration)
  return cols
}

function ColumnPicker({
  study,
  params,
  setParams,
  attrs,
  setAttrs,
  constant,
  tree,
}: {
  study: Study
  params: string[]
  setParams: (p: string[]) => void
  attrs: string[]
  setAttrs: (a: string[]) => void
  constant: Set<string>
  tree: AttrNode[]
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
      ...tree.map((n) => ({ name: n.path, kind: "attr" as const, type: n.isObject ? "object" : "attr", depth: n.depth })),
    ],
    [study, tree],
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
              <Button size="sm" onClick={() => setParams(study.params.map((p) => p.name))}>
                All params
              </Button>
              <Button size="sm" onClick={() => setParams([])}>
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
            {tree.length > 0 && (
              <div className="flex items-center gap-1 mt-1">
                <span className="text-[11px] text-faint px-1">User attrs</span>
                <Button size="sm" title="One column per top-level attribute" onClick={() => setAttrs(tree.filter((n) => n.depth === 0 && !n.constant).map((n) => n.path))}>
                  Collapsed
                </Button>
                <Button size="sm" title="One column per value, nested dictionaries fully expanded" onClick={() => setAttrs(tree.filter((n) => !n.isObject && !n.constant).map((n) => n.path))}>
                  Expanded
                </Button>
                <Button size="sm" onClick={() => setAttrs([])}>
                  None
                </Button>
              </div>
            )}
          </div>
          <div className="max-h-80 overflow-y-auto p-1">
            {list.map((x) => {
              const on = x.kind === "param" ? params.includes(x.name) : attrs.includes(x.name)
              return (
                <label
                  key={`${x.kind}:${x.name}`}
                  className="flex items-center gap-2 h-8 px-2 rounded-md hover:bg-surface-3 cursor-pointer"
                  style={!q && "depth" in x && x.depth ? { paddingLeft: 8 + (x.depth as number) * 16 } : undefined}
                >
                  <input type="checkbox" checked={on} onChange={() => toggle(x)} className="accent-[var(--color-accent)]" />
                  <span className="font-mono text-[12px] truncate">{!q && "depth" in x && x.depth ? x.name.split(".").pop() : x.name}</span>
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
export function TrialsTable({ selected, look }: { selected: number | null; look?: TableLook }) {
  const { study, source, query, sort, setSort, matching } = useStudy()
  // Parameters / attributes that never vary carry no information: hidden until picked by hand.
  const constParams = useMemo(() => constantParams(study), [study])
  const tree = useMemo(() => attrTree(study.trials), [study])
  const nodes = useMemo(() => new Map(tree.map((n) => [n.path, n])), [tree])
  const constAttrs = useMemo(() => new Set(tree.filter((n) => n.constant).map((n) => n.path)), [tree])
  const defaultParams = useMemo(() => {
    const imp = (study.importance[0] ?? []).map(([n]) => n).filter((n) => !constParams.has(n))
    const rest = study.params.map((p) => p.name).filter((n) => !constParams.has(n) && !imp.includes(n))
    return look ? [...imp, ...rest] : [...imp, ...rest].slice(0, 8)
  }, [study, constParams, look])
  // Attributes start collapsed: one column per top-level key; dictionaries expand on demand.
  const defaultAttrs = useMemo(() => tree.filter((n) => n.depth === 0 && !n.constant).map((n) => n.path).slice(0, 6), [tree])
  // null = follow the defaults (they sharpen as importances arrive); an array = the user's choice
  const [pickedParams, setParams] = useViewState<string[] | null>(`s${study.id}.table.params`, null)
  const [pickedAttrs, setAttrs] = useViewState<string[] | null>(`s${study.id}.table.attrs`, null)
  const params = pickedParams ?? defaultParams
  const attrs = pickedAttrs ?? defaultAttrs
  /** Split a dictionary column into one column per key, in place. */
  const expandAttr = (path: string) => {
    const kids = nodes.get(path)?.children ?? []
    const i = attrs.indexOf(path)
    setAttrs([...attrs.slice(0, i), ...kids.filter((k) => !attrs.includes(k)), ...attrs.slice(i + 1)])
  }
  /** Fold a key column (and its siblings) back into the parent dictionary column. */
  const collapseAttr = (path: string) => {
    const parent = nodes.get(path)?.parent
    if (!parent) return
    const inside = (p: string) => p.startsWith(`${parent}.`)
    const i = attrs.findIndex(inside)
    const rest = attrs.filter((p) => !inside(p))
    rest.splice(i, 0, parent)
    setAttrs(rest)
  }
  const bestSet = useMemo(() => new Set(study.bestTrials.map((t) => t.number)), [study])
  const [room, setRoom] = useState(0)
  const natural = useMemo(() => buildColumns(study, params, attrs, bestSet, nodes, look), [study, params, attrs, bestSet, nodes, look])
  // On its own tab, a study with few parameters spreads them over the free width.
  const columns = useMemo(() => {
    const spare = room - natural.reduce((a, c) => a + c.width, 0)
    const wide = natural.filter((c) => c.group === "Parameter" || c.group === "User attribute")
    if (!look || spare <= 0 || !wide.length) return natural
    const add = Math.floor(spare / wide.length)
    return natural.map((c) => (wide.includes(c) ? { ...c, width: Math.max(c.width, Math.min(300, c.width + add)) } : c))
  }, [natural, room, look])
  const totalWidth = columns.reduce((a, c) => a + c.width, 0)

  // ---- windowed page loading -------------------------------------------------
  const total = matching.length
  const queryKey = JSON.stringify(query)
  const [pages, setPages] = useState<{ key: string; map: Map<number, Trial[]> }>({ key: queryKey, map: new Map() })
  const inflight = useRef(new Set<string>())
  const pageMap = pages.key === queryKey ? pages.map : new Map<number, Trial[]>()
  const loadedRows = [...pageMap.values()].reduce((a, p) => a + p.length, 0)

  const scrollRef = useRef<HTMLDivElement>(null)
  const rowH = look ? 38 : ROW_H
  const virt = useVirtualizer({
    count: total,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowH,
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

  const roomy = look !== undefined
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !roomy) return
    const ro = new ResizeObserver(() => setRoom(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [roomy])

  // Reset scroll on new query.
  // biome-ignore lint/correctness/useExhaustiveDependencies: run on query change only
  useEffect(() => {
    // Coming from the chart with a trial open: show its row.
    const at = look && selected !== null ? source.matching(query).findIndex((t) => t.number === selected) : -1
    if (at > 8) virt.scrollToIndex(at, { align: "center" })
    else virt.scrollToOffset(0)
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

  const picker = <ColumnPicker study={study} params={params} setParams={setParams} attrs={attrs} setAttrs={setAttrs} constant={new Set([...constParams, ...constAttrs])} tree={tree} />

  return (
    <div className={cx("h-full flex flex-col min-h-0", !look && "gap-3 p-4")}>
      {look ? (
        look.slot && createPortal(picker, look.slot)
      ) : (
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <QueryBar />
          </div>
          {picker}
        </div>
      )}

      <div className={cx("flex-1 min-h-0 bg-surface overflow-hidden flex flex-col", !look && "rounded-xl border border-line")}>
        <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto relative">
          <div style={{ width: totalWidth, minWidth: "100%" }}>
            {/* header */}
            <div className={cx("sticky top-0 z-20 flex bg-surface-2 border-b border-line text-[11px] uppercase tracking-wider text-faint font-medium", look ? "h-[52px]" : "h-9")}>
              {columns.map((c) => (
                <div
                  key={c.id}
                  className={cx(
                    "group/h relative flex items-center h-full shrink-0 normal-case tracking-normal",
                    look ? "text-[13px]" : "text-[11.5px]",
                    c.sticky !== undefined && cx(stickyCls, "bg-surface-2"),
                  )}
                  style={{ width: c.width, left: c.sticky }}
                >
                  <button
                    type="button"
                    onClick={() => (c.expandable ? expandAttr(c.id.slice(5)) : c.sortable !== false && onSort(c.id))}
                    title={`${c.label} · ${c.group}${c.expandable ? " · click to expand into one column per key" : c.sortable !== false ? " · click to sort" : ""}`}
                    className={cx(
                      "flex-1 min-w-0 flex items-center gap-1 px-3 h-full hover:text-fg",
                      c.align === "right" && "justify-end",
                      c.group === "Objective" && "text-muted font-semibold",
                      sort.field === c.id && "text-accent",
                    )}
                  >
                    {c.expandable && <ChevronRight className="size-3 shrink-0 text-accent" aria-hidden="true" />}
                    <span className={cx("truncate", look && (c.align === "right" ? "text-right" : "text-left"), (c.group === "Parameter" || c.group === "User attribute") && "font-mono", c.expandable && "text-accent", look && "font-semibold", look && sort.field !== c.id && !c.expandable && "text-fg")}>
                      {c.label}
                      {look && c.hint && <span className="block text-[12px] font-normal text-faint num truncate">{c.hint}</span>}
                    </span>
                    {sort.field === c.id && (sort.desc ? <ArrowDown className="size-3 shrink-0" /> : <ArrowUp className="size-3 shrink-0" />)}
                  </button>
                  {look && c.group === "Parameter" && (
                    <button
                      type="button"
                      onClick={() => look.onPlot(c.label)}
                      title={`Plot ${c.label} against the result`}
                      aria-label={`Plot ${c.label}`}
                      className="absolute left-1 top-1/2 -translate-y-1/2 size-7 grid place-items-center rounded-md bg-surface text-accent shadow-sm opacity-0 group-hover/h:opacity-100 focus-visible:opacity-100 cursor-pointer"
                    >
                      <ChartScatter className="size-4" />
                    </button>
                  )}
                  {c.collapsible && (
                    <button
                      type="button"
                      onClick={() => collapseAttr(c.id.slice(5))}
                      title="Fold back into one column"
                      className="mr-1 size-5 shrink-0 grid place-items-center rounded text-faint hover:text-fg hover:bg-surface-3"
                    >
                      <ChevronsRightLeft className="size-3" />
                    </button>
                  )}
                  {c.expandable && (
                    <button
                      type="button"
                      onClick={() => expandAttr(c.id.slice(5))}
                      title="Expand: one column per key"
                      className="mr-1 size-5 shrink-0 grid place-items-center rounded text-accent hover:bg-accent-soft"
                    >
                      <ChevronsLeftRight className="size-3" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {/* body */}
            <div style={{ height: virt.getTotalSize(), position: "relative" }}>
              {items.map((vi) => {
                const t = rowAt(vi.index)
                const isSel = t && (t.number === selected || look?.pins.has(t.number))
                return (
                  <div
                    key={vi.key}
                    onClick={(e) => {
                      if (!t) return
                      if (look) look.onPick(t.number, e.shiftKey || e.metaKey)
                      else navigate({ page: "study", studyId: study.id, tab: "trials", trial: t.number, param: null }, true)
                    }}
                    className={cx(
                      "group/r absolute left-0 flex items-center border-b border-line/60 num cursor-pointer",
                      look && "select-none",
                      isSel ? "bg-accent-soft" : vi.index % 2 ? "bg-surface" : "bg-surface hover:bg-surface-2",
                      "hover:bg-surface-2",
                    )}
                    style={{ top: 0, transform: `translateY(${vi.start}px)`, height: rowH, width: Math.max(totalWidth, scrollRef.current?.clientWidth ?? 0) }}
                  >
                    {columns.map((c) => (
                      <div
                        key={c.id}
                        className={cx(
                          "px-3 h-full flex items-center shrink-0 overflow-hidden whitespace-nowrap",
                          c.align === "right" && "justify-end",
                          c.sticky !== undefined && stickyCls,
                          c.sticky !== undefined && (isSel ? "bg-accent-soft" : "bg-surface group-hover/r:bg-surface-2"),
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
        <footer className={cx(look && "hidden!", "h-8 shrink-0 flex items-center gap-3 px-3 border-t border-line text-[11.5px] text-muted bg-surface-2")}>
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
