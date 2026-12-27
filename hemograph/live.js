// engine/blood_charts.wasm
var blood_charts_default = new URL("./blood_charts.wasm",import.meta.url);

// engine/data.ts
var COLORS = {
  grid: "#262b33",
  up: "#26a69a",
  down: "#ef5350",
  cross: "#c8ced8",
  text: "#8b93a1",
  background: "#0f1216",
  lines: ["#4c9aff", "#ffb020", "#b57bff", "#36d399", "#ff7ab6", "#7dd3fc", "#facc15", "#fb923c", "#a3e635", "#22d3ee", "#e879f9", "#94a3b8"]
};

// engine/gpu.ts
var SHAPE = 12;
var PIECE = 4;
var GLYPHS = "0123456789.-";
var HEAD = `#version 300 es
uniform vec2 size;
uniform vec2 origin;
uniform vec4 palette[21];
vec4 place(vec2 p) {
  vec2 clip = (p + origin) / size * 2.0 - 1.0;
  return vec4(clip.x, -clip.y, 0.0, 1.0);
}`;
var SHAPES = [
  HEAD + `
layout(location=0) in vec4 box;
layout(location=1) in vec2 info;
uniform vec4 textColor;
out vec4 color;
out vec3 uv;
#ifdef SOFT
out vec2 at;
flat out vec4 edges;
#endif
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  bool glyph = info.y == 2.0;
  uv = glyph ? vec3((info.x + corner.x) / 12.0, corner.y, 1.0) : vec3(0.0);
  color = glyph ? textColor : palette[int(info.x)];
  vec4 r = box * 0.125 + vec4(4000.0, 0.0, 4000.0, 0.0); // SHIFT in charts.blood
#ifdef SOFT
  // One pixel larger all round. The other shader draws parts of pixels at the edges.
  edges = r;
  at = mix(r.xy - 1.0, r.zw + 1.0, corner);
  gl_Position = place(at);
#else
  gl_Position = place(mix(r.xy, r.zw, corner));
#endif
}`,
  `#version 300 es
precision highp float;
in vec4 color;
in vec3 uv;
#ifdef SOFT
in vec2 at;
flat in vec4 edges;
#endif
uniform sampler2D glyphs;
out vec4 result;
void main() {
  result = color * (uv.z == 1.0 ? texture(glyphs, uv.xy).a : 1.0);
#ifdef SOFT
  vec2 part = clamp(min(edges.zw, at + 0.5) - max(edges.xy, at - 0.5), 0.0, 1.0);
  result *= part.x * part.y;
#endif
}`
];
var LINES = [
  HEAD + `
layout(location=0) in ivec2 y;
uniform float dpr;
uniform vec2 walk; // x of the first piece, distance between pieces
uniform int each; // pieces in each line
uniform int first; // colour of the first line
flat out vec4 color;
out float side;
void main() {
  // Pieces come four lines at a time, column by column.
  int k = (gl_InstanceID >> 2) % each;
  float x = walk.x + float(k) * walk.y;
  vec2 a = vec2((y.x & 1) == 1 ? x - walk.y : x, float(y.x) * 0.125);
  vec2 b = vec2(x, float(y.y) * 0.125);
  vec2 d = b - a;
  float len = length(d);
  vec2 dir = len > 0.0 ? d / len : vec2(1.0, 0.0);
  side = float((gl_VertexID >> 1) * 2 - 1) * (0.5 * dpr + 1.0);
  color = palette[first + ((gl_InstanceID / (4 * each)) * 4 + (gl_InstanceID & 3)) % 12];
  gl_Position = place(mix(a, b, float(gl_VertexID & 1)) + vec2(-dir.y, dir.x) * side);
}`,
  `#version 300 es
precision highp float;
flat in vec4 color;
in float side;
uniform float dpr;
out vec4 result;
void main() { result = color * clamp(0.5 * dpr + 0.5 - abs(side), 0.0, 1.0); }`
];
function rgb(hex) {
  const [r, g, b, a] = [1, 3, 5, 7].map((i) => parseInt(hex.slice(i, i + 2) || "ff", 16) / 255);
  return [r * a, g * a, b * a, a];
}
function gpu(canvas, soft) {
  const dpr = devicePixelRatio;
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true });
  if (!gl) throw Error("This browser has no WebGL2");
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  let gw = 0, gh = 0;
  function program([vertex, fragment]) {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, soft ? source.replace("\n", "\n#define SOFT\n") : source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s) ?? "Shader error");
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    gl.useProgram(p);
    const at = (name) => gl.getUniformLocation(p, name);
    gl.uniform1f(at("dpr"), dpr);
    return { p, size: at("size"), palette: at("palette"), textColor: at("textColor"), origin: at("origin"), walk: at("walk"), each: at("each"), first: at("first") };
  }
  function glyphs() {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    const font = `${10 * dpr}px Menlo, monospace`;
    ctx.font = font;
    gw = Math.ceil(ctx.measureText("0").width);
    gh = Math.ceil(12 * dpr);
    c.width = gw * GLYPHS.length;
    c.height = gh;
    ctx.font = font;
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    [...GLYPHS].forEach((g, i) => ctx.fillText(g, i * gw, gh / 2));
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  const shapes = program(SHAPES), lines = program(LINES);
  glyphs();
  const shapeBuffer = gl.createBuffer(), lineBuffer = gl.createBuffer();
  gl.enableVertexAttribArray(0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribDivisor(0, 1);
  gl.vertexAttribDivisor(1, 1);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  function upload(buffer, memory, plots, part) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, plots.reduce((n, p) => n + part(p)[1], 0), gl.STREAM_DRAW);
    let offset = 0;
    for (const p of plots) {
      const [at, bytes] = part(p);
      if (bytes) gl.bufferSubData(gl.ARRAY_BUFFER, offset, new Uint8Array(memory, at, bytes));
      offset += bytes;
    }
  }
  function drawShapes(plots, plotOnly) {
    gl.useProgram(shapes.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuffer);
    gl.enableVertexAttribArray(1);
    let offset = 0;
    for (const p of plots) {
      const count = plotOnly ? p.plot : p.shapes - p.plot, from = offset + (plotOnly ? 0 : p.plot * SHAPE);
      offset += p.shapes * SHAPE;
      if (!count) continue;
      const [w, h] = plotOnly ? p.inner : p.outer;
      gl.scissor(p.left, canvas.height - p.top - h, w, h);
      gl.uniform2f(shapes.origin, p.left, p.top);
      gl.vertexAttribPointer(0, 4, gl.SHORT, false, SHAPE, from);
      gl.vertexAttribPointer(1, 2, gl.SHORT, false, SHAPE, from + 8);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    }
  }
  return {
    /** Size of a digit in device pixels. */
    digit: [gw, gh],
    renderer: debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : "",
    /** Sends the colours to the graphics card. */
    recolor(colors) {
      for (const { p, palette, textColor } of [shapes, lines]) {
        gl.useProgram(p);
        gl.uniform4fv(palette, [colors.grid, colors.up, colors.down, colors.cross, ...Array.from({ length: 16 }, (_, i) => colors.lines[i] ?? "#000000"), colors.still ?? colors.up].flatMap(rgb));
        gl.uniform4fv(textColor, rgb(colors.text));
      }
    },
    resize(w, h) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.cssText = `position:absolute;inset:0;width:${w}px;height:${h}px;pointer-events:none`;
      gl.viewport(0, 0, canvas.width, canvas.height);
      for (const { p, size } of [shapes, lines]) {
        gl.useProgram(p);
        gl.uniform2f(size, canvas.width, canvas.height);
      }
    },
    draw(memory, plots) {
      upload(shapeBuffer, memory, plots, (p) => [p.at, p.shapes * SHAPE]);
      upload(lineBuffer, memory, plots, (p) => [p.lineAt, p.pieces * PIECE]);
      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.SCISSOR_TEST);
      drawShapes(plots, true);
      gl.useProgram(lines.p);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
      gl.disableVertexAttribArray(1);
      let offset = 0;
      for (const p of plots) {
        if (!p.pieces) continue;
        gl.scissor(p.left, canvas.height - p.top - p.inner[1], p.inner[0], p.inner[1]);
        gl.uniform2f(lines.origin, p.left, p.top);
        gl.uniform2f(lines.walk, p.walk[0], p.walk[1]);
        gl.uniform1i(lines.each, p.each);
        gl.uniform1i(lines.first, p.color);
        gl.vertexAttribIPointer(0, 2, gl.SHORT, PIECE, offset);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, p.pieces);
        offset += p.pieces * PIECE;
      }
      drawShapes(plots, false);
    }
  };
}

