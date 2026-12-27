import type { Series } from './data'

export interface Chart {
  host: HTMLElement
  width: number
  height: number
  series: Series
  /** Visible candles, first and last. Fractions are allowed. */
  start: number
  end: number
}

/** All three renderers do the same jobs through this. */
export interface Engine {
  init(charts: Chart[], stage: HTMLElement): Promise<void>
  /** Builds chart `i`. The page calls this for one chart at a time so it can stop when time runs out. */
  mount(i: number): void
  /** Draws chart `i` at its current `start` and `end`. */
  draw(i: number): void
  /** The newest candle of `series` changed or was added. `draw` follows. */
  ticked(series: Series): void
  /** Crosshair at CSS pixel x, y of chart `i`. */
  hover(i: number, x: number, y: number): void
  /** Ends a frame. */
  commit(): void
  info?(): string
}
