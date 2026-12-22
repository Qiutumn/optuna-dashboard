import { type RefObject, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { themeColors, useThemeMode } from "../app/theme"

/** Six-step ramp for how good a trial is, index 5 = best. Checked for contrast on both surfaces. */
const RAMP = {
  light: ["#8fb6c5", "#699fbb", "#4384a9", "#236897", "#124c7d", "#0a2f5e"],
  dark: ["#3b5a63", "#437684", "#5195a6", "#73b6c3", "#a5d6db", "#e2f9f5"],
}

export function usePalette() {
  const mode = useThemeMode()
  return { mode, ramp: RAMP[mode] }
}

/** Resolved colours for canvas drawing; call inside the drawing effect. */
export function canvasColors(mode: "light" | "dark") {
  const pen = getComputedStyle(document.documentElement).getPropertyValue("--color-pen").trim()
  return { ...themeColors(), pen, ramp: RAMP[mode] }
}

export function useSize<T extends HTMLElement>(): [RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T>(null)
  const [size, set] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => set((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, size]
}

/** Sizes a canvas for the screen's pixel ratio and returns a cleared context in CSS pixels. */
export function context(cv: HTMLCanvasElement | null, w: number, h: number): CanvasRenderingContext2D | null {
  if (!cv || w <= 0 || h <= 0) return null
  const r = window.devicePixelRatio || 1
  const pw = Math.round(w * r)
  const ph = Math.round(h * r)
  if (cv.width !== pw) cv.width = pw
  if (cv.height !== ph) cv.height = ph
  const ctx = cv.getContext("2d")
  if (!ctx) return null
  ctx.setTransform(r, 0, 0, r, 0, 0)
  ctx.clearRect(0, 0, w, h)
  return ctx
}

export function ticks(lo: number, hi: number, n: number): number[] {
  if (!(hi > lo)) return [lo]
  const raw = (hi - lo) / Math.max(1, n)
  const mag = 10 ** Math.floor(Math.log10(raw))
  const st = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? raw
  const out: number[] = []
  for (let v = Math.ceil(lo / st - 1e-9) * st; v <= hi + st * 1e-6; v += st) out.push(Number(v.toPrecision(10)))
  return out
}

/** Hovered trial, outside React state so that moving the pointer redraws no canvas. */
let hovered: number | null = null
const subs = new Set<() => void>()
export function setHover(n: number | null) {
  if (n === hovered) return
  hovered = n
  for (const s of subs) s()
}
export const useHover = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb)
      return () => subs.delete(cb)
    },
    () => hovered,
  )
