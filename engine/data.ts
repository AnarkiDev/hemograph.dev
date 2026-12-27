/** One symbol: columns of `cap` values each, in the order open, high, low, close, indicators. */
export interface Series {
  columns: Float32Array
  cap: number
  indicators: number
  len: number
}

export const OPEN = 0, HIGH = 1, LOW = 2, CLOSE = 3, FIRST = 4
/** Room for candles that arrive while streaming. */
const SPARE = 4000

function random(seed: number) {
  let s = seed
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Daily candles from a seeded random walk. Indicators are EMAs, each followed by bands around it. */
export function makeSeries(seed: number, candles: number, indicators: number): Series {
  const cap = candles + SPARE
  const columns = new Float32Array(cap * (FIRST + indicators))
  const next = random(seed)
  let price = 100 + next() * 50
  for (let i = 0; i < cap; i++) {
    const open = price
    price = Math.max(5, price * (1 + (next() - 0.4995) * 0.03) + (120 - price) * 0.0005)
    columns[i] = open
    columns[HIGH * cap + i] = Math.max(open, price) * (1 + next() * 0.008)
    columns[LOW * cap + i] = Math.min(open, price) * (1 - next() * 0.008)
    columns[CLOSE * cap + i] = price
  }
  for (let k = 0; k < indicators; k++) {
    const alpha = 2 / (6 + Math.floor(k / 3) * 5)
    const band = 1 + [0, 1, -1][k % 3] * (0.02 + k * 0.0004)
    let ema = columns[CLOSE * cap]
    for (let i = 0; i < cap; i++) {
      ema += (columns[CLOSE * cap + i] - ema) * alpha
      columns[(FIRST + k) * cap + i] = ema * band
    }
  }
  return { columns, cap, indicators, len: candles }
}

/** A live tick: the last candle and its indicators move. Every 30th tick opens a new candle. */
export function tick(s: Series, n: number) {
  if (n % 30 === 29 && s.len < s.cap) s.len++
  const i = s.len - 1
  const { columns: c, cap } = s
  const nudge = 1 + Math.sin(n * 0.7) * 0.0008
  const close = (c[CLOSE * cap + i] *= nudge)
  if (close > c[HIGH * cap + i]) c[HIGH * cap + i] = close
  if (close < c[LOW * cap + i]) c[LOW * cap + i] = close
  for (let k = 0; k < s.indicators; k++) c[(FIRST + k) * cap + i] *= 1 + (nudge - 1) / (k + 2)
}

export const dateAt = (i: number) => new Date(Math.max(0, i) * 864e5).toISOString().slice(0, 10)

export const COLORS = {
  grid: '#262b33', up: '#26a69a', down: '#ef5350', cross: '#c8ced8', text: '#8b93a1', background: '#0f1216',
  lines: ['#4c9aff', '#ffb020', '#b57bff', '#36d399', '#ff7ab6', '#7dd3fc', '#facc15', '#fb923c', '#a3e635', '#22d3ee', '#e879f9', '#94a3b8'],
}

/** Space for labels, in CSS pixels. */
export const RIGHT = 46, BOTTOM = 16
