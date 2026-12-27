import ELK, { type ElkNode, type ElkExtendedEdge, type ElkPort } from 'elkjs/lib/elk.bundled.js'
import type { Column, Ref, Table } from './schema'

// Card metrics. Rows carry 12px type, so 22px keeps them readable at a 0.8 zoom.
export const CARD_WIDTH = 300
// Two lines: the table name, then its group.
export const HEADER_HEIGHT = 48
export const ROW_HEIGHT = 22
export const CARD_PADDING = 8

// A line on a card: one of the table's columns, or on a neighbour card the columns of the
// link that brought it into the view.
export interface CardRow {
  label: string
  column: Column | null
  // A line that is not a column or a link, such as a count of unchanged columns.
  aside?: boolean
}

export interface Placed {
  table: Table
  rows: CardRow[]
  x: number
  y: number
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

export interface RoutedEdge {
  ref: Ref
  // From the parent's card to the child's.
  points: Point[]
}

export interface Layout {
  nodes: Placed[]
  edges: RoutedEdge[]
  // Links from a table to itself that are marked on their row and not drawn as an edge.
  selfRefs: Ref[]
  labels: { x: number; y: number; text: string }[]
  width: number
  height: number
}

export const isKeyColumn = (name: string, pk: boolean) => pk || name.endsWith('_id')

export const rowCentre = (i: number) => HEADER_HEIGHT + i * ROW_HEIGHT + ROW_HEIGHT / 2 + CARD_PADDING / 2

export const cardHeight = (rows: CardRow[]) => (rows.length ? HEADER_HEIGHT + rows.length * ROW_HEIGHT + CARD_PADDING : HEADER_HEIGHT)

// Keys only keeps the primary key, the *_id columns, every column a shown link uses and the
// columns `keep` asks for.
export function columnRows(table: Table, refs: Ref[], compact: boolean, keep: (column: string) => boolean = () => false): CardRow[] {
  const linked = new Set(refs.flatMap((r) => [r.from, r.to]).filter((e) => e.table === table.name).flatMap((e) => e.columns))
  const columns = compact ? table.columns.filter((c) => isKeyColumn(c.name, c.pk) || linked.has(c.name) || keep(c.name)) : table.columns
  return columns.map((column) => ({ label: column.name, column }))
}

// Where a link meets a card: the row of its first column, or the header when the card does
// not show that column.
export function linkY(rows: CardRow[], columns: string[]): number {
  const i = rows.findIndex((r) => r.column?.name === columns[0])
  return i === -1 ? HEADER_HEIGHT / 2 : rowCentre(i)
}

const elk = new ELK()

// `aspect` is the width over the height of the window the drawing goes into. ELK packs the
// parts of the schema that no link joins towards that shape.
export async function layoutGraph(tables: Table[], refs: Ref[], rowsOf: (table: Table) => CardRow[], aspect = 1.6): Promise<Layout> {
  const rows = new Map(tables.map((t) => [t.name, rowsOf(t)]))
  const ports = new Map<string, Map<string, ElkPort>>(tables.map((t) => [t.name, new Map()]))
  // ELK keeps a port where it is put, so each link leaves and enters at its own column's row.
  const port = (table: string, columns: string[], side: 'EAST' | 'WEST') => {
    const y = linkY(rows.get(table)!, columns)
    const id = `${table}:${side}:${y}`
    ports.get(table)!.set(id, { id, x: side === 'EAST' ? CARD_WIDTH : 0, y, width: 0, height: 0, layoutOptions: { 'elk.port.side': side } })
    return id
  }
  const edges = refs.map((r) => ({
    id: r.id,
    sources: [port(r.from.table, r.from.columns, 'EAST')],
    targets: [port(r.to.table, r.to.columns, r.from.table === r.to.table ? 'EAST' : 'WEST')],
  }))
  const graph: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.layered.spacing.nodeNodeBetweenLayers': '90',
      'elk.spacing.nodeNode': '40',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.aspectRatio': String(aspect),
    },
    children: tables.map((t) => ({
      id: t.name,
      width: CARD_WIDTH,
      height: cardHeight(rows.get(t.name)!),
      ports: [...ports.get(t.name)!.values()],
      layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
    })),
    edges,
  }
  const out = await elk.layout(graph)
  const byName = new Map(tables.map((t) => [t.name, t]))
  const nodes: Placed[] = (out.children ?? []).map((n) => ({
    table: byName.get(n.id)!,
    rows: rows.get(n.id)!,
    x: n.x ?? 0,
    y: n.y ?? 0,
    width: n.width ?? CARD_WIDTH,
    height: n.height ?? 0,
  }))
  const byId = new Map(refs.map((r) => [r.id, r]))
  const routed: RoutedEdge[] = ((out.edges ?? []) as ElkExtendedEdge[]).map((e) => {
    const s = e.sections?.[0]
    const points = s ? [s.startPoint, ...(s.bendPoints ?? []), s.endPoint] : []
    return { ref: byId.get(e.id)!, points }
  })
  return { nodes, edges: routed, selfRefs: [], labels: [], width: out.width ?? 0, height: out.height ?? 0 }
}
