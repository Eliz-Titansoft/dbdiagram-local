import { relationWords } from './graph'
import type { CardRow } from './layout'
import type { Check, Column, Index, Ref, Schema, Table } from './schema'

export type ChangeKind = 'added' | 'removed' | 'changed'
export const SIGN: Record<ChangeKind, string> = { added: '+', removed: '−', changed: '~' }
export const WORD: Record<ChangeKind, string> = { added: 'Added', removed: 'Removed', changed: 'Changed' }

export interface FieldChange {
  field: string
  before: string
  after: string
}

// One column, index, check or link that differs between the two files.
export interface ItemChange {
  kind: ChangeKind
  // What the two files match the item by: a column's name, a link's id.
  key: string
  name: string
  // The item in a few words, for the list.
  detail: string
  // Set only on a changed item.
  fields: FieldChange[]
  // The files cannot tell a rename from a drop and an add, so this is only a guess: the
  // name of the item this one may have been renamed from or to.
  maybeRenamed: string | null
}

export interface TableChange {
  kind: ChangeKind
  name: string
  // Group and note.
  fields: FieldChange[]
  columns: ItemChange[]
  indexes: ItemChange[]
  checks: ItemChange[]
  // The links whose foreign key is in this table.
  links: ItemChange[]
  maybeRenamed: string | null
}

export interface EnumChange {
  kind: ChangeKind
  name: string
  added: string[]
  removed: string[]
}

export interface SchemaDiff {
  tables: TableChange[]
  enums: EnumChange[]
}

type Facts = Record<string, string>
interface Kind<T> {
  key: (item: T) => string
  name: (item: T) => string
  detail: (item: T) => string
  facts: (item: T) => Facts
}

const yesNo = (v: boolean) => (v ? 'yes' : 'no')
const words = (...parts: (string | false | null)[]) => parts.filter(Boolean).join(', ')

const column: Kind<Column> = {
  key: (c) => c.name,
  name: (c) => c.name,
  detail: (c) => words(c.type, c.pk && 'primary key', c.unique && 'unique', c.notNull && !c.pk && 'not null', c.default !== null && `default ${c.default}`),
  facts: (c) => ({ type: c.type, 'primary key': yesNo(c.pk), unique: yesNo(c.unique), 'not null': yesNo(c.notNull), default: c.default ?? 'none', note: c.note }),
}
// A handwritten file often gives an index no name. Its columns then stand in for one.
const index: Kind<Index> = {
  key: (i) => i.name || `(${i.columns.join(', ')})`,
  name: (i) => i.name || `(${i.columns.join(', ')})`,
  detail: (i) => words(`(${i.columns.join(', ')})`, i.pk ? 'primary key' : i.unique && 'unique', i.type, i.note),
  facts: (i) => ({ columns: i.columns.join(', '), 'primary key': yesNo(i.pk), unique: yesNo(i.unique), type: i.type, note: i.note }),
}
const check: Kind<Check> = {
  key: (c) => c.name || `${c.column ?? ''}: ${c.expression}`,
  name: (c) => c.name || c.column || 'check',
  detail: (c) => c.expression,
  facts: (c) => ({ expression: c.expression, column: c.column ?? '' }),
}
const link: Kind<Ref> = {
  key: (r) => r.id,
  name: (r) => `${r.to.columns.join(', ')} → ${r.from.table}.${r.from.columns.join(', ')}`,
  detail: (r) => words(relationWords(r), r.onDelete && `on delete ${r.onDelete}`),
  facts: (r) => ({ cardinality: relationWords(r), 'on delete': r.onDelete ?? 'none' }),
}

function fieldChanges(before: Facts, after: Facts): FieldChange[] {
  return Object.keys(after)
    .filter((field) => before[field] !== after[field])
    .map((field) => ({ field, before: before[field], after: after[field] }))
}

// Items are matched by key, so one that only moved in the file is not a change.
function diffItems<T>(before: T[], after: T[], kind: Kind<T>): ItemChange[] {
  const old = new Map(before.map((item) => [kind.key(item), item]))
  const now = new Set(after.map(kind.key))
  const item = (k: ChangeKind, t: T, fields: FieldChange[] = []): ItemChange => ({ kind: k, key: kind.key(t), name: kind.name(t), detail: kind.detail(t), fields, maybeRenamed: null })
  const changes: ItemChange[] = []
  for (const t of after) {
    const was = old.get(kind.key(t))
    if (!was) changes.push(item('added', t))
    else {
      const fields = fieldChanges(kind.facts(was), kind.facts(t))
      if (fields.length) changes.push(item('changed', t, fields))
    }
  }
  for (const t of before) if (!now.has(kind.key(t))) changes.push(item('removed', t))
  return changes
}

