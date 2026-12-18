// src/bridge.js - WebSocket bridge giua MCP server va Chrome extension
//
// Vai tro co the la SERVER hoac CLIENT:
//   - SERVER: process dau tien giu port 8765. Extension + cac MCP client
//     khac ket noi vao day. Server relay lenh tool.call tu MCP client -> extension.
//   - CLIENT: khi port da bi chiem, process nay se ket noi nhu client vao
//     server dang chay. Nho vay nhieu phien OpenCode (nhieu project) co the
//     dung chung mot bridge, khong lo xung dot port.
//
// Wire protocol (JSON-RPC 2.0):
//   ext  -> "hello"                 {client:"opencode-chrome-extension", version}
//   mcp  -> "hello"                 {client:"opencode-chrome-mcp"}
//   mcp  -> "tool.call"             {name, arguments}  -> ket qua
//   ext  -> "tool.result"/"tool.error"

import { WebSocketServer } from "ws";
import { createServer } from "node:http";
import { openSync, closeSync, readFileSync, unlinkSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir, homedir } from "node:os";

// 18760: tranh port 8765-8767 (dang dung boi ZALO_PERSONAL_AI_CALL gateway)
const PORT = Number(process.env.OPENCODE_CHROME_PORT ?? 18760);
const HOST = process.env.OPENCODE_CHROME_HOST ?? "127.0.0.1";

const MAX_CALL_TIMEOUT_MS = 90000;
const EXACT_UNAVAILABLE = "Exact browser target is unavailable.";
const EXACT_TIMEOUT = "Exact browser target did not answer before its deadline.";
const EXACT_BAD_ARGS = "Invalid exact tool request.";

function boundedTimeout(value, fallback = MAX_CALL_TIMEOUT_MS) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(MAX_CALL_TIMEOUT_MS, Math.max(1, Math.floor(number)));
}

function exactError(code, message) {
  const error = new Error(message);
  error.data = { code };
  return error;
}

function validExactName(value) {
  return typeof value === "string" && value.length > 0;
}

function validExactBrowserId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

function stripTimeoutMetadata(params) {
  const { timeoutMs: _timeoutMs, ...wire } = params ?? {};
  return wire;
}

function extensionFailure(res) {
  const code =
    typeof res?.data?.code === "string" && /^E_[A-Z0-9_]{1,60}$/.test(res.data.code)
      ? res.data.code
      : "E_TARGET_UNAVAILABLE";
  return exactError(
    code,
    code === "E_PERF_TIMEOUT" ? EXACT_TIMEOUT : "The selected browser could not complete the request.",
  );
}

/**
 * Validate a strict success result and stamp the trusted browser id.
 * Returns the stamped result; throws E_TARGET_UNAVAILABLE for anything that
 * cannot carry an identity. Never returns a value that would serialize as a
 * JSON-RPC frame without result or error.
 */
function stampExactIdentity(value, browserId) {
  if (value === null || value === undefined || typeof value !== "object" || Array.isArray(value)) {
    throw exactError("E_TARGET_UNAVAILABLE", EXACT_UNAVAILABLE);
  }
  if (value.data === undefined) {
    value.data = {};
  } else if (value.data === null || typeof value.data !== "object" || Array.isArray(value.data)) {
    throw exactError("E_TARGET_UNAVAILABLE", EXACT_UNAVAILABLE);
  }
  if (value.data.browserId !== undefined && value.data.browserId !== browserId) {
    throw exactError("E_TARGET_UNAVAILABLE", EXACT_UNAVAILABLE);
  }
  value.data.browserId = browserId;
  return value;
}

// ---------------------------------------------------------------------------
// Bao mat: bridge nghe tren localhost, nhung MOT TRANG WEB bat ky cung co the
// mo WebSocket toi ws://127.0.0.1:<port> (Chrome chi chan sau khi Local Network
// Access rollout rong rai). Neu khong chan, website doc hai co the dieu khien
// trinh duyet cua nguoi dung.
//
//  1. Tu choi moi ket noi co Origin http(s). Extension gui
//     "chrome-extension://<id>"; MCP client (Node) khong gui Origin.
//  2. Token tuy chon: OPENCODE_CHROME_TOKEN hoac ~/.opencode-chrome-token.
//     Chi ap dung cho extension, de khong pha vo cac MCP client dang chay.
// ---------------------------------------------------------------------------
function loadExpectedToken() {
  if (process.env.OPENCODE_CHROME_TOKEN) return String(process.env.OPENCODE_CHROME_TOKEN).trim();
  try {
    const file = join(homedir(), ".opencode-chrome-token");
    if (existsSync(file)) return readFileSync(file, "utf8").trim();
  } catch {
    /* ignore */
  }
  return "";
}
const EXPECTED_TOKEN = loadExpectedToken();

