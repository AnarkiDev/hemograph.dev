import { liveChart } from "./live.js";
const $ = (id) => document.getElementById(id);
const tokens = getComputedStyle(document.documentElement);
const red = tokens.getPropertyValue("--color-signal").trim(),
  grey = tokens.getPropertyValue("--color-muted").trim();
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const ink = tokens.getPropertyValue("--color-canvas").trim();
const white = tokens.getPropertyValue("--color-text").trim();
function fit() {
  const h = document.querySelector("h1");
  if (!h?.offsetWidth) return;
  h.style.transform =
    "scaleX(" +
    (h.parentNode.clientWidth -
      2 * parseFloat(getComputedStyle(h.parentNode).paddingLeft)) /
      (h.offsetWidth * 1.014) +
    ")";
}
document.fonts.ready.then(fit);
window.addEventListener("resize", fit);
fit();

const header = document.querySelector("header");
const benchmarks = $("benchmarks");
const logo = header.querySelector("svg");
const docsLink = header.querySelector(".gallery-link");
const copyAgent = $("copy-agent");
async function setupAgentCopy() {
  const label = copyAgent.querySelector("span");
  const fallback = () => {
    label.textContent = "Open prompt";
    copyAgent.setAttribute("aria-label", "Open agent instructions in Docs");
    copyAgent.onclick = () => location.assign("/docs/#agent");
  };
  try {
    // Load the canonical snippet before the click so clipboard access stays synchronous.
    const response = await fetch("/docs/");
    if (!response.ok) throw Error("Docs unavailable");
    const guide = new DOMParser().parseFromString(await response.text(), "text/html");
    const prompt = guide.getElementById("agent-prompt")?.textContent.trim();
    if (!prompt || !navigator.clipboard) return fallback();
    let timer;
    copyAgent.onclick = async () => {
      clearTimeout(timer);
      try {
        await navigator.clipboard.writeText(prompt);
        label.textContent = "Copied!";
        timer = setTimeout(() => { label.textContent = "Agent instructions"; }, 2000);
      } catch {
        fallback();
      }
    };
  } catch {
    fallback();
  } finally {
    copyAgent.disabled = false;
  }
}
setupAgentCopy();
function syncHeader() {
  const { top, bottom, width } = benchmarks.getBoundingClientRect();
  const overlaps = bottom > 0 && top < header.offsetHeight + 28;
  header.classList.toggle("over-benchmarks", overlaps);
  if (!overlaps) {
    header.classList.remove("on-red");
    docsLink.classList.remove("on-red");
    copyAgent.classList.remove("on-red");
    return;
  }
  // Project the left ends of the diagonal section edges onto the gradient axis.
  const slope = 0.0714; // --shape-slope, expressed as a fraction of viewport width
  const rise = innerWidth * slope;
  const scale = width / Math.hypot(width, rise);
  function onRed(element) {
    const mark = element.getBoundingClientRect();
    const y = mark.top + mark.height / 2 - rise * (1 - (mark.left + mark.width / 2) / width);
    return top <= y && y < bottom - rise;
  }
  header.style.setProperty("--red-start", (top + rise) * scale + "px");
  header.style.setProperty("--red-end", bottom * scale + "px");
  header.classList.toggle("on-red", onRed(logo));
  docsLink.classList.toggle("on-red", onRed(docsLink));
  copyAgent.classList.toggle("on-red", onRed(copyAgent));
}
window.addEventListener("scroll", syncHeader, { passive: true });
window.addEventListener("resize", syncHeader);
new ResizeObserver(syncHeader).observe(benchmarks);
syncHeader();

function group(id, names, select, icons = [], initial = 0) {
  const buttons = names.map((name, i) => {
    const b = document.createElement("button");
    b.textContent = name;
    if (icons[i])
      b.insertAdjacentHTML(
        "afterbegin",
        '<svg viewBox="0 0 22 22" aria-hidden="true">' + icons[i] + "</svg>",
      );
    b.onclick = () => {
      buttons.forEach((el) => el.setAttribute("aria-pressed", el === b));
      select(i);
    };
    $(id).append(b);
    return b;
  });
  buttons[initial].click();
}
import { load, bloodChart, bloodStatus, EXTRAS } from "./chart.js";
const fmt = (n) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
let type = 0,
  range = 0;
