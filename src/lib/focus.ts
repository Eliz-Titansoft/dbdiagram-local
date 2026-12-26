import type { Ref, Table } from './schema'
import { CARD_WIDTH, HEADER_HEIGHT, cardHeight, columnRows, linkY, rowCentre, type CardRow, type Layout, type Placed, type Point, type RoutedEdge } from './layout'

const CARD_GAP = 10
const LABEL_HEIGHT = 24
// Room for a crow's-foot marker between a card and the first vertical line beside it.
const MARKER_ROOM = 34
const LANE = 12
// Past this many cards a side wraps into a second column.
const MAX_STACK = 12

// A neighbour of the focused table with the links that join the two.
export interface Neighbour {
  table: Table
  asParent: Ref[]
  asChild: Ref[]
}

export interface Neighbourhood {
  parents: Neighbour[]
  children: Neighbour[]
  selfRefs: Ref[]
}

// Splits the tables around `root` into the ones it points at and the ones that reference it.
// A table that is both goes with the parents, and carries its links in both directions.
export function neighboursOf(root: Table, tables: Table[], refs: Ref[]): Neighbourhood {
  const byName = new Map<string, Neighbour>(tables.filter((t) => t !== root).map((t) => [t.name, { table: t, asParent: [], asChild: [] }]))
  const selfRefs: Ref[] = []
  for (const r of refs) {
    if (r.from.table === root.name && r.to.table === root.name) selfRefs.push(r)
    else if (r.to.table === root.name) byName.get(r.from.table)?.asParent.push(r)
    else if (r.from.table === root.name) byName.get(r.to.table)?.asChild.push(r)
  }
  const all = [...byName.values()]
  return {
    parents: all.filter((n) => n.asParent.length),
    children: all.filter((n) => !n.asParent.length && n.asChild.length),
    selfRefs,
  }
}

interface Card extends Neighbour {
  node: Placed
}

interface Joint {
  ref: Ref
  card: Card
  // Heights of the two ends, the card's and the focused table's.
  cardY: number
  rootY: number
}

// The focused table in the middle with its columns, what it points at on the left and what
// references it on the right. Only links that touch the focused table are drawn.
export function focusLayout(root: Table, tables: Table[], refs: Ref[], compact: boolean, keep?: (column: string) => boolean): Layout {
  const { parents, children, selfRefs } = neighboursOf(root, tables, refs)
  const rootRows = columnRows(root, refs, compact, keep)
  const rootNode: Placed = { table: root, rows: rootRows, x: 0, y: 0, width: CARD_WIDTH, height: cardHeight(rootRows) }
  const rowOnRoot = (n: Neighbour) => Math.min(...n.asParent.map((r) => linkY(rootRows, r.to.columns)), ...n.asChild.map((r) => linkY(rootRows, r.from.columns)))
  const inOrder = (side: Neighbour[]) =>
    [...side].sort((a, b) => rowOnRoot(a) - rowOnRoot(b) || a.table.group.localeCompare(b.table.group) || a.table.name.localeCompare(b.table.name))

  const left = stack(inOrder(parents))
  const right = stack(inOrder(children))
  const body = Math.max(rootNode.height, left.height, right.height)
  const top = (height: number) => LABEL_HEIGHT + (body - height) / 2
  rootNode.y = top(rootNode.height)
  for (const side of [left, right]) for (const card of side.columns.flat()) card.node.y += top(side.height)

  const leftJoints = joints(left.columns, rootNode)
  const rightJoints = joints(right.columns, rootNode)
  const leftWidth = sideWidth(left.columns.length, leftJoints)
  rootNode.x = leftWidth
  const width = leftWidth + CARD_WIDTH + sideWidth(right.columns.length, rightJoints)
  // Column 0 is the one nearest the focused table.
  const step = CARD_WIDTH + 2 * MARKER_ROOM
  left.columns.forEach((column, i) => column.forEach((c) => (c.node.x = leftWidth - gapWidth(leftJoints) - CARD_WIDTH - i * step)))
  right.columns.forEach((column, i) => column.forEach((c) => (c.node.x = leftWidth + CARD_WIDTH + gapWidth(rightJoints) + i * step)))

  const labels = []
  if (parents.length) labels.push({ x: Math.min(...left.columns.flat().map((c) => c.node.x)), y: top(left.height) - 12, text: `Points at (${parents.length})` })
  if (children.length) labels.push({ x: right.columns[0][0].node.x, y: top(right.height) - 12, text: `Referenced by (${children.length})` })

  return {
    nodes: [...left.columns.flat().map((c) => c.node), rootNode, ...right.columns.flat().map((c) => c.node)],
    edges: [...route(leftJoints, left.columns, rootNode, 'left'), ...route(rightJoints, right.columns, rootNode, 'right')],
    selfRefs,
    labels,
    width,
    height: LABEL_HEIGHT + body,
  }
}

