import type { ParamDef, Study, Trial } from "../types"
import { flattenAttrs, getAttr, summarizeAttr } from "./attrs"

/**
 * A tiny query language for trials, typed into the search box:
 *
 *   learning_rate<1e-3  optimizer=adamw  state:complete  val_loss<=1.6
 *   lora_rank:16..64    -pruned          gpu:H100        #>1000
 *
 * Bare words are matched against state, categorical params and user attrs.
 * A leading "-" negates a term. Structured filters coming from charts
 * (brushing, clicking a bar) use the same Filter shape.
 */

export type Op = "<" | "<=" | ">" | ">=" | "=" | "!=" | ":" | "range"

export interface Filter {
  field: string // canonical field id, see FieldInfo.id
  op: Op
  value: number | string | [number, number]
  negate?: boolean
  source?: "query" | "brush"
}

export interface FieldInfo {
  id: string // "number" | "state" | "duration" | "obj:0" | "param:lr" | "attr:gpu"
  label: string
  kind: "number" | "string"
  group: "Trial" | "Objective" | "Parameter" | "User attribute"
  def?: ParamDef
}

export function studyFields(study: Study): FieldInfo[] {
  const out: FieldInfo[] = [
    { id: "number", label: "number", kind: "number", group: "Trial" },
    { id: "state", label: "state", kind: "string", group: "Trial" },
    { id: "duration", label: "duration", kind: "number", group: "Trial" },
  ]
  study.objectiveNames.forEach((n, i) =>
    out.push({ id: `obj:${i}`, label: n, kind: "number", group: "Objective" }),
  )
  for (const p of study.params) {
    out.push({
      id: `param:${p.name}`,
      label: p.name,
      kind: p.type === "categorical" ? "string" : "number",
      group: "Parameter",
      def: p,
    })
  }
  for (const k of study.userAttrKeys) {
    let sample: unknown
    for (const t of study.trials) {
      sample = flattenAttrs(t.userAttrs)[k]
      if (sample != null) break
    }
    out.push({
      id: `attr:${k}`,
      label: k,
      kind: typeof sample === "number" ? "number" : "string",
      group: "User attribute",
    })
  }
  return out
}

export function fieldValue(study: Study, t: Trial, field: string): number | string | null {
  if (field === "number") return t.number
  if (field === "state") return t.state
  if (field === "duration") return t.end !== null ? t.end - t.start : null
  if (field === "start") return t.start
  if (field.startsWith("obj:")) {
    const v = t.values?.[Number(field.slice(4))]
    return v === undefined || v === null ? null : v
  }
  if (field.startsWith("param:")) {
    const i = study.params.findIndex((p) => p.name === field.slice(6))
    const v = t.params[i]
    return v === null || v === undefined ? null : typeof v === "boolean" ? String(v) : v
  }
  if (field.startsWith("attr:")) {
    const key = field.slice(5)
    const flat = flattenAttrs(t.userAttrs)
    if (!(key in flat)) {
      // a dictionary (or a path absent in this trial)
      const obj = getAttr(t.userAttrs, key.split("."))
      return obj === undefined || obj === null ? null : summarizeAttr(obj)
    }
    const v = flat[key]
    return v === undefined || v === null ? null : typeof v === "number" ? v : String(v)
  }
  return null
}

const TOKEN_RE = /^(-?)([#\w.]+)\s*(<=|>=|!=|=|<|>|:)\s*(.+)$/

function resolveField(fields: FieldInfo[], name: string): FieldInfo | undefined {
  const n = name.toLowerCase().replace(/^(params?|attrs?|user_attrs)\./, "")
  if (n === "#" || n === "n" || n === "trial") return fields[0]
  if (n === "value" || n === "objective") return fields.find((f) => f.id === "obj:0")
  return (
    fields.find((f) => f.label.toLowerCase() === n) ??
    fields.find((f) => f.id.toLowerCase() === n) ??
    fields.find((f) => f.label.toLowerCase().startsWith(n))
  )
}

function splitTokens(q: string): string[] {
  const out: string[] = []
  const re = /"([^"]*)"|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(q))) out.push(m[1] ?? m[2])
  return out
}

