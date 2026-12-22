import { Compass, RotateCcw, Target } from "lucide-react"
import { memo, type PointerEvent as RPointerEvent, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { useStudy } from "../app/studyContext"
import { useViewState } from "../app/viewState"
import { cx, fmtNum } from "../lib/format"
import { constantParams, objectiveValue, sign } from "../lib/stats"
import type { ParamDef, ParamValue, Study, Trial } from "../types"
import { encode, predict, suggestPoint, type Surrogate, trialSd } from "./gp"
import { CopyButton } from "./Inspector"
import { fmtValue, lanePos, orderedParams, pyDict, quality, step, valueAt } from "./model"
import { canvasColors, context, setHover, usePalette, useSize } from "./paint"
import { go } from "./route"
import { useSurrogate } from "./useSurrogate"

/**
 * What would these settings score? A Gaussian process fitted to the completed trials predicts
 * the objective for any combination. Each panel varies one parameter and holds the others.
 */

const GRID = 28
const H = 96

interface Scale {
  lo: number
  hi: number
}

const Panel = memo(function Panel({ sg, def, i, point, scale, onSet, onAxis, axis, best }: { sg: Surrogate; def: ParamDef; i: number; point: ParamValue[]; scale: Scale; onSet: (i: number, v: ParamValue) => void; onAxis: (name: string) => void; axis: "x" | "y" | null; best: Trial }) {
  const v = point[i]
  // Curves follow the point a frame later, so that dragging stays smooth.
  const lazy = useDeferredValue(point)
  const cat = def.type === "categorical"
  const curve = useMemo(() => {
    const q = sg.study.params.map((d, k) => encode(d, lazy[k]))
    const us = def.type === "categorical" ? def.choices.map((_, k) => k) : Array.from({ length: GRID }, (_, k) => k / (GRID - 1))
    return us.map((u) => {
      q[i] = u
      return { u: def.type === "categorical" ? (u + 0.5) / def.choices.length : u, ...predict(sg, q) }
    })
  }, [sg, def, i, lazy])
  const y = (m: number) => 4 + (1 - (Math.min(scale.hi, Math.max(scale.lo, m)) - scale.lo) / (scale.hi - scale.lo || 1)) * (H - 8)
  const drag = useRef(false)
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const u = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    onSet(i, def.type === "categorical" ? def.choices[Math.min(def.choices.length - 1, Math.floor(u * def.choices.length))] : valueAt(def, u))
  }
  const nudge = (d: number) => {
    if (def.type === "categorical") {
      const k = def.choices.indexOf(v as never)
      const c = def.choices[Math.min(def.choices.length - 1, Math.max(0, k + d))]
      onSet(i, c)
      return
    }
    const stp = def.type === "int" ? (def.step ?? 1) : def.step
    onSet(i, stp && !def.log ? Math.min(def.high, Math.max(def.low, (v as number) + d * stp)) : valueAt(def, (lanePos(def, v) ?? 0) + d * 0.02))
  }
  const at = lanePos(def, v)
  const bu = lanePos(def, best.params[i])
  const moved = v !== best.params[i]
  return (
    <div className="bg-surface p-3 min-w-0 border-b border-line shadow-[1px_0_0_var(--color-line)]">
      <div className="flex items-baseline gap-2 cond">
        <span className="font-semibold text-[14px] truncate" title={def.name}>
          {def.name}
        </span>
        <span className={cx("num ml-auto whitespace-nowrap", moved ? "font-semibold text-accent" : "text-muted")}>{fmtValue(def, v)}</span>
      </div>
      <div
        className="relative mt-1.5 cursor-ew-resize touch-none select-none"
        style={{ height: H }}
        role="slider"
        tabIndex={0}
        aria-label={def.name}
        aria-valuetext={fmtValue(def, v)}
        aria-valuenow={Math.round((at ?? 0) * 100)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
          e.preventDefault()
          e.stopPropagation()
          nudge(e.key === "ArrowLeft" ? -1 : 1)
        }}
        onPointerDown={(e) => {
          drag.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          move(e)
        }}
        onPointerMove={(e) => drag.current && move(e)}
        onPointerUp={() => (drag.current = false)}
        onPointerCancel={() => (drag.current = false)}
      >
        <svg viewBox={`0 0 100 ${H}`} preserveAspectRatio="none" className="absolute inset-0 size-full bg-surface-2" aria-hidden="true">
          {cat ? (
            curve.map((p) => {
              const half = 50 / curve.length
              return (
                <g key={p.u}>
                  <rect x={p.u * 100 - half * 0.72} width={half * 1.44} y={y(p.mean + p.sd)} height={Math.max(2, y(p.mean - p.sd) - y(p.mean + p.sd))} fill="var(--color-accent)" opacity="0.2" />
                  <line x1={p.u * 100 - half * 0.72} x2={p.u * 100 + half * 0.72} y1={y(p.mean)} y2={y(p.mean)} stroke="var(--color-accent)" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
                </g>
              )
            })
          ) : (
            <>
              <polygon points={[...curve.map((p) => `${p.u * 100},${y(p.mean + p.sd)}`), ...[...curve].reverse().map((p) => `${p.u * 100},${y(p.mean - p.sd)}`)].join(" ")} fill="var(--color-accent)" opacity="0.2" />
              <polyline points={curve.map((p) => `${p.u * 100},${y(p.mean)}`).join(" ")} fill="none" stroke="var(--color-accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            </>
          )}
        </svg>
        {bu !== null && moved && <span className="absolute bottom-0 h-2.5 w-0.5 bg-pen" style={{ left: `calc(${bu * 100}% - 1px)` }} title="Best trial" />}
        {at !== null && (
          <span className="absolute inset-y-0 w-0.5 bg-fg" style={{ left: `calc(${at * 100}% - 1px)` }}>
            <span className="absolute -left-[5px] -bottom-1 size-3 rounded-full bg-fg border-2 border-surface" />
          </span>
        )}
      </div>
      <div className="mt-1.5 flex items-center cond num text-[12px] text-muted gap-1">
        {cat ? (
          <div className="grid w-full" style={{ gridTemplateColumns: `repeat(${def.choices.length}, minmax(0, 1fr))` }}>
            {def.choices.map((c) => (
              <button type="button" key={String(c)} title={String(c)} onClick={() => onSet(i, c)} className={cx("truncate px-0.5 text-center hover:text-fg", c === v && "text-fg font-semibold")}>
                {String(c)}
              </button>
            ))}
          </div>
        ) : (
          <>
            <span>{fmtNum(def.low, 3)}</span>
            <span className="ml-auto">
              {def.log && "log "}
              {fmtNum(def.high, 3)}
            </span>
          </>
        )}
      </div>
      <button type="button" onClick={() => onAxis(def.name)} className={cx("mt-1 cond text-[12.5px] font-semibold hover:underline", axis ? "text-pen" : "text-accent")}>
        {axis ? `${axis === "x" ? "Across" : "Up"} the map` : "Put on the map"}
      </button>
    </div>
  )
})