// A removed item and an added item pair up when they are the only ones with that shape.
function markRenames<T extends { kind: ChangeKind; name: string; maybeRenamed: string | null }>(changes: T[], shape: (change: T) => string) {
  const only = (kind: ChangeKind) => {
    const byShape = new Map<string, T[]>()
    for (const c of changes) if (c.kind === kind) byShape.set(shape(c), [...(byShape.get(shape(c)) ?? []), c])
    return byShape
  }
  const added = only('added')
  for (const [key, removed] of only('removed')) {
    const match = added.get(key)
    if (removed.length !== 1 || match?.length !== 1) continue
    removed[0].maybeRenamed = match[0].name
    match[0].maybeRenamed = removed[0].name
  }
}

const EMPTY: Table = { name: '', group: '', columns: [], indexes: [], checks: [], note: '' }

export function diffSchemas(base: Schema, head: Schema): SchemaDiff {
  const linksOf = (schema: Schema, table: string) => schema.refs.filter((r) => r.to.table === table)
  const old = new Map(base.tables.map((t) => [t.name, t]))
  const now = new Map(head.tables.map((t) => [t.name, t]))
  const shapes = new Map<TableChange, string>()

  const tableChange = (name: string): TableChange | null => {
    const was = old.get(name)
    const is = now.get(name)
    const change: TableChange = {
      kind: !was ? 'added' : !is ? 'removed' : 'changed',
      name,
      fields: was && is ? fieldChanges({ group: was.group, note: was.note }, { group: is.group, note: is.note }) : [],
      columns: diffItems((was ?? EMPTY).columns, (is ?? EMPTY).columns, column),
      indexes: diffItems((was ?? EMPTY).indexes, (is ?? EMPTY).indexes, index),
      checks: diffItems((was ?? EMPTY).checks, (is ?? EMPTY).checks, check),
      links: diffItems(was ? linksOf(base, name) : [], is ? linksOf(head, name) : [], link),
      maybeRenamed: null,
    }
    if (was && is) markRenames(change.columns, (c) => c.detail)
    else shapes.set(change, (was ?? is)!.columns.map((c) => `${c.name} ${c.type}`).sort().join('|'))
    const size = change.fields.length + change.columns.length + change.indexes.length + change.checks.length + change.links.length
    return change.kind === 'changed' && size === 0 ? null : change
  }

  const names = [...head.tables.map((t) => t.name), ...base.tables.filter((t) => !now.has(t.name)).map((t) => t.name)]
  const tables = names.map(tableChange).filter((t) => t !== null)
  markRenames(tables, (t) => shapes.get(t) ?? t.name)

  const oldEnums = new Map(base.enums.map((e) => [e.name, e.values.map((v) => v.name)]))
  const nowEnums = new Map(head.enums.map((e) => [e.name, e.values.map((v) => v.name)]))
  const enums: EnumChange[] = []
  for (const name of new Set([...nowEnums.keys(), ...oldEnums.keys()])) {
    const was = oldEnums.get(name)
    const is = nowEnums.get(name)
    const added = (is ?? []).filter((v) => !was?.includes(v))
    const removed = (was ?? []).filter((v) => !is?.includes(v))
    if (!was) enums.push({ kind: 'added', name, added, removed })
    else if (!is) enums.push({ kind: 'removed', name, added, removed })
    else if (added.length || removed.length) enums.push({ kind: 'changed', name, added, removed })
  }
  return { tables, enums }
}

// Where each change sits, for the diagram: by table name, by table.column and by link id.
export interface Marks {
  tables: Map<string, TableChange>
  columns: Map<string, ItemChange>
  links: Map<string, ItemChange>
  // Tables with no change of their own that hold a column of an enum whose values changed.
  enumTables: Set<string>
}

