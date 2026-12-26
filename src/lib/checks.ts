import type { Column } from './schema'

const STRING = `'(?:[^']|'')*'`
// The lookbehind keeps a function call's brackets: upper(code)::text is not (code)::text.
const CASTS = new RegExp(`(${STRING})(?:::text\\b(?!\\[))?|(?<![\\w"])\\((\\w+)\\)::(text|numeric)\\b(?!\\[)`, 'g')

// A check as PostgreSQL prints it, without the casts it adds for itself: 'Paid'::text,
// (0)::numeric, and (code)::text on a column that is already text. Any other cast stays,
// because it can change the result. So does a number next to a division, where the cast
// decides between whole and decimal division.
export function readableCheck(expression: string, columns: Column[]): string {
  const isText = (name: string) => columns.some((c) => c.name === name && /^(text|varchar|character varying)\b/i.test(c.type))
  return expression.replace(CASTS, (cast: string, string: string | undefined, inner: string, type: string, at: number) => {
    if (string) return string
    if (type === 'text') return isText(inner) ? inner : cast
    const divides = /\/\s*$/.test(expression.slice(0, at)) || /^\s*\//.test(expression.slice(at + cast.length))
    return /^\d+$/.test(inner) && !divides ? inner : cast
  })
}