const periods = [60, 3600, 21600, 86400, 604800, 2592000];
const bars = [1, 10, 60, 240, 1800, 7200];
let rows = [],
  chart;
const view = () => ({ count: periods[range] / bars[range], offset: 0 });
function updateChart() {
  const style = ["candles", "area", "line", "line", "line"][type];
  const kind = [undefined, undefined, undefined, "bar", "step"][type];
  chart.update(
    {
      style,
      kind,
      look: { opacity: 1, width: 2 },
      key: "close",
      bar: bars[range],
      detail: bars[range],
      lines: [],
      scale: {
        log: false,
        flip: false,
        extras: EXTRAS.line | EXTRAS.labels,
        timeframe: "",
      },
      theme: {
        up: style === "candles" ? white : red,
        down: red,
        dim: grey,
        strong: white,
        card: ink,
        plain: tokens.getPropertyValue("--color-raised").trim(),
        edge: tokens.getPropertyValue("--color-raised").trim(),
        main: red,
      },
      levels: true,
      uprights: true,
      volume: style === "candles",
      rsi: 0,
      accent: red,
      decimals: 2,
      suffix: "",
    },
    rows,
    view(),
  );
}
function makeSeries() {
  let seed = 272 + range;
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const knots = [
    18, 21, 17, 26, 24, 34, 32, 49, 45, 52, 36, 39, 29, 30, 43, 41, 57, 54, 69,
    65, 84, 76, 80, 61, 65, 55, 59, 46, 49, 64, 61, 73, 71, 87, 81, 91, 78, 83,
    70, 76, 73,
  ];
  const data = [];
  let noise = 0;
  const n = view().count,
    duration = bars[range] * 1000;
  const end = Math.floor(Date.now() / duration) * duration;
  for (let i = -n; i <= n; i++) {
    const t = i < 0 ? 40 + (i * 40) / n : (i * 40) / n,
      j = Math.floor(t),
      a = t - j;
    const trend =
      i >= 0 && t < 40
        ? knots[j] * (1 - a) + knots[j + 1] * a
        : 55 + 19 * Math.cos((t - 40) * 0.74) + 11 * Math.sin((t - 40) * 1.6);
    noise = noise * 0.8 + (rand() - 0.5) * (range ? 6 : 12);
    const close =
      64000 +
      20 * (trend + noise + (range > 1 ? Math.sin(t * (range - 1)) * 11 : 0));
    const open = data.at(-1)?.close ?? close;
    data.push({
      date: new Date(end + (i - n) * duration).toISOString(),
      open,
      close,
      high: Math.max(open, close) + rand() * (range ? 36 : 105),
      low: Math.min(open, close) - rand() * (range ? 36 : 105),
      volume: Math.round(rand() ** 3 * 120 + 20),
    });
  }
  rows = data;
}
async function startHero() {
  await load();
  if (!bloodStatus.get()) throw Error("Hemograph unavailable");
  chart = bloodChart($("plot"), {
    moved() {},
    reset() {
      chart.show(view());
    },
    hover() {},
    placed() {},
    drawn() {},
    busy: () => false,
  });
  makeSeries();
  group(
    "types",
    ["Candles", "Area", "Line", "Bars", "Step"],
    (i) => {
      type = i;
      updateChart();
    },
    [
      '<path d="M5 3v5m0 7v5M3 8h4v7H3zM12 1v3m0 8v5M10 4h4v8h-4zM19 6v4m0 6v5m-2-11h4v6h-4z"/>',
      '<path d="M2 17V13L8 6l5 5 7-8v15H2Z" fill="currentColor" fill-opacity=".26"/><path d="M2 13L8 6l5 5 7-8"/>',
      '<path d="M1 17L8 8l5 4 8-9"/>',
      '<path stroke-width="3" d="M3 20V10m6 10V3m6 17V8m5 12V5"/>',
      '<path d="M1 18h6v-7h7V5h7"/>',
    ],
    type,
  );
  group("ranges", ["1m", "1H", "6H", "1D", "1W", "1M"], (i) => {
    range = i;
    makeSeries();
    updateChart();
  });

  let visible = false,
    lastTick = 0;
  let sample;
  function resetMeter() {
    sample = null;
    $("actual").textContent = $("capacity").textContent = "–";
  }
  // Sample the renderer's own draw counters, independently of feed ticks.
  setInterval(() => {
    if (!visible || reduced.matches || document.hidden) return;
    const now = performance.now();
    const { frames, spent } = chart.meter;
    if (sample) {
      const draws = frames - sample.frames;
      const cpu = spent - sample.spent;
      $("actual").textContent = Math.round((draws * 1000) / (now - sample.now));
      $("capacity").textContent =
        cpu > 0
          ? Math.round((draws * 1000) / cpu).toLocaleString("en-US")
          : "–";
    }
    sample = { now, frames, spent };
  }, 1000);
  document.addEventListener("visibilitychange", resetMeter);
  reduced.addEventListener("change", resetMeter);
  document.addEventListener("click", (e) => {
    if (!$("performance").contains(e.target)) $("performance").open = false;
  });
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    resetMeter();
  }).observe($("plot"));
  setInterval(() => {
    if (reduced.matches || !visible || document.hidden) return;
    if (range && performance.now() - lastTick < 320) return;
    lastTick = performance.now();
    const last = rows.at(-1),
      duration = bars[range] * 1000;
    const date = new Date(
      Math.floor(Date.now() / duration) * duration,
    ).toISOString();
    const close =
      last.close +
      (Math.random() - 0.5) * (range === 0 ? 82 : 18) +
      (65400 - last.close) * 0.002;
    const next =
      date === last.date
        ? last
        : {
            date,
            open: last.close,
            high: last.close,
            low: last.close,
            volume: 0,
          };
    rows = [
      ...rows.slice(0, next === last ? -1 : undefined),
      {
        ...next,
        close,
        high: Math.max(next.high, close),
        low: Math.min(next.low, close),
        volume:
          next.volume + (range === 0 ? 1 + Math.floor(Math.random() * 5) : 1),
      },
    ].slice(-1500);
    chart.rows(rows);
  }, 40);
}
if ($("plot")) {
  startHero().catch((error) => {
    $("plot").textContent =
      "Hemograph requires WebGL 2 and WebAssembly. Enable them and reload to try again.";
    console.error(error);
  });
  $("expand").onclick = () => {
    const full = $("charts").classList.toggle("large");
    $("expand").setAttribute("aria-expanded", String(full));
    for (const section of document.querySelectorAll(
      "header, main > section:not(#charts), footer",
    ))
      section.inert = full;
    $("expand").focus({ preventScroll: true });
    $("expand").setAttribute(
      "aria-label",
      full ? "Close expanded chart" : "Expand chart",
    );
    $("expand")
      .querySelector("path")
      .setAttribute(
        "d",
        full ? "M3 3l14 14M3 17L17 3" : "M2 8V2h6m4 0h6v6m0 4v6h-6m-4 0H2v-6",
      );
  };
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $("performance").open) {
      $("performance").open = false;
      return;
    }
    if (e.key === "Escape" && $("charts").classList.contains("large"))
      $("expand").click();
  });
}
if ($("scores")) {
  initializeBenchmarks().catch((error) => {
    $("configuration").textContent =
      "Recorded benchmarks could not load. Reload the page to retry.";
    console.error(error);
  });
}
async function initializeBenchmarks() {
  const results = (
    await (await fetch(new URL("./results.json", import.meta.url))).json()
  ).results;
  const workloads = [
    ["Single chart", "one", "1 chart · 10k candles · 3 indicators"],
    ["120 indicators", "indicators", "1 chart · 10k candles · 120 indicators"],
    ["50k candles", "long", "1 chart · 50k candles · 120 indicators"],
    ["50 charts", "fifty", "50 charts · 10k candles · 3 indicators per chart"],
    [
      "Full load",
      "everything",
      "50 charts · 10k candles · 120 indicators per chart",
    ],
  ];
  const actions = {
    Streaming: "live",
    "Stream + pan": "livePan",
    Pan: "pan",
    Zoom: "zoom",
    Crosshair: "hover",
    Idle: "idle",
  };
  let workload = 3,
    action = "live";
  const scores = $("scores");
  reduced.addEventListener("change", () => compare());
  let inView = false,
    animationFrame;
  const decimal = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  function burst(origin, kind = "number") {
    const finale = kind === "finale";
    const impact = kind === "bar";
    const count = finale
      ? innerWidth < 600
        ? 90
        : 180
      : impact
        ? 22
        : innerWidth < 600
          ? 32
          : 70;
    const radius = finale
      ? Math.min(innerWidth * 0.42, 590)
      : impact
        ? Math.min(innerWidth * 0.1, 125)
        : Math.min(innerWidth * 0.21, 390);
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const dot = document.createElement("i");
      // Keep the big hit visible even at the right edge of the chart.
      const angle =
        finale && i % 4
          ? Math.PI * (0.5 + Math.random())
          : Math.random() * Math.PI * 2;
      const reach = radius * (0.36 + 0.7 * Math.random());
      const x = Math.cos(angle) * reach;
      const y = Math.sin(angle) * reach * 0.61 - 0.0714 * x;
      const size = 2 + Math.random() * radius * 0.022;
      dot.style.width = size + "px";
      const flight = dot.animate(
        [
          { transform: "translate(0,0) scale(.5)", opacity: 0 },
          { opacity: 1, offset: 0.06 },
          {
            transform: "translate(" + x * 0.82 + "px," + y * 0.82 + "px)",
            opacity: 0.95,
            offset: 0.48,
          },
          {
            transform:
              "translate(" + x + "px," + (y + radius * 0.12) + "px) scale(.15)",
            opacity: 0,
          },
        ],
        {
          duration: finale
            ? 780 + Math.random() * 690
            : impact
              ? 320 + Math.random() * 300
              : 720 + Math.random() * 540,
          easing: "cubic-bezier(.16,.5,.38,1)",
        },
      );
      flight.onfinish = () => dot.remove();
      fragment.append(dot);
    }
    origin.append(fragment);
  }

  function reveal(quick = false) {
    cancelAnimationFrame(animationFrame);
    if (reduced.matches) return;
    const stats = [...scores.querySelectorAll(".metric")];
    const duration = quick ? 700 : 1750;
    const start = performance.now();
    let delay = quick ? 0 : 280;
    const counters = [];
    const bars = scores.querySelectorAll(".track div");
    bars.forEach((bar, i) => {
      bar.getAnimations().forEach((animation) => animation.cancel());
      bar.replaceChildren();
      const finale = bar.parentElement.classList.contains("primary");
      const travel = (quick ? [240, 350, 550] : [550, 810, 1240])[i];
      const recoil = finale ? 420 : quick ? 160 : 290;
      const counter =
        bar.parentElement.previousElementSibling.querySelector("[data-fps]");
      if (!counter) return;
      const fps = Number(counter.dataset.fps);
      // Accelerate into the exact FPS endpoint, then absorb the hit vertically.
      const run = bar.animate(
        [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }],
        {
          duration: travel,
          delay,
          fill: "both",
          easing: "cubic-bezier(.42,.12,.76,.48)",
        },
      );
      delay += travel + recoil;
      // Read the same eased progress that drives scaleX, including the stagger.
      counters.push(() => {
        const progress = run.effect.getComputedTiming().progress ?? 0;
        const text = decimal.format(fps * progress);
        if (counter.textContent !== text) counter.textContent = text;
        if (progress < 1) return true;
        run.cancel();
        impact();
        return false;
      });
      function impact() {
        if (!bar.isConnected || reduced.matches || !inView) return;
        bar.animate(
          [
            { transform: finale ? "scaleY(2.6)" : "scaleY(1.6)", offset: 0 },
            { transform: "scaleY(.75)", offset: 0.28 },
            { transform: "scaleY(1.14)", offset: 0.58 },
            { transform: "scaleY(1)" },
          ],
          { duration: recoil, easing: "ease-out" },
        );
        const tip = document.createElement("span");
        tip.className = "impact";
        tip.setAttribute("aria-hidden", "true");
        bar.append(tip);
        burst(tip, finale ? "finale" : "bar");
        setTimeout(() => tip.remove(), finale ? 1550 : 700);
      }
    });
    const targets = stats.map((stat) => stat.querySelector("[data-ratio]"));
    const fired = new Set();
    function tick(now) {
      const t = (now - start) / duration;
      targets.forEach((target, i) => {
        if (!target) return;
        const p = Math.max(0, Math.min(1, t - i * 0.12));
        const label = decimal.format(
          Number(target.dataset.ratio) * (1 - (1 - p) ** 2),
        );
        if (target.textContent !== label) target.textContent = label;
        if (!quick && p >= 0.72 && !fired.has(i)) {
          fired.add(i);
          burst(stats[i].querySelector(".impact"));
        }
      });
      for (let i = counters.length - 1; i >= 0; i--) {
        if (!counters[i]()) counters.splice(i, 1);
      }
      if (t < 1.12 || counters.length)
        animationFrame = requestAnimationFrame(tick);
    }
    tick(start);
  }

  function compare() {
    const [, key, description] = workloads[workload];
    $("configuration").textContent = description;
    const run = results[key];
    const rows = [
      ["Recharts 2", "recharts"],
      ["Canvas 2D", "canvas"],
      ["Hemograph", "blood"],
    ].map(([name, key]) => ({ name, ...run[key].stages[action] }));
    const fastest = Math.max(...rows.map((r) => r.fps || 0));
    const [recharts, canvas, hemo] = rows;
    const metrics = [canvas, recharts]
      .map((r) => {
        const ratio = r.fps ? hemo.fps / r.fps : null;
        const label = ratio
          ? "Hemograph frame rate vs " + r.name
          : r.name + " crashed during setup";
        const value = ratio ? decimal.format(ratio) + "×" : "No result";
        const digits = ratio
          ? '<span data-ratio="' +
            ratio +
            '">' +
            decimal.format(ratio) +
            "</span>×"
          : "N/A";
        return `<div class="metric" role="img" aria-label="${label}: ${value}">
      <strong class="${ratio >= 1000 ? "wide" : ""}">${digits}<span class="impact"></span></strong>
      <span>${label}</span></div>`;
      })
      .join("");
    cancelAnimationFrame(animationFrame);
    $("ratios").innerHTML = metrics;
    $("bars").innerHTML = rows
      .map(
        (
          r,
        ) => `<div class="row"><b>${r.name}</b><span>${r.fps ? (r.cut ? "Estimated " : "") + `<span data-fps="${r.fps}">${fmt(r.fps)}</span> FPS` : "Crashed during setup"}</span></div>
      <div class="track ${r === hemo ? "primary" : ""}"><div style="width:${(100 * (r.fps || 0)) / fastest}%"></div></div>`,
      )
      .join("");
    if (inView) reveal(true);
  }
  new IntersectionObserver(
    ([entry]) => {
      if (entry.intersectionRatio >= 0.18 && !inView) {
        inView = true;
        reveal();
      } else if (!entry.isIntersecting) inView = false;
    },
    { threshold: [0, 0.18] },
  ).observe(scores);
  group(
    "load",
    workloads.map(([name]) => name),
    (i) => {
      workload = i;
      compare();
    },
    [],
    workload,
  );
  group("action", Object.keys(actions), (i) => {
    action = Object.values(actions)[i];
    compare();
  });
  Array.from($("load").children).forEach((button, i) => {
    button.title = workloads[i][2];
    button.setAttribute("aria-label", workloads[i][0] + ", " + button.title);
  });
}
if ($("stage"))
  try {
    const engine = await liveChart(
      $("stage"),
      (away) => ($("reset").hidden = !away),
    );
    group(
      "markets",
      [...engine.markets, "4 charts"],
      (i) =>
        engine.show(i % engine.markets.length, i === engine.markets.length),
      [],
      engine.markets.length,
    );
    $("reset").onclick = () => engine.goLive();
  } catch (error) {
    $("stage").textContent =
      "The engine could not start. Enable WebGL 2 and reload to try again.";
    console.error(error);
  }
