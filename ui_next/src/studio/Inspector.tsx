import { Check, ChevronLeft, ChevronRight, Copy, GitCompareArrows, Pencil, X } from "lucide-react"
import { type ReactNode, useEffect, useMemo, useState } from "react"
import { useStudy } from "../app/studyContext"
import { STATE_LABEL } from "../components/ui"
import { TrialEditPanel } from "../components/TrialEditPanel"
import { trialEditingAvailable } from "../data/api"
import { flattenAttrs } from "../lib/attrs"
import { cx, fmtDate, fmtDuration, fmtNum, fmtParam } from "../lib/format"
import { similarTrials, unit } from "../lib/insights"
import { constantParams, objectiveValue, quantiles, sign } from "../lib/stats"
import type { ParamValue, Study, Trial, TrialState } from "../types"
import { type Pins, setHover, usePaint } from "./draw"
import { fieldsOf, qualityOf, stepOf } from "./fields"

const py = (v: ParamValue | string) => (typeof v === "boolean" ? (v ? "True" : "False") : v === null ? "None" : typeof v === "number" ? String(v) : JSON.stringify(v))
const pyDict = (study: Study, t: Trial) => `{\n${study.params.map((p, i) => [p.name, t.params[i]] as const).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => `    ${py(k)}: ${py(v)},`).join("\n")}\n}`

export function CopyButton({ text, label }: { text: () => string; label: string }) {
  const [state, set] = useState<"" | "ok" | "bad">("")
  return (
    <button
      type="button"
      className="btn"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text())
          set("ok")
        } catch {
          set("bad")
        }
        setTimeout(() => set(""), 1600)
      }}
    >
      {state === "ok" ? <Check className="size-4" /> : <Copy className="size-4" />}
      {state === "ok" ? "Copied" : state === "bad" ? "Copy blocked" : label}
    </button>
  )
}

const H = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
  <div className="flex items-baseline gap-2 mt-7 mb-2">
    <h3 className="font-bold text-[16px]">{children}</h3>
    <span className="ml-auto text-[13px] text-faint">{aside}</span>
  </div>
)

function TrialLink({ t, study, obj, onPick, note }: { t: Trial; study: Study; obj: number; onPick: (n: number, add: boolean) => void; note?: ReactNode }) {
  const paint = usePaint()
  const q = qualityOf(study, obj)[study.trials.indexOf(t)]
  const isBest = study.bestTrials.includes(t)
  return (
    <button
      type="button"
      onClick={(e) => onPick(t.number, e.shiftKey || e.metaKey)}
      onPointerEnter={() => setHover(t.number)}
      onPointerLeave={() => setHover(null)}
      className="w-full flex items-center gap-2.5 h-9 px-2 -mx-2 rounded-lg hover:bg-surface-2 text-left cursor-pointer num"
      style={{ width: "calc(100% + 16px)" }}
    >
      <span className="size-3 rounded-full shrink-0" style={{ background: isBest ? paint.hot : Number.isNaN(q) ? paint.none : paint.ramp[stepOf(q)] }} />
      <span className="text-muted">Trial {t.number}</span>
      <span className="text-[13px] text-faint truncate">{note}</span>
      <span className={cx("ml-auto font-bold", isBest && "text-hot")}>{fmtNum(objectiveValue(t, obj), 5)}</span>
    </button>
  )
}

const ORDER: TrialState[] = ["Complete", "Pruned", "Fail", "Running", "Waiting"]

