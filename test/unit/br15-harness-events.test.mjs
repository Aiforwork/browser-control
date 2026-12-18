import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";

test("chrome.tabs.onMoved dispatches synchronously with exact payload", () => {
  const mock = createChromeMock();
  const received = [];
  mock.chrome.tabs.onMoved.addListener((tabId, info) => received.push([tabId, info]));

  const ret = mock.emitTabMoved(42, { fromIndex: 0, toIndex: 2, windowId: 10 });

  assert.equal(ret, undefined);
  assert.equal(received.length, 1);
  assert.deepEqual(received[0], [42, { fromIndex: 0, toIndex: 2, windowId: 10 }]);
});

test("chrome.tabs.onDetached dispatches synchronously with exact payload", () => {
  const mock = createChromeMock();
  const received = [];
  mock.chrome.tabs.onDetached.addListener((tabId, info) => received.push([tabId, info]));

  const ret = mock.emitTabDetached(42, { oldWindowId: 10, oldPosition: 1 });

  assert.equal(ret, undefined);
  assert.equal(received.length, 1);
  assert.deepEqual(received[0], [42, { oldWindowId: 10, oldPosition: 1 }]);
});

test("chrome.tabs.onAttached dispatches synchronously with exact payload", () => {
  const mock = createChromeMock();
  const received = [];
  mock.chrome.tabs.onAttached.addListener((tabId, info) => received.push([tabId, info]));

  const ret = mock.emitTabAttached(42, { newWindowId: 20, newPosition: 0 });

  assert.equal(ret, undefined);
  assert.equal(received.length, 1);
  assert.deepEqual(received[0], [42, { newWindowId: 20, newPosition: 0 }]);
});

test("chrome.windows.onRemoved dispatches synchronously with exact windowId", () => {
  const mock = createChromeMock();
  const received = [];
  mock.chrome.windows.onRemoved.addListener((windowId) => received.push(windowId));

  const ret = mock.emitWindowRemoved(10);

  assert.equal(ret, undefined);
  assert.equal(received.length, 1);
  assert.equal(received[0], 10);
});

test("chrome.tabs.move records call and updates internal tab list for tabs.get", async () => {
  const mock = createChromeMock({
    tabs: [
      { id: 1, title: "A", url: "https://a.test/", active: true, windowId: 10, index: 0 },
      { id: 2, title: "B", url: "https://b.test/", active: false, windowId: 10, index: 1 },
      { id: 3, title: "C", url: "https://c.test/", active: false, windowId: 10, index: 2 },
    ],
    windows: [
      { id: 10, focused: true },
      { id: 20, focused: false },
    ],
  });

  const moved = await mock.chrome.tabs.move(1, { index: 2 });

  assert.equal(moved.index, 2);
  assert.equal(moved.windowId, 10);
  assert.equal(mock.callsOf("tabs.move").length, 1);
  assert.deepEqual(mock.callsOf("tabs.move")[0].args, [1, { index: 2 }]);
  assert.equal((await mock.chrome.tabs.get(1)).index, 2);
  assert.equal((await mock.chrome.tabs.get(2)).index, 0);
  assert.equal((await mock.chrome.tabs.get(3)).index, 1);

  const cross = await mock.chrome.tabs.move(1, { windowId: 20, index: 0 });

  assert.equal(cross.windowId, 20);
  assert.equal(cross.index, 0);
  assert.equal((await mock.chrome.tabs.get(1)).windowId, 20);
  assert.equal((await mock.chrome.tabs.get(1)).index, 0);
});

test("chrome.tabs.move dragging error rejects without mutating tab position", async () => {
  const mock = createChromeMock({
    tabs: [
      { id: 1, title: "A", url: "https://a.test/", active: true, windowId: 10, index: 0 },
      { id: 2, title: "B", url: "https://b.test/", active: false, windowId: 10, index: 1 },
    ],
  });

  mock.setTabMoveError();
  await assert.rejects(
    () => mock.chrome.tabs.move(1, { index: 1 }),
    (err) => {
      assert.match(err.message, /Tabs cannot be edited right now \(user may be dragging a tab\)/);
      return true;
    },
  );
  assert.equal((await mock.chrome.tabs.get(1)).index, 0);
  assert.equal(mock.callsOf("tabs.move").length, 1);

  mock.setTabMoveError(null);
  const moved = await mock.chrome.tabs.move(1, { index: 1 });
  assert.equal(moved.index, 1);
  assert.equal((await mock.chrome.tabs.get(1)).index, 1);
});

test("chrome.windows.get resolves known window ids and rejects unknown ones", async () => {
  const mock = createChromeMock({
    tabs: [{ id: 1, title: "Orphan", url: "https://a.test/", active: true, windowId: 999 }],
    windows: [{ id: 10, focused: true }],
  });

  const known = await mock.chrome.windows.get(10);
  assert.equal(known.id, 10);
  assert.equal(known.focused, true);
  assert.equal(mock.callsOf("windows.get").length, 1);

  assert.equal((await mock.chrome.tabs.get(1)).id, 1);
  await assert.rejects(
    () => mock.chrome.windows.get(999),
    (err) => {
      assert.match(err.message, /No window with id: 999/);
      return true;
    },
  );
  assert.equal(mock.callsOf("windows.get").length, 2);
});

test("control: chrome.tabs.onRemoved still fires synchronously", () => {
  const mock = createChromeMock();
  const removed = [];
  mock.chrome.tabs.onRemoved.addListener((tabId, info) => removed.push([tabId, info]));

  const ret = mock.emitTabRemoved(77);

  assert.equal(ret, undefined);
  assert.equal(removed.length, 1);
  assert.deepEqual(removed[0], [77, {}]);
});
