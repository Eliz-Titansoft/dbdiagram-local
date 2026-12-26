import { expect, test } from 'vitest'
import { matchesFilter } from './graph'
import { parseDbml } from './schema'
import { searchSchema } from './search'

const parsed = parseDbml(`
Enum fix_status { Pending
  Voided }
Enum unused { Voided }
Table trades { id int [pk]
  customer_id int }
Table trade_fixes { id int [pk]
  trade_id int
  status fix_status }
Table old_trades { id int [pk] }
`)
if ('errors' in parsed) throw new Error(parsed.errors[0].message)
const schema = parsed.schema
const find = (query: string) => searchSchema(schema, query).map((h) => `${h.kind} ${h.detail} ${h.name}`)

test('an exact name comes first, then a start, then a later word', () => {
  expect(searchSchema(schema, 'trades').map((h) => h.name)).toEqual(['trades', 'old_trades'])
  expect(searchSchema(schema, 'TRADE').map((h) => h.name)).toEqual(['trades', 'trade_fixes', 'trade_id', 'old_trades'])
})

test('several words narrow a column by its table', () => {
  expect(find('trades cust')).toEqual(['column trades customer_id'])
  expect(find('trades.customer_id')).toEqual(['column trades customer_id'])
})

test('a table name alone does not bring every column of the table', () => {
  expect(find('trade_fixes')).toEqual(['table trade trade_fixes'])
})

test('an enum value leads to each column that holds it', () => {
  expect(find('voided')).toEqual(['value trade_fixes.status Voided'])
})

test('no words lists every table, and an unknown word finds nothing', () => {
  expect(searchSchema(schema, ' ').map((h) => h.name)).toEqual(['trades', 'trade_fixes', 'old_trades'])
  expect(find('nothing')).toEqual([])
})

test('the filter matches a table by its name or a column', () => {
  const trades = schema.tables[0]
  expect(matchesFilter(trades, ' Customer ')).toBe(true)
  expect(matchesFilter(trades, '')).toBe(true)
  expect(matchesFilter(trades, 'status')).toBe(false)
})
