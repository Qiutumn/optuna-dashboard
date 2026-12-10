export type Leaf = string | number | boolean | null

const cache = new WeakMap<object, Record<string, Leaf>>()

/** Longest string we try to read as JSON (bigger ones stay text). */
const MAX_JSON_TEXT = 200_000

/** `'{"a": 1}'` / `'[1, 2]'` -> the parsed object / array; anything else -> undefined. */
export function parseJsonText(v: unknown): Record<string, unknown> | unknown[] | undefined {
  if (typeof v !== "string" || v.length < 2 || v.length > MAX_JSON_TEXT) return undefined
  const s = v.trim()
  const open = s[0]
  const close = s[s.length - 1]
  if (!((open === "{" && close === "}") || (open === "[" && close === "]"))) return undefined
  try {
    const x = JSON.parse(s) as unknown
    return x !== null && typeof x === "object" ? (x as Record<string, unknown> | unknown[]) : undefined
  } catch {
    return undefined
  }
}

function expandValue(v: unknown, depth: number): unknown {
  if (depth > 32) return v
  if (typeof v === "string") {
    const parsed = parseJsonText(v)
    return parsed === undefined ? v : expandValue(parsed, depth + 1)
  }
  if (Array.isArray(v)) {
    let changed = false
    const out = v.map((x) => {
      const y = expandValue(x, depth + 1)
      if (y !== x) changed = true
      return y
    })
    return changed ? out : v
  }
  if (v !== null && typeof v === "object") {
    let changed = false
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const y = expandValue(x, depth + 1)
      if (y !== x) changed = true
      out[k] = y
    }
    return changed ? out : v
  }
  return v
}

const expanded = new WeakMap<object, Record<string, unknown>>()
/**
 * User attributes with JSON text read as data: an attribute stored as
 * `json.dumps({"loss": 0.1, "acc": 0.9})` behaves like the dict itself (columns, expansion,
 * queries), at any depth. The stored value is untouched, so editing still sees the text.
 * Memoised per attribute object; returns the same object when there is nothing to parse.
 */
export function expandJsonAttrs(attrs: Record<string, unknown>): Record<string, unknown> {
  let hit = expanded.get(attrs)
  if (!hit) {
    hit = expandValue(attrs, 0) as Record<string, unknown>
    expanded.set(attrs, hit)
  }
  return hit
}

function walk(v: unknown, path: string, out: Record<string, Leaf>) {
  if (v !== null && typeof v === "object" && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, path ? `${path}.${k}` : k, out)
    return
  }
  if (Array.isArray(v)) {
    const text = JSON.stringify(v)
    out[path] = text.length > 80 ? `[${v.length} items]` : text
    return
  }
  out[path] = (v as Leaf) ?? null
}

/**
 * Nested user attributes as one flat record of dotted paths:
 * `{metrics: {energy: {kwh: 3}}}` -> `{"metrics.energy.kwh": 3}`. Arrays stay as one short
 * text value. Memoised per attribute object.
 */
export function flattenAttrs(attrs: Record<string, unknown>): Record<string, Leaf> {
  let hit = cache.get(attrs)
  if (!hit) {
    hit = {}
    walk(expandJsonAttrs(attrs), "", hit)
    cache.set(attrs, hit)
  }
  return hit
}

const isDict = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v)

export interface AttrNode {
  /** dotted path, e.g. "metrics.energy.kwh" (also the column / query id) */
  path: string
  segs: string[]
  depth: number
  /** holds a dictionary in at least one trial: can be expanded into its keys */
  isObject: boolean
  children: string[]
  parent: string | null
  numeric: boolean
  /** same value in every trial that has it */
  constant: boolean
}

/** The value at a path inside (possibly nested) user attributes. */
export function getAttr(attrs: Record<string, unknown>, segs: string[]): unknown {
  let v: unknown = expandJsonAttrs(attrs)
  for (const s of segs) {
    if (!isDict(v)) return undefined
    v = v[s]
  }
  return v
}

/** One-line text for a value shown in a single cell: dictionaries list their first keys. */
export function summarizeAttr(v: unknown): string {
  if (v === undefined || v === null) return "—"
  if (isDict(v)) {
    const keys = Object.keys(v)
    const parts = keys.slice(0, 3).map((k) => {
      const x = v[k]
      return `${k}: ${isDict(x) ? "{…}" : Array.isArray(x) ? "[…]" : typeof x === "number" ? Number(x.toPrecision(5)) : String(x)}`
    })
    return `{${parts.join(", ")}${keys.length > 3 ? `, +${keys.length - 3}` : ""}}`
  }
  if (Array.isArray(v)) {
    const t = JSON.stringify(v)
    return t.length > 60 ? `[${v.length} items]` : t
  }
  return String(v)
}

/**
 * Every path that occurs in the trials' user attributes, as a tree in discovery order.
 * Dictionaries are nodes (expandable); everything else is a leaf.
 */
export function attrTree(trials: { userAttrs: Record<string, unknown> }[]): AttrNode[] {
  const nodes = new Map<string, AttrNode & { first?: string; varies: boolean; count: number }>()
  const visit = (v: unknown, segs: string[], parent: string | null) => {
    const path = segs.join(".")
    let n = nodes.get(path)
    if (!n) {
      n = { path, segs, depth: segs.length - 1, isObject: false, children: [], parent, numeric: false, constant: true, varies: false, count: 0 }
      nodes.set(path, n)
      if (parent) nodes.get(parent)?.children.push(path)
    }
    n.count++
    if (isDict(v)) {
      n.isObject = true
      for (const [k, x] of Object.entries(v)) visit(x, [...segs, k], path)
      return
    }
    if (typeof v === "number") n.numeric = true
    const key = Array.isArray(v) ? JSON.stringify(v) : `${typeof v}:${String(v)}`
    if (n.first === undefined) n.first = key
    else if (n.first !== key) n.varies = true
  }
  for (const t of trials) for (const [k, v] of Object.entries(expandJsonAttrs(t.userAttrs))) visit(v, [k], null)
  // A dictionary is constant when all of its keys are, and are always present.
  const settle = (n: AttrNode & { varies: boolean; count: number }): boolean => {
    let c = !n.varies
    for (const p of n.children) {
      const child = nodes.get(p)!
      if (!settle(child) || child.count !== n.count) c = false
    }
    n.constant = c
    return c
  }
  for (const n of nodes.values()) if (n.parent === null) settle(n)
  return [...nodes.values()].map(({ first: _f, varies: _v, count: _c, ...n }) => n)
}
