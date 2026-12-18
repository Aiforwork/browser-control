// ============================================================================
// BR12 criterion 2 - relay-owner isolation over a REAL bridge.
//
// WHAT IS REAL HERE: a real `Bridge` in server mode on an ephemeral port, real
// `ws` WebSocket clients, real round-trips through `bridge.serverOnMessage`, and
// the REAL shipped `SnapshotStore` (lib/refs.js) - the same class the extension
// service worker uses. Nothing on the transport is mocked.
//
// WHAT IS NOT PROVEN HERE - stated, not implied:
//   * No Chrome, no service worker, no `chrome.debugger`, no tab. The extension
//     side is a stand-in socket that drives the real store exactly as
//     background.js does (`lib/tools/inspect.js` snapshot -> `store.set`,
//     click -> `store.resolve`, `client.gone` -> `store.invalidateClient`).
//     Whether a real MV3 service worker keeps those stores apart across a
//     restart, and whether two real browsers can share one tab without ref
//     bleed, is BR16 live scope and is NOT asserted here.
//   * `bridge.js` is the in-process module, so this file cannot see a
//     cross-process lock or a second bridge instance.
//
// WHY THE STORE IS PART OF THIS TEST: the bridge does not own snapshots. It
// assigns the identity (`ws.clientId = c<n>`, bridge.js:399) and forwards it
// with every tool.call (`forwardToOne` -> `{...params, clientId}`,
// bridge.js:731). Per-client isolation is therefore only real if the shipped
// store keys on that id, which is what `SnapshotStore.key()` does.
// ============================================================================

import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket } from "ws";

// A fixture pairing token, set BEFORE the module reads it, so a real
// ~/.opencode-chrome-token on the machine cannot leak into this test.
const FIXTURE_TOKEN = "br12-relay-isolation-token";
process.env.OPENCODE_CHROME_TOKEN = FIXTURE_TOKEN;

const { Bridge } = await import("../src/bridge.js");
const { SnapshotStore } = await import("../../lib/refs.js");

const TAB = 7;

/** Poll a predicate until true, or fail with the last observed state. */
async function until(predicate, { timeoutMs = 5000, label = "condition", describe = () => "" } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (predicate()) return;
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${label} ${describe()}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function openSocket(url, options) {
  const ws = new WebSocket(url, options);
  const frames = [];
  ws.on("message", (raw) => {
    try {
      frames.push(JSON.parse(raw.toString()));
    } catch {
      /* ignore non-JSON frames */
    }
  });
  const opened = once(ws, "open");
  return { ws, frames, opened };
}

/**
 * An extension stand-in: a real socket that answers `tool.call` by driving the
 * real SnapshotStore with the `clientId` the bridge forwarded. This mirrors the
 * two shipped call sites the isolation claim depends on:
 *   lib/tools/inspect.js snapshot -> captureSnapshot -> SnapshotStore.set
 *   lib/tools/inspect.js click    -> SnapshotStore.resolve
 * and the `client.gone` cleanup registered in background.js:154-157.
 *
 * `page.rows` is the CURRENT page state, shared by every client: that is what a
 * real tab is. Each client's capture is stored under its own id, so the same
 * page yields the same ref STRING (`ref = e<backendNodeId>`, lib/refs.js) while
 * the BASELINES stay separate. Isolation is therefore "B cannot resolve a ref
 * that only exists in A's baseline", not "the ref strings differ".
 */
function extensionStandIn({ url, store, frames, page }) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers: { Origin: "chrome-extension://br12fixture" } });
    socket.on("error", reject);
    socket.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      frames.push(msg);

      // background.js:154-157 - the exact cleanup this test asserts.
      if (msg.method === "client.gone") {
        if (msg.params?.clientId) store.invalidateClient(msg.params.clientId);
        return;
      }
      if (msg.method !== "tool.call" || msg.id === undefined) return;

      const clientId = msg.params?.clientId ?? null;
      const action = msg.params?.name;
      const payload = msg.params?.arguments ?? {};
      const reply = (result) => socket.send(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }));
      const fail = (code, message) => socket.send(
        JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message, data: { code } } }),
      );

      try {
        if (action === "snapshot") {
          // Whatever the page currently holds is captured under THIS client's id.
          const rec = store.set(clientId, TAB, {
            url: "https://br12-relay.test/",
            title: "Relay",
            source: "snapshot",
            epoch: 1,
            entries: page.rows.map((row) => ({ ...row })),
          });
          const entry = rec.entries.find((e) => e.role === "listbox");
          reply({
            text: `Snapshot #${rec.generation}`,
            data: {
              tabId: TAB,
              generation: rec.generation,
              controls: [{ ref: entry.ref, name: entry.name }],
            },
          });
          return;
        }
        if (action === "click") {
          // The shipped resolve path: the ref is looked up in THIS client's store.
          const { entry } = store.resolve(clientId, TAB, { ref: payload.ref });
          reply({ text: `clicked ${entry.ref}`, data: { tabId: TAB, ref: entry.ref } });
          return;
        }
        fail("E_BAD_ARGS", `unknown tool ${action}`);
      } catch (error) {
        fail(error?.code ?? "E_INTERNAL", String(error?.message ?? error));
      }
    });
    socket.on("open", () => {
      socket.send(JSON.stringify({
        jsonrpc: "2.0",
        method: "hello",
        params: { client: "opencode-chrome-extension", instanceId: "br12-ext", label: "BR12 fixture", token: FIXTURE_TOKEN },
      }));
      resolve(socket);
    });
  });
}

