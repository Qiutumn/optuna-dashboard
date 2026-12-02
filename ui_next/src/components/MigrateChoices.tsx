import { X } from "lucide-react"
import { useMemo, useState } from "react"
import { useReload } from "../app/reload"
import { useStudy } from "../app/studyContext"
import { type MigrationReport, migrateCategorical } from "../data/api"
import { cx } from "../lib/format"
import type { ParamDef } from "../types"
import { Button } from "./ui"

type Cat = Extract<ParamDef, { type: "categorical" }>
type Choice = string | number | boolean

/**
 * Changes the allowed values of a categorical parameter for the whole study.
 * Stock Optuna refuses this ("dynamic value space"); the backend rewrites every
 * trial. A dry run reports what would change before anything is written.
 */
export function MigrateChoices({ def, onClose }: { def: Cat; onClose: () => void }) {
  const { study } = useStudy()
  const reload = useReload()
  const [text, setText] = useState(def.choices.map(String).join("\n"))
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [onMissing, setOnMissing] = useState("error")
  const [report, setReport] = useState<MigrationReport | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const next = useMemo<Choice[]>(() => {
    const seen = new Set<string>()
    const out: Choice[] = []
    for (const line of text.split("\n").map((l) => l.trim())) {
      if (!line || seen.has(line)) continue
      seen.add(line)
      const existing = def.choices.find((c) => String(c) === line)
      const n = Number(line)
      out.push(existing !== undefined ? existing : Number.isFinite(n) ? n : line)
    }
    return out
  }, [text, def.choices])

  const removed = def.choices.filter((c) => !next.some((n) => String(n) === String(c)))
  const counts = useMemo(() => {
    const i = study.params.findIndex((p) => p.name === def.name)
    const m = new Map<string, number>()
    for (const t of study.trials) {
      const v = t.params[i]
      if (v !== null && v !== undefined) m.set(String(v), (m.get(String(v)) ?? 0) + 1)
    }
    return m
  }, [study, def.name])

  const body = (dry: boolean) => ({
    param_name: def.name,
    new_choices: next,
    mapping: removed
      .filter((c) => mapping[String(c)])
      .map((c) => [c, next.find((n) => String(n) === mapping[String(c)])] as [unknown, unknown]),
    on_missing: onMissing,
    dry_run: dry,
  })
  const go = async (dry: boolean) => {
    setBusy(true)
    setError(null)
    try {
      const r = await migrateCategorical(study.id, body(dry))
      if (dry) setReport(r)
      else {
        await reload()
        onClose()
      }
    } catch (e) {
      setReport(null)
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const touch = <T,>(set: (v: T) => void) => (v: T) => {
    setReport(null)
    set(v)
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-xl border border-line-strong bg-surface shadow-2xl">
        <header className="h-12 shrink-0 flex items-center px-4 border-b border-line">
          <h2 className="font-semibold text-[14px]">
            Edit choices of <span className="font-mono">{def.name}</span>
          </h2>
          <Button size="sm" className="ml-auto" onClick={onClose}>
            <X className="size-4" />
          </Button>
        </header>
        <div className="p-4 space-y-4 overflow-y-auto">
          <p className="text-[12px] text-muted">
            Applies to every trial of <b>{study.name}</b>. Add values to widen the space, or remove / rename values and say where trials that used them should go.
          </p>
          <label className="block">
            <span className="text-[12px] font-semibold">New choices (one per line)</span>
            <textarea
              value={text}
              onChange={(e) => touch(setText)(e.target.value)}
              rows={Math.min(10, Math.max(4, def.choices.length + 2))}
              className="mt-1 w-full rounded-md bg-surface-2 border border-line px-2 py-1.5 font-mono text-[12.5px] outline-none focus:border-accent"
            />
          </label>
          {removed.length > 0 && (
            <div>
              <div className="text-[12px] font-semibold mb-1">Removed values</div>
              <div className="rounded-lg border border-line divide-y divide-line">
                {removed.map((c) => (
                  <label key={String(c)} className="flex items-center gap-3 h-10 px-3 text-[12.5px]">
                    <span className="font-mono">{String(c)}</span>
                    <span className="text-faint text-[11px]">{counts.get(String(c)) ?? 0} trials</span>
                    <span className="ml-auto text-faint">→</span>
                    <select
                      className="h-7 rounded-md bg-surface-2 border border-line px-2 text-[12.5px] w-36"
                      value={mapping[String(c)] ?? ""}
                      onChange={(e) => touch(setMapping)({ ...mapping, [String(c)]: e.target.value })}
                    >
                      <option value="">(no replacement)</option>
                      {next.map((n) => (
                        <option key={String(n)} value={String(n)}>
                          {String(n)}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <label className="flex items-center gap-2 mt-2 text-[12px]">
                <span className="text-muted">Trials with no replacement:</span>
                <select className="h-7 rounded-md bg-surface-2 border border-line px-2 text-[12.5px]" value={onMissing} onChange={(e) => touch(setOnMissing)(e.target.value)}>
                  <option value="error">refuse (change nothing)</option>
                  <option value="drop_param">drop this parameter from them</option>
                  <option value="fail_trial">mark them Fail</option>
                </select>
              </label>
            </div>
          )}
          {report && (
            <div className="rounded-lg bg-surface-2 p-3 text-[12.5px] space-y-0.5">
              <div className="font-semibold mb-1">Preview — nothing written yet</div>
              <div>{report.remapped.length} trials rewritten (stored index changes)</div>
              <div>{report.unchanged.length} trials unchanged</div>
              {removed.some((c) => mapping[String(c)]) && (
                <div>
                  {removed.reduce<number>((n, c) => n + (mapping[String(c)] ? (counts.get(String(c)) ?? 0) : 0), 0)} trials change their displayed value
                </div>
              )}
              {report.dropped.length > 0 && <div className="text-warn">{report.dropped.length} lose this parameter</div>}
              {report.failed.length > 0 && <div className="text-warn">{report.failed.length} marked Fail</div>}
              {report.missing.length > 0 && (
                <div className="text-bad">
                  {report.missing.length} trials use a removed value without replacement (e.g. #{report.missing[0][0]} “{report.missing[0][1]}”). Pick a replacement or change the policy.
                </div>
              )}
            </div>
          )}
          {error && <div className="text-[12px] text-bad">{error}</div>}
        </div>
        <footer className="shrink-0 border-t border-line p-3 flex items-center gap-2">
          <Button size="sm" className="ml-auto" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="outline" size="sm" disabled={busy || next.length === 0} onClick={() => go(true)}>
            Preview
          </Button>
          <Button variant="primary" size="sm" className={cx(!report && "opacity-60")} disabled={busy || !report || report.missing.length > 0} onClick={() => go(false)}>
            Apply to study
          </Button>
        </footer>
      </div>
    </div>
  )
}