/** Trials by state, in the colours the chart uses. A study where every trial finished needs no bar. */
function States() {
  const { study } = useStudy()
  const paint = usePaint()
  const has = ORDER.filter((s) => study.stateCounts[s])
  if (has.length < 2 && has[0] === "Complete") return null
  return (
    <div className="mt-5">
      <div className="flex gap-0.5 h-2">
        {has.map((s, i) => (
          <div key={s} className={cx("min-w-1", i === 0 && "rounded-l-full", i === has.length - 1 && "rounded-r-full")} style={{ flexGrow: study.stateCounts[s], background: paint.states[s] }} />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3.5 gap-y-0.5 text-[13px] text-muted">
        {has.map((s) => (
          <span key={s} className="inline-flex items-center gap-1.5 whitespace-nowrap num">
            <span className="size-2.5 rounded-full" style={{ background: paint.states[s] }} />
            {(study.stateCounts[s] ?? 0).toLocaleString()} {STATE_LABEL[s]}
          </span>
        ))}
      </div>
    </div>
  )
}

/** Nothing selected: how the study is doing and its best trials. */
function Summary({ onPick }: { onPick: (n: number, add: boolean) => void }) {
  const { study, objective } = useStudy()
  const multi = study.directions.length > 1
  const best = study.bestTrials[0]
  const ranked = useMemo(() => {
    const s = sign(study.directions[objective])
    return study.trials.filter((t) => objectiveValue(t, objective) !== null).sort((a, b) => s * ((objectiveValue(a, objective) as number) - (objectiveValue(b, objective) as number)))
  }, [study, objective])
  const facts = useMemo(() => {
    const out: [string, ReactNode][] = [["Trials", study.trials.length.toLocaleString()]]
    const durs = study.trials.filter((t) => t.state === "Complete" && t.end !== null && t.start > 0).map((t) => (t.end as number) - t.start)
    if (durs.length) out.push(["Typical trial", fmtDuration(quantiles(durs, [0.5])[0])])
    const total = study.trials.reduce((a, t) => a + (t.end !== null && t.start > 0 ? t.end - t.start : 0), 0)
    if (total) out.push(["Compute so far", fmtDuration(total)])
    if (best && !multi) {
      const since = ranked.filter((t) => t.number > best.number).length
      out.push(["Since last improvement", since === 0 ? "just improved" : `${since.toLocaleString()} ${since === 1 ? "trial" : "trials"}`])
    }
    return out
  }, [study, ranked, best, multi])
  return (
    <div className="p-5">
      {multi ? (
        <>
          <div className="font-display font-bold text-[44px] leading-none tracking-[-0.02em] num text-hot">{study.bestTrials.length}</div>
          <div className="text-muted mt-2 text-[15px]">
            {study.bestTrials.length === 1 ? "trial" : "trials"} on the Pareto front, of {ranked.length.toLocaleString()} completed
          </div>
        </>
      ) : best ? (
        <button type="button" className="text-left cursor-pointer group" onClick={() => onPick(best.number, false)} onPointerEnter={() => setHover(best.number)} onPointerLeave={() => setHover(null)}>
          <div className="font-display font-bold text-[44px] leading-none tracking-[-0.02em] num text-hot">{fmtNum(objectiveValue(best, 0), 5)}</div>
          <div className="text-muted mt-2 text-[15px] group-hover:text-fg [overflow-wrap:anywhere]">
            {study.directions[0] === "minimize" ? "Lowest" : "Highest"} {study.objectiveNames[0]}, trial {best.number.toLocaleString()}
          </div>
        </button>
      ) : (
        <div className="font-display font-bold text-[24px]">{study.trials.length ? "No result yet" : "No trials yet"}</div>
      )}
      {study.trials.length > 0 && <States />}
      {facts.length > 0 && (
        <dl className="mt-5 grid gap-1.5">
          {facts.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3">
              <dt className="text-muted">{k}</dt>
              <dd className="font-semibold num text-right">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {best && !multi && (
        <>
          <H>Best settings</H>
          <Settings t={best} limit={8} />
          <div className="mt-3">
            <CopyButton label="Copy as Python" text={() => pyDict(study, best)} />
          </div>
        </>
      )}
      {ranked.length > 0 && (
        <>
          <H aside={multi ? study.objectiveNames[objective] : undefined}>{multi ? "On the front" : "Best trials"}</H>
          {(multi ? [...study.bestTrials].sort((a, b) => sign(study.directions[objective]) * ((objectiveValue(a, objective) ?? 0) - (objectiveValue(b, objective) ?? 0))) : ranked).slice(0, 10).map((t) => (
            <TrialLink key={t.number} t={t} study={study} obj={objective} onPick={onPick} />
          ))}
        </>
      )}
      {study.description && <p className="mt-6 text-muted text-[14px]">{study.description}</p>}
    </div>
  )
}

/** Where each setting sits in the explored range; the shaded part is where the best tenth landed. */
function Settings({ t, limit }: { t: Trial; limit?: number }) {
  const { study, objective } = useStudy()
  const [all, setAll] = useState(false)
  const constant = useMemo(() => constantParams(study), [study])
  const top = useMemo(() => {
    const q = qualityOf(study, objective)
    const n = study.trials.filter((_, i) => !Number.isNaN(q[i])).length
    return n >= 20 ? study.trials.filter((_, i) => q[i] <= Math.max(0.1, 5 / n)) : []
  }, [study, objective])
  const rows = useMemo(() => {
    const imp = new Map(study.importance[objective] ?? study.importance[0] ?? [])
    return study.params
      .map((def, i) => {
        const us = def.type === "categorical" ? [] : top.map((x) => unit(def, x.params[i])).filter((u): u is number => u !== null)
        const band = us.length >= 5 ? quantiles(us, [0.05, 0.95]) : null
        const same = def.type === "categorical" && top.length ? top.filter((x) => x.params[i] === t.params[i]).length / top.length : null
        return { def, v: t.params[i], u: unit(def, t.params[i]), band, same, imp: imp.get(def.name) ?? -1 }
      })
      .filter((r) => r.v !== null && r.v !== undefined)
      .sort((a, b) => Number(constant.has(a.def.name)) - Number(constant.has(b.def.name)) || b.imp - a.imp)
  }, [study, objective, t, top, constant])
  const shown = limit && !all ? rows.slice(0, limit) : rows
  return (
    <>
      <div className="grid gap-2">
        {shown.map(({ def, v, u, band, same }) => (
          <div key={def.name}>
            <div className="flex justify-between gap-3">
              <span className="text-muted [overflow-wrap:anywhere]">{def.name}</span>
              <span className="font-semibold num text-right [overflow-wrap:anywhere]">{fmtParam(v)}</span>
            </div>
            {def.type !== "categorical" && u !== null ? (
              <div className="relative h-1.5 mt-1 rounded-full bg-surface-3" title={band ? "Shaded: where the best 10% of trials landed" : undefined}>
                {band && <span className="absolute inset-y-0 rounded-full bg-accent/45" style={{ left: `${band[0] * 100}%`, width: `${Math.max(2, (band[1] - band[0]) * 100)}%` }} />}
                <span className="absolute top-1/2 size-3 -mt-1.5 -ml-1.5 rounded-full bg-hot ring-2 ring-surface" style={{ left: `${u * 100}%` }} />
              </div>
            ) : (
              same !== null && !constant.has(def.name) && <div className="text-[13px] text-faint">used by {Math.round(same * 100)}% of the best trials</div>
            )}
          </div>
        ))}
      </div>
      {shown.some((r) => r.band) && <p className="mt-2.5 text-[13px] text-faint">Shaded: where the best 10% of trials landed.</p>}
      {limit && rows.length > limit && (
        <button type="button" className="mt-2 text-accent font-semibold cursor-pointer" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </>
  )
}

function OneTrial({ t, order, onPick, pinned }: { t: Trial; order: Trial[]; onPick: (n: number | null, add: boolean) => void; pinned: boolean }) {
  const { study, objective } = useStudy()
  const [editing, setEditing] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new trial leaves edit mode
  useEffect(() => setEditing(false), [t.number])
  const canEdit = study.live && trialEditingAvailable() && t.id !== undefined
  const q = qualityOf(study, objective)
  const i = study.trials.indexOf(t)
  const near = useMemo(() => (t.state === "Complete" ? similarTrials(study, t, 5) : []), [study, t])
  const attrs = Object.entries(flattenAttrs(t.userAttrs))
  const isBest = study.bestTrials.includes(t)
  const n = study.trials.filter((_, k) => !Number.isNaN(q[k])).length
  const say: Record<string, string> = { Complete: "Completed", Pruned: "Pruned", Fail: "Failed", Running: "Running", Waiting: "Queued" }
  const at = order.indexOf(t)
  const step = (d: number) => {
    const x = order[at + d]
    if (x) onPick(x.number, false)
  }
  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-0.5 pl-5 pr-3 pt-4 pb-1">
        <h2 className="font-bold text-[20px] mr-auto">Trial {t.number}</h2>
        <button type="button" className="btn icon plain" onClick={() => step(-1)} disabled={at <= 0} aria-label="Previous trial" title="Previous trial (k)">
          <ChevronLeft className="size-4" />
        </button>
        <button type="button" className="btn icon plain" onClick={() => step(1)} disabled={at < 0 || at >= order.length - 1} aria-label="Next trial" title="Next trial (j)">
          <ChevronRight className="size-4" />
        </button>
        <button type="button" className="btn icon plain" onClick={() => onPick(null, false)} aria-label="Close trial" title="Close (Esc)">
          <X className="size-4" />
        </button>
      </div>
      {editing ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <TrialEditPanel key={t.number} trial={t} onDone={() => setEditing(false)} />
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-6">
          {t.state === "Complete" ? (
            study.objectiveNames.map((name, k) => (
              <div key={name} className={k ? "mt-3" : ""}>
                <div className={cx("font-display font-bold leading-none tracking-[-0.02em] num", study.objectiveNames.length > 1 ? "text-[26px]" : "text-[40px]", isBest && "text-hot")}>{fmtNum(t.values?.[k], 6)}</div>
                <div className="text-muted mt-1 [overflow-wrap:anywhere]">{name}</div>
              </div>
            ))
          ) : (
            <div className="font-display font-bold text-[28px] leading-none">{say[t.state]}</div>
          )}
          <p className="text-muted mt-2">
            {isBest ? (study.directions.length > 1 ? "On the Pareto front. " : "The best trial. ") : Number.isNaN(q[i]) ? "" : `Ranked ${(Math.round(q[i] * Math.max(1, n - 1)) + 1).toLocaleString()} of ${n.toLocaleString()}. `}
            {t.start > 0 && t.state !== "Waiting" && `Started ${fmtDate(t.start)}${t.end !== null ? `, took ${fmtDuration(t.end - t.start)}` : ""}.`}
          </p>
          <div className="flex flex-wrap gap-2 mt-4">
            <button type="button" className="btn" aria-pressed={pinned} onClick={() => onPick(t.number, true)} title="Shift-click a dot does the same">
              <GitCompareArrows className="size-4" /> {pinned ? "Comparing" : "Compare"}
            </button>
            <CopyButton label="Copy" text={() => pyDict(study, t)} />
            {canEdit && (
              <button type="button" className="btn" onClick={() => setEditing(true)}>
                <Pencil className="size-4" /> Edit
              </button>
            )}
          </div>
          <H>Settings</H>
          <Settings t={t} />
          {near.length > 0 && (
            <>
              <H>Closest settings</H>
              {near.map(({ trial, distance }) => (
                <TrialLink key={trial.number} t={trial} study={study} obj={objective} onPick={onPick} note={`${Math.round((1 - distance) * 100)}% alike`} />
              ))}
            </>
          )}
          {attrs.length > 0 && (
            <>
              <H aside={attrs.length}>User attributes</H>
              <dl className="grid gap-1.5">
                {attrs.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3">
                    <dt className="text-muted [overflow-wrap:anywhere]">{k}</dt>
                    <dd className="num text-right [overflow-wrap:anywhere] max-w-[60%]">{fmtParam(v)}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** Trials side by side: where each one sits in every setting that differs, then what they share. */
function Compare({ trials, pins, onPick, clear }: { trials: Trial[]; pins: Pins; onPick: (n: number | null, add: boolean) => void; clear: () => void }) {
  const { study, objective } = useStudy()
  const rows = useMemo(() => {
    const imp = new Map(study.importance[objective] ?? study.importance[0] ?? [])
    return study.params
      .map((def, i) => ({ def, vs: trials.map((t) => t.params[i]) }))
      .filter((r) => r.vs.some((v) => v !== null && v !== undefined))
      .map((r) => ({ ...r, differ: new Set(r.vs.map(String)).size > 1 }))
      .sort((a, b) => (imp.get(b.def.name) ?? -1) - (imp.get(a.def.name) ?? -1))
  }, [study, objective, trials])
  const differ = rows.filter((r) => r.differ)
  const same = rows.filter((r) => !r.differ)
  const s = sign(study.directions[objective])
  const best = Math.min(...trials.map((t) => s * (objectiveValue(t, objective) ?? s * 1e308)))
  const cols = { gridTemplateColumns: `repeat(${trials.length}, minmax(${trials.length > 3 ? 72 : 84}px, 1fr))` }
  return (
    <div className="h-full overflow-y-auto p-5">
      <div className="flex items-center">
        <h2 className="font-bold text-[20px] mr-auto">Compare {trials.length} trials</h2>
        <button type="button" className="btn icon plain" onClick={clear} aria-label="Stop comparing" title="Stop comparing (Esc)">
          <X className="size-4" />
        </button>
      </div>
      <div className="overflow-x-auto mt-3 pb-1.5 num">
        <div className="grid gap-x-2 min-w-fit" style={cols}>
          {trials.map((t) => (
            <button
              key={t.number}
              type="button"
              className="group flex items-center gap-1.5 h-8 font-semibold cursor-pointer text-left"
              onClick={() => onPick(t.number, true)}
              onPointerEnter={() => setHover(t.number)}
              onPointerLeave={() => setHover(null)}
              title="Remove from the comparison"
            >
              <span className="size-3 rounded-full shrink-0" style={{ background: pins.get(t.number) }} />
              {t.number}
              <X className="size-3.5 text-faint group-hover:text-bad" />
            </button>
          ))}
        </div>
        {study.objectiveNames.map((n, k) => (
          <div key={n} className="mt-2 min-w-fit">
            <div className="text-[13px] text-muted">{n}</div>
            <div className="grid gap-x-2" style={cols}>
              {trials.map((t) => {
                const v = objectiveValue(t, k)
                return (
                  <span key={t.number} className={cx("font-bold text-[17px]", k === objective && v !== null && s * v === best && "text-hot")}>
                    {v === null ? <span className="font-normal text-[14px] text-faint">{STATE_LABEL[t.state]}</span> : fmtNum(v, 5)}
                  </span>
                )
              })}
            </div>
          </div>
        ))}
        {differ.length > 0 && <H>What differs</H>}
        <div className="grid gap-3.5 min-w-fit">
          {differ.map(({ def, vs }) => (
            <div key={def.name}>
              <div className="text-[13px] text-muted [overflow-wrap:anywhere]">{def.name}</div>
              <div className="grid gap-x-2" style={cols}>
                {vs.map((v, k) => (
                  <span key={trials[k].number} className="font-semibold [overflow-wrap:anywhere]">
                    {fmtParam(v)}
                  </span>
                ))}
              </div>
              {def.type !== "categorical" && (
                <div className="relative h-1.5 mt-1.5 mx-1.5 rounded-full bg-surface-3" title={`${fmtParam(def.low)} to ${fmtParam(def.high)}`}>
                  {vs.map((v, k) => {
                    const u = unit(def, v)
                    return u === null ? null : <span key={trials[k].number} className="absolute top-1/2 size-3 -mt-1.5 -ml-1.5 rounded-full ring-2 ring-surface" style={{ left: `${u * 100}%`, background: pins.get(trials[k].number) }} />
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
      {same.length > 0 && (
        <>
          <H>The same in all</H>
          <dl className="grid gap-1">
            {same.map(({ def, vs }) => (
              <div key={def.name} className="flex justify-between gap-3 text-muted">
                <dt className="[overflow-wrap:anywhere]">{def.name}</dt>
                <dd className="num text-right [overflow-wrap:anywhere]">{fmtParam(vs[0])}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  )
}

/** A filter or a dragged box is active: what sets these trials apart from the rest. */
function Selection({ onPick }: { onPick: (n: number, add: boolean) => void }) {
  const { study, objective, matching, matchingSet, clearFilters } = useStudy()
  const done = matching.filter((t) => objectiveValue(t, objective) !== null)
  const s = sign(study.directions[objective])
  const ranked = [...done].sort((a, b) => s * ((objectiveValue(a, objective) as number) - (objectiveValue(b, objective) as number)))
  const med = (ts: Trial[]) => quantiles(ts.map((t) => objectiveValue(t, objective)).filter((v): v is number => v !== null), [0.5])[0]
  const others = study.trials.filter((t) => !matchingSet.has(t.number))
  const diffs = useMemo(() => {
    const { list } = fieldsOf(study)
    return list
      .filter((f) => f.group === "Parameter" || f.group === "User attribute")
      .map((f) => {
        const a: number[] = []
        const b: number[] = []
        study.trials.forEach((t, i) => {
          if (Number.isNaN(f.v[i])) return
          ;(matchingSet.has(t.number) ? a : b).push(f.v[i])
        })
        if (a.length < 3 || b.length < 3) return null
        if (f.kind === "cat") {
          const share = (xs: number[], c: number) => xs.filter((x) => x === c).length / xs.length
          const c = (f.choices ?? []).map((_, k) => k).sort((x, y) => share(a, y) - share(b, y) - (share(a, x) - share(b, x)))[0]
          return { f, gap: share(a, c) - share(b, c), text: `${Math.round(share(a, c) * 100)}% use ${f.choices?.[c]}`, rest: `${Math.round(share(b, c) * 100)}% of the others` }
        }
        // Chance that a random selected trial has the higher value, 0.5 = no difference.
        const all = [...a.map((v) => [v, 1]), ...b.map((v) => [v, 0])].sort((x, y) => x[0] - y[0])
        let rank = 0
        for (let i = 0; i < all.length; ) {
          let j = i
          while (j < all.length && all[j][0] === all[i][0]) j++
          for (let k = i; k < j; k++) if (all[k][1]) rank += (i + j + 1) / 2
          i = j
        }
        const auc = (rank - (a.length * (a.length + 1)) / 2) / (a.length * b.length)
        const [m] = quantiles(a, [0.5])
        const [o] = quantiles(b, [0.5])
        const [a0, a1] = quantiles(a, [0.25, 0.75])
        const [b0, b1] = quantiles(b, [0.25, 0.75])
        const narrow = b1 - b0 > 0 ? 1 - (a1 - a0) / (b1 - b0) : 0
        const shift = Math.abs(auc - 0.5) * 2
        return shift >= narrow * 0.7
          ? { f, gap: shift, text: `${m > o ? "Higher" : "Lower"}: typically ${fmtNum(m, 3)}`, rest: `${fmtNum(o, 3)} in the others` }
          : { f, gap: narrow * 0.7, text: `Narrower: ${fmtNum(a0, 3)} to ${fmtNum(a1, 3)}`, rest: `${fmtNum(b0, 3)} to ${fmtNum(b1, 3)} in the others` }
      })
      .filter((d) => d !== null && d.gap > 0.12)
      .sort((x, y) => (y?.gap ?? 0) - (x?.gap ?? 0))
      .slice(0, 8)
  }, [study, matchingSet])
  return (
    <div className="p-5">
      <div className="font-display font-bold text-[44px] leading-none tracking-[-0.02em] num">{matching.length.toLocaleString()}</div>
      <div className="text-muted mt-2 text-[15px]">of {study.trials.length.toLocaleString()} trials selected</div>
      <div className="mt-3">
        <button type="button" className="btn" onClick={clearFilters}>
          <X className="size-4" /> Clear selection
        </button>
      </div>
      {done.length > 0 && (
        <dl className="mt-5 grid gap-1.5">
          <div className="flex justify-between gap-3">
            <dt className="text-muted">Typical {study.objectiveNames[objective]}</dt>
            <dd className="font-semibold num">{fmtNum(med(done), 4)}</dd>
          </div>
          {others.some((t) => objectiveValue(t, objective) !== null) && (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">In the others</dt>
              <dd className="font-semibold num">{fmtNum(med(others), 4)}</dd>
            </div>
          )}
        </dl>
      )}
      {diffs.length > 0 && (
        <>
          <H>What sets them apart</H>
          <div className="grid gap-3">
            {diffs.map((d) => d && (
              <div key={d.f.id}>
                <div className="flex items-center gap-2">
                  <span className="font-semibold [overflow-wrap:anywhere]">{d.f.label}</span>
                  <span className="ml-auto w-16 h-1.5 rounded-full bg-surface-3 shrink-0" title="How strongly the two groups differ">
                    <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.min(1, d.gap) * 100}%` }} />
                  </span>
                </div>
                <div className="num">{d.text}</div>
                <div className="text-[13px] text-faint num">{d.rest}</div>
              </div>
            ))}
          </div>
        </>
      )}
      {ranked.length > 0 && (
        <>
          <H>Best of the selection</H>
          {ranked.slice(0, 8).map((t) => (
            <TrialLink key={t.number} t={t} study={study} obj={objective} onPick={onPick} />
          ))}
        </>
      )}
    </div>
  )
}

export function Inspector({ order, selected, pins, onPick, clearPins }: { /** what previous and next step through */ order?: Trial[]; selected: number | null; pins: Pins; onPick: (n: number | null, add: boolean) => void; clearPins: () => void }) {
  const { study, isFiltered } = useStudy()
  const t = selected === null ? undefined : study.trials.find((x) => x.number === selected)
  const cmp = [...pins.keys()].map((n) => study.trials.find((x) => x.number === n)).filter((x) => x !== undefined)
  if (cmp.length > 1) return <Compare trials={cmp} pins={pins} onPick={onPick} clear={clearPins} />
  if (t) return <OneTrial t={t} order={order ?? study.trials} onPick={onPick} pinned={pins.has(t.number)} />
  return <div className="h-full overflow-y-auto">{isFiltered ? <Selection onPick={onPick} /> : <Summary onPick={onPick} />}</div>
}
