import { useSyncExternalStore } from "react"
import type { StudySummary } from "../types"

/**
 * Pinning, highlighting and hiding studies.
 *
 * Two sources, merged per study:
 *  - shared rules from the backend's `--config` TOML (`[studies]` pin / hide / highlight patterns),
 *  - this browser's choices (localStorage): per-study pin / colour / hide, plus extra hide patterns.
 * A choice made in the browser for a study wins over the file's rules for that study.
 */

export const HIGHLIGHT_COLORS = ["accent", "green", "amber", "red", "violet", "cyan"] as const
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number]
export const COLOR_VALUE: Record<HighlightColor, string> = {
  accent: "var(--color-accent)",
  green: "var(--color-ok)",
  amber: "var(--color-warn)",
  red: "var(--color-bad)",
  violet: "#a78bfa",
  cyan: "#22d3ee",
}

export interface StudyRules {
  pin: string[]
  hide: string[]
  highlight: Record<string, HighlightColor>
  errors: string[]
  /** config file path, or null when the backend runs without `--config` */
  source: string | null
}
export const NO_RULES: StudyRules = { pin: [], hide: [], highlight: {}, errors: [], source: null }

type Matcher = (s: Pick<StudySummary, "id" | "name">) => boolean

const compiled = new Map<string, Matcher>()
/** `#12` (id), `re:<regex>` (searched, case-insensitive) or a name glob (`*test`, case-insensitive). */
export function patternMatcher(pattern: string): Matcher {
  let m = compiled.get(pattern)
  if (m) return m
  const p = pattern.trim()
  if (/^#\d+$/.test(p)) {
    const id = Number(p.slice(1))
    m = (s) => s.id === id
  } else {
    let re: RegExp | null
    try {
      re = p.startsWith("re:") ? new RegExp(p.slice(3), "i") : globToRegExp(p)
    } catch {
      re = null
    }
    m = re ? (s) => re.test(s.name) : () => false
  }
  compiled.set(pattern, m)
  return m
}

export function patternError(pattern: string): string | null {
  const p = pattern.trim()
  if (!p) return "empty pattern"
  if (p.startsWith("re:")) {
    try {
      new RegExp(p.slice(3))
    } catch (e) {
      return (e as Error).message
    }
  }
  return null
}

function globToRegExp(glob: string): RegExp {
  let out = ""
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === "*") out += ".*"
    else if (c === "?") out += "."
    else if (c === "[") {
      const j = glob.indexOf("]", i + 2)
      if (j < 0) out += "\\["
      else {
        let body = glob.slice(i + 1, j).replace(/\\/g, "\\\\")
        if (body.startsWith("!")) body = "^" + body.slice(1)
        out += `[${body}]`
        i = j
      }
    } else out += c.replace(/[.+^${}()|\\\]]/g, "\\$&")
  }
  return new RegExp(`^${out}$`, "i")
}

// ---------------------------------------------------------------- this browser's choices

export interface StudyPrefs {
  /** study name → true (pinned) / false (unpinned even if a rule pins it) */
  pin: Record<string, boolean>
  /** study name → colour, or null for "no highlight" even if a rule sets one */
  color: Record<string, HighlightColor | null>
  /** study name → true (hidden) / false (shown even if a rule hides it) */
  hidden: Record<string, boolean>
  /** extra hide patterns, same syntax as the config file */
  hideRules: string[]
}

const KEY = "optuna-next.studyPrefs"
const EMPTY: StudyPrefs = { pin: {}, color: {}, hidden: {}, hideRules: [] }

function read(): StudyPrefs {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return EMPTY
    const j = JSON.parse(raw) as Partial<StudyPrefs>
    return {
      pin: j.pin ?? {},
      color: j.color ?? {},
      hidden: j.hidden ?? {},
      hideRules: Array.isArray(j.hideRules) ? j.hideRules : [],
    }
  } catch {
    return EMPTY
  }
}

let current = read()
const listeners = new Set<() => void>()
function set(next: StudyPrefs) {
  current = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* private mode / quota: keep in memory */
  }
  listeners.forEach((l) => l())
}
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) {
      current = read()
      listeners.forEach((l) => l())
    }
  })
}

export function useStudyPrefs(): StudyPrefs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current,
  )
}

