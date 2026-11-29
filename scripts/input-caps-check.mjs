#!/usr/bin/env node
// 2.12 local check: oversized inputs are rejected cheaply.
//
//   npm run build && MCP_PORT=3912 TETA_PI_API_URL=http://127.0.0.1:9 node dist/index.js &
//   node scripts/input-caps-check.mjs http://127.0.0.1:3912 <server-pid>
//
// LOCAL ONLY: it sends ~1 MB bodies, so it refuses any non-loopback host.
// For prod use only small oversized inputs (see docs/mcp.md in infra).
// With a pid it prints the server's RSS before/after (macOS/Linux `ps`).
import { execFileSync } from "node:child_process";

const base = process.argv[2] ?? "http://127.0.0.1:3912";
const pid = process.argv[3];
const host = new URL(base).hostname;
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
  console.error(`refusing non-loopback target ${host}: this script sends ~1 MB bodies`);
  process.exit(2);
}

const H = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
const rss = () => (pid ? Number(execFileSync("ps", ["-o", "rss=", "-p", pid]).toString().trim()) : NaN);
const post = (body, extra = {}) =>
  fetch(`${base}/mcp`, { method: "POST", headers: { ...H, ...extra }, body });

const init = await post(
  JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "caps", version: "1" } },
  })
);
const sid = init.headers.get("mcp-session-id");
await init.text();
await (await post(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), { "mcp-session-id": sid })).text();

const call = (args, id) =>
  JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "teta_resolve_intent", arguments: args } });

let fails = 0;
const check = (label, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}  ${detail}`);
  if (!ok) fails++;
};

const before = rss();

// 1. ~1 MB of bad entity_types on a live session -> 413 from the transport cap.
const big = call({ query: "x", entity_types: Array(500_000).fill(1) }, 2);
let t = Date.now();
let r = await post(big, { "mcp-session-id": sid });
await r.text();
check("1 MB session body", r.status === 413, `status=${r.status} bytes=${big.length} ${Date.now() - t}ms`);

// 2. ~1 MB initialize body -> 413 from readJsonBody.
t = Date.now();
r = await post(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", pad: "x".repeat(1_000_000) }));
await r.text();
check("1 MB initialize body", r.status === 413, `status=${r.status} ${Date.now() - t}ms`);

// 3. 70 KB body (the size used for the live proof) -> 413.
r = await post(call({ query: "x".repeat(70_000) }, 3), { "mcp-session-id": sid });
await r.text();
check("70 KB body", r.status === 413, `status=${r.status}`);

// 4. 4 entity_types (in-cap body) -> validation error, not a call.
r = await post(call({ query: "x", entity_types: ["business", "person", "organization", "business"] }, 4), {
  "mcp-session-id": sid,
});
let text = await r.text();
check("4 entity_types", /too_big|Too big|<=3/i.test(text) && /isError|error/.test(text), text.slice(0, 160).replace(/\s+/g, " "));

// 5. 501-char query -> validation error.
r = await post(call({ query: "q".repeat(501) }, 5), { "mcp-session-id": sid });
text = await r.text();
check("501-char query", /too_big|Too big|<=500/i.test(text), text.slice(0, 160).replace(/\s+/g, " "));

const after = rss();
if (pid) {
  const growMb = (after - before) / 1024;
  check("RSS growth < 5 MB", growMb < 5, `before=${(before / 1024).toFixed(1)}MB after=${(after / 1024).toFixed(1)}MB`);
}
process.exit(fails ? 1 : 0);