function isAllowedOrigin(origin) {
  if (!origin) return true; // Node/MCP client, curl, test harness
  return /^chrome-extension:\/\//i.test(origin) || /^moz-extension:\/\//i.test(origin);
}

// Lock file: chi mot process duoc quyen giu port.
//
// LY DO: tren Windows, Node mac dinh dat SO_REUSEADDR, nen HAI server co the
// bind cung mot port! (Linux thi khong). Neu khong co lock, cac process OpenCode
// se tu "moi" chon lam server -> traffic bi chia -> moi server chi thay mot
// phan cua extension -> tool bao "extension chua ket noi".
//
// Lock phai theo PORT: chay 2 bridge o 2 port khac nhau la hop le.
const LOCK_FILE = join(tmpdir(), `opencode-chrome-bridge-${PORT}.lock`);

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** @returns {boolean} true neu process nay giu quyen server */
function acquireLock() {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = openSync(LOCK_FILE, "wx");
      writeFileSync(LOCK_FILE, String(process.pid));
      closeSync(fd);
      return true;
    } catch (e) {
      if (e?.code !== "EEXIST") throw e;
      let owner = 0;
      try {
        owner = Number(readFileSync(LOCK_FILE, "utf8").trim());
      } catch {
        owner = 0;
      }
      if (owner && owner !== process.pid && pidAlive(owner)) {
        return false; // process khac con song va da giu port
      }
      // lock cu (process da chet) -> xoa va thu lai
      try {
        unlinkSync(LOCK_FILE);
      } catch {
        /* ignore */
      }
    }
  }
  return false;
}

function releaseLock() {
  try {
    const owner = Number(readFileSync(LOCK_FILE, "utf8").trim());
    if (owner === process.pid) unlinkSync(LOCK_FILE);
  } catch {
    /* ignore */
  }
}

process.on("exit", releaseLock);
process.on("SIGINT", () => {
  releaseLock();
  process.exit(0);
});
process.on("SIGTERM", () => {
  releaseLock();
  process.exit(0);
});

export class Bridge {
  constructor() {
    this.host = HOST;
    this.port = PORT;
    this.mode = null; // "server" | "client"

    // --- server side
    this.wss = null;
    /** @type {Map<any, {ws:any, info:any, at:number}>} tat ca extension da ket noi */
    this.extensions = new Map();
    this.extension = null; // extension moi nhat (moi nhat goc)
    this.relayClients = new Map(); // ws -> info
    this.clientSeq = 0;

    // --- client side (khi mode = client)
    this.clientWs = null;
    this.clientInfo = null;
    this.clientId = null;

    this.nextId = 1;
    this.pending = new Map(); // id -> {resolve, reject}
    this.onConnect = null;
    this.onDisconnect = null;
    this.onLog = null;

    // Thoi gian cho socket bi thay the nhan ban "superseded" truoc khi bi dong.
    // Neu dong ngay, extension cu reconnect ngay -> ping-pong giua 2 SW.
    this.supersedeGraceMs = 1500;
  }

  log(...a) {
    this.onLog?.(a.join(" "));
    console.error("[bridge]", ...a);
  }