function relayHello(ws, index) {
  ws.send(JSON.stringify({
    jsonrpc: "2.0",
    method: "hello",
    params: { client: "opencode-chrome-mcp", index },
  }));
}

function request(ws, frames, id, method, params) {
  ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  return until(() => frames.some((f) => f.id === id), { label: `response id=${id}` })
    .then(() => frames.find((f) => f.id === id));
}

test("relay owners are isolated: distinct clientIds, separate stores, and client.gone cleanup", async (t) => {
  const bridge = new Bridge();
  bridge.port = 0; // ephemeral: never collides with a real bridge on 18760
  bridge.log = () => {};

  const store = new SnapshotStore();
  // Page state is REAL shared page state: one tab, sequence of states.
  const page = {
    rows: [
      { role: "listbox", name: "Picker", backendNodeId: 1001, flags: [] },
      { role: "option", name: "Alpha", backendNodeId: 1002, flags: [] },
    ],
  };
  const extensionFrames = [];
  const sockets = [];

  try {
    await bridge.startServer();
    const port = bridge.http.address().port;
    const url = `ws://127.0.0.1:${port}`;

    const extension = await extensionStandIn({ url, store, frames: extensionFrames, page });
    sockets.push(extension);
    await until(() => bridge.extensions.size === 1, { label: "extension registration" });

    // ---- two REAL relay clients.
    const a = openSocket(url);
    const b = openSocket(url);
    sockets.push(a.ws, b.ws);
    await Promise.all([a.opened, b.opened]);
    relayHello(a.ws, 1);
    relayHello(b.ws, 2);
    await until(
      () => a.frames.some((f) => f.method === "bridge.welcome") && b.frames.some((f) => f.method === "bridge.welcome"),
      { label: "bridge.welcome on both relays" },
    );
    const idA = a.frames.find((f) => f.method === "bridge.welcome").params.clientId;
    const idB = b.frames.find((f) => f.method === "bridge.welcome").params.clientId;

    await t.test("each relay client receives its own distinct clientId", () => {
      assert.match(idA, /^c\d+$/, `unexpected clientId shape: ${idA}`);
      assert.match(idB, /^c\d+$/, `unexpected clientId shape: ${idB}`);
      assert.notEqual(idA, idB, "two relay clients must never share one identity");
      assert.equal(bridge.relayClients.size, 2);
    });

    // ---- A snapshots page state 1.
    const snapA = await request(a.ws, a.frames, 101, "tool.call", { name: "snapshot", arguments: { tabId: TAB } });
    assert.ok(snapA?.result, `A snapshot failed: ${JSON.stringify(snapA)}`);
    const refA = snapA.result.data.controls[0].ref;
    assert.equal(refA, "e1001");

    // The extension saw A's own id, not B's, not "relay"/"host".
    const forwardedA = extensionFrames.filter((f) => f.method === "tool.call");
    assert.equal(forwardedA.length, 1);
    assert.equal(forwardedA[0].params.clientId, idA, "the caller's own clientId must reach the extension");

    await t.test("a client with no baseline cannot resolve another owner's ref", async () => {
      // B has taken no snapshot yet: the store refuses rather than falling back
      // to A's entry or to any shared/default store.
      const early = await request(b.ws, b.frames, 102, "tool.call", { name: "click", arguments: { tabId: TAB, ref: refA } });
      assert.ok(early?.error, `B must not resolve A's ref before its own snapshot: ${JSON.stringify(early)}`);
      assert.equal(early.error.data.code, "E_NEED_SNAPSHOT");
      assert.equal(store.get(idB, TAB), null);
    });

    // ---- Page moves on (new backend node ids), then B snapshots state 2.
    page.rows = [
      { role: "listbox", name: "Picker", backendNodeId: 2001, flags: [] },
      { role: "option", name: "Zeta", backendNodeId: 2002, flags: [] },
    ];
    const snapB = await request(b.ws, b.frames, 103, "tool.call", { name: "snapshot", arguments: { tabId: TAB } });
    assert.ok(snapB?.result, `B snapshot failed: ${JSON.stringify(snapB)}`);
    const refB = snapB.result.data.controls[0].ref;
    assert.equal(refB, "e2001");

    await t.test("client B cannot read client A's ref, and A cannot read B's", async () => {
      // B holds a CURRENT, valid baseline of its own, so this is not a
      // "no snapshot" refusal: A's ref is simply not in B's map.
      const bReadsA = await request(b.ws, b.frames, 104, "tool.call", { name: "click", arguments: { tabId: TAB, ref: refA } });
      assert.ok(bReadsA?.error, `B must not resolve A's ref: ${JSON.stringify(bReadsA)}`);
      assert.equal(bReadsA.error.data.code, "E_REF_NOT_FOUND");

      const aReadsB = await request(a.ws, a.frames, 105, "tool.call", { name: "click", arguments: { tabId: TAB, ref: refB } });
      assert.ok(aReadsB?.error, `A must not resolve B's ref: ${JSON.stringify(aReadsB)}`);
      assert.equal(aReadsB.error.data.code, "E_REF_NOT_FOUND");

      // Each owner still resolves its OWN ref, which proves the refusals above
      // come from isolation and not from a broken resolve path.
      const ownA = await request(a.ws, a.frames, 106, "tool.call", { name: "click", arguments: { tabId: TAB, ref: refA } });
      assert.ok(ownA?.result, `A must still resolve its own ref: ${JSON.stringify(ownA)}`);
      assert.equal(ownA.result.data.ref, refA);
      const ownB = await request(b.ws, b.frames, 107, "tool.call", { name: "click", arguments: { tabId: TAB, ref: refB } });
      assert.ok(ownB?.result, `B must still resolve its own ref: ${JSON.stringify(ownB)}`);
      assert.equal(ownB.result.data.ref, refB);
    });

    await t.test("the two store entries are separate records, not shared state", () => {
      const recA = store.get(idA, TAB);
      const recB = store.get(idB, TAB);
      assert.ok(recA && recB, "both clients must have their own record");
      assert.notEqual(recA, recB, "one object shared by two clients would defeat isolation");
      assert.equal(recA.clientId, idA);
      assert.equal(recB.clientId, idB);
      // Each baseline holds exactly its own refs.
      assert.equal(recA.byRef.has(refA), true);
      assert.equal(recA.byRef.has(refB), false);
      assert.equal(recB.byRef.has(refB), true);
      assert.equal(recB.byRef.has(refA), false);
      // And no other client's id can be used to read A's entry.
      assert.equal(store.get("relay", TAB), null);
      assert.equal(store.get("host", TAB), null);
      assert.equal(store.get("default", TAB), null);
    });

    // ---- client.gone: A disconnects, the extension is told, A's store is cleared.
    const goneWait = until(
      () => extensionFrames.some((f) => f.method === "client.gone" && f.params?.clientId === idA),
      { label: "client.gone for A" },
    );
    a.ws.close();
    await goneWait;

    await t.test("client.gone carries the owner id and the extension drops only that owner", () => {
      const noticed = extensionFrames.filter((f) => f.method === "client.gone");
      assert.equal(noticed.length, 1, "one client left, so exactly one client.gone is broadcast");
      assert.equal(noticed[0].params.clientId, idA);
      assert.equal(store.get(idA, TAB), null, "the owner's snapshot store must be dropped");
      assert.ok(store.get(idB, TAB), "a surviving client's store must not be collateral");
      assert.equal(bridge.relayClients.has(a.ws), false);
      assert.equal(bridge.relayClients.size, 1);
    });

    await t.test("the surviving client keeps working after the other owner is gone", async () => {
      const still = await request(b.ws, b.frames, 108, "tool.call", { name: "click", arguments: { tabId: TAB, ref: refB } });
      assert.ok(still?.result, `B must keep its own ref after A left: ${JSON.stringify(still)}`);
      assert.equal(still.result.data.ref, refB);
      // A's ref is still unknown to B (nothing was inherited by A's departure).
      const orphan = await request(b.ws, b.frames, 109, "tool.call", { name: "click", arguments: { tabId: TAB, ref: refA } });
      assert.ok(orphan?.error, `the departed owner's ref must not become B's: ${JSON.stringify(orphan)}`);
      assert.equal(orphan.error.data.code, "E_REF_NOT_FOUND");
      assert.equal(bridge.relayClients.has(a.ws), false);
      const ids = [...bridge.relayClients.keys()].map((ws) => ws.clientId);
      assert.deepEqual(ids, [idB], "only the surviving owner remains registered");
    });
  } finally {
    for (const socket of sockets) {
      try {
        socket.terminate?.();
      } catch {
        /* owned socket */
      }
    }
    await bridge.stop();
  }
});

