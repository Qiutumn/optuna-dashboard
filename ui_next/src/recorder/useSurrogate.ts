import { useEffect, useState } from "react"
import type { Study } from "../types"
import { type GpFit, type Surrogate, trainingSet } from "./gp"

let worker: Worker | null = null
let seq = 0
type State = { status: "fitting" } | { status: "few" } | { status: "error"; message: string } | { status: "ready"; sg: Surrogate }
const memo = new Map<string, Surrogate>()

/** Fits the what-if model in a worker. Refits only when completed trials change. */
export function useSurrogate(study: Study, obj: number): State {
  const key = `${study.id}|${obj}|${study.stateCounts.Complete}|${study.bestTrials[0]?.number}|${study.params.length}|${study.sync?.epoch ?? 0}`
  const [state, setState] = useState<State & { key?: string }>(() => {
    const m = memo.get(key)
    return m ? { status: "ready", sg: m, key } : { status: "fitting", key }
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key captures what the fit depends on
  useEffect(() => {
    const hit = memo.get(key)
    if (hit) {
      setState({ status: "ready", sg: hit, key })
      return
    }
    const set = trainingSet(study, obj)
    if (!set) {
      setState({ status: "few", key })
      return
    }
    // Keep showing the previous model of the same study while refitting.
    setState((s) => (s.status === "ready" && s.sg.study.id === study.id && s.sg.obj === obj && s.sg.data.d === study.params.length ? s : { status: "fitting", key }))
    worker ??= new Worker(new URL("./gp.worker.ts", import.meta.url), { type: "module" })
    const w = worker
    const id = ++seq
    const onMsg = (e: MessageEvent<{ id: number; fit?: GpFit; error?: string }>) => {
      if (e.data.id !== id) return
      w.removeEventListener("message", onMsg)
      if (!e.data.fit) {
        setState({ status: "error", message: e.data.error ?? "The model could not be fitted.", key })
        return
      }
      const sg: Surrogate = { study, obj, fit: e.data.fit, ...set }
      if (memo.size > 12) memo.clear()
      memo.set(key, sg)
      setState({ status: "ready", sg, key })
    }
    w.addEventListener("message", onMsg)
    w.postMessage({ id, data: set.data })
    return () => w.removeEventListener("message", onMsg)
  }, [key])
  if (state.status === "ready" && (state.sg.study.id !== study.id || state.sg.obj !== obj)) return { status: "fitting" }
  return state
}
