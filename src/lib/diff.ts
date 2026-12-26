import { relationWords } from './graph'
import type { Check, Column, Index, Ref, Schema, Table } from './schema'

export type ChangeKind = 'added' | 'removed' | 'changed'

export interface FieldChange {
  field: string
  before: string
  after: string
}

// One column, index, check or link that differs between the two files.
export interface ItemChange {
  kind: ChangeKind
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
  const item = (k: ChangeKind, t: T, fields: FieldChange[] = []): ItemChange => ({ kind: k, name: kind.name(t), detail: kind.detail(t), fields, maybeRenamed: null })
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

export const isEmpty = (diff: SchemaDiff) => diff.tables.length === 0 && diff.enums.length === 0
