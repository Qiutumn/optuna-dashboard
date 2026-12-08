import indexJson from "../data/index.json"

export function fmtNum(v: number | null | undefined, digits = 5): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—"
  if (!Number.isFinite(v)) return v > 0 ? "∞" : "-∞"
  if (Number.isInteger(v) && Math.abs(v) < 1e9) return v.toLocaleString("en-US")
  const a = Math.abs(v)
  if (a !== 0 && (a < 1e-3 || a >= 1e6)) return v.toExponential(Math.max(1, digits - 2))
  return Number(v.toPrecision(digits)).toString()
}

export function fmtParam(v: unknown): string {
  if (v === null || v === undefined) return "—"
  if (typeof v === "number") return fmtNum(v)
  return String(v)
}

export function fmtDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return "—"
  if (sec < 1) return `${Math.round(sec * 1000)}ms`
  if (sec < 60) return `${sec.toFixed(sec < 10 ? 1 : 0)}s`
  const m = Math.floor(sec / 60)
  if (m < 60) return `${m}m ${Math.round(sec % 60)}s`
  const h = Math.floor(m / 60)
  if (h < 48) return `${h}h ${m % 60}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

/** The demo data is frozen in time; "now" is pinned to just after the last trial. */
export const DEMO_NOW =
  Math.max(...(indexJson as { lastActivity: number }[]).map((s) => s.lastActivity)) + 90

/** Demo data is frozen in time; a live backend uses the real clock. */
export const clock = { live: false }

export function fmtRelative(epochSec: number, now = clock.live ? Date.now() / 1000 : DEMO_NOW): string {
  if (!epochSec) return "—"
  const d = now - epochSec
  if (d < 45) return "just now"
  if (d < 3600) return `${Math.round(d / 60)}m ago`
  if (d < 86400) return `${Math.round(d / 3600)}h ago`
  return `${Math.round(d / 86400)}d ago`
}

export function fmtDate(epochSec: number): string {
  return new Date(epochSec * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
}

export function cx(...xs: (string | false | null | undefined)[]): string {
  return xs.filter(Boolean).join(" ")
}
