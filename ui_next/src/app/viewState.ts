import { type SetStateAction, useCallback, useState } from "react"

/**
 * View state that must survive switching tabs, opening a trial, or leaving a study and coming
 * back: filters, brushed ranges, chosen axes and columns, chart options. Kept in memory and
 * mirrored to sessionStorage (per browser tab), so a reload keeps it too.
 *
 * Keys are namespaced by the caller, e.g. `s12.explore.axes` for study 12.
 */
const PREFIX = "optuna-next.view."
const mem = new Map<string, unknown>()

function load<T>(key: string, init: T): T {
  if (mem.has(key)) return mem.get(key) as T
  try {
    const raw = sessionStorage.getItem(PREFIX + key)
    if (raw !== null) {
      const v = JSON.parse(raw) as T
      mem.set(key, v)
      return v
    }
  } catch {
    /* storage unavailable or corrupt: fall back */
  }
  return init
}

function save(key: string, v: unknown) {
  mem.set(key, v)
  try {
    if (v === undefined) sessionStorage.removeItem(PREFIX + key)
    else sessionStorage.setItem(PREFIX + key, JSON.stringify(v))
  } catch {
    /* quota / private mode: memory only */
  }
}

/** `useState` whose value outlives the component (see above). `init` may be a function. */
export function useViewState<T>(key: string, init: T | (() => T)): [T, (v: SetStateAction<T>) => void] {
  const [value, setValue] = useState<T>(() => load(key, typeof init === "function" ? (init as () => T)() : init))
  const set = useCallback(
    (v: SetStateAction<T>) => {
      setValue((prev) => {
        const next = typeof v === "function" ? (v as (p: T) => T)(prev) : v
        save(key, next)
        return next
      })
    },
    [key],
  )
  return [value, set]
}
