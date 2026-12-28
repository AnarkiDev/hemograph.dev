export type Point = { date: string; value: number };
export type Candle = { date: string; open: number; high: number; low: number; close: number; volume?: number };
export type Theme = Record<"up" | "down" | "dim" | "strong" | "card" | "plain" | "edge" | "main", string>;
export interface Chart<T> {
  setData(rows: T[]): void;
  destroy(): void;
}
export interface Options<T> {
  rows: T[];
  interval?: number;
  decimals?: number;
  theme?: Partial<Theme>;
  onHover?: (row: T | null) => void;
}
export function createChart(host: HTMLElement, options: Options<Candle> & { type: "candles"; volume?: boolean }): Promise<Chart<Candle>>;
export function createChart(host: HTMLElement, options: Options<Point> & { type?: "line" | "area" | "bar" | "step" }): Promise<Chart<Point>>;