// The columns whose type is this enum.
export function enumUses(schema: Schema, name: string): { table: string; column: string }[] {
  return schema.tables.flatMap((t) => t.columns.filter((c) => c.type === name).map((c) => ({ table: t.name, column: c.name })))
}
export const enumWords = (e: EnumChange) => [...e.added.map((v) => `+${v}`), ...e.removed.map((v) => `−${v}`)].join(', ')

// The new schema with the removed tables, columns and links put back, so the diagram can draw
// them. A removed column sits after the column it followed in the old file.
export function mergeSchemas(base: Schema, head: Schema, diff: SchemaDiff): { schema: Schema; marks: Marks } {
  const marks: Marks = { tables: new Map(), columns: new Map(), links: new Map(), enumTables: new Set() }
  for (const t of diff.tables) {
    marks.tables.set(t.name, t)
    for (const c of t.columns) marks.columns.set(`${t.name}.${c.key}`, c)
    for (const l of t.links) marks.links.set(l.key, l)
  }
  const old = new Map(base.tables.map((t) => [t.name, t]))
  const withRemovedColumns = (table: Table): Table => {
    const was = old.get(table.name)
    if (!was || marks.tables.get(table.name)?.columns.every((c) => c.kind !== 'removed') !== false) return table
    const columns = [...table.columns]
    let at = 0
    for (const c of was.columns) {
      const i = columns.findIndex((x) => x.name === c.name)
      if (i === -1) columns.splice(at++, 0, c)
      else at = i + 1
    }
    return { ...table, columns }
  }
  const names = new Set(head.tables.map((t) => t.name))
  const ids = new Set(head.refs.map((r) => r.id))
  const enums = new Set(head.enums.map((e) => e.name))
  const schema: Schema = {
    tables: [...head.tables.map(withRemovedColumns), ...base.tables.filter((t) => !names.has(t.name))],
    refs: [...head.refs, ...base.refs.filter((r) => !ids.has(r.id))],
    enums: [...head.enums, ...base.enums.filter((e) => !enums.has(e.name))],
    groups: [...head.groups, ...base.groups.filter((g) => !head.groups.includes(g))],
  }
  // A column keeps its type name when its enum gets or loses a value, so the files show no
  // change on the column. The diagram marks it, because the values it can hold changed.
  for (const e of diff.enums) {
    if (e.kind !== 'changed') continue
    for (const { table, column } of enumUses(schema, e.name)) {
      const key = `${table}.${column}`
      if (marks.columns.has(key)) continue
      marks.columns.set(key, { kind: 'changed', key: column, name: column, detail: `values of ${e.name}: ${enumWords(e)}`, fields: [], maybeRenamed: null })
      if (!marks.tables.has(table)) marks.enumTables.add(table)
    }
  }
  return { schema, marks }
}

// Only what changed: the tables with a change, the tables that use a changed enum, the links
// that changed, and the table at the other end of each of those links.
export function changedPart(schema: Schema, marks: Marks): Schema {
  const refs = schema.refs.filter((r) => marks.links.has(r.id))
  const ends = new Set(refs.flatMap((r) => [r.from.table, r.to.table]))
  return { ...schema, tables: schema.tables.filter((t) => marks.tables.has(t.name) || marks.enumTables.has(t.name) || ends.has(t.name)), refs }
}

// A card in the changes view. A new or removed table shows every column. A changed table shows
// its changed columns and counts the rest. A table that is only the end of a link shows its name.
export function changeRows(table: Table, marks: Marks): CardRow[] {
  const change = marks.tables.get(table.name)
  if (!change && !marks.enumTables.has(table.name)) return []
  const row = (column: Column): CardRow => ({ label: column.name, column })
  if (change && change.kind !== 'changed') return table.columns.map(row)
  const changed = table.columns.filter((c) => marks.columns.has(`${table.name}.${c.name}`))
  const rest = table.columns.length - changed.length
  const count = (n: number, one: string, many: string) => (n ? [{ label: `${n} ${n === 1 ? one : many} changed`, column: null, aside: true }] : [])
  return [
    ...changed.map(row),
    ...(rest ? [{ label: `… ${rest} unchanged column${rest === 1 ? '' : 's'}`, column: null, aside: true }] : []),
    ...count(change?.indexes.length ?? 0, 'index', 'indexes'),
    ...count(change?.checks.length ?? 0, 'check', 'checks'),
  ]
}

export const isEmpty = (diff: SchemaDiff) => diff.tables.length === 0 && diff.enums.length === 0
