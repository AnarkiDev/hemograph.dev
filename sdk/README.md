# Hemograph

[Browser setup and API](https://hemograph.dev/docs/)

Use a positioned container with an explicit height. Call createChart after mounting in the browser. The WebGL 2 renderer and embedded WebAssembly module are shared across charts.

```js
import { createChart } from "@anarkidev/hemograph";

const chart = await createChart(document.querySelector("#chart"), {
  type: "line",
  interval: 60,
  rows: [
    { date: "2026-01-01T10:00:00Z", value: 10 },
    { date: "2026-01-01T10:01:00Z", value: 12 },
  ],
});
```

Pass a fresh array to chart.setData(rows) to update the series. Call chart.destroy() on unmount.
