let engine;
async function initialize() {
  const api = await import("./engine.js");
  await api.load();
  if (!api.bloodStatus.get()) throw Error("Hemograph requires WebGL 2 and WebAssembly");
  return api;
}

const styles = ["line", "area", "candles", "bar", "step"];
const theme = {
  up: "#ffffff", down: "#ff3d1f", dim: "#a3a3a0", strong: "#ffffff",
  card: "#0c0c0c", plain: "#222222", edge: "#222222", main: "#ff3d1f",
};

function validate(rows, candles) {
  const keys = candles ? ["open", "high", "low", "close"] : ["value"];
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > 15000)
    throw RangeError("Supply 2 to 15,000 rows");
  let previous = -Infinity;
  for (const row of rows) {
    const time = Date.parse(row.date);
    if (!(time > previous) || !keys.every(key => Number.isFinite(row[key])))
      throw TypeError("Expected increasing dates and numeric " + keys.join(", "));
    previous = time;
  }
}

export async function createChart(host, { rows, type = "line", interval = 60, ...options }) {
  if (!(host instanceof HTMLElement)) throw TypeError("Expected an HTML chart container");
  if (!styles.includes(type)) throw TypeError("Unknown chart type: " + type);
  if (!Number.isInteger(interval) || interval < 1) throw RangeError("Use whole seconds");
  const candles = type === "candles";
  validate(rows, candles);
  const { bloodChart, EXTRAS } = await (engine ??= initialize());
  const colors = { ...theme, ...options.theme };
  const view = { count: rows.length, offset: 0 };
  const chart = bloodChart(host, {
    moved() {}, reset() { chart.show(view); }, hover: options.onHover ?? (() => {}),
    placed() {}, drawn() {}, busy: () => false,
  });
  try {
    chart.update({
      style: candles || type === "area" ? type : "line",
      kind: type === "bar" || type === "step" ? type : undefined,
      look: { opacity: 1, width: 2 }, key: candles ? "close" : "value",
      bar: interval, detail: interval, lines: [],
      scale: { log: false, flip: false, extras: EXTRAS.line | EXTRAS.labels, timeframe: "" },
      theme: colors, levels: true, uprights: true, volume: candles && !!options.volume,
      rsi: 0, accent: colors.main, decimals: options.decimals ?? 2, suffix: "",
    }, rows, view);
  } catch (error) {
    chart.destroy();
    throw error;
  }
  let destroyed = false;
  return {
    setData(next) {
      if (destroyed) throw Error("Chart has been destroyed");
      validate(next, candles);
      chart.rows(next);
    },
    destroy() {
      if (!destroyed) chart.destroy();
      destroyed = true;
    },
  };
}
