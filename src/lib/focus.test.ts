import { expect, test } from 'vitest'
import { focusLayout, neighboursOf } from './focus'
import { visibleGraph } from './graph'
import { HEADER_HEIGHT, linkY, type Layout } from './layout'
import { parseDbml, type Schema } from './schema'

function parse(source: string): Schema {
  const result = parseDbml(source)
  if ('errors' in result) throw new Error(result.errors[0].message)
  return result.schema
}
const table = (s: Schema, name: string) => s.tables.find((t) => t.name === name)!
const names = (side: { table: { name: string } }[]) => side.map((n) => n.table.name)

const loans = parse(`
Table members { id int [pk] }
Table loans { id int [pk]
  member_id int
  guarantor_id int }
Table renewals { id int [pk]
  loan_id int
  note text
  replaces_id int }
Table notices { id int [pk]
  renewal_id int }
Ref: members.id < loans.member_id
Ref: members.id < loans.guarantor_id
Ref: loans.id < renewals.loan_id
Ref: renewals.id < renewals.replaces_id
Ref: renewals.id < notices.renewal_id
`)

test('splits the neighbours into parents, children and links to itself', () => {
  const n = neighboursOf(table(loans, 'renewals'), loans.tables, loans.refs)
  expect(names(n.parents)).toEqual(['loans'])
  expect(names(n.children)).toEqual(['notices'])
  expect(n.selfRefs.map((r) => r.to.columns)).toEqual([['replaces_id']])
})

test('a table that is both parent and child appears once, with its links both ways', () => {
  const s = parse(`
Table a { id int [pk]
  b_id int }
Table b { id int [pk]
  a_id int }
Ref: b.id < a.b_id
Ref: a.id < b.a_id
`)
  const layout = focusLayout(table(s, 'a'), s.tables, s.refs, false)
  expect(layout.nodes.map((n) => n.table.name)).toEqual(['b', 'a'])
  expect(layout.edges).toHaveLength(2)
})

test('a child written first in a Ref is still the child', () => {
  const s = parse('Table p { id int [pk] }\nTable c { p_id int }\nRef: c.p_id > p.id')
  expect(s.refs[0].from.table).toBe('p')
  expect(s.refs[0].to.table).toBe('c')
})

// Every edge ends on the edge of a card, at the row of its column when the card shows it.
function expectEndsOnRows(layout: Layout) {
  for (const { ref, points } of layout.edges) {
    for (const [end, point] of [[ref.from, points[0]], [ref.to, points[points.length - 1]]] as const) {
      const node = layout.nodes.find((n) => n.table.name === end.table)!
      expect([node.x, node.x + node.width]).toContain(point.x)
      const y = point.y - node.y
      if (node.rows.some((r) => r.column?.name === end.columns[0])) expect(y).toBe(linkY(node.rows, end.columns))
      else expect(y).toBeLessThan(HEADER_HEIGHT)
    }
  }
}

test('links meet the row of their column', () => {
  const layout = focusLayout(table(loans, 'loans'), loans.tables, loans.refs, false)
  expect(layout.edges).toHaveLength(3)
  expectEndsOnRows(layout)
})

test('keys only keeps a linking column whose name is not a key', () => {
  const s = parse('Table p { code text [pk] }\nTable c { id int [pk]\n  p_code text\n  note text }\nRef: p.code < c.p_code')
  const root = focusLayout(table(s, 'c'), s.tables, s.refs, true).nodes.find((n) => n.table.name === 'c')!
  expect(root.rows.map((r) => r.label)).toEqual(['id', 'p_code'])
})

function crossesCard(layout: Layout): string[] {
  const hits: string[] = []
  for (const { ref, points } of layout.edges) {
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]]
      for (const n of layout.nodes) {
        const inX = Math.max(a.x, b.x) > n.x && Math.min(a.x, b.x) < n.x + n.width
        const inY = Math.max(a.y, b.y) > n.y && Math.min(a.y, b.y) < n.y + n.height
        if (inX && inY) hits.push(`${ref.id} over ${n.table.name}`)
      }
    }
  }
  return hits
}

test('many children wrap into two columns, and no link runs over a card', () => {
  const children = Array.from({ length: 22 }, (_, i) => `Table c${i} { id int [pk]\n  root_id int\n  other_root_id int }\nRef: root.id < c${i}.root_id\n${i % 5 ? '' : `Ref: root.id < c${i}.other_root_id`}`)
  const s = parse(`Table root { id int [pk] }\n${children.join('\n')}`)
  const layout = focusLayout(table(s, 'root'), s.tables, s.refs, false)
  expect(new Set(layout.nodes.map((n) => n.x)).size).toBe(3)
  expect(crossesCard(layout)).toEqual([])
  expectEndsOnRows(layout)
})

test('a one-hop focus leaves out links between two neighbours, and two hops show them', () => {
  const view = (hops: number) => visibleGraph(siblings, { focus: 'root', hops, hideAudit: true, groups: null, query: '' }).refs.map((r) => r.to.table)
  const siblings = parse('Table root { id int [pk] }\nTable a { id int [pk]\n  root_id int }\nTable b { root_id int\n  a_id int }\nRef: root.id < a.root_id\nRef: root.id < b.root_id\nRef: a.id < b.a_id')
  expect(view(1)).toEqual(['a', 'b'])
  expect(view(2)).toEqual(['a', 'b', 'b'])
})

test('a link that must stay is drawn when audit links are hidden', () => {
  const s = parseDbml('Table users { id int [pk] }\nTable t { id int [pk]\n created_by int\n updated_by int }\nRef: users.id < t.created_by\nRef: users.id < t.updated_by\n')
  if ('errors' in s) throw new Error(s.errors[0].message)
  const refs = (keepRefs?: (r: { id: string }) => boolean) => visibleGraph(s.schema, { focus: null, hops: 1, hideAudit: true, groups: null, query: '', keepRefs }).refs.map((r) => r.id)
  expect(refs()).toEqual([])
  expect(refs((r) => r.id.endsWith('created_by'))).toEqual(['users.id->t.created_by'])
})