test("a relay reconnect is a NEW owner: ids never get reused for a different socket", async (t) => {
  const bridge = new Bridge();
  bridge.port = 0;
  bridge.log = () => {};
  const store = new SnapshotStore();
  const page = {
    rows: [
      { role: "listbox", name: "Picker", backendNodeId: 2001, flags: [] },
      { role: "option", name: "Beta", backendNodeId: 2002, flags: [] },
    ],
  };
  const extensionFrames = [];
  const sockets = [];

  try {
    await bridge.startServer();
    const port = bridge.http.address().port;
    const url = `ws://127.0.0.1:${port}`;

    const extension = await extensionStandIn({ url, store, frames: extensionFrames, page });
    sockets.push(extension);
    await until(() => bridge.extensions.size === 1);

    const first = openSocket(url);
    sockets.push(first.ws);
    await first.opened;
    relayHello(first.ws, 1);
    await until(() => first.frames.some((f) => f.method === "bridge.welcome"));
    const firstId = first.frames.find((f) => f.method === "bridge.welcome").params.clientId;

    await request(first.ws, first.frames, 201, "tool.call", { name: "snapshot", arguments: { tabId: TAB } });
    assert.ok(store.get(firstId, TAB), "first owner has a store entry");

    const gone = until(() => extensionFrames.some((f) => f.method === "client.gone" && f.params?.clientId === firstId));
    first.ws.close();
    await gone;
    assert.equal(store.get(firstId, TAB), null, "the old owner's store is dropped on disconnect");

    const second = openSocket(url);
    sockets.push(second.ws);
    await second.opened;
    relayHello(second.ws, 2);
    await until(() => second.frames.some((f) => f.method === "bridge.welcome"));
    const secondId = second.frames.find((f) => f.method === "bridge.welcome").params.clientId;

    await t.test("a reconnecting client gets a fresh id and starts with an empty store", async () => {
      assert.notEqual(secondId, firstId, "a new socket must not inherit the previous owner's identity");
      assert.equal(store.get(secondId, TAB), null, "and must not inherit its snapshot either");

      // The stale ref from the previous owner is refused for the new one.
      const stale = await request(second.ws, second.frames, 202, "tool.call", { name: "click", arguments: { tabId: TAB, ref: "e2001" } });
      assert.ok(stale?.error, `a new owner must not resolve an old owner's ref: ${JSON.stringify(stale)}`);
      assert.equal(stale.error.data.code, "E_NEED_SNAPSHOT");
    });
  } finally {
    for (const socket of sockets) {
      try {
        socket.terminate?.();
      } catch {
        /* owned socket */
      }
    }
    await bridge.stop();
  }
});