function SurfaceMap({ sg, point, ax, ay, onPick }: { sg: Surrogate; point: ParamValue[]; ax: number; ay: number; onPick: (vx: ParamValue, vy: ParamValue) => void }) {
  const { study, obj } = sg
  const { mode, ramp } = usePalette()
  const [ref, { w }] = useSize<HTMLDivElement>()
  const h = Math.round(w * 0.82)
  const cv = useRef<HTMLCanvasElement>(null)
  const lazy = useDeferredValue(point)
  const dx = study.params[ax]
  const dy = study.params[ay]
  const s = sign(study.directions[obj])
  const { ranked, top } = quality(study, obj)

  const field = useMemo(() => {
    const nx = dx.type === "categorical" ? dx.choices.length : 34
    const ny = dy.type === "categorical" ? dy.choices.length : 30
    const q = study.params.map((d, k) => encode(d, lazy[k]))
    const z = new Float64Array(nx * ny)
    for (let b = 0; b < ny; b++)
      for (let a = 0; a < nx; a++) {
        q[ax] = dx.type === "categorical" ? a : (a + 0.5) / nx
        q[ay] = dy.type === "categorical" ? b : (b + 0.5) / ny
        z[b * nx + a] = predict(sg, q, false).mean
      }
    return { nx, ny, z }
  }, [sg, study, lazy, ax, ay, dx, dy])

  // Seven levels between the worst and best prediction on screen; 0 = worst.
  const levels = useMemo(() => {
    const lo = Math.min(...field.z)
    const hi = Math.max(...field.z)
    return { lo, hi, of: (v: number) => (hi > lo ? (s > 0 ? (hi - v) / (hi - lo) : (v - lo) / (hi - lo)) : 0.5) }
  }, [field, s])

  useEffect(() => {
    const ctx = context(cv.current, w, h)
    if (!ctx) return
    const c = canvasColors(mode)
    const { nx, ny, z } = field
    const smooth = dx.type !== "categorical" && dy.type !== "categorical"
    const px = smooth ? 3 : 0
    const colors = [c.surface2, ...c.ramp.slice(0, 6)]
    const color = (g: number) => colors[Math.min(6, Math.max(0, Math.floor(g * 7)))]
    if (smooth) {
      // Bilinear interpolation, then banding: reads as contours.
      const at = (a: number, b: number) => z[Math.min(ny - 1, Math.max(0, b)) * nx + Math.min(nx - 1, Math.max(0, a))]
      for (let y = 0; y < h; y += px)
        for (let x = 0; x < w; x += px) {
          const fx = ((x + px / 2) / w) * nx - 0.5
          const fy = (1 - (y + px / 2) / h) * ny - 0.5
          const a = Math.floor(fx)
          const b = Math.floor(fy)
          const tx = fx - a
          const ty = fy - b
          const v = (at(a, b) * (1 - tx) + at(a + 1, b) * tx) * (1 - ty) + (at(a, b + 1) * (1 - tx) + at(a + 1, b + 1) * tx) * ty
          ctx.fillStyle = color(levels.of(v))
          ctx.fillRect(x, y, px, px)
        }
    } else {
      for (let b = 0; b < ny; b++)
        for (let a = 0; a < nx; a++) {
          ctx.fillStyle = color(levels.of(z[b * nx + a]))
          const gx = dx.type === "categorical" ? 1 : 0
          const gy = dy.type === "categorical" ? 1 : 0
          ctx.fillRect((a / nx) * w + gx, h - ((b + 1) / ny) * h + gy, w / nx - 2 * gx + (gx ? 0 : 0.6), h / ny - 2 * gy + (gy ? 0 : 0.6))
        }
    }
  }, [field, levels, w, h, mode, dx, dy])

  const pos = (t: Trial) => {
    const a = lanePos(dx, t.params[ax])
    const b = lanePos(dy, t.params[ay])
    return a === null || b === null ? null : { x: a * w, y: h - b * h }
  }
  const dots = useMemo(() => ranked.slice(0, Math.min(ranked.length, 60)), [ranked])
  const here = { a: lanePos(dx, point[ax]), b: lanePos(dy, point[ay]) }
  const from = (d: ParamDef, u: number): ParamValue => (d.type === "categorical" ? d.choices[Math.min(d.choices.length - 1, Math.max(0, Math.floor(u * d.choices.length)))] : valueAt(d, u))
  const pick = (e: RPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    onPick(from(dx, (e.clientX - r.left) / r.width), from(dy, 1 - (e.clientY - r.top) / r.height))
  }
  const drag = useRef(false)
  const end = (d: ParamDef, hi: boolean) => (d.type === "categorical" ? String(hi ? d.choices[d.choices.length - 1] : d.choices[0]) : fmtNum(hi ? d.high : d.low, 3))

  return (
    <div>
      <div className="flex items-baseline cond text-[13px] mb-1">
        <span className="font-semibold">{dy.name}</span>
        <span className="num text-muted ml-2">
          {end(dy, false)} to {end(dy, true)}, upward
        </span>
      </div>
      <div
        ref={ref}
        className="relative cursor-crosshair touch-none overflow-hidden"
        style={{ height: h }}
        role="img"
        aria-label={`Predicted ${study.objectiveNames[obj]} over ${dx.name} and ${dy.name}`}
        onPointerDown={(e) => {
          drag.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          pick(e)
        }}
        onPointerMove={(e) => drag.current && pick(e)}
        onPointerUp={() => (drag.current = false)}
        onPointerCancel={() => (drag.current = false)}
      >
        <canvas ref={cv} className="absolute inset-0 size-full" />
        {dots.map((t) => {
          const p = pos(t)
          return p ? (
            <span
              key={t.number}
              title={`Trial ${t.number}: ${fmtNum(objectiveValue(t, obj), 5)}`}
              className="absolute size-[7px] rounded-full border border-surface bg-fg"
              style={{ left: p.x - 3.5, top: p.y - 3.5, opacity: step(top.get(t.number) ?? 1) >= 4 ? 1 : 0.5 }}
            />
          ) : null
        })}
        {here.a !== null && here.b !== null && <span className="absolute size-4 rounded-full border-[3px] border-pen bg-surface pointer-events-none" style={{ left: here.a * w - 8, top: h - here.b * h - 8 }} />}
      </div>
      <div className="flex items-baseline cond text-[13px] mt-1">
        <span className="font-semibold">{dx.name}</span>
        <span className="num text-muted ml-2">
          {end(dx, false)} to {end(dx, true)}, rightward
        </span>
      </div>
      <div className="mt-2 flex items-center gap-2 cond num text-[12.5px] text-muted">
        {fmtNum(s > 0 ? levels.hi : levels.lo, 4)}
        <span className="flex h-2.5 flex-1 max-w-44">
          {[null, ...ramp].map((c) => (
            <span key={c ?? "base"} className={cx("flex-1", !c && "bg-surface-2 border border-line")} style={c ? { background: c } : undefined} />
          ))}
        </span>
        {fmtNum(s > 0 ? levels.lo : levels.hi, 4)} predicted
      </div>
      <p className="cond text-[12.5px] text-muted mt-1">Dots are the {dots.length} best trials. The ring is your point: drag it.</p>
    </div>
  )
}

