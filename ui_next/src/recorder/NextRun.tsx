import { RotateCcw } from "lucide-react"
import { type PointerEvent as RPointerEvent, useMemo, useRef } from "react"
import { useStudy } from "../app/studyContext"
import { useViewState } from "../app/viewState"
import { cx, fmtNum } from "../lib/format"
import type { ParamDef } from "../types"
import { CopyButton } from "./Inspector"
import { type Action, keptShare, lanePos, MIN_DONE, profile, proposeSpace, quality, type SpaceRow, spaceCode, valueAt, widened } from "./model"

/** Turns what the study learned into the search space of the next one, as editable Python. */

type Num = Extract<ParamDef, { low: number }>
type Patch = Partial<Pick<SpaceRow, "action" | "low" | "high" | "choices" | "value">>

function RangeEditor({ row, bars, onChange }: { row: SpaceRow; bars: { all: number[]; top: number[] }; onChange: (p: Patch) => void }) {
  const def = row.def as Num
  const wide = row.action === "widen"
  // A widened range runs past the old one: leave room for it on the axis.
  const u = (v: number) => {
    const f = def.log && def.low > 0 ? Math.log : (x: number) => x
    return (f(v) - f(def.low)) / (f(def.high) - f(def.low) || 1)
  }
  const [lo, hi] = row.action === "fix" ? [row.value as number, row.value as number] : row.action === "keep" ? [def.low, def.high] : [row.low, row.high]
  const a0 = Math.min(0, wide ? u(lo) : 0)
  const a1 = Math.max(1, wide ? u(hi) : 1)
  const px = (x: number) => ((x - a0) / (a1 - a0)) * 100
  const m = Math.max(...bars.all, ...bars.top, 1e-9)
  const box = useRef<HTMLDivElement>(null)
  const grab = useRef<"low" | "high" | "value" | null>(null)
  const move = (e: RPointerEvent) => {
    const r = box.current?.getBoundingClientRect()
    if (!r || !grab.current) return
    const v = valueAt(def, a0 + ((e.clientX - r.left) / r.width) * (a1 - a0))
    if (grab.current === "value") onChange({ action: "fix", value: v })
    else if (grab.current === "low") onChange({ action: "narrow", low: Math.min(v, hi), high: hi })
    else onChange({ action: "narrow", low: lo, high: Math.max(v, lo) })
  }
  const handle = (which: "low" | "high" | "value", v: number) => (
    <span
      key={which}
      role="slider"
      tabIndex={0}
      aria-label={`${def.name} ${which}`}
      aria-valuenow={v}
      aria-valuetext={fmtNum(v, 4)}
      className="absolute -inset-y-0.5 w-5 -ml-2.5 cursor-ew-resize grid place-items-center touch-none"
      style={{ left: `${px(u(v))}%` }}
      onPointerDown={(e) => {
        grab.current = which
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={move}
      onPointerUp={() => (grab.current = null)}
      onPointerCancel={() => (grab.current = null)}
      onKeyDown={(e) => {
        const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0
        if (!d) return
        e.preventDefault()
        e.stopPropagation()
        const st = def.type === "int" ? (def.step ?? 1) : def.step
        const nv = st && !def.log ? Math.min(def.high, Math.max(def.low, v + d * st)) : valueAt(def, u(v) + d * 0.01)
        if (which === "value") onChange({ action: "fix", value: nv })
        else if (which === "low") onChange({ action: "narrow", low: Math.min(nv, hi), high: hi })
        else onChange({ action: "narrow", low: lo, high: Math.max(nv, lo) })
      }}
    >
      <span className="w-1 h-full bg-pen rounded-[1px]" />
    </span>
  )
  return (
    <div ref={box} className="relative h-9 bg-surface-2 mx-2">
      {bars.all.map((v, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed bins
        <span key={k} className="absolute inset-y-0" style={{ left: `${px(k / bars.all.length)}%`, width: `calc(${px(1 / bars.all.length) - px(0)}% - 1px)` }}>
          <span className="absolute inset-x-0 bottom-0 bg-line-strong" style={{ height: `${(v / m) * 100}%` }} />
          <span className="absolute inset-x-[22%] bottom-0 bg-accent" style={{ height: `${(bars.top[k] / m) * 100}%` }} />
        </span>
      ))}
      {row.action !== "fix" && <span className="absolute inset-y-0 bg-pen/12 border-y-2 border-pen/70" style={{ left: `${px(u(lo))}%`, width: `${px(u(hi)) - px(u(lo))}%` }} />}
      {row.action === "fix" ? handle("value", lo) : [handle("low", lo), handle("high", hi)]}
    </div>
  )
}

export function NextRun() {
  const { study, objective, setObjective } = useStudy()
  const proposed = useMemo(() => proposeSpace(study, objective), [study, objective])
  const ranked = quality(study, objective).ranked
  const [edits, setEdits] = useViewState<Record<string, Patch>>(`s${study.id}.next.${objective}`, {})
  const rows = proposed.map((r) => ({ ...r, ...edits[r.def.name] }))
  const bars = useMemo(() => new Map(proposed.map((r) => [r.def.name, profile(r.def, r.i, ranked, 30)])), [proposed, ranked])
  const patch = (name: string, p: Patch) => setEdits((e) => ({ ...e, [name]: { ...e[name], ...p } }))
  const setAction = (r: SpaceRow, action: Action) => {
    const base = proposed.find((x) => x.def.name === r.def.name) as SpaceRow
    if (r.def.type === "categorical") {
      patch(r.def.name, { action, choices: action === "narrow" ? (base.choices.length < r.def.choices.length ? base.choices : r.def.choices) : r.def.choices, value: base.value })
      return
    }
    if (action === "widen") patch(r.def.name, { action, ...widened(r.def, base.edge ?? ((lanePos(r.def, ranked[0]?.params[r.i]) ?? 0) < 0.5 ? "low" : "high")) })
    else if (action === "narrow") patch(r.def.name, { action, low: base.action === "narrow" ? base.low : r.def.low, high: base.action === "narrow" ? base.high : r.def.high })
    else patch(r.def.name, { action, value: base.value })
  }
  const left = rows.reduce((a, r) => a + Math.log10(keptShare(r)), 0)
  const shrink = left < -4 ? `about one part in 10${sup(Math.round(-left))}` : left < -0.02 ? (10 ** left < 0.01 ? `${(10 ** left * 100).toPrecision(1)}%` : `${Math.round(10 ** left * 100)}%`) : left > 0.02 ? `${(10 ** left).toFixed(1)}×` : "all"
  const code = spaceCode(study, rows, ranked[0])
  const nFix = rows.filter((r) => r.action === "fix").length
  const nNarrow = rows.filter((r) => r.action === "narrow").length

  if (ranked.length < MIN_DONE)
    return (
      <div className="h-full grid place-content-center text-center p-8">
        <h2 className="verdict text-[20px]">Too early to plan the next run</h2>
        <p className="text-muted mt-1">
          Suggestions need {MIN_DONE} completed trials. This study has {ranked.length}.
        </p>
      </div>
    )

  return (
    <div className="h-full overflow-y-auto grid xl:grid-cols-[minmax(0,1fr)_minmax(380px,34vw)] items-start">
      <div className="min-w-0">
        <div className="px-4 pt-4 pb-3 flex flex-wrap items-end gap-3">
          <div className="mr-auto">
            <h2 className="verdict text-[20px]">
              {nNarrow} narrowed, {nFix} fixed: {left < -0.02 ? `the next run searches ${shrink} of today’s space` : `the space stays ${shrink === "all" ? "the same" : `${shrink} today’s`}`}
            </h2>
            <p className="text-muted mt-0.5">
              Based on the best {Math.min(ranked.length, Math.max(10, Math.ceil(ranked.length * 0.1)))} of {ranked.length.toLocaleString()} completed trials. Drag the orange handles or change the choice in the last column.
            </p>
          </div>
          {study.directions.length > 1 && (
            <label className="flex items-center gap-2 text-muted">
              Judged by
              <select className="field" value={objective} onChange={(e) => setObjective(Number(e.target.value))}>
                {study.objectiveNames.map((n, i) => (
                  <option key={n} value={i}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          )}
          {Object.keys(edits).length > 0 && (
            <button type="button" className="btn" onClick={() => setEdits({})}>
              <RotateCcw className="size-3.5" /> Undo my edits
            </button>
          )}
        </div>
        <div className="border-y border-line bg-surface divide-y divide-line">
          {rows.map((r) => (
            <div key={r.def.name} className="px-4 py-2.5 grid grid-cols-[minmax(130px,190px)_minmax(0,1fr)_104px] max-sm:grid-cols-[minmax(0,1fr)_104px] gap-x-4 gap-y-2 items-center">
              <div className="min-w-0">
                <div className="cond font-semibold break-words leading-tight">{r.def.name}</div>
                <div className="text-[12.5px] text-muted leading-snug mt-0.5">{r.why}</div>
              </div>
              <div className="min-w-0 max-sm:order-3 max-sm:col-span-2">
                {r.def.type === "categorical" ? (
                  <div className="flex flex-wrap gap-1.5">
                    {r.def.choices.map((c, k) => {
                      const on = r.action === "fix" ? r.value === c : r.choices.includes(c)
                      const share = bars.get(r.def.name)?.top[k] ?? 0
                      const toggle = () => {
                        if (r.def.type !== "categorical") return
                        if (r.action === "fix") return patch(r.def.name, { value: c })
                        const next = r.def.choices.filter((x) => (x === c ? !on : r.choices.includes(x)))
                        if (next.length) patch(r.def.name, { action: next.length === r.def.choices.length ? "keep" : "narrow", choices: next })
                      }
                      return (
                        <button type="button" key={String(c)} aria-pressed={on} onClick={toggle} title={`${Math.round(share * 100)}% of the best trials`} className={cx("h-8 px-2.5 rounded-[4px] border cond text-[13px]", on ? "border-pen bg-pen/12 font-semibold" : "border-line text-faint line-through")}>
                          {String(c)}
                          <span className="ml-1.5 num text-[12px] font-normal text-muted no-underline inline-block">{Math.round(share * 100)}%</span>
                        </button>
                      )
                    })}
                  </div>
                ) : (
                  <>
                    <RangeEditor row={r} bars={bars.get(r.def.name) ?? { all: [], top: [] }} onChange={(p) => patch(r.def.name, p)} />
                    <div className="mx-2 mt-1.5 flex justify-between cond num text-[12.5px]">
                      {r.action === "fix" ? (
                        <span className="font-semibold">fixed at {fmtNum(r.value as number, 4)}</span>
                      ) : (
                        <>
                          <span className="font-semibold">
                            {fmtNum(r.action === "keep" ? r.def.low : r.low, 4)} to {fmtNum(r.action === "keep" ? r.def.high : r.high, 4)}
                          </span>
                          {r.action !== "keep" && (
                            <span className="text-muted">
                              was {fmtNum(r.def.low, 4)} to {fmtNum(r.def.high, 4)}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
              <select aria-label={`What to do with ${r.def.name}`} className="field w-full" value={r.action} onChange={(e) => setAction(r, e.target.value as Action)}>
                <option value="keep">Keep</option>
                <option value="narrow">Narrow</option>
                {r.def.type !== "categorical" && <option value="widen">Widen</option>}
                <option value="fix">Fix</option>
              </select>
            </div>
          ))}
        </div>
        <p className="px-4 py-3 text-[13px] text-muted">
          Grey bars show where all completed trials were sampled, blue bars where the best tenth landed.
        </p>
      </div>
      <div className="xl:sticky xl:top-0 xl:h-full bg-surface xl:border-l max-xl:border-t border-line flex flex-col min-w-0">
        <div className="px-4 pt-4 pb-2 flex items-center">
          <h2 className="font-semibold text-[15px] mr-auto">Search space in Python</h2>
          <CopyButton solid label="Copy" text={() => code} />
        </div>
        <pre className="flex-1 min-h-0 overflow-auto px-4 pb-4 text-[12.5px] leading-[1.55]" tabIndex={0}>
          {code}
        </pre>
        <p className="px-4 py-3 border-t border-line text-[13px] text-muted">Use a new study: Optuna refuses changed categorical choices in an existing one, and old trials outside the new ranges would still steer the sampler.</p>
      </div>
    </div>
  )
}

const sup = (n: number) => [...String(n)].map((d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(d)]).join("")
