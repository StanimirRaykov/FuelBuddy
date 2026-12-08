// Turns the OCR text of a fuel receipt into litres, price per litre, total,
// fuel type and date. Pure functions only, so it can be tested with plain node.
//
// Strategy:
// 1. Pull every decimal number out of every line, remembering which line and
//    which position in that line it came from.
// 2. Score candidates for each field: learned station patterns first, then
//    keywords on the line, then plausible value ranges.
// 3. Prefer the combination where litres × price ≈ total. On a fuel receipt
//    that single check rules out almost every misread.

export const FIELDS = ['litres', 'price', 'total']

const STATIONS = [
  ['shell', /shell|шел/i],
  ['omv', /\bomv\b|омв/i],
  ['lukoil', /lukoil|лукойл/i],
  ['eko', /\beko\b|\bеко\b/i],
  ['petrol', /\bpetrol\s*(ad|ад)\b|петрол\s*ад/i],
  ['rompetrol', /rompetrol|ромпетрол/i],
  ['gazprom', /gazprom|газпром/i],
  ['avia', /\bavia\b|авиа/i],
  ['bulmarket', /bulmarket|булмаркет/i],
]

// Whole-word match that also works for Cyrillic (\b only understands ASCII letters).
const word = (source) => new RegExp(`(?<![\\p{L}\\d])(?:${source})(?![\\p{L}])`, 'iu')

const FUELS = [
  // [fuel type, pattern] — checked in order, first match wins
  ['LPG', word('lpg|autogas|пропан|пропан-бутан|газ|gaz')],
  ['Diesel', word('diesel|дизел|дт|dt|д\\.т\\.?|gasoil')],
  ['Petrol', word('[aа]\\s?9[58]|10[02]|бензин|benzin|petrol|unleaded|super\\s?9[58]|9[58]\\s?[hн]?')],
]

const KEYWORDS = {
  litres: /(\d\s*(l|л)\b|\blitre|\bliter|литр|\bqty\b|количество|\bкол\.?)/i,
  price: /(\/\s*(l|л)\b|\bцена\b|ед\.?\s*цена|\bprice\b|\bunit\b|eur\s*\/|€\s*\/)/i,
  total: /(общо|обща сума|\bсума\b|\btotal\b|за плащане|\bплатено\b|\bamount\b|\bsum\b|в брой|карта|\bcard\b)/i,
}

// Lines whose numbers are never litres, price or the fuel total. Discounts are
// ignored on purpose: the fill is logged at pump price × litres.
const SKIP_LINE = /(отстъпка|намаление|discount|rabat|ддс|\bvat\b|\btax\b|бонус|точки|points|еик|ид\.?\s*№|transaction|транзакция|телефон|hotline)/i

const NUMBER = /\d{1,4}(?:[ .]\d{3})*[.,]\d{1,3}|\d+/g
const MULTIPLY = /(\d+[.,]\d{1,3})\s*(?:l|л)?\s*[x×*хX]\s*(\d+[.,]\d{1,3})/
const DATE = /(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?:[^\d]{1,3}(\d{1,2})[:.](\d{2}))?/

const toNumber = (raw) => {
  let text = raw.replace(/\s/g, '')
  // "1.234,56" → "1234.56"; "42,50" → "42.50"
  if (/,\d{1,3}$/.test(text)) text = text.replace(/\./g, '').replace(',', '.')
  return Number(text)
}

const decimalsOf = (raw) => {
  const match = raw.match(/[.,](\d+)$/)
  return match ? match[1].length : 0
}

export const normaliseLine = (line) => line.replace(/\s+/g, ' ').trim()

/** A line with its numbers removed — the "shape" of the line, used for learning. */
export const labelOf = (line) =>
  normaliseLine(
    line
      .toLowerCase()
      .replace(NUMBER, ' ')
      .replace(/[^\p{L}%/€]+/gu, ' '),
  )

/** The receipt's station, from brand names near the top, or the first line with letters. */
export function stationKeyOf(lines) {
  const head = lines.slice(0, 10).join(' ')
  for (const [key, pattern] of STATIONS) {
    if (pattern.test(head)) return key
  }
  const first = lines.find((line) => /\p{L}{3,}/u.test(line))
  return first ? labelOf(first).slice(0, 40) || 'unknown' : 'unknown'
}