// engine/blood.ts
async function loadBlood() {
  const { instance } = await WebAssembly.instantiateStreaming(fetch(blood_charts_default));
  const blood = instance.exports;
  blood.__wasm_call_ctors();
  const alloc = (bytes) => {
    const at = blood.blood_alloc(bytes, 16) >>> 0;
    if (!at) throw Error("Blood is out of memory");
    return at;
  };
  return { blood, alloc };
}

// engine/live.ts
var FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
var UNDER = 0;
var DASHES = 1;
var RING = 3;
var TAG = 4;
var TEXT = 5;
var MARK = 36;
var MARKS = 512 * MARK;
var HEAD2 = 12;
var ROW = 10;
var ANSWER = HEAD2 + 12 * ROW;
var CURSORS = ["crosshair", "grabbing", "ns-resize"];
var BLOOD_DOWN = 14425914;
var BLOOD_QUOTE_DOWN = 15873618;
var known = /* @__PURE__ */ new Map();
function css(color) {
  if (color === BLOOD_DOWN || color === BLOOD_QUOTE_DOWN) return COLORS.down;
  let text = known.get(color);
  if (!text) known.set(color, text = `#${color.toString(16).padStart(6, "0")}`);
  return text;
}
async function liveChart(stage, changed) {
  const { blood, alloc } = await loadBlood();
  const dpr = devicePixelRatio;
  const [under, canvas, over] = Array.from({ length: 3 }, () => document.createElement("canvas"));
  for (const c of [under, over]) c.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  stage.append(under, canvas, over);
  const back = under.getContext("2d"), front = over.getContext("2d"), screen = gpu(canvas, true);
  const list = [alloc(64 * 4), 64], answer = [alloc(ANSWER * 8), ANSWER];
  const words = () => new Uint32Array(blood.memory.buffer, ...list);
  blood.b_live_sizes(...list);
  const [liveBytes, inkBytes, ...counts] = words();
  const live = [alloc(liveBytes), 1], ink = [alloc(inkBytes), 1];
  const [data, packed, blocks] = counts.slice(0, 3).map((n) => [alloc(n * 4), n]);
  let shapes = [0, 0], lines = [0, 0], ends = [0, 0];
  const read = (from, count) => String.fromCharCode(...new Uint8Array(blood.memory.buffer, ink[0] + MARKS + from, count));
  const names = (kinds) => {
    const all2 = [];
    for (let n; n = blood.b_live_name(...ink, kinds, all2.length); ) all2.push(read(0, n));
    return all2;
  };
  let first = 0, all = false, away = false, visible = false, running = false;
  const meter = { fps: 0, work: 0, frames: 0, spent: 0, since: 0 };
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let activeUntil = 0;
  function redraw() {
    activeUntil = performance.now() + 700;
    wake();
  }
  reduced.addEventListener("change", redraw);
  for (const name of ["keydown", "pointermove", "pointerleave", "pointerup", "wheel", "dblclick"]) {
    stage.addEventListener(name, () => {
      if (reduced.matches) redraw();
    });
  }
  let lastFrame = 0;
  function frame(ms) {
    lastFrame = ms;
    const zone = (/* @__PURE__ */ new Date()).getTimezoneOffset() * 60;
    blood.b_live_frame(...live, ...ink, ...data, ...packed, ...blocks, ...shapes, ...lines, ...ends, chart.zero + ms / 1e3, zone, ...answer);
    const memory = blood.memory.buffer, out = new Float64Array(memory, ...answer);
    let at = shapes[0], lineAt = lines[0];
    const plots = Array.from({ length: out[0] }, (_, k) => {
      const [count, pieces, each, x, step, left, top, w, h, color] = out.subarray(HEAD2 + k * ROW);
      const plot = { at, shapes: count, plot: count, lineAt, pieces, each, color, walk: [x, step], left, top, inner: [w, h], outer: [w, h] };
      at += count * 12;
      lineAt += pieces * 4;
      return plot;
    });
    screen.draw(memory, plots);
    paint(memory, out[1]);
    if (away !== (away = out[2] === 1)) changed(away);
  }
  function paint(memory, count) {
    for (const c of [back, front]) c.clearRect(0, 0, stage.clientWidth, stage.clientHeight);
    const whole = new Uint32Array(memory, ink[0], MARKS / 4), parts = new Float32Array(memory, ink[0], MARKS / 4);
    let font = "";
    for (let o = 0; o < count * 9; o += 9) {
      const kind = whole[o], x = parts[o + 1], y = parts[o + 2], w = parts[o + 3], h = parts[o + 4], from = whole[o + 7];
      const c = kind === UNDER ? back : front;
      c.fillStyle = css(whole[o + 5]);
      c.globalAlpha = parts[o + 6];
      if (kind === UNDER) c.fillRect(x, y, w, h);
      else if (kind === DASHES) for (let d = 0; d < w + h; d += from) h ? c.fillRect(x, y + d, 1 / dpr, 3) : c.fillRect(x + d, y, 3, 1 / dpr);
      else if (kind === TEXT) {
        const next = `${h} ${w}px ${FONT}`;
        if (next !== font) c.font = font = next;
        c.fillText(read(from, whole[o + 8]), x, y);
      } else {
        c.beginPath();
        if (kind === TAG) c.roundRect(x, y, w, h, 2);
        else c.arc(x, y, w, 0, 7);
        if (kind === RING) {
          c.strokeStyle = c.fillStyle;
          c.fillStyle = "#0a0a0a";
          c.lineWidth = 2.5;
        }
        c.fill();
        if (kind === RING) c.stroke();
      }
    }
  }
  function loop(ms) {
    if (!visible || document.hidden) return void (running = false);
    const began = performance.now();
    frame(ms);
    meter.frames++;
    meter.spent += performance.now() - began;
    if (ms - meter.since > 500) {
      Object.assign(meter, { fps: Math.round(meter.frames / (ms - meter.since) * 1e3), work: meter.spent / meter.frames, frames: 0, spent: 0, since: ms });
    }
    if (reduced.matches && ms >= activeUntil) running = false;
    else requestAnimationFrame(loop);
  }
  function wake() {
    if (running || !visible || document.hidden) return;
    running = true;
    Object.assign(meter, { frames: 0, spent: 0, since: performance.now() });
    requestAnimationFrame(loop);
  }
  function layout() {
    const { clientWidth: w, clientHeight: h } = stage;
    blood.b_live_layout(...live, w, h, first, all ? 1 : 0);
    screen.resize(w, h);
    for (const c of [back, front]) {
      c.canvas.width = Math.round(w * dpr);
      c.canvas.height = Math.round(h * dpr);
      c.scale(dpr, dpr);
      c.textBaseline = "middle";
    }
    const across = 4 * (w + 4);
    const room = (was, n, bytes) => {
      if (n <= was[1]) return was;
      if (was[0]) blood.blood_free(was[0], was[1] * bytes);
      return [alloc(n * bytes), n];
    };
    shapes = room(shapes, across * 3 * 6, 2);
    lines = room(lines, across * 16, 4);
    ends = room(ends, across, 4);
    frame(performance.now());
  }
  function listen() {
    const at = (e) => {
      const b = stage.getBoundingClientRect();
      return [e.clientX - b.left, e.clientY - b.top];
    };
    let scrolled = 0, ours = false;
    addEventListener("wheel", (e) => {
      if (e.timeStamp - scrolled > 160) ours = stage.contains(e.target);
      scrolled = e.timeStamp;
      if (!ours) return;
      e.preventDefault();
      const unit = [1, 16, 400][e.deltaMode];
      blood.b_live_wheel(...live, e.deltaX * unit, e.deltaY * unit, +e.shiftKey, +e.ctrlKey, ...at(e));
    }, { passive: false });
    let pinched = 1;
    for (const name of ["gesturestart", "gesturechange"]) {
      stage.addEventListener(name, (event) => {
        const e = event;
        e.preventDefault();
        if (name === "gesturechange") blood.b_live_zoom(...live, pinched / e.scale, ...at(e));
        pinched = e.scale;
      });
    }
    stage.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      stage.setPointerCapture(e.pointerId);
      blood.b_live_down(...live, e.pointerId, ...at(e));
    });
    stage.addEventListener("pointermove", (e) => stage.style.cursor = CURSORS[blood.b_live_move(...live, e.pointerId, ...at(e), e.timeStamp)]);
    for (const name of ["pointerup", "pointercancel"]) {
      stage.addEventListener(name, (e) => blood.b_live_up(...live, e.pointerId, e.timeStamp, +(e.pointerType === "touch")));
    }
    stage.addEventListener("pointerleave", () => blood.b_live_leave(...live));
    stage.addEventListener("dblclick", () => blood.b_live_now(...live));
    stage.addEventListener("keydown", (e) => {
      const far = e.shiftKey ? 0.5 : 0.1, zoom = (by) => blood.b_live_zoom(...live, by, 1e6, 0);
      if (e.key === "ArrowLeft") blood.b_live_pan(...live, -far);
      else if (e.key === "ArrowRight") blood.b_live_pan(...live, far);
      else if (e.key === "+" || e.key === "=" || e.key === "ArrowUp") zoom(0.8);
      else if (e.key === "-" || e.key === "ArrowDown") zoom(1.25);
      else if (e.key === "End" || e.key === "Home") blood.b_live_now(...live);
      else return;
      e.preventDefault();
    });
  }
  function recolor() {
    blood.b_live_list(...live, ...list);
    COLORS.lines = [...words().subarray(48)].map(css);
    screen.recolor(COLORS);
  }
  const chart = {
    /** Seconds since 1970 when the page's clock was 0. */
    zero: Date.now() / 1e3 - performance.now() / 1e3,
    markets: names(0),
    kinds: names(1),
    meter,
    get indicators() {
      const count = blood.b_live_list(...live, ...list), w = words();
      return Array.from({ length: count }, (_, i) => ({ name: `${chart.kinds[w[i * 3]]} ${w[i * 3 + 1] || ""}`.trim(), color: css(w[i * 3 + 2]) }));
    },
    /** Returns 1 when the indicator is there already and 2 when there is no room for it. */
    add(kind, length) {
      const problem = blood.b_live_add(...live, ...data, ...packed, ...blocks, kind, length);
      recolor();
      return problem;
    },
    remove(number) {
      blood.b_live_remove(...live, ...data, ...packed, ...blocks, number);
      recolor();
    },
    /** Shows one market, or all of them. */
    show(market, every) {
      first = market;
      all = every;
      blood.b_live_leave(...live);
      layout();
    },
    goLive: () => {
      blood.b_live_now(...live);
      redraw();
    },
    /** The view in numbers, for tests. */
    studySource() {
      if (all) return;
      const out = new Float64Array(blood.memory.buffer, ...answer);
      const n = out[4], capacity = data[1] / (4 * 5), base = out[3], end = out[6] + chart.zero + lastFrame / 1e3 - base;
      return {
        n,
        start: end - out[5],
        end,
        left: out[HEAD2 + 5] / dpr,
        width: out[HEAD2 + 7] / dpr,
        values: new Float32Array(blood.memory.buffer, ...data),
        offset: first * 5 * capacity,
        capacity,
        price: (value) => value,
        seconds: (i) => base + i
      };
    },
    get state() {
      const [, , , base, candles, span, end, following, stretch, magnet, x, y] = new Float64Array(blood.memory.buffer, ...answer);
      return { base, candles, span, end, following: following === 1, stretch, magnet, x, y };
    }
  };
  Object.assign(COLORS, { grid: "#1d1d1d", up: "#e8e4dc", down: getComputedStyle(stage).getPropertyValue("--r").trim() || "#ff3d1f" });
  front.font = `100px ${FONT}`;
  blood.b_live_start(...live, ...ink, ...data, ...packed, ...blocks, Math.random() * 2 ** 52, chart.zero + performance.now() / 1e3, dpr, front.measureText("0").width / 100);
  recolor();
  layout();
  listen();
  new ResizeObserver(layout).observe(stage);
  new IntersectionObserver(([x]) => {
    visible = x.isIntersecting;
    wake();
  }).observe(stage);
  document.addEventListener("visibilitychange", wake);
  return chart;
}
export {
  liveChart
};
