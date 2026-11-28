import { useSyncExternalStore } from "react"

/**
 * Minimal hash router: #/  ·  #/study/3/trials  ·  #/study/3/trials?trial=42
 * Hash routing keeps the prototype a static bundle that works from any path.
 */
export type Tab = "overview" | "trials" | "params" | "explore"
export const TABS: Tab[] = ["overview", "trials", "params", "explore"]

export type Route =
  | { page: "list" }
  | { page: "study"; studyId: number; tab: Tab; trial: number | null; param: string | null }

function parse(hash: string): Route {
  const [path, qs = ""] = hash.replace(/^#/, "").split("?")
  const parts = path.split("/").filter(Boolean)
  if (parts[0] === "study" && parts[1]) {
    const q = new URLSearchParams(qs)
    const tab = (TABS as string[]).includes(parts[2]) ? (parts[2] as Tab) : "overview"
    const trial = q.get("trial")
    return {
      page: "study",
      studyId: Number(parts[1]),
      tab,
      trial: trial !== null ? Number(trial) : null,
      param: q.get("param"),
    }
  }
  return { page: "list" }
}

export function href(r: Route): string {
  if (r.page === "list") return "#/"
  const q = new URLSearchParams()
  if (r.trial !== null) q.set("trial", String(r.trial))
  if (r.param) q.set("param", r.param)
  const s = q.toString()
  return `#/study/${r.studyId}/${r.tab}${s ? `?${s}` : ""}`
}

const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb)
  return () => window.removeEventListener("hashchange", cb)
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  // parse is cheap; memoising on the string keeps identity stable enough
  return parse(hash)
}

export function navigate(r: Route, replace = false) {
  const h = href(r)
  if (replace) history.replaceState(null, "", h)
  else history.pushState(null, "", h)
  window.dispatchEvent(new HashChangeEvent("hashchange"))
}
