import { useSyncExternalStore } from "react"

/**
 * Hash routes, compatible with the other UI: `#/study/3/trials?trial=42` works in both.
 * Its tab names map onto the closest view here.
 */
export type View = "record" | "whatif" | "next" | "tradeoffs" | "trials"
const ALIAS: Record<string, View> = { overview: "record", params: "record", explore: "whatif", record: "record", whatif: "whatif", next: "next", tradeoffs: "tradeoffs", trials: "trials" }

export type Route = { page: "list" } | { page: "study"; studyId: number; view: View; trial: number | null; param: string | null }

export function parse(hash: string): Route {
  const [path, qs = ""] = hash.replace(/^#/, "").split("?")
  const [a, id, tab] = path.split("/").filter(Boolean)
  if (a !== "study" || !id) return { page: "list" }
  const q = new URLSearchParams(qs)
  const trial = q.get("trial")
  return { page: "study", studyId: Number(id), view: ALIAS[tab] ?? "record", trial: trial === null ? null : Number(trial), param: q.get("param") }
}

export function hrefTo(studyId: number, view: View = "record", trial: number | null = null, param: string | null = null) {
  const q = new URLSearchParams()
  if (trial !== null) q.set("trial", String(trial))
  if (param) q.set("param", param)
  return `#/study/${studyId}/${view}${q.size ? `?${q}` : ""}`
}

/** Changes part of the current study route. */
export function go(to: { view?: View; trial?: number | null; param?: string | null }, replace = false) {
  const r = parse(window.location.hash)
  if (r.page !== "study") return
  const h = hrefTo(r.studyId, to.view ?? r.view, to.trial === undefined ? r.trial : to.trial, to.param === undefined ? r.param : to.param)
  if (replace) history.replaceState(null, "", h)
  else history.pushState(null, "", h)
  window.dispatchEvent(new HashChangeEvent("hashchange"))
}

const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb)
  return () => window.removeEventListener("hashchange", cb)
}
export const useRoute = () => parse(useSyncExternalStore(subscribe, () => window.location.hash))
