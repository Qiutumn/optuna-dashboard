import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react"
import { type ThemeMode, useThemeMode } from "../app/theme"
import type { TrialState } from "../types"

/** One blue, pale to strong, for result quality (validated as an ordinal ramp on each surface). */
export const RAMPS: Record<ThemeMode, string[]> = {
  light: ["#94abe0", "#6f8fd8", "#4b70cb", "#2c53b5", "#173a92", "#0b2266"],
  dark: ["#3f5599", "#5670b8", "#7290d8", "#93adef", "#b9ccfb", "#e4ecff"],
}
/** Fixed order; more than eight choices fold into grey. */
export const CATS: Record<ThemeMode, string[]> = {
  light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
}
const BASE = {
  light: { bg: "#ffffff", grid: "#edf0f6", axis: "#c6cde0", text: "#6d7895", strong: "#0b1631", none: "#c3cadb", hot: "#d8004f", trend: "#0b1631" },
  dark: { bg: "#0e1838", grid: "#1a274f", axis: "#34457c", text: "#8a98c2", strong: "#f0f3fc", none: "#3a4775", hot: "#ff5c93", trend: "#f0f3fc" },
}
export const STATES: Record<ThemeMode, Record<TrialState, string>> = {
  light: { Complete: "#2c53b5", Pruned: "#b9c1d4", Fail: "#c62828", Running: "#0077b6", Waiting: "#8b95ae" },
  dark: { Complete: "#93adef", Pruned: "#4a5a8e", Fail: "#ff7f7f", Running: "#5cc8ff", Waiting: "#8a98c2" },
}
/** Trials being compared: one colour each, the same in the chart, the tiles, the table and the panel. */
export type Pins = Map<number, string>
// Checked as a set, with the accent, for colour-blind and normal vision; blue is last because the dots are blue.
const PINS: Record<ThemeMode, string[]> = {
  light: ["#d18125", "#1399b5", "#8a0c8b", "#9568f3", "#0647c1"],
  dark: ["#b14e24", "#2fa8c5", "#aa36a9", "#a19e1a", "#2766e2"],
}
export const pinColour = (paint: Paint, slot: number) => PINS[paint.mode][slot % 5]

const paintFor = (mode: ThemeMode) => ({ mode, ramp: RAMPS[mode], cats: CATS[mode], states: STATES[mode], ...BASE[mode] })
export type Paint = ReturnType<typeof paintFor>
const PAINTS: Record<ThemeMode, Paint> = { light: paintFor("light"), dark: paintFor("dark") }
export const usePaint = (): Paint => PAINTS[useThemeMode()]
export const FONT = '"Red Hat Text Variable", system-ui, sans-serif'

export function useSize<T extends HTMLElement>(): [RefObject<T | null>, { w: number; h: number }] {
  const ref = useRef<T>(null)
  const [size, set] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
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

export function context(cv: HTMLCanvasElement | null, w: number, h: number): CanvasRenderingContext2D | null {
  if (!cv || w <= 0 || h <= 0) return null
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const W = Math.round(w * dpr)
  const H = Math.round(h * dpr)
  if (cv.width !== W || cv.height !== H) {
    cv.width = W
    cv.height = H
  }
  const ctx = cv.getContext("2d")
  if (!ctx) return null
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  return ctx
}

/** True once the page's fonts are ready, so canvas text is not stuck in a fallback face. */
export function useFonts() {
  const [ok, set] = useState(false)
  useEffect(() => {
    Promise.all([document.fonts.load(`500 12px ${FONT}`), document.fonts.load(`700 12px ${FONT}`)]).then(
      () => set(true),
      () => set(true),
    )
  }, [])
  return ok
}

export const hash = (n: number) => {
  const x = Math.sin(n * 12.9898 + 4.1) * 43758.5453
  return x - Math.floor(x)
}
export const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

/** Hovered trial, shared by the chart, lists and small charts without re-rendering the page. */
let hovered: number | null = null
const subs = new Set<() => void>()
export function setHover(n: number | null) {
  if (n === hovered) return
  hovered = n
  for (const s of subs) s()
}
export function useHover(): number | null {
  const [v, set] = useState(hovered)
  useEffect(() => {
    const f = () => set(hovered)
    subs.add(f)
    return () => {
      subs.delete(f)
    }
  }, [])
  return v
}
