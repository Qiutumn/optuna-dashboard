export type Leaf = string | number | boolean | null

const cache = new WeakMap<object, Record<string, Leaf>>()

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
    walk(attrs, "", hit)
    cache.set(attrs, hit)
  }
  return hit
}
