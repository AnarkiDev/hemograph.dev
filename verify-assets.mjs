import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const kit = "node_modules/@anarkidev/design/kit/public";
for (const file of ["ui.css", "forms.css", "ui.js", "templates.css", "hemograph/product.css", "archivo.woff2", "archivo-license.txt"]) {
  assert.ok(readFileSync("dist/" + file).equals(readFileSync(kit + "/" + file)), file + " differs from the installed kit");
}
const origin = new URL("https://hemograph.dev/");
const live = process.argv.includes("--live");
const localServer = process.argv.includes("--local");
const request = url => fetch(localServer ? new URL(url.pathname, "http://127.0.0.1:5194") : url, { redirect: "error" });
async function asset(url, type, width, height) {
  assert.equal(url.origin, origin.origin);
  const local = readFileSync("dist" + url.pathname);
  if (live || localServer) {
    const response = await request(url);
    assert.equal(response.status, 200, url.href);
    const mime = response.headers.get("content-type")?.split(";")[0];
    assert.ok(type === "javascript" ? ["text/javascript", "application/javascript"].includes(mime) : mime === type, url.href + " " + mime);
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(local), url.href);
  }
  if (width) {
    assert.equal(local.toString("ascii", 1, 4), "PNG");
    assert.equal(local.readUInt32BE(16), width, url.href);
    assert.equal(local.readUInt32BE(20), height, url.href);
  }
  return local;
}
if (live || localServer) {
  for (const file of ["ui.css", "forms.css", "templates.css", "site.css", "agent.css", "docs/docs.css", "hemograph/product.css"])
    await asset(new URL(file, origin), "text/css");
  for (const file of ["ui.js", "agent.js", "hemograph/product.js", "hemograph/chart.js", "docs/docs.js"])
    await asset(new URL(file, origin), "javascript");
}
const previewURLs = new Set();
for (const route of ["/", "/docs/"]) {
  const page = new URL(route, origin);
  const html = readFileSync("dist" + route + "index.html", "utf8");
  if (live || localServer) {
    const response = await request(page);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get("content-type")?.startsWith("text/html"));
    assert.ok(await response.text() === html, route + " does not match the build");
  }
  const tags = [...html.split("</head>")[0].matchAll(/<(?:meta|link) ([^>]+)>/g)]
    .map(m => Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(([,k,v])=>[k,v])));
  const link = key => new URL(tags.find(t => t.rel === key).href, page);
  const meta = key => tags.find(t => (t.name || t.property) === key).content;
  assert.equal(link("canonical").href, page.href);
  for (const field of ["title","description","image","image:alt"])
    assert.equal(meta("og:" + field), meta("twitter:" + field));
  assert.match(meta("og:image:alt"), /Hemograph/);
  previewURLs.add(meta("og:image"));
  await asset(new URL(meta("og:image")), "image/png", 1200, 630);
  await asset(link("image_src"), "image/png", 1080, 1080);
  await asset(link("apple-touch-icon"), "image/png", 180, 180);
  for (const size of ["16x16","32x32","any"]) {
    const icon = tags.find(t => t.rel === "icon" && t.sizes === size);
    await asset(new URL(icon.href, page), size === "any" ? "image/svg+xml" : "image/png", ...size.split("x").map(Number));
  }
  const manifestURL = link("manifest");
  const manifest = JSON.parse(await asset(manifestURL, "application/json"));
  assert.equal(manifest.name, "Hemograph");
  for (const key of ["start_url","scope"]) assert.equal(new URL(manifest[key],manifestURL).href,origin.href);
  for (const icon of manifest.icons)
    await asset(new URL(icon.src, manifestURL), "image/png", ...icon.sizes.split("x").map(Number));
  assert.deepEqual(manifest.icons.map(i=>[i.sizes,i.purpose]),[["192x192",undefined],["512x512",undefined],["512x512","maskable"]]);
}
assert.equal(previewURLs.size, 2);
console.log("Kit assets and "+(live ? "live" : "built")+" route identities verified.");
