import type { Schema } from './schema'

export interface Hit {
  kind: 'table' | 'column' | 'value'
  // The table that choosing the hit opens.
  table: string
  name: string
  // What tells two hits with one name apart: the group, or the column that holds the value.
  detail: string
}

const NO_MATCH = Infinity

// Lower is better: the whole name, its start, the start of a word in it, then anywhere.
function rank(name: string, term: string): number {
  const at = name.toLowerCase().indexOf(term)
  if (at === -1) return NO_MATCH
  if (name.length === term.length) return 0
  if (at === 0) return 1
  return name.toLowerCase().includes(`_${term}`) ? 2 : 3
}

// Finds tables, columns and enum values. Words may be split by spaces or dots, and every
// word must match: "trades cust" finds trades.customer_id. A column or value may match some
// of the words through its table, but not all of them, or a table would bring every column.
export function searchSchema(schema: Schema, query: string): Hit[] {
  const terms = query.toLowerCase().split(/[\s.]+/).filter(Boolean)
  const found: { hit: Hit; score: number }[] = []
  const add = (hit: Hit, context: string) => {
    const own = terms.map((t) => rank(hit.name, t))
    if (own.every((r) => r === NO_MATCH)) return
    const score = own.reduce((sum, r, i) => sum + Math.min(r, context.toLowerCase().includes(terms[i]) ? 4 : NO_MATCH), 0)
    if (score !== NO_MATCH) found.push({ hit, score })
  }

  if (!terms.length) return schema.tables.map((t) => ({ kind: 'table', table: t.name, name: t.name, detail: t.group }))
  const enums = new Map(schema.enums.map((e) => [e.name, e.values]))
  for (const t of schema.tables) add({ kind: 'table', table: t.name, name: t.name, detail: t.group }, '')
  for (const t of schema.tables) for (const c of t.columns) add({ kind: 'column', table: t.name, name: c.name, detail: t.name }, t.name)
  for (const t of schema.tables) {
    for (const c of t.columns) {
      const at = `${t.name}.${c.name}`
      for (const v of enums.get(c.type) ?? []) add({ kind: 'value', table: t.name, name: v.name, detail: at }, at)
    }
  }
  // The sort is stable, so equal scores stay in the order tables, columns, values.
  return found.sort((a, b) => a.score - b.score).map((f) => f.hit)
}