  // ======================================================================
  // SERVER MODE
  // ======================================================================
  async startServer() {
    // HTTP server cung cap /health de script kiem tra + WS dung chung port.
    this.http = createServer((req, res) => {
      if (req.url === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            mode: "server",
            extensions: this.extensions.size,
            clients: this.relayClients.size,
            uptime: Math.round(process.uptime()),
          }),
        );
        return;
      }
      res.writeHead(404).end("not found");
    });

    this.wss = new WebSocketServer({ server: this.http });
    this.mode = "server";

    this.wss.on("connection", (ws, req) => {
      // Chan trang web dieu khien browser qua localhost WebSocket.
      const origin = req?.headers?.origin;
      if (!isAllowedOrigin(origin)) {
        this.log(`Tu choi WebSocket co Origin=${origin}`);
        try {
          ws.close(1008, "origin not allowed");
          setTimeout(() => ws.terminate?.(), 50);
        } catch {
          /* ignore */
        }
        return;
      }

      ws.isExtension = false;
      ws.isRelay = false;
      ws.clientId = null;
      ws.on("message", (data) => this.serverOnMessage(ws, data));
      ws.on("close", () => {
        if (ws.isExtension && this.extensions.has(ws)) {
          this.extensions.delete(ws);
          this.log("Extension mat ket noi.");
          this.onDisconnect?.();
          // Chon lai extension con lai moi nhat
          this.extension = this.newestExtension();
          // Thong bao cho MCP client: danh sach trinh duyet cua ho phai
          // bo extension vua mat, neu la danh sach se stale (hien browser
          // da chet nhung client van chay lenh len no).
          this.broadcastExtensionLost(ws.browserId ?? null);
        }
        if (ws.isRelay) {
          this.relayClients.delete(ws);
          // Extension khong can giu snapshot cua client da ngat ket noi.
          this.broadcastToExtensions("client.gone", { clientId: ws.clientId });
          this.log(`MCP client mat ket noi (${ws.clientId ?? "?"}).`);
        }
      });
      ws.on("error", () => {});
    });

    await new Promise((resolve, reject) => {
      this.http.once("error", reject);
      this.http.listen(this.port, this.host, () => {
        this.http.removeListener("error", reject);
        resolve();
      });
    });
    this.log(`WebSocket server: ws://${this.host}:${this.port}  (+ /health)`);
    this.keepaliveInterval = setInterval(() => {
      for (const [extWs] of this.extensions) {
        try {
          if (extWs.readyState === 1) {
            extWs.ping?.();
            this.sendTo(extWs, { jsonrpc: "2.0", method: "keepalive", params: { ts: Date.now() } });
          }
        } catch {
          /* ignore */
        }
      }
    }, 12000);
    if (typeof this.keepaliveInterval.unref === "function") this.keepaliveInterval.unref();
  }

  async serverOnMessage(ws, data) {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }

    // hello
    if (msg.method === "hello" && msg.id === undefined) {
      const info = msg.params ?? {};
      if (info.client === "opencode-chrome-extension") {
        if (EXPECTED_TOKEN && String(info.token ?? "") !== EXPECTED_TOKEN) {
          this.log("Extension gui token sai -> tu choi.");
          this.sendTo(ws, {
            jsonrpc: "2.0",
            method: "bridge.rejected",
            params: { code: "E_AUTH", message: "Pairing token khong dung. Nhap lai token trong popup extension." },
          });
          setTimeout(() => {
            try {
              ws.close(1008, "bad token");
            } catch {
              /* ignore */
            }
          }, 100);
          return;
        }
        // KHONG dong extension cu: nhieu trinh duyet (Chrome + CocCoc) deu co
        // the cung extension. Neu dong "replaced", hai ben se lien tuc ket noi
        // lai va day nhau (ping-pong), khong trinh duyet nao dung duoc.
        // Thay vao do giu tat ca va thu lan luot theo thu tu moi nhat.
        this.browserSeq = (this.browserSeq ?? 0) + 1;
        const ua = info.userAgent || "";
        // Fallback: suy ten tu userAgent khi extension cu chua gui 'label'
        // (du an cap nhat sau, hoac nguoi dung dung ban extension cũ).
        const derived =
          /Edg\//i.test(ua) ? "Edge"
          : /OPR\//i.test(ua) ? "Opera"
          : /Brave\//i.test(ua) ? "Brave"
          : /Firefox\//i.test(ua) ? "Firefox"
          : /Chrome\//i.test(ua) ? "Chrome"
          : "Browser";
        // ID on dinh: extension gui 'instanceId' (luu trong storage.local) ->
        // giu nguyen qua reconnect va bridge restart. Neu extension cu khong co
        // thi dung ID thu tu b1, b2...
        const id = info.instanceId || `b${this.browserSeq}`;
        const entry = {
          ws,
          info,
          at: Date.now(),
          id,
          label: info.label || info.derived || derived,
          userAgent: ua,
          brands: info.brands || [],
        };
        this.extensions.set(ws, entry);
        // Cung instanceId (extension reconnect) -> socket CU bi socket MOI thay the.
        //
        // KHONG close ngay: extension cu se reconnect lai ngay lap tuc, tao
        // ping-pong giua hai service worker cua cung mot trinh duyet. Bridge
        // chi giu duoc 1 entry cho instanceId do nen /health dao dong giua 1 va 2,
        // va khong trinh duyet nao dung duoc (tool.call that bai).
        //
        // Thay vao do: bao socket cu "bridge.superseded" de no dung reconnect,
        // roi chi dong sau mot khoang cho (grace) de no co thoi gian nhan tin.
        if (this.extensions.size > 1) {
          for (const [otherWs, other] of this.extensions) {
            if (otherWs !== ws && other.id === entry.id) {
              this.extensions.delete(otherWs);
              this.retireExtension(otherWs, entry.id);
            }
          }
        }
        ws.isExtension = true;
        ws.browserId = entry.id;
        this.extension = { ws, info };
        this.log(
          `Extension ket noi [${entry.id}] ${entry.label} :: ${entry.userAgent}`,
        );
        this.onConnect?.(info);
        // Thong bao cho cac MCP client dang o mode client
        for (const [relayWs] of this.relayClients) {
          this.sendTo(relayWs, {
            jsonrpc: "2.0",
            method: "bridge.info",
            params: { extension: info },
          });
        }
      } else {
        ws.isRelay = true;
        ws.clientId = `c${++this.clientSeq}`;
        this.relayClients.set(ws, { ...info, clientId: ws.clientId });
        this.sendTo(ws, { jsonrpc: "2.0", method: "bridge.welcome", params: { clientId: ws.clientId, protocol: 2 } });
        this.log(`MCP client da ket noi: ${ws.clientId}`, JSON.stringify(info));
      }
      return;
    }

    // Response tu extension -> chuyen tiep cho MCP client da gui yeu cau
    if (msg.id !== undefined && msg.method === undefined) {
      const p = this.pending.get(msg.id);
      if (p) {
        this.pending.delete(msg.id);
        if (msg.error) {
          const err = new Error(msg.error.message || "Extension error");
          if (msg.error.data !== undefined) err.data = msg.error.data;
          p.reject(err);
        } else {
          p.resolve(msg.result);
        }
      }
      return;
    }

    // Request tu MCP client -> forward xuong extension
    if (msg.method === "tool.call" && msg.id !== undefined) {
      const res = await this.forwardToExtension(
        stripTimeoutMetadata(msg.params ?? {}),
        boundedTimeout(msg.params?.timeoutMs),
        msg.params?.arguments?.browser ?? null,
        ws.clientId ?? "relay",
      );
      if (res.ok) {
        this.sendTo(ws, { jsonrpc: "2.0", id: msg.id, result: res.value });
      } else {
        this.sendTo(ws, {
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32000, message: res.error, ...(res.data ? { data: res.data } : {}) },
        });
      }
      return;
    }

    // Strict single-target call: server selects only entry.id === browserId.
    if (msg.method === "tool.call.exact" && msg.id !== undefined) {
      const params = msg.params ?? {};
      const name = params.name;
      const browserId = params.browserId;
      if (!validExactName(name) || !validExactBrowserId(browserId)) {
        this.sendTo(ws, {
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32602, message: EXACT_BAD_ARGS, data: { code: "E_BAD_ARGS" } },
        });
        return;
      }
      const timeoutMs = boundedTimeout(params.timeoutMs);
      const callerClientId = ws.clientId ?? "relay";
      const selected = [...this.extensions.values()].find((entry) => entry.id === browserId) ?? null;
      if (!selected) {
        this.sendTo(ws, {
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32000, message: EXACT_UNAVAILABLE, data: { code: "E_TARGET_UNAVAILABLE" } },
        });
        return;
      }
      const res = await this.forwardToOne(
        selected.ws,
        { name, arguments: params.arguments ?? {} },
        timeoutMs,
        callerClientId,
        "E_PERF_TIMEOUT",
      );
      if (!res.ok) {
        const failure = extensionFailure(res);
        this.sendTo(ws, {
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32000, message: failure.message, data: failure.data },
        });
        return;
      }
      const value = res.value;
      try {
        this.sendTo(ws, { jsonrpc: "2.0", id: msg.id, result: stampExactIdentity(value, selected.id) });
      } catch (failure) {
        this.sendTo(ws, {
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32000, message: EXACT_UNAVAILABLE, data: { code: "E_TARGET_UNAVAILABLE" } },
        });
      }
      return;
    }

    // MCP client hoi danh sach trinh duyet
    if (msg.method === "browsers" && msg.id !== undefined) {
      this.sendTo(ws, {
        jsonrpc: "2.0",
        id: msg.id,
        result: this.browsers(msg.params?.filter),
      });
      return;
    }

    // Ping: dung de process khac biet da co server dang chay hay chua
    if (msg.method === "ping" && msg.id !== undefined) {
      this.sendTo(ws, { jsonrpc: "2.0", id: msg.id, result: { ok: true, mode: "server" } });
      return;
    }

    // Notification
    if (msg.method && msg.id === undefined) {
      this.log("notification:", msg.method, JSON.stringify(msg.params ?? {}).slice(0, 200));
    }
  }

  sendTo(ws, obj) {
    try {
      if (ws.readyState === 1) ws.send(JSON.stringify(obj));
    } catch {
      /* ignore */
    }
  }

  /**
   * Thong bao moi MCP client biet mot extension da mat ket noi,
   * de danh sach trinh duyet tren phia client khong bi stale.
   */
  broadcastExtensionLost(id) {
    for (const [relayWs] of this.relayClients) {
      this.sendTo(relayWs, {
        jsonrpc: "2.0",
        method: "bridge.disconnect",
        params: { extensionId: id },
      });
    }
  }

  /**
   * Socket bi thay the boi socket moi cung instanceId.
   *
   * Gui "bridge.superseded" truoc de extension biet phai dung reconnect,
   * chi dong socket sau khi da cho it nhat mot khoang (grace).
   * Dong ngay se tao ping-pong: extension cu reconnect -> bridge dong socket
   * moi -> extension moi reconnect -> ...
   */
  retireExtension(ws, id) {
    this.log(`Extension cu bi thay the [${id}] -> gui superseded, dong sau ${this.supersedeGraceMs}ms`);
    try {
      ws.send(
        JSON.stringify({
          jsonrpc: "2.0",
          method: "bridge.superseded",
          params: { instanceId: id },
        }),
      );
    } catch {
      /* ignore */
    }
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }, this.supersedeGraceMs);
    // Khong giu process song vi timer
    if (typeof timer.unref === "function") timer.unref();
  }

  /** Client mode: hoi server danh sach trinh duyet. */
  async listBrowsers(filter = null) {
    if (this.mode === "server") return this.browsers(filter);
    if (this.clientWs?.readyState !== 1) {
      throw new Error("Chua ket noi duoc bridge server.");
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Timeout khi hoi danh sach trinh duyet"));
      }, 15000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.sendTo(this.clientWs, {
        jsonrpc: "2.0",
        id,
        method: "browsers",
        params: { filter },
      });
    });
  }

  /**
   * Danh sach cac trinh duyet dang chay extension.
   * @param {string} [filter] loc theo id (b1, b2) hoac ten (chrome, cococ)
   */
  browsers(filter) {
    const all = [...this.extensions.values()].sort((a, b) => a.id.localeCompare(b.id));
    const f = filter ? String(filter).toLowerCase() : null;
    const match = all.filter(
      (e) => !f || e.id.toLowerCase() === f || e.label.toLowerCase() === f || e.label.toLowerCase().includes(f),
    );
    return match.map((e) => ({
      id: e.id,
      label: e.label,
      userAgent: e.userAgent,
      brands: e.brands,
      connectedAt: new Date(e.at).toISOString(),
    }));
  }

  /**
   * Gui tool.call den extension.
   *
   * Co the co NHIEU trinh duyet cung chay extension (Chrome, CocCoc...).
   * - neu chi dinh `browser` (id/ten) -> chi thu dung extension do
   * - neu khong chi dinh -> thu lan luot theo thu tu moi nhat; neu extension
   *   hien tai bao "khong tim thay tab" (tab thuoc trinh duyet khac) -> thu tiep
   */
  async forwardToExtension(params, timeoutMs = 90000, browserFilter = null, clientId = "host", deadline = null) {
    const all = [...this.extensions.values()].sort((a, b) => b.at - a.at);
    const budgetEnd = Number.isFinite(deadline) ? deadline : performance.now() + boundedTimeout(timeoutMs);
    let candidates = all;
    let exactId = false;
    if (browserFilter) {
      const filter = String(browserFilter);
      const f = filter.toLowerCase();
      const exact = all.find(e => e.id === filter) ?? all.find(e => e.id.toLowerCase() === f);
      exactId = Boolean(exact);
      candidates = exact ? [exact] : all.filter(e => e.label.toLowerCase() === f || e.label.toLowerCase().includes(f));
      if (!candidates.length) {
        return {
          ok: false,
          error:
            `Khong tim thay trinh duyet "${browserFilter}". Dang ket noi: ` +
            (all.map((e) => `${e.id}=${e.label}`).join(", ") || "(khong co)"),
        };
      }
    }
    if (!candidates.length) {
      return {
        ok: false,
        error:
          "Chrome extension chua ket noi. Hay mo Chrome va bat extension 'OpenCode Browser Control' " +
          "(badge phai hien 'ON'). Neu chua load: chrome://extensions -> Developer mode -> Load unpacked " +
          "-> chon D:\\Tools\\opencode-chrome-extension",
      };
    }

    let lastError = null;
    let lastData = null;
    for (const ext of candidates) {
      const remaining = Math.floor(budgetEnd - performance.now());
      if (remaining < 1) {
        return {
          ok: false,
          error: EXACT_TIMEOUT,
          data: { code: "E_PERF_TIMEOUT" },
        };
      }
      const res = await this.forwardToOne(ext.ws, stripTimeoutMetadata(params), remaining, clientId);
      if (res.ok) {
        // Gan browserId vao MOI ket qua de client biet trinh duyet nao da tra loi.
        if (res.value && typeof res.value === "object") {
          if (!res.value.data || typeof res.value.data !== "object") res.value.data = {};
          res.value.data.browserId = ext.id;
          if (!res.value.data.browserLabel) res.value.data.browserLabel = ext.label;
        }
        return res;
      }
      lastError = res.error;
      lastData = res.data ?? null;
      // Loi "khong tim thay tab" hoac "khong co tool" -> thu trinh duyet khac
      // (vi du: 1 browser chay ban extension cu, khong co tool moi).
      const retryable = /No tab with id|khong tim thay tab|tab khong ton tai|Invalid tab|Tool khong ton tai/i.test(
        res.error ?? "",
      );
      if (exactId || !retryable) return res;
      this.log(
        `Tab khong thuoc [${ext.id}] ${ext.label} -> thu trinh duyet khac (${candidates.length} dang mo).`,
      );
    }
    return { ok: false, error: lastError, ...(lastData ? { data: lastData } : {}) };
  }

  forwardToOne(ws, params, timeoutMs = 90000, clientId = "host", timeoutCode = null) {
    const id = this.nextId++;
    // clientId quyet dinh kho snapshot ben extension. Moi IDE co kho rieng.
    const forwarded = { ...params, clientId };
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({
          ok: false,
          error: `Extension khong phan hoi (timeout ${timeoutMs}ms)`,
          ...(timeoutCode ? { data: { code: timeoutCode } } : {}),
        });
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve({ ok: true, value: v });
        },
        reject: (e) => {
          clearTimeout(timer);
          resolve({
            ok: false,
            error: e?.message || String(e),
            ...(e?.data !== undefined ? { data: e.data } : {}),
          });
        },
      });
      this.sendTo(ws, {
        jsonrpc: "2.0",
        id,
        method: "tool.call",
        params: forwarded,
      });
    });
  }

  /** Gui notification toi moi extension dang ket noi. */
  broadcastToExtensions(method, params) {
    for (const [ws] of this.extensions) {
      this.sendTo(ws, { jsonrpc: "2.0", method, params });
    }
  }

  // ======================================================================
  // CLIENT MODE
  // ======================================================================
  async startClient() {
    this.mode = "client";
    const { WebSocket } = await import("ws");
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://${this.host}:${this.port}`);
      this.clientWs = ws;
      const timer = setTimeout(() => reject(new Error("timeout")), 10000);

      ws.on("open", () => {
        clearTimeout(timer);
        ws.send(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "hello",
            params: { client: "opencode-chrome-mcp", pid: process.pid },
          }),
        );
        this.log(`Da ket noi vao bridge dang chay tai ws://${this.host}:${this.port}`);
        resolve();
      });
      ws.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      ws.on("message", (data) => this.clientOnMessage(data));
      ws.on("close", () => {
        this.clientWs = null;
        this.log("Mat ket noi voi bridge server.");
        this.onDisconnect?.();
        // thu ket noi lai sau 2 giay
        setTimeout(() => {
          if (this.mode === "client") this.startClient().catch(() => {});
        }, 2000);
      });
    });
  }

  async clientOnMessage(data) {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }

    // Response cua chung ta toi bridge server (id co, method khong co)
    if (msg.id !== undefined && msg.method === undefined) {
      const p = this.pending.get(msg.id);
      if (p) {
        this.pending.delete(msg.id);
        if (msg.error) {
          const err = new Error(msg.error.message || "Bridge error");
          if (msg.error.data !== undefined) err.data = msg.error.data;
          p.reject(err);
        } else {
          p.resolve(msg.result);
        }
      }
      return;
    }

    // Server thong bao extension vua ket noi
    if (msg.method === "bridge.info" && msg.id === undefined) {
      this.clientInfo = msg.params?.extension ?? null;
      this.log("Bridge server bao extension:", JSON.stringify(this.clientInfo));
      this.onConnect?.(this.clientInfo);
      return;
    }

    // Server thong bao mot extension da mat ket noi -> danh sach trinh duyet
    // tren phia client phai bo no ra, neu la client se chay lenh len browser
    // da khong con extension.
    if (msg.method === "bridge.disconnect" && msg.id === undefined) {
      this.clientInfo = null;
      this.log("Bridge server bao extension mat ket noi:", JSON.stringify(msg.params ?? {}));
      for (const [pid, p] of this.pending.entries()) {
        this.pending.delete(pid);
        p.reject(new Error("Extension mat ket noi tam thoi"));
      }
      this.onDisconnect?.();
      return;
    }

    // Server gui yeu cau tool.call
    if (msg.method === "tool.call" && msg.id !== undefined) {
      this.sendTo(this.clientWs, {
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32603, message: "MCP process khong xu ly tool.call" },
      });
    }
  }

  // ======================================================================
  // PUBLIC API
  // ======================================================================
  /** Extension vua ket noi nhat (giai quyet viec nhieu Chrome cung chay extension). */
  newestExtension() {
    let best = null;
    for (const e of this.extensions.values()) {
      if (!best || e.at > best.at) best = e;
    }
    return best;
  }

  get connected() {
    return this.mode === "server" ? Boolean(this.extension) : this.clientWs?.readyState === 1;
  }

  get info() {
    return this.mode === "server" ? this.extension?.info : this.clientInfo;
  }

  /**
   * Gọi tool. Trong server mode: forward qua relay client dang active.
   * Trong client mode: gui lenh "tool.call" cho bridge server.
   */
  async callTool(name, args = {}, timeoutMs = 90000, _retried = false) {
    try {
      return await this._callToolOnce(name, args, timeoutMs);
    } catch (e) {
      if (!_retried && /mat ket noi|khong phan hoi|chua ket noi/i.test(String(e?.message || e))) {
        await new Promise((r) => setTimeout(r, 700));
        return await this._callToolOnce(name, args, timeoutMs);
      }
      throw e;
    }
  }

  /** Single attempt, no retry. Used by bounded performance collection. */
  async callToolOnce(name, args = {}, timeoutMs = MAX_CALL_TIMEOUT_MS) {
    return this._callToolOnce(name, args, timeoutMs);
  }

  /**
   * Strict routing to one exact browser ID in both server and client modes.
   * Never fuzzy-matches labels, never falls back, never retries.
   */
  async callToolExact(name, args = {}, browserId, timeoutMs = MAX_CALL_TIMEOUT_MS) {
    if (!validExactName(name) || !validExactBrowserId(browserId)) {
      throw exactError("E_BAD_ARGS", EXACT_BAD_ARGS);
    }
    const timeout = boundedTimeout(timeoutMs);
    if (this.mode === "server") {
      const selected = [...this.extensions.values()].find((entry) => entry.id === browserId) ?? null;
      if (!selected || selected.ws?.readyState !== 1) {
        throw exactError("E_TARGET_UNAVAILABLE", EXACT_UNAVAILABLE);
      }
      const res = await this.forwardToOne(selected.ws, { name, arguments: args }, timeout, "host", "E_PERF_TIMEOUT");
      if (!res.ok) throw extensionFailure(res);
      return stampExactIdentity(res.value, selected.id);
    }
    if (this.mode !== "client") throw exactError("E_TARGET_UNAVAILABLE", EXACT_UNAVAILABLE);
    if (this.clientWs?.readyState !== 1) throw exactError("E_TARGET_UNAVAILABLE", EXACT_UNAVAILABLE);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(exactError("E_PERF_TIMEOUT", EXACT_TIMEOUT));
      }, timeout);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          try {
            resolve(stampExactIdentity(value, browserId));
          } catch (error) {
            reject(error);
          }
        },
        reject: (error) => {
          clearTimeout(timer);
          if (error?.data?.code) reject(extensionFailure({ data: error.data }));
          else reject(exactError("E_TARGET_UNAVAILABLE", EXACT_UNAVAILABLE));
        },
      });
      this.sendTo(this.clientWs, {
        jsonrpc: "2.0",
        id,
        method: "tool.call.exact",
        params: { name, arguments: args, browserId, timeoutMs: timeout },
      });
    });
  }

  async _callToolOnce(name, args = {}, timeoutMs = 90000) {
    if (this.mode === "server") {
      // Owner cua bridge server dung truc tiep extension.
      if (this.extensions.size) {
        const res = await this.forwardToExtension(
          { name, arguments: args },
          timeoutMs,
          args?.browser ?? null,
          "host",
          Number.isFinite(timeoutMs) ? performance.now() + timeoutMs : null,
        );
        if (res.ok) return res.value;
        const err = new Error(res.error);
        if (res.data !== undefined) err.data = res.data;
        throw err;
      }
      // KHONG forward tool.call cho relay client: relay la mot MCP process
      // khac, no khong so huu extension va se tra loi "khong xu ly tool.call".
      // Truoc day nhanh nay lam request that bai voi loi kho hieu.
      throw new Error(
        "Chrome extension chua ket noi. Hay mo Chrome va bat extension 'OpenCode Browser Control' " +
          "(badge phai hien 'ON'). Neu chua load: chrome://extensions -> Developer mode -> Load unpacked " +
          "-> chon D:\\Tools\\opencode-chrome-extension",
      );
    }

    // client mode
    if (this.clientWs?.readyState !== 1) {
      throw new Error("Chua ket noi duoc bridge server (ws://" + this.host + ":" + this.port + ").");
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Bridge khong phan hoi sau ${timeoutMs}ms (tool: ${name})`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.sendTo(this.clientWs, {
        jsonrpc: "2.0",
        id,
        method: "tool.call",
        params: { name, arguments: args, timeoutMs },
      });
    });
  }

  async stop() {
    try {
      this.clientWs?.close();
    } catch {
      /* ignore */
    }
    try {
      this.extension?.ws?.close();
    } catch {
      /* ignore */
    }
    if (this.wss) {
      for (const ws of this.wss.clients ?? []) {
        try {
          ws.terminate();
        } catch {
          /* ignore */
        }
      }
      await new Promise((r) => this.wss.close(r));
    }
    if (this.http?.listening) {
      await new Promise((r) => this.http.close(r));
    }
    if (this.holdsLock) releaseLock();
  }
}

// Standalone daemon mode: `node mcp/src/bridge.js --daemon`
if (process.argv.includes("--daemon")) {
  startBridge().then((b) => {
    console.error(`[bridge-daemon] running in ${b.mode} mode on ws://${b.host}:${b.port}`);
    setInterval(() => {}, 60000);
  }).catch((err) => {
    console.error("[bridge-daemon] error:", err);
    process.exit(1);
  });
}

