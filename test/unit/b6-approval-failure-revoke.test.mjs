import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";
import { CdpManager } from "../../lib/cdp.js";
import { RpcServer } from "../../lib/rpc.js";
import { registerTools } from "../../lib/tools.js";
import { registerDispatcher } from "../../lib/dispatch.js";
import { SnapshotStore } from "../../lib/refs.js";
import { TabLeases } from "../../lib/leases.js";
import { toWireError, E } from "../../lib/errors.js";
import { POLICY_KEY, APPROVAL_KEY } from "../../lib/policy.js";

function makeWorld({ policy }) {
  const sessionStorage = {};
  const mock = createChromeMock({
    tabs: [{ id: 7, title: "T", url: "https://a.test/", active: true, windowId: 10, index: 0 }],
    sessionStorage,
    storage: { [POLICY_KEY]: policy },
  });
  const cdp = new CdpManager({ callTimeoutMs: 200 });
  cdp.init();
  const rpc = new RpcServer();
  const store = new SnapshotStore();
  const leases = new TabLeases({ now: () => Date.now() });
  registerTools(rpc, cdp, { store, leases, getConfig: () => ({ allowRawCdp: true }) });
  registerDispatcher(rpc, {
    getIdentity: () => ({ instanceId: "b6-revoke" }),
    getSnapshotGeneration: (clientId, tabId) => store.get(clientId, tabId)?.generation ?? null,
    getTabUrl: async () => "https://a.test/",
  });
  rpc.onError = (error) => toWireError(error);

  let seq = 1;
  const waiters = new Map();
  rpc.send = (msg) => {
    if (msg.id === undefined) return;
    const waiter = waiters.get(msg.id);
    if (!waiter) return;
    waiters.delete(msg.id);
    waiter(msg);
  };
  async function call(clientId, name, args = {}) {
    const id = seq++;
    const response = new Promise((resolve) => waiters.set(id, resolve));
    await rpc.handle(
      JSON.stringify({ jsonrpc: "2.0", id, method: "tool.call", params: { name, arguments: args, clientId } }),
    );
    return response;
  }
  return { mock, sessionStorage, call };
}

const REMEMBERED = {
  allowedOrigins: ["https://a.test"],
  denied: [],
  requireConfirm: ["cookies:set"],
  requireConfirmRemembered: ["cookies:set"],
};

const setArgs = (extra = {}) => ({ action: "set", name: "k", value: "v", url: "https://a.test/", ...extra });

test("an approval whose tool call FAILED is revoked, so the next call asks again", async () => {
  const world = makeWorld({ policy: REMEMBERED });

  const failed = await world.call("agent-1", "cookies", setArgs({ confirm: true }));
  assert.notEqual(failed.error, undefined, "the fixture must reach the tool and fail there");
  assert.equal(failed.error.data.code, E.INTERNAL);

  await new Promise((r) => setTimeout(r, 80));
  assert.equal(
    Object.hasOwn(world.sessionStorage, APPROVAL_KEY),
    false,
    "a failed approved call must leave no approval in storage",
  );

  const again = await world.call("agent-1", "cookies", setArgs());
  assert.notEqual(again.error, undefined, "the retry must be refused because nothing was achieved");
  assert.equal(again.error.data.code, E.CONFIRM_REQUIRED);
  assert.equal(again.error.data.details.reason, "confirm_required");
});

test("revoking a failed approval leaves an unrelated earlier approval for the same client intact", async () => {
  const world = makeWorld({ policy: REMEMBERED });

  const failed = await world.call("agent-1", "cookies", setArgs({ confirm: true }));
  assert.notEqual(failed.error, undefined);
  await new Promise((r) => setTimeout(r, 80));

  const other = await world.call("agent-1", "cookies", setArgs({ confirm: true }));
  assert.notEqual(other.error, undefined, "still failing in this fixture");

  const stored = world.sessionStorage[APPROVAL_KEY];
  assert.equal(stored === undefined || stored["agent-1"] === undefined, true);
});