export function WhatIf({ trial }: { trial: number | null }) {
  const { study: live, objective } = useStudy()
  const sur = useSurrogate(live, objective)
  if (sur.status === "few") return <Message title="Not enough results to model yet" body="Predictions need at least 12 completed trials." />
  if (sur.status === "error") return <Message title="The model could not be fitted" body={sur.message} />
  if (sur.status === "fitting") return <Message title="Learning from the completed trials" body="This takes about a second and happens in your browser." />
  return <Bench key={`${live.id}|${objective}`} sg={sur.sg} live={live} trial={trial} />
}

function Message({ title, body }: { title: string; body: string }) {
  return (
    <div className="h-full grid place-content-center text-center p-8">
      <h2 className="verdict text-[20px]">{title}</h2>
      <p className="text-muted mt-1">{body}</p>
    </div>
  )
}

function Bench({ sg, live, trial }: { sg: Surrogate; live: Study; trial: number | null }) {
  const { study, obj } = sg
  const best = quality(study, obj).ranked[0]
  const k = `s${study.id}.whatif.${obj}`
  const [stored, setPoint] = useViewState<ParamValue[]>(`${k}.point`, best.params)
  const point = stored.length === study.params.length ? stored : best.params
  const constant = useMemo(() => constantParams(study), [study])
  // Settings that move the prediction most, starting from the best trial, come first.
  const params = useMemo(() => {
    const base = study.params.map((d, i) => encode(d, best.params[i]))
    const effect = (def: ParamDef, i: number) => {
      const us = def.type === "categorical" ? def.choices.map((_, u) => u) : Array.from({ length: 12 }, (_, u) => u / 11)
      const ys = us.map((u) => predict(sg, base.with(i, u), false).mean)
      return Math.max(...ys) - Math.min(...ys)
    }
    return orderedParams(study, obj)
      .filter((p) => !constant.has(p.def.name))
      .map((p) => ({ ...p, effect: effect(p.def, p.i) }))
      .sort((a, b) => b.effect - a.effect)
  }, [sg, study, obj, constant, best])
  const [axes, setAxes] = useViewState<[string, string]>(`${k}.axes`, () => {
    const pick = [...params.filter((p) => p.def.type !== "categorical"), ...params.filter((p) => p.def.type === "categorical")].map((p) => p.def.name)
    return [pick[0] ?? "", pick[1] ?? pick[0] ?? ""]
  })
  const [note, setNote] = useState<string | null>(null)
  const idx = (n: string) => Math.max(0, study.params.findIndex((p) => p.name === n))

  // Opening a trial moves the point to its settings.
  useEffect(() => {
    if (trial === null) return
    const t = live.trials.find((x) => x.number === trial)
    if (!t) return
    setPoint(t.params.map((v, i) => v ?? best.params[i]))
    setNote(`Settings of trial ${trial.toLocaleString()}`)
    // biome-ignore lint/correctness/useExhaustiveDependencies: only when the opened trial changes
  }, [trial])

  const here = useMemo(() => predict(sg, study.params.map((d, i) => encode(d, point[i]))), [sg, study, point])
  const sd = trialSd(sg, here.sd)
  const s = sign(study.directions[obj])
  const bestV = objectiveValue(best, obj) as number
  const scale = useMemo<Scale>(() => {
    const pad = Math.abs(sg.clip - bestV) * 0.12 || 1
    return { lo: Math.min(sg.clip, bestV) - pad, hi: Math.max(sg.clip, bestV) + pad }
  }, [sg, bestV])
  const set = (i: number, v: ParamValue) => {
    setNote(null)
    setPoint((p) => (p.length === study.params.length ? p : best.params).map((x, j) => (j === i ? v : x)))
  }
  const propose = (mode: "best" | "explore") => {
    setPoint(suggestPoint(sg, mode, best.params, (i, u) => valueAt(study.params[i] as Extract<ParamDef, { low: number }>, u)))
    setNote(mode === "best" ? "Best predicted settings" : "Most likely to teach the model something new and beat the best")
  }
  const fit = Math.max(0, sg.fit.r2)
  const name = study.objectiveNames[obj]
  const gain = s * (bestV - here.mean)

  return (
    <div className="h-full overflow-y-auto">
      <div className="grid xl:grid-cols-[minmax(0,1fr)_400px] lg:grid-cols-[minmax(0,1fr)_340px] items-start">
        <div className="order-2 lg:order-1 min-w-0">
          <div className="px-4 pt-4 pb-3">
            <h2 className="verdict text-[20px]">Drag any setting to see what it would do</h2>
            <p className="text-muted mt-0.5 max-w-[70ch]">
              Each panel shows the predicted {name} as that one setting changes and the others stay put. {s > 0 ? "Lower" : "Higher"} is better. The shaded band is how unsure the model is.
            </p>
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] border-t border-line overflow-hidden">
            {params.map(({ def, i }) => (
              <Panel
                key={def.name}
                sg={sg}
                def={def}
                i={i}
                point={point}
                scale={scale}
                best={best}
                onSet={set}
                axis={axes[0] === def.name ? "x" : axes[1] === def.name ? "y" : null}
                onAxis={(n) => setAxes(axes[0] === n || axes[1] === n ? [axes[1], axes[0]] : [n, axes[0]])}
              />
            ))}
          </div>
          <p className="px-4 py-3 text-[13px] text-muted">
            The settings that move the prediction most come first. All panels share one vertical scale, {fmtNum(scale.lo, 4)} to {fmtNum(scale.hi, 4)}. The worst tenth of results is capped at {fmtNum(sg.clip, 4)}, so bad regions are understated.
          </p>
        </div>

        <aside className="order-1 lg:order-2 lg:sticky lg:top-0 bg-surface lg:border-l border-line p-4 space-y-4 lg:min-h-full max-lg:border-b">
          <div>
            <div className="text-muted">Predicted {name}</div>
            <div className="num font-semibold text-[38px] leading-none mt-1">{fmtNum(here.mean, 5)}</div>
            <div className="text-[13.5px] text-muted mt-1.5">
              Two in three trials would land between <span className="num">{fmtNum(here.mean - sd, 4)}</span> and <span className="num">{fmtNum(here.mean + sd, 4)}</span>.{" "}
              {gain > 0 ? (
                <span className="text-fg font-semibold">
                  {fmtNum(Math.abs(gain), 2)} better than the best trial.
                </span>
              ) : (
                <>
                  The best trial scored <span className="num">{fmtNum(bestV, 5)}</span>.
                </>
              )}
            </div>
            {note && <div className="text-[13px] font-semibold text-accent mt-1">{note}</div>}
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={() => propose("best")}>
              <Target className="size-3.5" /> Suggest a safe bet
            </button>
            <button type="button" className="btn" onClick={() => propose("explore")}>
              <Compass className="size-3.5" /> Suggest a gamble
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setPoint(best.params)
                setNote(`Settings of trial ${best.number.toLocaleString()}, the best`)
                go({ trial: null }, true)
                setHover(null)
              }}
            >
              <RotateCcw className="size-3.5" /> Reset
            </button>
            <CopyButton solid label="Copy enqueue_trial" text={() => `study.enqueue_trial(${pyDict(study, point)})\n`} />
          </div>
          {params.length > 1 && (
            <SurfaceMap
              sg={sg}
              point={point}
              ax={idx(axes[0])}
              ay={idx(axes[1])}
              onPick={(vx, vy) => {
                setNote(null)
                setPoint((p) => (p.length === study.params.length ? p : best.params).map((x, j) => (j === idx(axes[0]) ? vx : j === idx(axes[1]) ? vy : x)))
              }}
            />
          )}
          <div className="border-t border-line pt-3">
            <div className="flex items-baseline">
              <span className="font-semibold">How far to trust it</span>
              <span className="num ml-auto font-semibold">{Math.round(fit * 100)}%</span>
            </div>
            <div className="h-1.5 bg-surface-3 mt-1">
              <div className="h-full bg-accent" style={{ width: `${fit * 100}%` }} />
            </div>
            <p className="text-[13px] text-muted mt-1.5">
              {fit < 0.3 ? "Weak fit: treat these predictions as hints. " : fit < 0.7 ? "Fair fit: good for direction, not for exact numbers. " : "Good fit. "}
              That is the share of variation it explains in trials held out of the fit. It learned from {sg.data.n} of {quality(study, obj).ranked.length.toLocaleString()} completed trials.
            </p>
          </div>
        </aside>
      </div>
    </div>
  )
}

