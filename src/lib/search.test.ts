import { expect, test } from 'vitest'
import { matchesFilter } from './graph'
import { parseDbml } from './schema'
import { searchSchema } from './search'

const parsed = parseDbml(`
Enum renewal_status { Pending
  Voided }
Enum unused { Voided }
Table loans { id int [pk]
  member_id int }
Table loan_renewals { id int [pk]
  loan_id int
  status renewal_status }
Table old_loans { id int [pk] }
`)
if ('errors' in parsed) throw new Error(parsed.errors[0].message)
const schema = parsed.schema
const find = (query: string) => searchSchema(schema, query).map((h) => `${h.kind} ${h.detail} ${h.name}`)

test('an exact name comes first, then a start, then a later word', () => {
  expect(searchSchema(schema, 'loans').map((h) => h.name)).toEqual(['loans', 'old_loans'])
  expect(searchSchema(schema, 'LOAN').map((h) => h.name)).toEqual(['loans', 'loan_renewals', 'loan_id', 'old_loans'])
})

test('several words narrow a column by its table', () => {
  expect(find('loans memb')).toEqual(['column loans member_id'])
  expect(find('loans.member_id')).toEqual(['column loans member_id'])
})

test('a table name alone does not bring every column of the table', () => {
  expect(find('loan_renewals')).toEqual(['table loan loan_renewals'])
})

test('an enum value leads to each column that holds it', () => {
  expect(find('voided')).toEqual(['value loan_renewals.status Voided'])
})

test('no words lists every table, and an unknown word finds nothing', () => {
  expect(searchSchema(schema, ' ').map((h) => h.name)).toEqual(['loans', 'loan_renewals', 'old_loans'])
  expect(find('nothing')).toEqual([])
})

test('the filter matches a table by its name or a column', () => {
  const loans = schema.tables[0]
  expect(matchesFilter(loans, ' Member ')).toBe(true)
  expect(matchesFilter(loans, '')).toBe(true)
  expect(matchesFilter(loans, 'status')).toBe(false)
})