// A neighbour shows its name, and the columns it holds that point at the focused table.
function neighbourRows(n: Neighbour): CardRow[] {
  return n.asChild.map((r) => ({
    label: r.to.columns.length > 1 ? `${r.to.columns[0]} +${r.to.columns.length - 1}` : r.to.columns[0],
    column: n.table.columns.find((c) => c.name === r.to.columns[0]) ?? null,
  }))
}

// Cards in one or two columns. Cards on the same line share its height, so the space between
// two lines is open across both columns and a link to the far column can pass through it.
function stack(side: Neighbour[]): { columns: Card[][]; height: number } {
  const lines = side.length > MAX_STACK ? Math.ceil(side.length / 2) : side.length
  const cards: Card[] = side.map((n) => {
    const rows = neighbourRows(n)
    return { ...n, node: { table: n.table, rows, x: 0, y: 0, width: CARD_WIDTH, height: cardHeight(rows) } }
  })
  const columns = [cards.slice(0, lines), cards.slice(lines)].filter((c) => c.length)
  let y = 0
  for (let i = 0; i < lines; i++) {
    const line = columns.flatMap((c) => c[i] ?? [])
    for (const card of line) card.node.y = y
    y += Math.max(...line.map((c) => c.node.height)) + CARD_GAP
  }
  return { columns, height: Math.max(0, y - CARD_GAP) }
}

function joints(columns: Card[][], root: Placed): Joint[] {
  return columns.flat().flatMap((card) => {
    const parents = [...card.asParent].sort((a, b) => linkY(root.rows, a.to.columns) - linkY(root.rows, b.to.columns))
    return [
      ...parents.map((ref, i) => ({
        ref,
        card,
        cardY: card.node.y + (HEADER_HEIGHT * (i + 1)) / (parents.length + 1),
        rootY: root.y + linkY(root.rows, ref.to.columns),
      })),
      ...card.asChild.map((ref, i) => ({ ref, card, cardY: card.node.y + rowCentre(i), rootY: root.y + linkY(root.rows, ref.from.columns) })),
    ]
  })
}

const rootRowsUsed = (all: Joint[]) => [...new Set(all.map((j) => j.rootY))].sort((a, b) => a - b)
const gapWidth = (all: Joint[]) => 2 * MARKER_ROOM + Math.max(0, rootRowsUsed(all).length - 1) * LANE
const sideWidth = (columns: number, all: Joint[]) => (columns ? gapWidth(all) + columns * CARD_WIDTH + (columns - 1) * 2 * MARKER_ROOM : 0)

// One vertical lane for each row of the focused table that has links, counted from the cards.
// Lanes nest: of the links that go down to their cards, a higher row takes a lane nearer the
// cards, and the links that go up mirror that. Links in the same order then never cross.
function lanes(all: Joint[]): Map<number, number> {
  const mean = (y: number) => {
    const cards = all.filter((j) => j.rootY === y).map((j) => j.cardY)
    return cards.reduce((a, b) => a + b, 0) / cards.length
  }
  const rows = rootRowsUsed(all)
  const up = rows.filter((y) => mean(y) < y).reverse()
  const down = rows.filter((y) => mean(y) >= y)
  return new Map([...up, ...down].map((y, i) => [y, i]))
}

function route(all: Joint[], columns: Card[][], root: Placed, side: 'left' | 'right'): RoutedEdge[] {
  const lane = lanes(all)
  // Away from the focused table is negative x on the left and positive on the right.
  const out = side === 'left' ? -1 : 1
  const rootX = side === 'left' ? root.x : root.x + root.width
  return all.map(({ ref, card, cardY, rootY }) => {
    const cardX = side === 'left' ? card.node.x + card.node.width : card.node.x
    const nearX = side === 'left' ? columns[0][0].node.x + CARD_WIDTH : columns[0][0].node.x
    const laneX = nearX - out * (MARKER_ROOM + lane.get(rootY)! * LANE)
    const path: Point[] = [{ x: rootX, y: rootY }, { x: laneX, y: rootY }]
    if (columns[0].includes(card)) {
      path.push({ x: laneX, y: cardY })
    } else {
      const openY = card.node.y - CARD_GAP / 2
      const farLaneX = cardX - out * MARKER_ROOM
      path.push({ x: laneX, y: openY }, { x: farLaneX, y: openY }, { x: farLaneX, y: cardY })
    }
    path.push({ x: cardX, y: cardY })
    return { ref, points: ref.from.table === root.table.name ? path : path.reverse() }
  })
}
