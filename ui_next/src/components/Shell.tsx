import { ChevronRight, Command, Moon, Search, Sun } from "lucide-react"
import type { ReactNode } from "react"
import { href } from "../app/router"
import { setTheme, useThemeMode } from "../app/theme"
import { cx } from "../lib/format"
import { Kbd } from "./ui"

export function Logo() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true">
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8b93ff" />
          <stop offset="1" stopColor="#2dd4bf" />
        </linearGradient>
      </defs>
      <rect width="24" height="24" rx="6" fill="url(#lg)" />
      <path d="M5 16.5 9 11l3 3 3.5-6L19 12" fill="none" stroke="#0b0d12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function Shell({
  crumbs,
  right,
  children,
  onOpenPalette,
}: {
  crumbs: { label: ReactNode; href?: string }[]
  right?: ReactNode
  children: ReactNode
  onOpenPalette: () => void
}) {
  const mode = useThemeMode()
  return (
    <div className="h-full flex flex-col">
      <header className="h-12 shrink-0 flex items-center gap-3 px-4 border-b border-line bg-surface/80 backdrop-blur sticky top-0 z-30">
        <a href={href({ page: "list" })} className="flex items-center gap-2 font-semibold tracking-tight">
          <Logo />
          <span className="hidden sm:inline">Optuna</span>
        </a>
        <nav className="flex items-center gap-1 min-w-0 text-[13px]">
          {crumbs.map((c, i) => (
            <span key={i} className={cx("flex items-center gap-1", i === crumbs.length - 1 ? "min-w-0" : "shrink-0")}>
              <ChevronRight className="size-3.5 text-faint shrink-0" />
              {c.href ? (
                <a href={c.href} title={typeof c.label === "string" ? c.label : undefined} className="text-muted hover:text-fg truncate">
                  {c.label}
                </a>
              ) : (
                <span title={typeof c.label === "string" ? c.label : undefined} className="font-medium truncate">{c.label}</span>
              )}
            </span>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {right}
          <a
            href={`./recorder.html${window.location.hash}`}
            title="Open this page in the Recorder UI"
            className="hidden md:inline-flex items-center h-8 px-2.5 rounded-md text-[13px] text-muted hover:text-fg hover:bg-surface-3"
          >
            Recorder
          </a>
          <button
            type="button"
            onClick={onOpenPalette}
            className="hidden md:flex items-center gap-2 h-8 w-72 px-2.5 rounded-md border border-line bg-surface-2 text-faint hover:border-line-strong transition-colors"
          >
            <Search className="size-3.5" />
            <span className="text-[13px] whitespace-nowrap truncate">Jump to study, trial, param…</span>
            <span className="ml-auto flex gap-0.5">
              <Kbd>
                <Command className="size-2.5" />
              </Kbd>
              <Kbd>K</Kbd>
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenPalette}
            className="md:hidden size-8 grid place-items-center rounded-md text-muted hover:bg-surface-3"
            aria-label="Search"
          >
            <Search className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => setTheme(mode === "dark" ? "light" : "dark")}
            className="size-8 grid place-items-center rounded-md text-muted hover:text-fg hover:bg-surface-3"
            aria-label="Toggle theme"
            title="Toggle theme"
          >
            {mode === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </button>
        </div>
      </header>
      <main className="flex-1 min-h-0">{children}</main>
    </div>
  )
}
