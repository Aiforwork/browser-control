// bench/fixture-server.mjs â€” trang tinh de benchmark snapshot on dinh
import { createServer } from "node:http";

const port = Number(process.env.BENCH_PORT ?? 5192);
const rows = Array.from({ length: 42 }, (_, i) => `<li><button>Item ${i}</button><span>value ${i}</span></li>`).join("");
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Bench fixture</title>
<style>body{font:16px sans-serif}main{max-width:900px;margin:20px auto}</style></head>
<body><main><h1>Bench fixture</h1><p>Stable page for snapshot benchmark.</p>
<ul>${rows}</ul><form><label>Name <input name="name"></label><button type="submit">Save</button></form>
</main></body></html>`;

const server = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(html);
});
server.listen(port, "127.0.0.1", () => console.log(`bench fixture http://127.0.0.1:${port}/`));

