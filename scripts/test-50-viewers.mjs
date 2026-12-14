#!/usr/bin/env node
/**
 * 50-Headless-Viewer Load & Stability Test for /live/view
 *
 * Zero external npm dependencies (uses Node 22 native fetch/WebSocket + headless Chrome CDP).
 *
 * Modes:
 *   1. Local relay mode (default, no keys required):
 *        node scripts/test-50-viewers.mjs
 *   2. Live Ably mode:
 *        ABLY_PUB_KEY="app.key:secret" ABLY_SUB_KEY="app.sub:secret" ROOM="TEST-50" node scripts/test-50-viewers.mjs
 */

import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const VIEWER_COUNT = Number(process.env.VIEWERS || 50);
const ROOM = (process.env.ROOM || "TEST-50").toUpperCase();
const ABLY_PUB_KEY = process.env.ABLY_PUB_KEY || "";
const ABLY_SUB_KEY = process.env.ABLY_SUB_KEY || "";
const LIVE_ABLY = Boolean(ABLY_PUB_KEY && ABLY_SUB_KEY);

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "/home/ubuntu/.local/bin/google-chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);

function findChrome() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error("Chrome/Chromium binary not found. Set CHROME_PATH.");
}

// ---- Lightweight local WebSocket pub/sub relay (used when ABLY_PUB_KEY is not set) ----
function encodeWsText(str) {
  const payload = Buffer.from(str, "utf8");
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function createLocalRelay() {
  const history = []; // last 50 messages
  const sockets = new Set();

  function broadcast(payload) {
    history.push(payload);
    if (history.length > 50) history.shift();
    const frame = encodeWsText(JSON.stringify(payload));
    for (const sock of sockets) {
      try { sock.write(frame); } catch {}
    }
  }

  function handleUpgrade(req, socket) {
    const key = req.headers["sec-websocket-key"];
    if (!key) { socket.destroy(); return; }
    const accept = crypto
      .createHash("sha1")
      .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
      .digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
      "Upgrade: websocket\r\n" +
      "Connection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => sockets.delete(socket));
    // Rewind up to 50 messages
    for (const item of history) {
      try { socket.write(encodeWsText(JSON.stringify(item))); } catch {}
    }
  }

  const mockAblyJs = `
    window.Ably = {
      Realtime: function () {
        var connListeners = [];
        var connState = "connecting";
        function emitState(s) {
          connState = s;
          connListeners.forEach(function (fn) { try { fn({ current: s }); } catch (e) {} });
        }
        return {
          connection: {
            get state() { return connState; },
            on: function (fn) { connListeners.push(fn); },
            connect: function () {}
          },
          channels: {
            get: function (name) {
              var subs = [];
              var proto = location.protocol === "https:" ? "wss:" : "ws:";
              var ws = new WebSocket(proto + "//" + location.host + "/__relay?channel=" + encodeURIComponent(name));
              ws.onopen = function () { emitState("connected"); };
              ws.onclose = function () { emitState("disconnected"); };
              ws.onmessage = function (ev) {
                var data = JSON.parse(ev.data);
                subs.forEach(function (fn) { fn({ name: "caption", data: data }); });
              };
              return {
                subscribe: function (a, b) {
                  var fn = typeof a === "function" ? a : b;
                  if (fn) subs.push(fn);
                },
                on: function () {}
              };
            }
          }
        };
      }
    };
  `;

  return { broadcast, handleUpgrade, mockAblyJs, getClientCount: () => sockets.size };
}

// ---- Local HTTP server serving static viewer HTML ----
async function startServer(relay) {
  let viewerHtml = fs.readFileSync(path.join(REPO_ROOT, "public/live-view.html"), "utf8");

  if (LIVE_ABLY) {
    viewerHtml = viewerHtml.replace("REPLACE_WITH_ABLY_SUBSCRIBE_ONLY_KEY", ABLY_SUB_KEY);
  } else {
    viewerHtml = viewerHtml
      .replace("REPLACE_WITH_ABLY_SUBSCRIBE_ONLY_KEY", "LOCAL_TEST_KEY")
      .replace("https://cdn.ably.com/lib/ably.min-2.js", "/__mock-ably.js")
      .replace(/<link[^>]+fonts\.googleapis\.com[^>]*>/g, "");
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/__mock-ably.js") {
      res.writeHead(200, { "Content-Type": "application/javascript" });
      res.end(relay.mockAblyJs);
      return;
    }
    if (url.pathname === "/live/view" || url.pathname === "/live-view.html") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store, max-age=0",
      });
      res.end(viewerHtml);
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });

  server.on("upgrade", (req, socket) => {
    if (req.url && req.url.startsWith("/__relay")) {
      relay.handleUpgrade(req, socket);
    } else {
      socket.destroy();
    }
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

// ---- Minimal CDP client over Node 22 native WebSocket ----
class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        const key = `${msg.sessionId || ""}:${msg.method}`;
        const fns = this.listeners.get(key) || [];
        for (const fn of fns) fn(msg.params);
      }
    });
  }
  send(method, params = {}, sessionId = undefined) {
    const id = this.nextId++;
    const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
    this.ws.send(JSON.stringify(payload));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  on(method, fn, sessionId = "") {
    const key = `${sessionId}:${method}`;
    if (!this.listeners.has(key)) this.listeners.set(key, []);
    this.listeners.get(key).push(fn);
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

async function launchChrome() {
  const chromeBin = findChrome();
  const port = 9333 + Math.floor(Math.random() * 500);
  const userDataDir = `/tmp/devin-captions-test-${Date.now()}`;
  const proc = spawn(
    chromeBin,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  let wsUrl = "";
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) {
        const j = await r.json();
        wsUrl = j.webSocketDebuggerUrl;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!wsUrl) {
    proc.kill("SIGKILL");
    throw new Error("Timed out waiting for headless Chrome CDP");
  }
  return { proc, wsUrl, userDataDir };
}

async function publishToAblyRest(payload) {
  const auth = Buffer.from(ABLY_PUB_KEY).toString("base64");
  const channel = encodeURIComponent(`captions:${ROOM}`);
  const res = await fetch(`https://rest.ably.io/channels/${channel}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name: "caption", data: payload }),
  });
  if (!res.ok) throw new Error(`Ably REST publish failed: HTTP ${res.status}`);
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function evalInTab(cdp, sessionId, expr) {
  const r = await cdp.send(
    "Runtime.evaluate",
    { expression: expr, returnByValue: true, awaitPromise: true },
    sessionId
  );
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.text || "Eval error");
  }
  return r.result ? r.result.value : undefined;
}

async function openViewerTab(cdp, url, mobile) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  if (mobile) {
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true },
      sessionId
    );
  }
  const errors = [];
  cdp.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails?.text || "exception"), sessionId);
  await cdp.send("Page.navigate", { url }, sessionId);
  return { targetId, sessionId, errors };
}

async function waitForCondition(fn, timeoutMs = 10000, intervalMs = 80) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return Date.now() - start;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Condition timed out after ${timeoutMs}ms`);
}

async function main() {
  const t0 = Date.now();
  const relay = createLocalRelay();
  const { server, baseUrl } = await startServer(relay);
  const chrome = await launchChrome();
  const cdp = new CdpClient(chrome.wsUrl);
  await cdp.connect();

  const publish = LIVE_ABLY ? publishToAblyRest : async (p) => relay.broadcast(p);
  const viewerUrl = `${baseUrl}/live/view?room=${encodeURIComponent(ROOM)}#lang=both`;

  console.log(`Mode: ${LIVE_ABLY ? "LIVE ABLY" : "LOCAL WS RELAY"} | Room: captions:${ROOM} | Viewers: ${VIEWER_COUNT}`);

  const tabs = [];
  try {
    // 1. Publish 2 initial lines BEFORE viewers join (tests rewind=50)
    await publish({
      id: "seg-rewind-1",
      en: "Welcome to Surf Forward 26 in Yangon.",
      my: "ရန်ကုန်မြို့ Surf Forward 26 မှ ကြိုဆိုပါသည်။",
    });
    await publish({
      id: "seg-rewind-2",
      en: "Today Kaung Zan Hein and Steel present HeySurf by Novisurf.",
      my: "ယနေ့ Kaung Zan Hein နှင့် Steel တို့က Novisurf ၏ HeySurf ကို တင်ဆက်ပါမည်။",
    });

    // 2. Open 50 headless Chrome viewer tabs (first 40 now, 10 late-joiners later)
    const initialBatch = Math.max(1, VIEWER_COUNT - 10);
    const openStart = Date.now();
    for (let i = 0; i < initialBatch; i += 10) {
      const slice = [];
      for (let j = i; j < Math.min(i + 10, initialBatch); j++) {
        slice.push(openViewerTab(cdp, viewerUrl, j % 2 === 0));
      }
      tabs.push(...(await Promise.all(slice)));
    }

    // Wait for all initial viewers to connect and receive rewind lines
    await waitForCondition(async () => {
      const states = await Promise.all(
        tabs.map((t) =>
          evalInTab(
            cdp,
            t.sessionId,
            `document.getElementById("dot")?.getAttribute("data-state") === "connected" && document.querySelectorAll(".line:not(.line--interim)").length >= 2`
          )
        )
      );
      return states.every(Boolean);
    }, 15000);
    console.log(`Initial ${initialBatch} viewers connected & rewound in ${Date.now() - openStart}ms`);

    // 3. Publish live interim + final + delayed-Burmese final, measuring DOM render latency across all tabs
    await publish({ id: "seg-live-3", en: "Alan Turing asked whether machines can", interim: true });
    await new Promise((r) => setTimeout(r, 120));

    const pub3At = Date.now();
    await publish({
      id: "seg-live-3",
      en: "Alan Turing asked whether machines can think, and APICTA recognized our work.",
      my: "Alan Turing က စက်တွေ စဉ်းစားနိုင်မလား မေးခဲ့ပြီး APICTA က ကျွန်တော်တို့အလုပ်ကို အသိအမှတ်ပြုခဲ့ပါတယ်။",
    });

    const latencies = await Promise.all(
      tabs.map(async (t) => {
        await waitForCondition(
          () => evalInTab(cdp, t.sessionId, `!!document.querySelector('[data-id="seg-live-3"].has-my')`),
          8000,
          20
        );
        return Date.now() - pub3At;
      })
    );

    // 4. Test 2s-fallback delayed Burmese update: publish English first, then Burmese update with same id
    await publish({
      id: "seg-delayed-4",
      en: "OpenRouter connects HeySurf to frontier models.",
    });
    await waitForCondition(async () => {
      const ok = await Promise.all(
        tabs.map((t) => evalInTab(cdp, t.sessionId, `!!document.querySelector('[data-id="seg-delayed-4"]')`))
      );
      return ok.every(Boolean);
    }, 8000);

    // Snapshot English text before delayed Burmese arrives
    const enBefore = await evalInTab(
      cdp,
      tabs[0].sessionId,
      `document.querySelector('[data-id="seg-delayed-4"] .en').textContent`
    );

    await publish({
      id: "seg-delayed-4",
      en: "SHOULD_NOT_OVERWRITE_FINAL_ENGLISH",
      my: "OpenRouter သည် HeySurf ကို ခေတ်မီမော်ဒယ်များနှင့် ချိတ်ဆက်ပေးသည်။",
    });

    await waitForCondition(async () => {
      const ok = await Promise.all(
        tabs.map((t) => evalInTab(cdp, t.sessionId, `!!document.querySelector('[data-id="seg-delayed-4"].has-my')`))
      );
      return ok.every(Boolean);
    }, 8000);

    const enAfter = await evalInTab(
      cdp,
      tabs[0].sessionId,
      `document.querySelector('[data-id="seg-delayed-4"] .en').textContent`
    );
    const stabilityOk = enBefore === enAfter && enAfter === "OpenRouter connects HeySurf to frontier models.";

    // 5. Open remaining 10 late-joining viewers and verify rewind delivers all 4 final lines
    const lateCount = VIEWER_COUNT - initialBatch;
    if (lateCount > 0) {
      const lateTabs = await Promise.all(
        Array.from({ length: lateCount }, (_, idx) => openViewerTab(cdp, viewerUrl, idx % 2 === 1))
      );
      tabs.push(...lateTabs);
      await waitForCondition(async () => {
        const ok = await Promise.all(
          lateTabs.map((t) =>
            evalInTab(cdp, t.sessionId, `document.querySelectorAll(".line:not(.line--interim)").length === 4`)
          )
        );
        return ok.every(Boolean);
      }, 15000);
    }

    // 6. Verify language toggle, URL hash persistence, and font size A+/A- on tab 0
    const uiCheck = await evalInTab(
      cdp,
      tabs[0].sessionId,
      `(function () {
        document.querySelector('button[data-lang="my"]').click();
        var langHash = location.hash;
        document.getElementById("sizeUp").click();
        var sizeHash = location.hash;
        var capSize = getComputedStyle(document.documentElement).getPropertyValue("--cap-size").trim();
        return { langHash: langHash, sizeHash: sizeHash, capSize: capSize, dataLang: document.documentElement.getAttribute("data-lang") };
      })()`
    );

    const totalErrors = tabs.reduce((sum, t) => sum + t.errors.length, 0);
    const finalCounts = await Promise.all(
      tabs.map((t) => evalInTab(cdp, t.sessionId, `document.querySelectorAll(".line:not(.line--interim)").length`))
    );
    const deliveredAll = finalCounts.filter((c) => c === 4).length;

    const results = {
      mode: LIVE_ABLY ? "live-ably" : "local-ws-relay",
      room: `captions:${ROOM}`,
      viewersOpened: tabs.length,
      viewersWithAll4Lines: deliveredAll,
      lateJoinersRewound: lateCount,
      latencyMs: {
        p50: percentile(latencies, 50),
        p95: percentile(latencies, 95),
        max: Math.max(...latencies),
      },
      stableFinalCaptions: stabilityOk,
      uiControls: uiCheck,
      pageErrors: totalErrors,
      totalRuntimeMs: Date.now() - t0,
    };

    console.log("\n=== 50-VIEWER TEST RESULTS ===");
    console.log(JSON.stringify(results, null, 2));

    if (deliveredAll !== VIEWER_COUNT || !stabilityOk || totalErrors > 0) {
      process.exitCode = 1;
    }
  } finally {
    cdp.close();
    chrome.proc.kill("SIGKILL");
    server.close();
    fs.rmSync(chrome.userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
