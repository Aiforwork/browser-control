import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock } from "../harness.mjs";

const mock = createChromeMock();
let items = [];
const calls = [];

mock.chrome.downloads = {
  search: async (q) => {
    const sorted = [...items].sort((a, b) => b.startTime - a.startTime);
    return sorted.slice(0, q?.limit ?? 20);
  },
  download: async (opts) => {
    calls.push(opts);
    const item = {
      id: 7,
      filename: "C:/Users/Admin/Downloads/oc.txt",
      url: opts.url,
      state: "in_progress",
      bytesReceived: 0,
      totalBytes: 10,
      startTime: Date.now(),
    };
    items.push(item);
    setTimeout(() => {
      item.state = "complete";
      item.bytesReceived = 10;
    }, 20);
    return 7;
  },
  cancel: async (id) => calls.push({ cancel: id }),
  erase: async (q) => calls.push({ erase: q }),
};

mock.chrome.contentSettings = {
  automaticDownloads: {
    set: async (o) => calls.push({ auto: o }),
    get: async () => ({ setting: "allow" }),
  },
};

const { listDownloads, waitForDownload, startDownload, setAutoAllowDownloads, getAutoAllowDownloads } = await import("../../lib/downloads.js");

test("listDownloads normalizes chrome.downloads items", async () => {
  items = [{ id: 1, filename: "a.pdf", url: "https://x/a.pdf", state: "complete", bytesReceived: 5, totalBytes: 5, startTime: 1 }];
  const list = await listDownloads(5);
  assert.equal(list.length, 1);
  assert.equal(list[0].filename, "a.pdf");
  assert.equal(list[0].state, "complete");
});

test("waitForDownload resolves on complete", async () => {
  items = [{ id: 2, filename: "b.pdf", state: "in_progress", startTime: Date.now(), bytesReceived: 1, totalBytes: 2 }];
  setTimeout(() => {
    items[0].state = "complete";
    items[0].bytesReceived = 2;
  }, 30);
  const r = await waitForDownload({ id: 2, timeoutMs: 2000 });
  assert.equal(r.download.filename, "b.pdf");
  assert.equal(r.download.state, "complete");
});

test("waitForDownload throws on interrupted", async () => {
  items = [{ id: 3, filename: "c.pdf", state: "interrupted", error: "NETWORK_FAILED", startTime: Date.now() }];
  await assert.rejects(
    () => waitForDownload({ id: 3, timeoutMs: 1000 }),
    (e) => e.code === "E_DOWNLOAD_INTERRUPTED" && /NETWORK_FAILED/.test(e.message),
  );
});

test("waitForDownload times out with details", async () => {
  items = [{ id: 4, filename: "d.pdf", state: "in_progress", startTime: Date.now() }];
  await assert.rejects(
    () => waitForDownload({ id: 4, timeoutMs: 200 }),
    (e) => e.code === "E_TIMEOUT" && e.details?.filename === "d.pdf",
  );
});

test("startDownload asks chrome.downloads and waits", async () => {
  items = [];
  const id = await startDownload({ url: "https://x/oc.txt" });
  assert.equal(id, 7);
  assert.equal(calls.at(-1).url, "https://x/oc.txt");
  const r = await waitForDownload({ id, timeoutMs: 2000 });
  assert.equal(r.download.state, "complete");
});

test("setAutoAllowDownloads writes the content setting", async () => {
  const r = await setAutoAllowDownloads(true, "<all_urls>");
  assert.deepEqual(r, { pattern: "<all_urls>", setting: "allow" });
  const call = calls.filter((c) => c.auto).at(-1);
  assert.deepEqual(call.auto, { primaryPattern: "<all_urls>", setting: "allow" });

  await setAutoAllowDownloads(false, "https://a.test/*");
  const off = calls.filter((c) => c.auto).at(-1);
  assert.equal(off.auto.setting, "ask");
  assert.equal(await getAutoAllowDownloads(), "allow");
});