export function splitLines(text) {
  return text
    .split(/\r?\n/)
    .map(normaliseLine)
    .filter((line) => line.length > 0)
}

/** Every number in the text, with the line and position it came from. */
export function extractNumbers(lines) {
  const numbers = []
  lines.forEach((line, lineIndex) => {
    if (SKIP_LINE.test(line)) return
    // Skip dates and times so 08.12 or 14:35 are never read as money.
    const cleaned = line.replace(DATE, (m) => ' '.repeat(m.length)).replace(/\d{1,2}:\d{2}(:\d{2})?/g, (m) => ' '.repeat(m.length))
    const matches = [...cleaned.matchAll(NUMBER)]
    matches.forEach((match, position) => {
      // "-1,44" is a refund or discount, never an amount we want.
      if (/[-−–]\s*$/.test(cleaned.slice(0, match.index))) return
      const value = toNumber(match[0])
      if (Number.isFinite(value)) {
        numbers.push({ value, raw: match[0], decimals: decimalsOf(match[0]), lineIndex, position })
      }
    })
  })
  return numbers
}

const patternKey = (lineIndex, position, lines) => `${labelOf(lines[lineIndex])}#${position}`

const plausible = {
  litres: (n) => n.value >= 1 && n.value <= 250 && n.decimals >= 1,
  price: (n) => n.value >= 0.3 && n.value <= 6 && n.decimals >= 2,
  total: (n) => n.value >= 1 && n.value <= 2000 && n.decimals === 2,
}

/**
 * Scores each number for each field.
 * learned: [{ field, label, hits }] for this station (label = "<line shape>#<position>").
 */
function scoreCandidates(lines, numbers, learned) {
  const learnedByField = {}
  for (const pattern of learned) {
    if (!learnedByField[pattern.field]) learnedByField[pattern.field] = new Map()
    learnedByField[pattern.field].set(pattern.label, pattern.hits ?? 1)
  }

  const scored = {}
  for (const field of FIELDS) {
    scored[field] = numbers
      .filter((n) => plausible[field](n))
      .map((n) => {
        const line = lines[n.lineIndex]
        let score = 0
        const learnedHits = learnedByField[field]?.get(patternKey(n.lineIndex, n.position, lines))
        if (learnedHits) score += 50 + Math.min(learnedHits, 10) * 5
        if (KEYWORDS[field].test(line)) score += 8
        if (field === 'price' && n.decimals === 3) score += 3
        if (field === 'litres' && /\d\s*(l|л)\b/i.test(line)) score += 4
        if (field === 'total' && /(eur|€|лв|bgn)/i.test(line)) score += 2
        return { ...n, score }
      })
  }

  // "42.50 x 1.959" — the classic pump line
  lines.forEach((line, lineIndex) => {
    const match = line.match(MULTIPLY)
    if (!match) return
    const a = toNumber(match[1])
    const b = toNumber(match[2])
    const [litres, price] = a > b ? [a, b] : [b, a]
    for (const [field, value] of [['litres', litres], ['price', price]]) {
      const hit = scored[field].find((n) => n.lineIndex === lineIndex && Math.abs(n.value - value) < 0.0005)
      if (hit) hit.score += 10
    }
  })

  return scored
}

const top = (list, count) => [...list].sort((l, r) => r.score - l.score).slice(0, count)
const round = (value, digits) => Number(value.toFixed(digits))

/** Picks the best litres / price / total, preferring litres × price ≈ total. */
function chooseAmounts(scored) {
  const litresList = top(scored.litres, 12)
  const priceList = top(scored.price, 12)
  const totalList = top(scored.total, 12)

  let best = null
  for (const litres of litresList) {
    for (const price of priceList) {
      if (litres === price || (litres.lineIndex === price.lineIndex && litres.position === price.position)) continue
      for (const total of totalList) {
        const expected = litres.value * price.value
        const error = Math.abs(expected - total.value) / total.value
        if (error > 0.02) continue
        const score = litres.score + price.score + total.score + (1 - error / 0.02) * 20
        if (!best || score > best.score) best = { litres, price, total, score, consistent: true }
      }
    }
  }
  if (best) return best

  // No consistent triple: take the best of each and derive what we can.
  const litres = litresList[0] ?? null
  const price = priceList[0] ?? null
  const total = totalList[0] ?? null
  return { litres, price, total, score: 0, consistent: false }
}

