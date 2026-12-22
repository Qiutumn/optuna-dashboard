import { ArrowRight, Check, ChevronLeft, ChevronRight, Copy, Pencil, Pin, PinOff, X } from "lucide-react"
import { type ReactNode, useMemo, useState } from "react"
import { useStudy } from "../app/studyContext"
import { TrialEditPanel } from "../components/TrialEditPanel"
import { trialEditingAvailable } from "../data/api"
import { flattenAttrs } from "../lib/attrs"
import { cx, fmtDate, fmtDuration, fmtNum, fmtParam } from "../lib/format"
import { rankOf, similarTrials } from "../lib/insights"
import { objectiveValue, sign } from "../lib/stats"
import type { Study, Trial } from "../types"
import { type Finding, fmtValue, orderedParams, pyDict } from "./model"
import { setHover } from "./paint"
import { go, type View } from "./route"

export function CopyButton({ text, label, solid }: { text: () => string; label: string; solid?: boolean }) {
  const [state, set] = useState<"idle" | "done" | "blocked">("idle")
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text())
      set("done")
    } catch {
      set("blocked")
    }
    setTimeout(() => set("idle"), 1600)
  }
  return (
    <button type="button" className={cx("btn", solid && "solid")} onClick={copy}>
      {state === "done" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {state === "done" ? "Copied" : state === "blocked" ? "Clipboard blocked" : label}
    </button>
  )
}

export function Findings({ items, onQuery, setLit, pinned }: { items: Finding[]; onQuery: (q: string) => void; setLit: (p: string | null) => void; pinned: number }) {
  return (
    <div className="px-4 pb-6">
      <h2 className="cond font-semibold text-[15px] pt-3 pb-1">What this study shows</h2>
      {items.length === 0 && <p className="text-muted py-2">Findings appear once about 20 trials have completed.</p>}
      {items.map((f) => (
        <section key={f.id} className="py-3 border-b border-line last:border-0" onMouseEnter={() => (f.trial !== undefined && !f.param ? setHover(f.trial) : null)} onMouseLeave={() => setHover(null)}>
          <h3 className="font-semibold leading-snug">{f.title}</h3>
          <p className="text-muted text-[13.5px] mt-0.5">{f.body}</p>
          {(f.param || f.trial !== undefined || f.query || f.action) && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1.5 text-[13px] font-semibold text-accent">
              {f.param && (
                <button type="button" className="hover:underline" onClick={() => setLit(f.param as string)}>
                  Show the lane
                </button>
              )}
              {f.trial !== undefined && (
                <button type="button" className="hover:underline" onClick={() => go({ trial: f.trial })}>
                  Open trial {f.trial.toLocaleString()}
                </button>
              )}
              {f.query && (
                <button type="button" className="hover:underline" onClick={() => onQuery(f.query as string)}>
                  Filter to these
                </button>
              )}
              {f.action && (
                <button type="button" className="hover:underline inline-flex items-center gap-1" onClick={() => go({ view: f.action?.to as View })}>
                  {f.action.label} <ArrowRight className="size-3.5" />
                </button>
              )}
            </div>
          )}
        </section>
      ))}
      {pinned < 2 && (
        <p className="text-[13px] text-muted pt-3">
          Click any point to open its trial. Pin two or more to compare them side by side.
        </p>
      )}
    </div>
  )
}

