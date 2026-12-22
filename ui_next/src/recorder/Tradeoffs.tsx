import { type PointerEvent as RPointerEvent, useEffect, useMemo, useRef } from "react"
import { useStudy } from "../app/studyContext"
import { useViewState } from "../app/viewState"
import { QueryBar } from "../components/QueryBar"
import { cx, fmtNum } from "../lib/format"
import { paretoFront, sign } from "../lib/stats"
import type { Trial } from "../types"
import { canvasColors, context, setHover, ticks, useHover, usePalette, useSize } from "./paint"
import { go } from "./route"

/** Multi-objective studies: say what matters, and the front is ranked by how close it comes to ideal. */
export function Tradeoffs({ selected, pins, togglePin }: { selected: number | null; pins: number[]; togglePin: (n: number) => void }) {
  const { study, matching, isFiltered } = useStudy()
  const names = study.objectiveNames
  const n = names.length
  const k = `s${study.id}.tradeoffs`
  const [weights, setWeights] = useViewState<number[]>(`${k}.weights`, names.map(() => 50))
  const [[ax, ay], setAxes] = useViewState<[number, number]>(`${k}.axes`, [0, 1])
  const { mode, ramp } = usePalette()
  const hover = useHover()
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const cv = useRef<HTMLCanvasElement>(null)

  const done = useMemo(() => matching.filter((t) => t.state === "Complete" && t.values?.every((v) => v !== null)), [matching])
  const front = useMemo(() => paretoFront(done, study.directions), [done, study.directions])
  const ideal = useMemo(
    () =>
      names.map((_, i) => {
        const vs = front.map((t) => (t.values as number[])[i])
        const s = sign(study.directions[i])
        return { best: s * Math.min(...vs.map((v) => s * v)), worst: s * Math.max(...vs.map((v) => s * v)) }
      }),
    [front, names, study.directions],
  )
  /** 0 = best on the front, 1 = worst on the front */
  const loss = (t: Trial, i: number) => ((t.values as number[])[i] - ideal[i].best) / (ideal[i].worst - ideal[i].best || 1)
  const sum = weights.reduce((a, b) => a + b, 0) || 1
  const ranked = useMemo(
    () => front.map((t) => ({ t, d: Math.sqrt(names.reduce((a, _, i) => a + (weights[i] / sum) * loss(t, i) ** 2, 0)) })).sort((a, b) => a.d - b.d),
    // biome-ignore lint/correctness/useExhaustiveDependencies: loss derives from ideal
    [front, ideal, weights, names, sum],
  )
  const order = useMemo(() => new Map(ranked.map((r, i) => [r.t.number, i / Math.max(1, ranked.length - 1)])), [ranked])

  const dom = useMemo(() => {
    const ext = (i: number) => {
      const vs = done.map((t) => (t.values as number[])[i])
      const lo = Math.min(...vs)
      const hi = Math.max(...vs)
      const p = (hi - lo) * 0.05 || 1
      return [lo - p, hi + p] as const
    }
    return done.length ? { x: ext(ax), y: ext(ay) } : null
  }, [done, ax, ay])
  const L = 56
  const B = 34
  const X = (v: number) => (dom ? L + ((v - dom.x[0]) / (dom.x[1] - dom.x[0])) * (w - L - 14) : 0)
  const Y = (v: number) => (dom ? h - B - ((v - dom.y[0]) / (dom.y[1] - dom.y[0])) * (h - B - 14) : 0)

  useEffect(() => {
    const ctx = context(cv.current, w, h)
    if (!ctx || !dom) return
    const c = canvasColors(mode)
    ctx.font = '12px "Archivo Variable", sans-serif'
    ctx.lineWidth = 1
    ctx.strokeStyle = c.line
    ctx.fillStyle = c.muted
    ctx.textAlign = "center"
    for (const v of ticks(dom.x[0], dom.x[1], w / 110)) {
      const x = Math.round(X(v)) + 0.5
      ctx.beginPath()
      ctx.moveTo(x, 8)
      ctx.lineTo(x, h - B)
      ctx.stroke()
      ctx.fillText(fmtNum(v, 4), x, h - B + 18)
    }
    ctx.textAlign = "right"
    for (const v of ticks(dom.y[0], dom.y[1], h / 70)) {
      const y = Math.round(Y(v)) + 0.5
      ctx.beginPath()
      ctx.moveTo(L, y)
      ctx.lineTo(w - 14, y)
      ctx.stroke()
      ctx.fillText(fmtNum(v, 4), L - 8, y + 4)
    }
    const onFront = new Set(front.map((t) => t.number))
    ctx.fillStyle = c.lineStrong
    for (const t of done) {
      if (onFront.has(t.number)) continue
      const v = t.values as number[]
      ctx.beginPath()
      ctx.arc(X(v[ax]), Y(v[ay]), 2, 0, 7)
      ctx.fill()
    }
    for (const { t } of [...ranked].reverse()) {
      const v = t.values as number[]
      const o = order.get(t.number) ?? 1
      ctx.fillStyle = c.ramp[5 - Math.min(5, Math.floor(o * 6))]
      ctx.strokeStyle = c.surface
      ctx.lineWidth = 1.5
      ctx.beginPath()
      ctx.arc(X(v[ax]), Y(v[ay]), 5.5, 0, 7)
      ctx.fill()
      ctx.stroke()
    }
  })

  const nearest = (e: RPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const mx = e.clientX - r.left
    const my = e.clientY - r.top
    let best: Trial | null = null
    let bd = 20 ** 2
    for (const t of done) {
      const v = t.values as number[]
      const d = (X(v[ax]) - mx) ** 2 + (Y(v[ay]) - my) ** 2 + (order.has(t.number) ? 0 : 20)
      if (d < bd) {
        bd = d
        best = t
      }
    }
    return best
  }
  const mark = (num: number | null, cls: string, label?: string) => {
    const t = num === null ? undefined : done.find((x) => x.number === num)
    if (!t) return null
    const v = t.values as number[]
    const x = X(v[ax])
    return (
      <span key={`${cls}${num}`} className="absolute pointer-events-none" style={{ left: x, top: Y(v[ay]) }}>
        <span className={cx("absolute -left-2.5 -top-2.5 size-5 rounded-full border-[3px]", cls)} />
        {label && <span className={cx("absolute -top-7 cond text-[13px] font-semibold whitespace-nowrap bg-surface/90 px-1", x > w - 140 ? "right-0" : "left-2")}>{label}</span>}
      </span>
    )
  }
  const pick = ranked[0]?.t
  const axisSelect = (v: number, on: (i: number) => void, label: string) => (
    <label className="flex items-center gap-1.5 text-muted">
      {label}
      <select className="field" value={v} onChange={(e) => on(Number(e.target.value))}>
        {names.map((nm, i) => (
          <option key={nm} value={i}>
            {nm}
          </option>
        ))}
      </select>
    </label>
  )
  const ht = hover === null ? undefined : done.find((t) => t.number === hover)

  return (
    <div className="h-full overflow-y-auto">
      <div className="px-4 py-2 border-b border-line">
        <QueryBar />
      </div>
      {!pick ? (
        <p className="p-8 text-center text-muted">{isFiltered ? "No completed trials match this filter." : "No completed trials yet."}</p>
      ) : (
        <>
          <div className="grid lg:grid-cols-[260px_minmax(0,1fr)] bg-surface border-b border-line">
            <div className="p-4 lg:border-r max-lg:border-b border-line">
              <h2 className="verdict text-[19px] leading-tight">What matters most?</h2>
              <p className="text-muted text-[13.5px] mt-1">Weigh the objectives and the front is re-ranked by how close each trial comes to the ideal.</p>
              <div className="mt-4 space-y-4">
                {names.map((nm, i) => (
                  <label key={nm} className="block">
                    <span className="flex items-baseline cond">
                      <span className="font-semibold">{nm}</span>
                      <span className="num ml-auto">{Math.round((weights[i] / sum) * 100)}%</span>
                    </span>
                    <input type="range" min={0} max={100} value={weights[i]} onChange={(e) => setWeights(weights.map((x, j) => (j === i ? Number(e.target.value) : x)))} className="w-full accent-(--color-accent)" />
                    <span className="cond num text-[12.5px] text-muted flex justify-between">
                      <span>
                        pick: <b className="text-fg">{fmtNum((pick.values as number[])[i], 4)}</b>
                      </span>
                      <span>best {fmtNum(ideal[i].best, 4)}</span>
                    </span>
                  </label>
                ))}
              </div>
              <button type="button" className="btn solid mt-4 w-full justify-center" onClick={() => go({ trial: pick.number })}>
                Open trial {pick.number.toLocaleString()}
              </button>
            </div>
            <div className="min-w-0 flex flex-col">
              <div className="flex flex-wrap items-center gap-3 px-4 pt-3">
                {axisSelect(ay, (i) => setAxes(i === ax ? [ay, ax] : [ax, i]), "Up")}
                {axisSelect(ax, (i) => setAxes(i === ay ? [ay, ax] : [i, ay]), "Across")}
                <span className="cond text-[13px] text-muted flex items-center gap-1.5 ml-auto">
                  <span className="size-2 rounded-full bg-line-strong" /> dominated
                  <span className="inline-flex gap-[2px] ml-2">
                    {ramp.map((c) => (
                      <span key={c} className="size-2.5 rounded-full" style={{ background: c }} />
                    ))}
                  </span>
                  front, {mode === "dark" ? "brighter" : "darker"} is closer to ideal
                </span>
              </div>
              <div
                ref={ref}
                className="relative flex-1 min-h-[400px] cursor-crosshair"
                onPointerMove={(e) => setHover(nearest(e)?.number ?? null)}
                onPointerLeave={() => setHover(null)}
                onClick={(e) => {
                  const t = nearest(e as unknown as RPointerEvent<HTMLDivElement>)
                  go({ trial: t ? t.number : null })
                }}
              >
                <canvas ref={cv} className="absolute inset-0 size-full" />
                {pins.map((p) => mark(p, "border-pen/60"))}
                {selected !== null && selected !== pick.number && mark(selected, "border-fg", `Trial ${selected.toLocaleString()}`)}
                {mark(pick.number, "border-pen", ht ? undefined : `Trial ${pick.number.toLocaleString()}, best match`)}
                {ht && mark(ht.number, "border-fg", `Trial ${ht.number.toLocaleString()}: ${(ht.values as number[]).map((v) => fmtNum(v, 4)).join(", ")}`)}
              </div>
            </div>
          </div>
          <div className="px-4 pt-4 pb-6">
            <h2 className="font-semibold text-[15px] mb-1">
              {front.length === 1 ? "The only trial on the front" : `The ${front.length} trials on the front, best match first`}
            </h2>
            <div className="overflow-x-auto">
              <table className="cond w-full max-w-[1100px]">
                <thead>
                  <tr className="text-muted text-left">
                    <th className="font-normal py-1 pr-4">Trial</th>
                    {names.map((nm) => (
                      <th key={nm} className="font-normal py-1 pr-4">
                        {nm}
                      </th>
                    ))}
                    <th className="font-normal py-1">Compare</th>
                  </tr>
                </thead>
                <tbody>
                  {ranked.slice(0, 40).map(({ t }) => (
                    <tr key={t.number} className={cx("border-t border-line cursor-pointer hover:bg-surface-3", t.number === selected && "bg-accent-soft")} onClick={() => go({ trial: t.number })} onMouseEnter={() => setHover(t.number)} onMouseLeave={() => setHover(null)}>
                      <td className="py-1.5 pr-4 num">
                        <button type="button" className="font-semibold text-accent">
                          {t.number.toLocaleString()}
                        </button>
                      </td>
                      {Array.from({ length: n }, (_, i) => (
                        <td key={names[i]} className="py-1.5 pr-4 num">
                          <span className="flex items-center gap-2">
                            <span className="w-14">{fmtNum((t.values as number[])[i], 4)}</span>
                            <span className="h-2 flex-1 max-w-40 bg-surface-3">
                              <span className="block h-full bg-accent" style={{ width: `${Math.round((1 - loss(t, i)) * 100)}%` }} />
                            </span>
                          </span>
                        </td>
                      ))}
                      <td className="py-1.5">
                        <button
                          type="button"
                          className="btn quiet !h-7"
                          onClick={(e) => {
                            e.stopPropagation()
                            togglePin(t.number)
                          }}
                        >
                          {pins.includes(t.number) ? "Unpin" : "Pin"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[13px] text-muted mt-2">
              A full bar is the best value on the front, an empty one the worst.{ranked.length > 40 && ` Showing the closest 40 of ${ranked.length}.`}
            </p>
          </div>
        </>
      )}
    </div>
  )
}