function findFuel(lines) {
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]
    for (const [fuelType, pattern] of FUELS) {
      if (pattern.test(line)) {
        const grade = normaliseLine(
          line
            .replace(NUMBER, (m) => (/[.,]/.test(m) ? ' ' : m))
            .replace(/\b(l|л|eur|€|лв|bgn|x|×)\b/gi, ' ')
            .replace(/[=*]/g, ' ')
            .replace(/(?:pump|колонка|кол\.)\s*\d+/giu, ' '),
        )
        return { fuelType, fuelGrade: grade.slice(0, 40), lineIndex }
      }
    }
  }
  return { fuelType: null, fuelGrade: null, lineIndex: null }
}

function findDate(lines) {
  for (const line of lines) {
    const match = line.match(DATE)
    if (!match) continue
    const [, d, m, y, hh, mm] = match
    const year = y.length === 2 ? 2000 + Number(y) : Number(y)
    const month = Number(m)
    const day = Number(d)
    if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2100) continue
    const pad = (n) => String(n).padStart(2, '0')
    const time = hh !== undefined ? `${pad(Number(hh))}:${mm}` : '12:00'
    return `${year}-${pad(month)}-${pad(day)}T${time}`
  }
  return null
}

/**
 * Main entry point.
 * @param {string} text OCR output
 * @param {Array<{field: string, label: string, hits: number}>} learned patterns for this station
 */
export function parseReceipt(text, learned = []) {
  const lines = splitLines(text)
  const numbers = extractNumbers(lines)
  const scored = scoreCandidates(lines, numbers, learned)
  const choice = chooseAmounts(scored)

  let litres = choice.litres?.value ?? null
  let price = choice.price?.value ?? null
  let total = choice.total?.value ?? null

  // Fill in a missing value from the other two.
  if (!choice.consistent) {
    if (litres === null && price !== null && total !== null) litres = round(total / price, 2)
    else if (price === null && litres !== null && total !== null) price = round(total / litres, 3)
    else if (litres !== null && price !== null) total = round(litres * price, 2)
  }

  const fuel = findFuel(lines)

  return {
    station: stationKeyOf(lines),
    lines,
    litres,
    price,
    total,
    fuelType: fuel.fuelType,
    fuelGrade: fuel.fuelGrade,
    filledAt: findDate(lines),
    consistent: choice.consistent,
    sources: {
      litres: choice.litres ? { lineIndex: choice.litres.lineIndex, position: choice.litres.position } : null,
      price: choice.price ? { lineIndex: choice.price.lineIndex, position: choice.price.position } : null,
      total: choice.total ? { lineIndex: choice.total.lineIndex, position: choice.total.position } : null,
    },
  }
}

/**
 * After the user saves, works out which receipt line held each final value,
 * so next time the same station's receipt is read the same way.
 * Returns [{ field, label }]. Fields whose final value isn't on the receipt are skipped.
 */
export function lessonsFrom(parsed, finalValues) {
  const numbers = extractNumbers(parsed.lines)
  const lessons = []
  for (const field of FIELDS) {
    const target = finalValues[field]
    if (target === null || target === undefined || !Number.isFinite(Number(target))) continue
    const tolerance = field === 'price' ? 0.0005 : 0.005
    const matches = numbers.filter((n) => Math.abs(n.value - Number(target)) <= tolerance)
    if (matches.length === 0) continue
    // Prefer the line the parser already chose; otherwise the first match.
    const chosen = parsed.sources[field]
    const match = matches.find((n) => chosen && n.lineIndex === chosen.lineIndex && n.position === chosen.position) ?? matches[0]
    lessons.push({ field, label: patternKey(match.lineIndex, match.position, parsed.lines) })
  }
  return lessons
}
