import { expect, test } from 'vitest'
import { changeRows, changedPart, diffSchemas, isEmpty, mergeSchemas } from './diff'
import { parseDbml } from './schema'

function schema(source: string) {
  const parsed = parseDbml(source)
  if ('errors' in parsed) throw new Error(parsed.errors[0].message)
  return parsed.schema
}
const diff = (base: string, head: string) => diffSchemas(schema(base), schema(head))
const table = (base: string, head: string, name = 't') => diff(base, head).tables.find((t) => t.name === name)!
const lines = (items: { kind: string; name: string }[]) => items.map((i) => `${i.kind} ${i.name}`)

const BASE = `
Enum status { Open
  Closed }
Table parent { id int [pk] }
Table t {
  id int [pk]
  parent_id int
  amount int [not null]
  state status
  Checks { \`amount > 0\` [name: 'ck_amount'] }
  Indexes { parent_id [type: btree, name: 'ix_parent'] }
}
Ref: parent.id < t.parent_id [delete: restrict]
`

test('a file compared with itself has no changes', () => {
  expect(isEmpty(diff(BASE, BASE))).toBe(true)
})

test('order is ignored', () => {
  const moved = BASE.replace('  parent_id int\n  amount int [not null]', '  amount int [not null]\n  parent_id int').replace('Open\n  Closed', 'Closed\n  Open')
  expect(isEmpty(diff(BASE, moved))).toBe(true)
})

test('an added and a removed table', () => {
  const tables = diff(BASE, BASE.replace('Table parent { id int [pk] }', 'Table parent { id int [pk] }\nTable extra { id int [pk]\n note text }')).tables
  expect(lines(tables)).toEqual(['added extra'])
  expect(lines(tables[0].columns)).toEqual(['added id', 'added note'])
  expect(lines(diff(BASE, BASE.replace('Table parent { id int [pk] }', '').replace(/Ref.*/, '')).tables)).toEqual(['changed t', 'removed parent'])
})

test('a changed column lists each fact that differs', () => {
  const t = table(BASE, BASE.replace('amount int [not null]', "amount numeric [default: 0, note: 'in MYR']"))
  expect(t.columns).toHaveLength(1)
  expect(t.columns[0].kind).toBe('changed')
  expect(t.columns[0].fields).toEqual([
    { field: 'type', before: 'int', after: 'numeric' },
    { field: 'not null', before: 'yes', after: 'no' },
    { field: 'default', before: 'none', after: '0' },
    { field: 'note', before: '', after: 'in MYR' },
  ])
})

test('one column gone and one of the same shape added may be a rename', () => {
  const t = table(BASE, BASE.replace('amount int [not null]', 'total int [not null]').replace('amount > 0', 'total > 0'))
  expect(t.columns.map((c) => `${c.kind} ${c.name} ${c.maybeRenamed}`)).toEqual(['added total amount', 'removed amount total'])
})

test('two candidates of the same shape give no rename guess', () => {
  const t = table(BASE, BASE.replace('parent_id int\n', 'a int\n  b int\n').replace(/Ref.*/, '').replace(/Indexes.*/, ''))
  expect(t.columns.every((c) => c.maybeRenamed === null)).toBe(true)
})

test('indexes and checks match by name', () => {
  const t = table(BASE, BASE.replace("parent_id [type: btree, name: 'ix_parent']", "(parent_id, amount) [unique, type: btree, name: 'ix_parent']\n amount [name: 'ix_amount']").replace('amount > 0', 'amount >= 0'))
  expect(lines(t.indexes)).toEqual(['changed ix_parent', 'added ix_amount'])
  expect(t.indexes[0].fields.map((f) => f.field)).toEqual(['columns', 'unique'])
  expect(t.checks[0].fields).toEqual([{ field: 'expression', before: 'amount > 0', after: 'amount >= 0' }])
})

