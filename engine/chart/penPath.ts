/** Paths for the Blood pen, as commands of `engine/pen.blood`. */

export const START = 0, MOVE = 1, LINE = 2, CURVE = 3, CLOSE = 4
const ROUND = 0.5522847498

/** Where path commands go. `x` and `y` are in the units of the caller. */
export interface Sink { move(x: number, y: number): void; line(x: number, y: number): void; curve(a: number, b: number, c: number, d: number, x: number, y: number): void; close(): void }

export function oval(s: Sink, cx: number, cy: number, rx: number, ry: number, turn: number, from: number, to: number, joined: boolean) {
  const sweep = Math.max(-2 * Math.PI, Math.min(2 * Math.PI, to - from))
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9)), each = sweep / n
  const k = (4 / 3) * Math.tan(each / 4), cos = Math.cos(turn), sin = Math.sin(turn)
  const put = (x: number, y: number) => [cx + x * rx * cos - y * ry * sin, cy + x * rx * sin + y * ry * cos] as const
  const first = put(Math.cos(from), Math.sin(from))
  if (joined) s.line(...first)
  else s.move(...first)
  for (let i = 0; i < n; i++) {
    const a = from + i * each, b = a + each
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b)
    s.curve(...put(ca - k * sa, sa + k * ca), ...put(cb + k * sb, sb - k * cb), ...put(cb, sb))
  }
}

export function boxed(s: Sink, x: number, y: number, w: number, h: number, radius = 0) {
  const r = Math.min(Math.abs(radius), Math.abs(w) / 2, Math.abs(h) / 2)
  if (!r) {
    s.move(x, y)
    s.line(x + w, y)
    s.line(x + w, y + h)
    s.line(x, y + h)
    return s.close()
  }
  const k = r * (1 - ROUND), X = x + w, Y = y + h
  s.move(x + r, y)
  s.line(X - r, y)
  s.curve(X - k, y, X, y + k, X, y + r)
  s.line(X, Y - r)
  s.curve(X, Y - k, X - k, Y, X - r, Y)
  s.line(x + r, Y)
  s.curve(x + k, Y, x, Y - k, x, Y - r)
  s.line(x, y + r)
  s.curve(x, y + k, x + k, y, x + r, y)
  s.close()
}

/** An SVG path. */
export function parse(s: Sink, d: string) {
  const parts = d.match(/[a-df-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []
  let i = 0, op = '', x = 0, y = 0, x0 = 0, y0 = 0, cx = 0, cy = 0, was = ''
  const next = () => Number(parts[i++])
  while (i < parts.length) {
    if (/[a-z]/i.test(parts[i])) op = parts[i++]
    const up = op.toUpperCase(), near = op !== up, X = () => next() + (near ? x : 0), Y = () => next() + (near ? y : 0)
    if (up === 'Z') {
      s.close()
      x = x0
      y = y0
    } else if (up === 'M') {
      const a = X(), b = Y()
      s.move((x = x0 = a), (y = y0 = b))
      op = near ? 'l' : 'L'
    } else if (up === 'L') {
      const a = X(), b = Y()
      s.line((x = a), (y = b))
    } else if (up === 'H') s.line((x = X()), y)
    else if (up === 'V') s.line(x, (y = Y()))
    else if (up === 'C' || up === 'S') {
      const smooth = up === 'S', a = smooth ? (/[CS]/.test(was) ? 2 * x - cx : x) : X(), b = smooth ? (/[CS]/.test(was) ? 2 * y - cy : y) : Y()
      const c = X(), e = Y(), p = X(), q = Y()
      s.curve(a, b, (cx = c), (cy = e), (x = p), (y = q))
    } else if (up === 'Q' || up === 'T') {
      const a = up === 'T' ? (/[QT]/.test(was) ? 2 * x - cx : x) : X(), b = up === 'T' ? (/[QT]/.test(was) ? 2 * y - cy : y) : Y()
      const p = X(), q = Y()
      s.curve(x + (2 / 3) * (a - x), y + (2 / 3) * (b - y), p + (2 / 3) * (a - p), q + (2 / 3) * (b - q), p, q)
      cx = a
      cy = b
      x = p
      y = q
    } else if (up === 'A') {
      let rx = Math.abs(next()), ry = Math.abs(next())
      const turn = (next() * Math.PI) / 180, large = next(), sweep = next(), p = X(), q = Y()
      if (!rx || !ry) s.line(p, q)
      else if (p !== x || q !== y) {
        const cos = Math.cos(turn), sin = Math.sin(turn), dx = (x - p) / 2, dy = (y - q) / 2
        const u = cos * dx + sin * dy, v = cos * dy - sin * dx, over = (u / rx) ** 2 + (v / ry) ** 2
        if (over > 1) {
          rx *= Math.sqrt(over)
          ry *= Math.sqrt(over)
        }
        const f = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * ry) ** 2 / ((rx * v) ** 2 + (ry * u) ** 2) - 1))
        const cu = (f * rx * v) / ry, cv = (-f * ry * u) / rx
        const from = Math.atan2((v - cv) / ry, (u - cu) / rx)
        let to = Math.atan2((-v - cv) / ry, (-u - cu) / rx)
        if (sweep && to < from) to += 2 * Math.PI
        if (!sweep && to > from) to -= 2 * Math.PI
        oval(s, cos * cu - sin * cv + (x + p) / 2, sin * cu + cos * cv + (y + q) / 2, rx, ry, turn, from, to, true)
      }
      x = p
      y = q
    } else break
    was = up
  }
}

/** Like `Path2D`, for both the pen and the browser. The browser's copy finds what is under the pointer. */
export class PenPath implements Sink {
  readonly list: number[] = []
  readonly native: Path2D
  constructor(d?: string) {
    this.native = new Path2D(d)
    if (d) parse(this, d)
  }
  move(x: number, y: number) { if (Number.isFinite(x + y)) this.list.push(MOVE, x, y) }
  line(x: number, y: number) { if (Number.isFinite(x + y)) this.list.push(this.list.length ? LINE : MOVE, x, y) }
  curve(a: number, b: number, c: number, d: number, x: number, y: number) { if (Number.isFinite(a + b + c + d + x + y)) this.list.push(CURVE, a, b, c, d, x, y) }
  close() { this.list.push(CLOSE) }
  moveTo(x: number, y: number) { this.move(x, y); this.native.moveTo(x, y) }
  lineTo(x: number, y: number) { this.line(x, y); this.native.lineTo(x, y) }
  bezierCurveTo(a: number, b: number, c: number, d: number, x: number, y: number) { this.curve(a, b, c, d, x, y); this.native.bezierCurveTo(a, b, c, d, x, y) }
  closePath() { this.close(); this.native.closePath() }
  rect(x: number, y: number, w: number, h: number) { boxed(this, x, y, w, h); this.native.rect(x, y, w, h) }
  roundRect(x: number, y: number, w: number, h: number, r: number) { boxed(this, x, y, w, h, r); this.native.roundRect(x, y, w, h, r) }
  arc(x: number, y: number, r: number, from: number, to: number) { oval(this, x, y, r, r, 0, from, to, this.list.length > 0); this.native.arc(x, y, r, from, to) }
  ellipse(x: number, y: number, rx: number, ry: number, turn: number, from: number, to: number) { oval(this, x, y, rx, ry, turn, from, to, this.list.length > 0); this.native.ellipse(x, y, rx, ry, turn, from, to) }
}
