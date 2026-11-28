import { useSyncExternalStore } from "react"

export type ThemeMode = "dark" | "light"

const listeners = new Set<() => void>()
const current = (): ThemeMode => (document.documentElement.classList.contains("dark") ? "dark" : "light")

export function setTheme(mode: ThemeMode) {
  document.documentElement.classList.toggle("dark", mode === "dark")
  try {
    localStorage.setItem("theme", mode)
  } catch {
    /* storage unavailable: theme just won't persist */
  }
  for (const l of listeners) l()
}

export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    current,
  )
}

/** Resolved token colors for canvas charts, which can't read CSS variables. */
export function themeColors() {
  const cs = getComputedStyle(document.documentElement)
  const v = (n: string) => cs.getPropertyValue(`--color-${n}`).trim()
  return {
    bg: v("bg"),
    surface: v("surface"),
    surface2: v("surface-2"),
    line: v("line"),
    lineStrong: v("line-strong"),
    fg: v("fg"),
    muted: v("muted"),
    faint: v("faint"),
    accent: v("accent"),
    ok: v("ok"),
    warn: v("warn"),
    bad: v("bad"),
    run: v("run"),
  }
}
export type ThemeColors = ReturnType<typeof themeColors>

/** Categorical series palette, tuned to read on both backgrounds. */
export const SERIES = ["#7c83ff", "#2dd4bf", "#f59e0b", "#f472b6", "#60a5fa", "#a3e635", "#fb7185", "#c084fc"]

/** Sequential ramp for "objective value" color encodings (good → bad). */
export const RAMP = ["#22d3ee", "#6366f1", "#a855f7", "#ec4899", "#f97316"]