test('a link belongs to the table that holds the foreign key', () => {
  const rule = table(BASE, BASE.replace('delete: restrict', 'delete: cascade'))
  expect(rule.links[0].fields).toEqual([{ field: 'on delete', before: 'restrict', after: 'cascade' }])
  const gone = diff(BASE, BASE.replace(/Ref.*/, ''))
  expect(lines(gone.tables)).toEqual(['changed t'])
  expect(lines(gone.tables[0].links)).toEqual(['removed parent_id → parent.id'])
  const oneToOne = table(BASE, BASE.replace('parent.id < t.parent_id', 'parent.id - t.parent_id'))
  expect(oneToOne.links[0].fields).toEqual([{ field: 'cardinality', before: 'one to many', after: 'one to one' }])
})

test('a table note and group are compared', () => {
  const t = table(BASE, BASE.replace('  id int [pk]\n  parent_id', "  Note: 'triggers: trg_guard'\n  id int [pk]\n  parent_id") + '\nTableGroup money { t }')
  expect(t.fields.map((f) => f.field)).toEqual(['group', 'note'])
})

test('enum values added and removed', () => {
  const d = diff(BASE, BASE.replace('Closed }', 'Paid }\nEnum fresh { A }'))
  expect(d.enums).toEqual([
    { kind: 'changed', name: 'status', added: ['Paid'], removed: ['Closed'] },
    { kind: 'added', name: 'fresh', added: ['A'], removed: [] },
  ])
})

const merged = (base: string, head: string) => {
  const [b, h] = [schema(base), schema(head)]
  return mergeSchemas(b, h, diffSchemas(b, h))
}

test('the merged schema puts a removed column back where it was', () => {
  const { schema: all, marks } = merged(BASE, BASE.replace('  amount int [not null]\n', '').replace(/Checks.*/, '').replace('state status', 'state status\n  extra int'))
  expect(all.tables.find((t) => t.name === 't')!.columns.map((c) => c.name)).toEqual(['id', 'parent_id', 'amount', 'state', 'extra'])
  expect(marks.columns.get('t.amount')!.kind).toBe('removed')
  expect(marks.columns.get('t.extra')!.kind).toBe('added')
  expect(marks.columns.has('t.id')).toBe(false)
})

test('the merged schema keeps a removed table and its link', () => {
  const { schema: all, marks } = merged(BASE, BASE.replace(/Table t \{[^]*?\n\}\n/, '').replace(/Ref.*/, ''))
  expect(all.tables.map((t) => t.name)).toEqual(['parent', 't'])
  expect(all.refs).toHaveLength(1)
  expect(marks.tables.get('t')!.kind).toBe('removed')
  expect(marks.links.get(all.refs[0].id)!.kind).toBe('removed')
})

test('the changes view holds the changed tables and the other end of a changed link', () => {
  const head = BASE.replace('Table parent { id int [pk] }', 'Table parent { id int [pk] }\nTable other { id int [pk] }\nTable lone { id int [pk] }') + 'Ref: other.id < t.state\n'
  const { schema: all, marks } = merged(BASE + 'Table other { id int [pk] }\nTable lone { id int [pk] }\n', head)
  const part = changedPart(all, marks)
  expect(part.tables.map((t) => t.name)).toEqual(['other', 't'])
  expect(part.refs.map((r) => r.id)).toEqual(['other.id->t.state'])
})

test('a changed table shows its changed columns and counts the rest', () => {
  const { schema: all, marks } = merged(BASE, BASE.replace('amount int [not null]', 'amount numeric').replace("name: 'ix_parent']", "name: 'ix_parent']\n amount [name: 'ix_amount']"))
  const rows = changeRows(all.tables.find((t) => t.name === 't')!, marks)
  expect(rows.map((r) => r.label)).toEqual(['amount', '… 3 unchanged columns', '1 index changed'])
  expect(changeRows(all.tables.find((t) => t.name === 'parent')!, marks)).toEqual([])
})

test('a column of an enum that got a value is marked, and its table joins the changes view', () => {
  const { schema: all, marks } = merged(BASE, BASE.replace('Closed }', 'Closed\n  Held }'))
  expect(marks.columns.get('t.state')!.detail).toBe('values of status: +Held')
  expect(marks.enumTables.has('t')).toBe(true)
  expect(changedPart(all, marks).tables.map((t) => t.name)).toEqual(['t'])
  expect(changeRows(all.tables.find((t) => t.name === 't')!, marks).map((r) => r.label)).toEqual(['state', '… 3 unchanged columns'])
})