/**
 * Hoi xem da co bridge server nao dang chay tren port hay chua.
 *
 * BAT BUOC: tren Windows, Node mac dinh dat SO_REUSEADDR, nen HAI server co
 * the bind cung mot port! Neu khong kiem tra, hai process se cung chay "server",
 * moi process giu mot phan extension -> split-brain (tool chi thay 1 trinh duyet).
 * Vi vay phai chuan xac BIET da co server chua, chu khong chi dua vao lock file.
 */
async function probeExistingServer(host, port, timeoutMs = 1500) {
  const { WebSocket } = await import("ws");
  return new Promise((resolve) => {
    let ws;
    try {
      ws = new WebSocket(`ws://${host}:${port}`);
    } catch {
      resolve(false);
      return;
    }
    let settled = false;
    const done = (v) => {
      if (settled) return;
      settled = true;
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      resolve(v);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    ws.on("open", () => {
      try {
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }));
      } catch {
        /* ignore */
      }
    });
    ws.on("message", () => {
      clearTimeout(timer);
      done(true);
    });
    ws.on("error", () => {
      clearTimeout(timer);
      done(false);
    });
    ws.on("close", () => {
      clearTimeout(timer);
      done(false);
    });
  });
}

/** Bat dau bridge: thu lam SERVER truoc, neu port da dung thi lam CLIENT. */
export async function startBridge() {
  const b = new Bridge();

  // 1. Da co server dang chay chua? -> client mode
  if (await probeExistingServer(HOST, PORT)) {
    b.log("Da co bridge server khac -> chuyen sang mode client.");
    await b.startClient();
    return b;
  }

  // 2. Lock theo port: chong TOCTOU (hai process cung probe thay "chua co"
  //    roi cung bind duoc tren Windows nho SO_REUSEADDR).
  if (!acquireLock()) {
    b.log("Lock thuoc process khac -> chuyen sang mode client.");
    await b.startClient();
    return b;
  }
  b.holdsLock = true;

  // 3. Thu giu port. Neu that bai (EADDRINUSE) -> client mode.
  try {
    await b.startServer();
    b.log("mode = server");
  } catch (e) {
    releaseLock();
    b.holdsLock = false;
    if (e?.code === "EADDRINUSE") {
      b.log("Port da duoc chiem -> chuyen sang mode client.");
      await b.startClient();
    } else {
      throw e;
    }
  }
  return b;
}