/** Explicit per-study choice; `undefined` hands the study back to the rules. */
function setEntry<K extends "pin" | "color" | "hidden">(k: K, name: string, v: StudyPrefs[K][string] | undefined) {
  const m = { ...current[k] } as Record<string, unknown>
  if (v === undefined) delete m[name]
  else m[name] = v
  set({ ...current, [k]: m })
}

export const prefsActions = {
  setPinned(name: string, pinned: boolean, byRule: boolean) {
    setEntry("pin", name, pinned === byRule ? undefined : pinned)
  },
  setColor(name: string, color: HighlightColor | null, byRule: HighlightColor | null) {
    setEntry("color", name, color === byRule ? undefined : color)
  },
  setHidden(name: string, hidden: boolean, byRule: boolean) {
    setEntry("hidden", name, hidden === byRule ? undefined : hidden)
  },
  addHideRule(pattern: string) {
    const p = pattern.trim()
    if (p && !current.hideRules.includes(p)) set({ ...current, hideRules: [...current.hideRules, p] })
  },
  removeHideRule(pattern: string) {
    set({ ...current, hideRules: current.hideRules.filter((x) => x !== pattern) })
  },
  reset() {
    set(EMPTY)
  },
}

// ---------------------------------------------------------------- resolution

export interface StudyMark {
  pinned: boolean
  color: HighlightColor | null
  hidden: boolean
  /** what the rules alone say, so a click can toggle back to "follow the rules" */
  rule: { pinned: boolean; color: HighlightColor | null; hidden: boolean; hiddenBy: string | null }
}

export function markStudy(s: Pick<StudySummary, "id" | "name">, rules: StudyRules, prefs: StudyPrefs): StudyMark {
  const rulePinned = rules.pin.some((p) => patternMatcher(p)(s))
  let ruleColor: HighlightColor | null = null
  for (const [p, c] of Object.entries(rules.highlight)) {
    if (patternMatcher(p)(s)) {
      ruleColor = c
      break
    }
  }
  const hiddenBy = [...rules.hide, ...prefs.hideRules].find((p) => patternMatcher(p)(s)) ?? null
  const pinned = prefs.pin[s.name] ?? rulePinned
  const color = s.name in prefs.color ? prefs.color[s.name] : ruleColor
  // A study the user pinned stays visible unless they hid it themselves.
  const hidden = prefs.hidden[s.name] ?? (hiddenBy !== null && prefs.pin[s.name] !== true)
  return { pinned, color, hidden, rule: { pinned: rulePinned, color: ruleColor, hidden: hiddenBy !== null, hiddenBy } }
}

/** The merged state as a `[studies]` TOML table, to move browser choices into the shared file. */
export function toToml(studies: StudySummary[], rules: StudyRules, prefs: StudyPrefs): string {
  const marks = studies.map((s) => [s, markStudy(s, rules, prefs)] as const)
  const q = (x: string) => JSON.stringify(x)
  const pin = [...rules.pin]
  // Patterns from the file stay as patterns; browser-only choices become exact names.
  for (const [s, m] of marks) if (m.pinned && !m.rule.pinned) pin.push(s.name)
  const unpinned = new Set(marks.filter(([, m]) => !m.pinned && m.rule.pinned).map(([s]) => s.name))
  const hide = [...new Set([...rules.hide, ...prefs.hideRules])]
  for (const [s, m] of marks) if (m.hidden && !m.rule.hidden) hide.push(s.name)
  const highlight: [string, HighlightColor][] = Object.entries(rules.highlight)
  for (const [s, m] of marks) if (m.color && m.color !== m.rule.color) highlight.unshift([s.name, m.color])
  const lines = ["[studies]", `pin = [${pin.map(q).join(", ")}]`, `hide = [${hide.map(q).join(", ")}]`]
  const notes: string[] = []
  if (unpinned.size) notes.push(`# unpinned in this browser (adjust the pin patterns): ${[...unpinned].join(", ")}`)
  const shown = marks.filter(([, m]) => !m.hidden && m.rule.hidden).map(([s]) => s.name)
  if (shown.length) notes.push(`# shown in this browser despite a hide rule: ${shown.join(", ")}`)
  lines.push("", "[studies.highlight]", ...highlight.map(([p, c]) => `${q(p)} = ${q(c)}`))
  return [...notes, ...lines].join("\n") + "\n"
}