export interface ParsedQuery {
  filters: Filter[]
  text: { word: string; negate: boolean }[]
  errors: string[]
}

export function parseQuery(q: string, fields: FieldInfo[]): ParsedQuery {
  const filters: Filter[] = []
  const text: ParsedQuery["text"] = []
  const errors: string[] = []
  const toks = splitTokens(q.trim())
  const stillTyping = q.length > 0 && !/\s$/.test(q)
  toks.forEach((tok, k) => {
    const m = TOKEN_RE.exec(tok)
    if (!m) {
      // A half-typed field name at the cursor ("learn") is not a text search
      // yet: ignore it until the user picks a field or adds a space.
      const bare = tok.replace(/^-/, "").replace(/[<>=!:]+$/, "").toLowerCase()
      if (stillTyping && k === toks.length - 1 && fields.some((f) => f.label.toLowerCase().startsWith(bare))) return
      const negate = tok.startsWith("-") && tok.length > 1
      text.push({ word: (negate ? tok.slice(1) : tok).toLowerCase(), negate })
      return
    }
    const [, neg, name, op, raw] = m
    const f = resolveField(fields, name)
    if (!f) {
      errors.push(`Unknown field "${name}"`)
      return
    }
    const range = /^(-?[\d.e+-]+)\.\.(-?[\d.e+-]+)$/i.exec(raw)
    if (range && f.kind === "number") {
      filters.push({ field: f.id, op: "range", value: [Number(range[1]), Number(range[2])], negate: !!neg, source: "query" })
      return
    }
    const num = Number(raw)
    const value = f.kind === "number" && raw !== "" && !Number.isNaN(num) ? num : raw
    if (f.kind === "number" && typeof value === "string" && op !== "=" && op !== ":" && op !== "!=") {
      errors.push(`"${raw}" is not a number`)
      return
    }
    filters.push({ field: f.id, op: op as Op, value, negate: !!neg, source: "query" })
  })
  return { filters, text, errors }
}

export function matchFilter(v: number | string | null, f: Filter): boolean {
  let ok: boolean
  if (v === null) ok = false
  else if (f.op === "range") {
    const [a, b] = f.value as [number, number]
    ok = typeof v === "number" && v >= Math.min(a, b) && v <= Math.max(a, b)
  } else if (typeof v === "number" && typeof f.value === "number") {
    const x = f.value
    ok =
      f.op === "<" ? v < x
      : f.op === "<=" ? v <= x
      : f.op === ">" ? v > x
      : f.op === ">=" ? v >= x
      : f.op === "!=" ? v !== x
      : v === x
  } else {
    const a = String(v).toLowerCase()
    const b = String(f.value).toLowerCase()
    ok =
      f.op === ":" ? a.startsWith(b) || a.includes(b)
      : f.op === "!=" ? a !== b
      : f.op === "=" ? a === b
      : f.op === "<" ? a < b
      : f.op === ">" ? a > b
      : f.op === "<=" ? a <= b
      : a >= b
    if (f.op === "!=") return f.negate ? !ok : ok
  }
  return f.negate ? !ok : ok
}

export function describeFilter(f: Filter, fields: FieldInfo[]): string {
  const label = fields.find((x) => x.id === f.field)?.label ?? f.field
  const fmt = (x: number) => (Math.abs(x) < 1e-3 && x !== 0 ? x.toExponential(2) : Number(x.toPrecision(4)).toString())
  if (f.op === "range") {
    const [a, b] = f.value as [number, number]
    return `${f.negate ? "not " : ""}${label} ∈ [${fmt(Math.min(a, b))}, ${fmt(Math.max(a, b))}]`
  }
  return `${f.negate ? "-" : ""}${label} ${f.op} ${typeof f.value === "number" ? fmt(f.value) : f.value}`
}

/** Text that bare search words are matched against. Built once per trial. */
export function searchText(study: Study, t: Trial): string {
  const parts: string[] = [`#${t.number}`, t.state]
  study.params.forEach((p, i) => {
    const v = t.params[i]
    if (p.type === "categorical" && v !== null) parts.push(String(v))
  })
  for (const v of Object.values(flattenAttrs(t.userAttrs))) if (typeof v === "string") parts.push(v)
  return parts.join(" ").toLowerCase()
}
