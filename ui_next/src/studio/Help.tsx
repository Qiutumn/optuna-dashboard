import { CircleHelp } from "lucide-react"
import { useEffect, useRef, useState } from "react"

const ROWS: [string, string][] = [
  ["Click a dot or a row", "Open the trial"],
  ["Shift-click", "Add it to a comparison, up to five"],
  ["Drag a box on the chart", "Select trials and see what sets them apart"],
  ["1 to 5", "Switch the chart view"],
  ["t", "Trials table, and back"],
  ["j  k", "Next and previous trial"],
  ["Esc", "Close the trial or comparison"],
  ["[", "Show or hide the studies"],
  ["⌘K", "Jump to a study, parameter or trial"],
]

/** What the mouse and keyboard can do; also opens with "?". */
export function Help() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (/^(INPUT|SELECT|TEXTAREA)$/.test((e.target as HTMLElement).tagName)) return
      if (e.key === "?") setOpen((o) => !o)
    }
    // Esc closes only this, not the trial or comparison underneath.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !open) return
      e.stopImmediatePropagation()
      setOpen(false)
    }
    const out = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener("keydown", key)
    window.addEventListener("keydown", esc, true)
    window.addEventListener("mousedown", out)
    return () => {
      window.removeEventListener("keydown", key)
      window.removeEventListener("keydown", esc, true)
      window.removeEventListener("mousedown", out)
    }
  }, [open])
  return (
    <div ref={ref} className="relative max-md:hidden">
      <button type="button" className="btn icon plain" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Mouse and keyboard help" title="Mouse and keyboard ( ? )">
        <CircleHelp className="size-[18px]" />
      </button>
      {open && (
        <dl className="absolute right-0 top-10 z-50 w-[460px] rounded-xl bg-surface p-4 grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 ring-1 ring-line shadow-[0_14px_44px_-10px_rgba(11,31,75,.45)]">
          {ROWS.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="font-semibold whitespace-nowrap">{k}</dt>
              <dd className="text-muted">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
