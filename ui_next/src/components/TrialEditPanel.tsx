import { History, RotateCcw, Trash2 } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { useReload } from "../app/reload"
import { useStudy } from "../app/studyContext"
import { EditError, patchTrial, resetTrial, type TrialPatch, trialHistory } from "../data/api"
import { cx, fmtParam } from "../lib/format"
import type { ParamDef, Trial, TrialState } from "../types"
import { Button } from "./ui"

const STATES: TrialState[] = ["Complete", "Pruned", "Fail", "Running", "Waiting"]
const field = "h-7 rounded-md bg-surface-2 border border-line px-2 text-[12.5px] outline-none focus:border-accent min-w-0"

/**
 * Edits a trial in place through the backend's trial-admin API. Only fields
 * that differ from the stored trial are sent; each change is its own step on
 * the server, which reports which ones were applied if a later one fails.
 */
export function TrialEditPanel({ trial, onDone }: { trial: Trial; onDone: () => void }) {
  const { study } = useStudy()
  const reload = useReload()

  // Waiting trials are shown as Running everywhere; editing needs the real state.
  const realState: TrialState = trial.waiting ? "Waiting" : trial.state
  const [state, setState] = useState<TrialState>(realState)
  const [values, setValues] = useState<string[]>(study.objectiveNames.map((_, i) => String(trial.values?.[i] ?? "")))
  const [params, setParams] = useState<string[]>(study.params.map((_, i) => (trial.params[i] === null ? "" : String(trial.params[i]))))
  const [attrs, setAttrs] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(trial.userAttrs).map(([k, v]) => [k, typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)])))
  const [removed, setRemoved] = useState<Set<string>>(new Set())
  const [added, setAdded] = useState<{ key: string; value: string }[]>([])
  const [keepParams, setKeepParams] = useState(true)
  const [keepInter, setKeepInter] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ message: string; applied: string[] } | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [history, setHistory] = useState<Awaited<ReturnType<typeof trialHistory>> | null>(null)

  useEffect(() => {
    setConfirmReset(false)
  }, [trial.number])

  /** Convert the text in a parameter box back to a value of the right type, or an error. */
  const parseParam = (def: ParamDef, text: string): { value?: string | number | boolean; error?: string } => {
    if (def.type === "categorical") {
      const hit = def.choices.find((c) => String(c) === text)
      return hit === undefined ? { error: "not one of the choices" } : { value: hit }
    }
    const n = Number(text)
    if (text.trim() === "" || Number.isNaN(n)) return { error: "not a number" }
    if (def.type === "int" && !Number.isInteger(n)) return { error: "must be an integer" }
    return { value: n }
  }

  const { patch, problems } = useMemo(() => {
    const patch: TrialPatch = {}
    const problems: string[] = []
    study.params.forEach((def, i) => {
      const before = trial.params[i]
      if (before === null || before === undefined || params[i] === String(before)) return
      const r = parseParam(def, params[i])
      if (r.error) problems.push(`${def.name}: ${r.error}`)
      else (patch.params ??= {})[def.name] = r.value as string | number | boolean
    })
    for (const [k, v] of Object.entries(attrs)) {
      const orig = trial.userAttrs[k]
      if (removed.has(k) || (typeof orig === "object" && orig !== null) || v === String(orig)) continue
      const n = Number(v)
      ;(patch.user_attrs ??= {})[k] = v.trim() !== "" && Number.isFinite(n) && typeof trial.userAttrs[k] === "number" ? n : v
    }
    for (const a of added) {
      if (!a.key) continue
      if (a.key in trial.userAttrs) problems.push(`attribute ${a.key} already exists`)
      const n = Number(a.value)
      ;(patch.user_attrs ??= {})[a.key] = a.value.trim() !== "" && Number.isFinite(n) ? n : a.value
    }
    if (removed.size) patch.delete_user_attrs = [...removed]
    const valuesChanged = values.some((v, i) => v !== String(trial.values?.[i] ?? ""))
    if (state !== realState || (valuesChanged && state === "Complete")) {
      if (state === "Complete") {
        const nums = values.map(Number)
        if (values.some((v) => v.trim() === "") || nums.some(Number.isNaN)) problems.push("values: enter a number for every objective")
        else patch.values = nums
      }
      if (state !== realState) patch.state = state
    }
    return { patch, problems }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [study, trial, params, attrs, removed, added, state, values])

  const dirty = Object.keys(patch).length > 0
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      await reload()
      onDone()
    } catch (e) {
      setError({ message: (e as Error).message, applied: e instanceof EditError ? e.applied : [] })
      // some steps may have been applied before the failure
      if (e instanceof EditError && e.applied.length) await reload()
    } finally {
      setBusy(false)
    }
  }

  if (trial.id === undefined) return <div className="p-4 text-muted text-sm">This trial has no backend id and cannot be edited.</div>
  const id = trial.id

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
        <p className="text-[12px] text-muted rounded-lg bg-warn/10 border border-warn/30 px-3 py-2">
          Editing writes straight to the study database. Samplers will treat the changed trial as if it had always been this way. Every edit is recorded in the trial's history.
        </p>

        <section>
          <h3 className="text-[12px] font-semibold mb-2">State &amp; objective values</h3>
          <div className="rounded-lg border border-line divide-y divide-line">
            <label className="flex items-center gap-3 h-10 px-3">
              <span className="text-[12px] text-muted flex-1">state</span>
              <select className={cx(field, "w-36")} value={state} onChange={(e) => setState(e.target.value as TrialState)}>
                {STATES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            {study.objectiveNames.map((n, i) => (
              <label key={n} className="flex items-center gap-3 h-10 px-3">
                <span className="text-[12px] text-muted flex-1 truncate">{n}</span>
                <input
                  className={cx(field, "w-36 num text-right disabled:opacity-40")}
                  value={values[i]}
                  disabled={state !== "Complete"}
                  onChange={(e) => setValues((vs) => vs.map((v, k) => (k === i ? e.target.value : v)))}
                  inputMode="decimal"
                />
              </label>
            ))}
          </div>
          {state === "Waiting" && realState !== "Waiting" && (
            <p className="text-[11px] text-faint mt-1.5">Waiting clears the values and finish time. Use “Reset” below to choose what else to keep.</p>
          )}
        </section>

        <section>
          <h3 className="text-[12px] font-semibold mb-2">Parameters</h3>
          <div className="rounded-lg border border-line divide-y divide-line">
            {study.params.map((def, i) => {
              if (trial.params[i] === null || trial.params[i] === undefined) return null
              const changed = params[i] !== String(trial.params[i])
              const bad = changed && parseParam(def, params[i]).error
              return (
                <label key={def.name} className="flex items-center gap-3 min-h-10 px-3 py-1">
                  <span className="font-mono text-[12px] flex-1 truncate">{def.name}</span>
                  {def.type === "categorical" ? (
                    <select className={cx(field, "w-36", changed && "border-accent")} value={params[i]} onChange={(e) => setParams((ps) => ps.map((p, k) => (k === i ? e.target.value : p)))}>
                      {def.choices.map((c) => (
                        <option key={String(c)} value={String(c)}>
                          {String(c)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className={cx(field, "w-36 num text-right", changed && "border-accent", bad && "border-bad")}
                      value={params[i]}
                      onChange={(e) => setParams((ps) => ps.map((p, k) => (k === i ? e.target.value : p)))}
                      inputMode="decimal"
                      title={`range ${fmtParam(def.low)} – ${fmtParam(def.high)}${def.log ? " (log)" : ""}`}
                    />
                  )}
                </label>
              )
            })}
          </div>
        </section>

        <section>
          <h3 className="text-[12px] font-semibold mb-2">User attributes</h3>
          <div className="rounded-lg border border-line divide-y divide-line">
            {Object.keys(trial.userAttrs).map((k) => (
              <div key={k} className="flex items-center gap-2 min-h-10 px-3 py-1">
                <span className={cx("font-mono text-[12px] flex-1 truncate", removed.has(k) && "line-through text-faint")}>{k}</span>
                <input
                  className={cx(field, "w-36", removed.has(k) && "opacity-40")}
                  value={attrs[k]}
                  disabled={removed.has(k) || (typeof trial.userAttrs[k] === "object" && trial.userAttrs[k] !== null)}
                  title={typeof trial.userAttrs[k] === "object" ? "Nested value: read-only here (it can be deleted)" : undefined}
                  onChange={(e) => setAttrs((a) => ({ ...a, [k]: e.target.value }))}
                />
                <Button
                  size="sm"
                  title={removed.has(k) ? "Keep" : "Delete"}
                  onClick={() =>
                    setRemoved((r) => {
                      const n = new Set(r)
                      n.has(k) ? n.delete(k) : n.add(k)
                      return n
                    })
                  }
                >
                  {removed.has(k) ? <RotateCcw className="size-3.5" /> : <Trash2 className="size-3.5" />}
                </Button>
              </div>
            ))}
            {added.map((a, i) => (
              <div key={i} className="flex items-center gap-2 min-h-10 px-3 py-1">
                <input className={cx(field, "flex-1 font-mono")} placeholder="key" value={a.key} onChange={(e) => setAdded((xs) => xs.map((x, k) => (k === i ? { ...x, key: e.target.value } : x)))} />
                <input className={cx(field, "w-36")} placeholder="value" value={a.value} onChange={(e) => setAdded((xs) => xs.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)))} />
                <Button size="sm" onClick={() => setAdded((xs) => xs.filter((_, k) => k !== i))} title="Discard">
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
            <div className="px-3 py-1.5">
              <Button size="sm" onClick={() => setAdded((xs) => [...xs, { key: "", value: "" }])}>
                + Add attribute
              </Button>
            </div>
          </div>
        </section>

        <section>
          <h3 className="text-[12px] font-semibold mb-2">Run again</h3>
          <div className="rounded-lg border border-line p-3 space-y-2">
            <p className="text-[12px] text-muted">Puts the trial back in the queue as Waiting so a worker can pick it up and evaluate it again.</p>
            <label className="flex items-center gap-2 text-[12px]">
              <input type="checkbox" checked={keepParams} onChange={(e) => setKeepParams(e.target.checked)} /> Keep parameters (re-evaluate the same point)
            </label>
            <label className="flex items-center gap-2 text-[12px]">
              <input type="checkbox" checked={keepInter} onChange={(e) => setKeepInter(e.target.checked)} /> Keep intermediate values
            </label>
            {confirmReset ? (
              <div className="flex items-center gap-2">
                <Button variant="primary" size="sm" disabled={busy} onClick={() => run(() => resetTrial(id, keepParams, keepInter))}>
                  Confirm reset
                </Button>
                <Button size="sm" onClick={() => setConfirmReset(false)}>
                  Cancel
                </Button>
                <span className="text-[11px] text-faint">Clears the objective value of #{trial.number}.</span>
              </div>
            ) : (
              <Button variant="outline" size="sm" disabled={busy || realState === "Waiting"} onClick={() => setConfirmReset(true)}>
                <RotateCcw className="size-3.5" /> Reset to Waiting
              </Button>
            )}
          </div>
        </section>

        <section>
          <Button
            size="sm"
            onClick={async () => {
              try {
                setHistory(await trialHistory(id))
              } catch (e) {
                setError({ message: (e as Error).message, applied: [] })
              }
            }}
          >
            <History className="size-3.5" /> {history ? "Refresh edit history" : "Show edit history"}
          </Button>
          {history && (
            <div className="mt-2 rounded-lg border border-line divide-y divide-line">
              {history.length === 0 && <div className="p-3 text-xs text-faint">This trial has never been edited.</div>}
              {[...history].reverse().map((h, i) => (
                <div key={i} className="px-3 py-2 text-[12px]">
                  <div className="flex items-center gap-2">
                    <span className="font-mono">{h.op}</span>
                    <span className="ml-auto text-faint text-[11px]">{new Date(h.ts).toLocaleString()}</span>
                  </div>
                  <pre className="mt-1 text-[11px] text-muted whitespace-pre-wrap break-all">{JSON.stringify({ before: h.before, after: h.after })}</pre>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <footer className="shrink-0 border-t border-line p-3 space-y-2 bg-surface">
        {error && (
          <div className="text-[12px] text-bad">
            {error.message}
            {error.applied.length > 0 && <div className="text-muted">Already applied: {error.applied.join(", ")}</div>}
          </div>
        )}
        {problems.length > 0 && <div className="text-[12px] text-bad">{problems.join(" · ")}</div>}
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-faint">{dirty ? `${Object.keys(patch).length} kind(s) of change` : "No changes"}</span>
          <Button size="sm" className="ml-auto" onClick={onDone} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" disabled={!dirty || problems.length > 0 || busy} onClick={() => run(() => patchTrial(id, patch))}>
            {busy ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </footer>
    </div>
  )
}