function Curve({ trial, other }: { trial: Trial; other: Trial | undefined }) {
  const lines = [other, trial].filter((t): t is Trial => !!t && t.intermediate.length > 1)
  const all = lines.flatMap((t) => t.intermediate.filter((p): p is [number, number] => p[1] !== null))
  if (!all.length) return null
  const xs = all.map((p) => p[0])
  const ys = all.map((p) => p[1])
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const path = (t: Trial) =>
    t.intermediate
      .filter((p) => p[1] !== null)
      .map(([a, b]) => `${(((a - x0) / (x1 - x0 || 1)) * 300).toFixed(1)},${(88 - (((b as number) - y0) / (y1 - y0 || 1)) * 84).toFixed(1)}`)
      .join(" ")
  return (
    <section>
      <h3 className="font-semibold mb-1">Reported steps</h3>
      <svg viewBox="0 0 300 92" preserveAspectRatio="none" className="w-full h-24 border-b border-l border-line-strong" role="img" aria-label="Intermediate values by step">
        {other && other !== trial && <polyline points={path(other)} fill="none" stroke="var(--color-pen)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
        <polyline points={path(trial)} fill="none" stroke="var(--color-accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex justify-between cond num text-[12px] text-muted mt-0.5">
        <span>
          step {fmtNum(x0)} to {fmtNum(x1)}
        </span>
        <span>
          {fmtNum(y0, 4)} to {fmtNum(y1, 4)}
        </span>
      </div>
      {other && other !== trial && (
        <div className="cond text-[12.5px] text-muted flex gap-3 mt-0.5">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-accent" /> this trial
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-pen" /> best, trial {other.number.toLocaleString()}
          </span>
        </div>
      )}
    </section>
  )
}

export function TrialCard({ trial, pinned, onPin }: { trial: Trial; pinned: boolean; onPin: () => void }) {
  const { study, objective, source, query } = useStudy()
  const [edit, setEdit] = useState(false)
  const single = study.directions.length === 1
  const best = study.bestTrials[0]
  const isBest = study.bestTrials.some((t) => t.number === trial.number)
  const rank = useMemo(() => rankOf(study, trial, objective), [study, trial, objective])
  const near = useMemo(() => similarTrials(study, trial, 5), [study, trial])
  const params = useMemo(() => orderedParams(study, objective).filter(({ i }) => trial.params[i] !== null && trial.params[i] !== undefined), [study, objective, trial])
  const attrs = Object.entries(flattenAttrs(trial.userAttrs))
  const canEdit = study.live && trialEditingAvailable() && trial.id !== undefined
  const order = useMemo(() => source.matching({ ...query, sort: { field: "number", desc: false } }), [source, query])
  const go1 = (d: number) => {
    const next = d > 0 ? order.find((t) => t.number > trial.number) : [...order].reverse().find((t) => t.number < trial.number)
    if (next) go({ trial: next.number }, true)
  }
  const mine = objectiveValue(trial, objective)
  const state = trial.waiting ? "Queued" : trial.state === "Fail" ? "Failed" : trial.state

  return (
    <div className={cx("flex flex-col", edit && "h-full")}>
      <header className="sticky top-0 z-10 bg-surface-2 border-b border-line px-4 py-2 flex items-center gap-1">
        <h2 className="cond font-semibold text-[17px] mr-auto">
          Trial {trial.number.toLocaleString()}
          {isBest && <span className="ml-2 text-[13px] text-pen">{single ? "best" : "on the front"}</span>}
        </h2>
        <button type="button" className="btn quiet icon" onClick={() => go1(-1)} title="Previous trial (←)" aria-label="Previous trial">
          <ChevronLeft className="size-4" />
        </button>
        <button type="button" className="btn quiet icon" onClick={() => go1(1)} title="Next trial (→)" aria-label="Next trial">
          <ChevronRight className="size-4" />
        </button>
        <button type="button" className="btn quiet icon" onClick={() => go({ trial: null })} title="Close (Esc)" aria-label="Close trial">
          <X className="size-4" />
        </button>
      </header>
      {edit ? (
        <TrialEditPanel key={trial.number} trial={trial} onDone={() => setEdit(false)} />
      ) : (
        <div className="px-4 py-3 space-y-5">
          <div>
            {study.objectiveNames.map((n, k) => (
              <div key={n} className="flex items-baseline gap-3">
                <span className={cx("text-muted", !single && k === objective && "text-fg font-semibold")}>{n}</span>
                <span className={cx("num font-semibold ml-auto", single ? "text-[26px] leading-tight" : "text-[17px]")}>{fmtNum(trial.values?.[k] ?? null, 6)}</span>
              </div>
            ))}
            <div className="text-muted text-[13.5px] mt-1">
              {rank ? (
                <>
                  Ranks {rank.rank.toLocaleString()} of {rank.of.toLocaleString()}
                  {!single && ` on ${study.objectiveNames[objective]}`}.{" "}
                </>
              ) : (
                <>{state}. </>
              )}
              {trial.waiting ? "Not started yet." : `Started ${fmtDate(trial.start)}${trial.end ? `, ran ${fmtDuration(trial.end - trial.start)}` : ", still running"}.`}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={onPin} aria-pressed={pinned} title="Pin for comparison (p)">
              {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
              {pinned ? "Unpin" : "Pin to compare"}
            </button>
            <CopyButton label="Copy as Python" text={() => pyDict(study, trial.params)} />
            {canEdit && (
              <button type="button" className="btn" onClick={() => setEdit(true)}>
                <Pencil className="size-3.5" /> Edit
              </button>
            )}
          </div>

          <section>
            <div className="flex items-baseline justify-between mb-1">
              <h3 className="font-semibold">Settings</h3>
              {best && !isBest && single && <span className="cond text-[12.5px] text-muted">best, trial {best.number.toLocaleString()}</span>}
            </div>
            <table className="w-full cond">
              <tbody>
                {params.map(({ def, i }) => {
                  const b = best && !isBest && single ? best.params[i] : undefined
                  const same = b !== undefined && b === trial.params[i]
                  return (
                    <tr key={def.name} className="border-t border-line">
                      <th scope="row" className="text-left font-normal text-muted py-1 pr-2 break-words">
                        {def.name}
                      </th>
                      <td className="num text-right font-semibold py-1">{fmtValue(def, trial.params[i])}</td>
                      {b !== undefined && <td className={cx("num text-right py-1 pl-3 w-[84px]", same ? "text-faint" : "text-pen")}>{same ? "same" : fmtValue(def, b)}</td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>

          <Curve trial={trial} other={single ? best : undefined} />

          {near.length > 0 && (
            <section>
              <h3 className="font-semibold mb-1">Closest settings tried</h3>
              <table className="w-full cond">
                <tbody>
                  {near.map(({ trial: t, distance }) => {
                    const v = objectiveValue(t, objective)
                    const better = v !== null && mine !== null && sign(study.directions[objective]) * (v - mine) < 0
                    return (
                      <tr key={t.number} className="border-t border-line hover:bg-surface-3 cursor-pointer" onClick={() => go({ trial: t.number })} onMouseEnter={() => setHover(t.number)} onMouseLeave={() => setHover(null)}>
                        <td className="py-1">
                          <button type="button" className="num text-accent font-semibold">
                            {t.number.toLocaleString()}
                          </button>
                        </td>
                        <td className="text-muted text-[13px]">{Math.round(100 - distance * 100)}% alike</td>
                        <td className="num text-right">{fmtNum(v, 5)}</td>
                        <td className="text-right text-muted text-[13px] w-14">{v !== null && mine !== null ? (v === mine ? "same" : better ? "better" : "worse") : ""}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </section>
          )}

          {attrs.length > 0 && (
            <section>
              <h3 className="font-semibold mb-1">User attributes</h3>
              <table className="w-full cond">
                <tbody>
                  {attrs.map(([k, v]) => (
                    <tr key={k} className="border-t border-line align-top">
                      <th scope="row" className="text-left font-normal text-muted py-1 pr-3 break-words">
                        {k}
                      </th>
                      <td className="num text-right break-all py-1">{fmtParam(v)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      )}
    </div>
  )
}

/** Pinned trials side by side; settings that differ come first, identical ones are counted. */
export function Compare({ study, obj, pins, setPins }: { study: Study; obj: number; pins: number[]; setPins: (p: number[]) => void }) {
  const [all, setAll] = useState(false)
  const ts = pins.map((n) => study.trials.find((t) => t.number === n)).filter((t): t is Trial => !!t)
  if (ts.length < 2) return null
  const rows = orderedParams(study, obj).filter(({ i }) => ts.some((t) => t.params[i] !== null && t.params[i] !== undefined))
  const differs = (i: number) => ts.some((t) => t.params[i] !== ts[0].params[i])
  const diff = rows.filter((r) => differs(r.i))
  const same = rows.length - diff.length
  const lead = (vals: (number | null)[], k: number): number => {
    const s = sign(study.directions[k])
    let b = -1
    vals.forEach((v, j) => {
      if (v !== null && (b < 0 || s * v < s * (vals[b] as number))) b = j
    })
    return b
  }
  const cell = (v: ReactNode, key: number, strong = false) => (
    <td key={key} className={cx("num text-right py-1 pl-3 whitespace-nowrap", strong && "font-semibold")}>
      {v}
    </td>
  )
  return (
    <section className="px-4 py-3 border-b border-line-strong">
      <div className="flex items-center mb-1">
        <h2 className="cond font-semibold text-[15px] mr-auto">Pinned trials</h2>
        <button type="button" className="btn quiet !h-7" onClick={() => setPins([])}>
          Clear
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="cond w-full">
          <thead>
            <tr>
              <td />
              {ts.map((t) => (
                <th key={t.number} scope="col" className="text-right pl-3 py-1 font-semibold num whitespace-nowrap" onMouseEnter={() => setHover(t.number)} onMouseLeave={() => setHover(null)}>
                  <button type="button" className="text-accent hover:underline" onClick={() => go({ trial: t.number })}>
                    {t.number.toLocaleString()}
                  </button>
                  <button type="button" className="ml-1 text-faint hover:text-fg align-middle" onClick={() => setPins(pins.filter((n) => n !== t.number))} aria-label={`Unpin trial ${t.number}`}>
                    <X className="size-3" />
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {study.objectiveNames.map((n, k) => {
              const vals = ts.map((t) => objectiveValue(t, k))
              const b = lead(vals, k)
              return (
                <tr key={n} className="border-t border-line-strong">
                  <th scope="row" className="text-left font-semibold py-1">
                    {n}
                  </th>
                  {vals.map((v, j) => cell(<span className={cx(j === b && "text-pen")}>{fmtNum(v, 5)}</span>, j, true))}
                </tr>
              )
            })}
            <tr className="border-t border-line">
              <th scope="row" className="text-left font-normal text-muted py-1">
                duration
              </th>
              {ts.map((t, j) => cell(t.end ? fmtDuration(t.end - t.start) : "running", j))}
            </tr>
            {(all ? rows : diff).map(({ def, i }) => (
              <tr key={def.name} className="border-t border-line">
                <th scope="row" className="text-left font-normal text-muted py-1">
                  {def.name}
                </th>
                {ts.map((t, j) => cell(fmtValue(def, t.params[i]), j, differs(i)))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {same > 0 && (
        <button type="button" className="text-[13px] text-accent font-semibold mt-1.5 hover:underline" onClick={() => setAll(!all)}>
          {all ? `Hide the ${same} identical` : `Show ${same} identical ${same === 1 ? "setting" : "settings"}`}
        </button>
      )}
    </section>
  )
}
