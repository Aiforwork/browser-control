import test from "node:test";
import assert from "node:assert/strict";
import { createChromeMock, FakeCdp, axTree } from "../harness.mjs";
import { registerTools, TOOLS } from "../../lib/tools.js";
import { SnapshotStore } from "../../lib/refs.js";

const TREE = axTree([
  { role: "RootWebArea" },
  { role: "main", parent: 0 },
  { role: "button", name: "Alpha", parent: 1 },
  { role: "button", name: "Beta", parent: 1 },
  { role: "textbox", name: "Name", parent: 1 },
  { role: "checkbox", name: "Agree", parent: 1 },
  { role: "combobox", name: "Pick", parent: 1 },
  { role: "StaticText", name: "hello", parent: 1 },
]);

function makeCdp({ tree = TREE, visibility = "visible", overrides = {}, field = null } = {}) {
  const clicks = [];
  let lastFiles = [];
  const baseField = {
    tag: "input",
    type: "text",
    contentEditable: false,
    disabled: false,
    readOnly: false,
    multiple: false,
    checked: null,
    hasValue: true,
    value: "",
    editable: true,
    options: null,
    draggable: false,
  };
  const cdp = new FakeCdp((tabId, method, params) => {
    if (overrides[method]) return overrides[method](tabId, params);
    if (method === "Accessibility.getFullAXTree") return tree;
    if (method === "DOM.setFileInputFiles") {
      lastFiles = Array.isArray(params.files) ? params.files : [];
      return {};
    }
    if (method === "Runtime.evaluate") {
      const e = String(params.expression ?? "");
      if (e.includes("const CAP=")) {
        // T56 collector: legacy response fields with one error and one warning.
        return {
          result: {
            value: {
              ok: true,
              url: "https://a.test/",
              title: "A",
              lang: "en",
              hasHead: true,
              scanned: 1,
              elements: [{ sel: "img.hero", tag: "img", altPresent: false, tabIndex: -1, textLen: 0 }],
              ids: [],
              ariaRefs: [],
            },
          },
        };
      }
      if (e.includes("document.readyState")) {
        return { result: { value: { readyState: "complete", url: "https://a.test/", title: "A", visibility } } };
      }
      if (e.includes("document.documentElement.lang")) {
        return {
          result: {
            value: {
              url: "https://a.test/",
              title: "A",
              counts: { errors: 1, warnings: 1, total: 2 },
              issues: [
                { type: "img-alt", selector: "img.hero", message: "img missing alt", severity: "error" },
                { type: "h1", selector: "body", message: "no h1 on page", severity: "warning" },
              ],
            },
          },
        };
      }
      if (e.includes("document.querySelector(")) return { result: { objectId: "obj-sel", subtype: "node" } };
      if (e.includes("visibilityState")) return { result: { value: visibility } };
      if (e.includes("innerWidth")) return { result: { value: "1200,800" } };
      if (e.includes("Math.round(scrollX)")) return { result: { value: '{"x":0,"y":0,"h":800}' } };
      if (e.includes("scrollX")) return { result: { value: { x: 0, y: 0 } } };
      if (e.includes("scrollBy")) return { result: { value: { x: 0, y: 600 } } };
      if (e.includes("window.__oc_wait")) return { result: { value: true } };
      return { result: { value: true } };
    }
    if (method === "DOM.requestNode") return { nodeId: 5 };
    if (method === "DOM.describeNode") return { node: { backendNodeId: 4242, nodeName: "DIV" } };
    if (method === "Network.getResponseBody") return { body: "hello-body", base64Encoded: false };
    if (method === "DOM.resolveNode") return { object: { objectId: `obj:${params.backendNodeId}` } };
    if (method === "DOM.getBoxModel") return { model: { border: [10, 20, 110, 20, 110, 50, 10, 50] } };
    if (method === "Runtime.callFunctionOn") {
      const decl = String(params.functionDeclaration ?? "");
      if (decl.includes("const type = tag === 'input'")) {
        return { result: { value: { ...baseField, ...(field ?? {}) } } };
      }
      if (decl.includes("const fl = el.files")) {
        return {
          result: {
            value: {
              ok: true,
              count: lastFiles.length,
              names: lastFiles.map((f) => String(f).split(/[\\/]/).pop()),
              sizes: lastFiles.map(() => 12),
              multiple: true,
            },
          },
        };
      }
      if (decl.includes("getBoundingClientRect")) {
        return { result: { value: { x: 10, y: 20, w: 100, h: 30, cx: 60, cy: 35 } } };
      }
      if (decl.includes("elementFromPoint")) return { result: { value: { hit: true } } };
      if (decl.includes("el.checked")) {
        const want = /el\.checked !== (true|false)/.exec(decl)?.[1] === "true";
        return { result: { value: { ok: true, checked: want } } };
      }
      if (decl.includes("el.click()")) {
        const id = Number(String(params.objectId).replace("obj:", ""));
        clicks.push(id);
        return { result: { value: { ok: true, tag: "BUTTON" } } };
      }
      if (decl.includes("el.options")) {
        return { result: { value: { ok: true, value: "b", label: "B" } } };
      }
      if (decl.includes("const next =")) {
        const next = JSON.parse(/const next = ("(?:[^"\\]|\\.)*")/.exec(decl)?.[1] ?? '""');
        return { result: { value: { ok: true, value: next, tag: "INPUT" } } };
      }
      if (decl.includes("el.innerText")) {
        return { result: { value: { tag: "BUTTON", type: null, text: "Alpha", disabled: false, value: null } } };
      }
      return { result: { value: {} } };
    }
    if (method === "Page.captureScreenshot") return { data: Buffer.from("fake-image").toString("base64") };
    if (method === "Page.printToPDF") return { data: Buffer.from("%PDF-1.4 fake").toString("base64") };
    if (method === "Page.getLayoutMetrics") return { cssContentSize: { width: 1200, height: 2000 } };
    if (method === "Page.getNavigationHistory") {
      return { currentIndex: 1, entries: [{ id: 1 }, { id: 2 }, { id: 3 }] };
    }
    return {};
  });
  cdp.clicks = clicks;
  return cdp;
}

function setup(opts) {
  const mock = createChromeMock({
    tabs: [
      { id: 1, title: "A", url: "https://a.test/", active: true, windowId: 10 },
      { id: 2, title: "B", url: "https://b.test/", active: false, windowId: 11 },
    ],
  });
  const cdp = makeCdp(opts);
  const store = new SnapshotStore();
  registerTools({}, cdp, { store, getConfig: () => ({ allowRawCdp: true }) });
  return { mock, cdp, store };
}

const call = (name, args) => TOOLS.get(name)(args);

test("tabs_activate focuses the WINDOW that owns the tab (not tabId as windowId)", async () => {
  const { mock } = setup();
  await call("tabs_activate", { tabId: 1 });
  const win = mock.callsOf("windows.update");
  assert.equal(win.length, 1);
  assert.equal(win[0].args[0], 10, "must pass windowId 10");
  assert.deepEqual(win[0].args[1], { focused: true });
});

test("snapshot uses document order, refs, and no per-node box calls by default", async () => {
  const { cdp } = setup();
  const res = await call("snapshot", { tabId: 1 });
  assert.match(res.text, /- button "Alpha" \[ref=e\d+\]/);
  assert.match(res.text, /- text: hello/);
  assert.ok(res.text.indexOf('"Alpha"') < res.text.indexOf('"Beta"'), "document order kept");
  assert.equal(cdp.callsOf("DOM.getBoxModel").length, 0, "snapshot must not pay for boxes");
  assert.equal(res.data.generation, 1);
});

test("snapshot includeBoxes asks CDP for coordinates", async () => {
  const { cdp } = setup();
  const res = await call("snapshot", { tabId: 1, includeBoxes: true });
  assert.ok(cdp.callsOf("DOM.getBoxModel").length > 0);
  assert.match(res.text, /\[box=10,20,100,30\]/);
});

test("snapshot paginates", async () => {
  const { }= setup();
  const res = await call("snapshot", { tabId: 1, maxNodes: 2, offset: 1 });
  assert.equal(res.data.shown, 2);
  assert.equal(res.data.nextOffset, 3);
});

test("click by ref uses mouse events when the element is visible and hittable", async () => {
  const { cdp } = setup();
  const snap = await call("snapshot", { tabId: 1 });
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.text)[1];
  const res = await call("click", { tabId: 1, ref });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.dispatchCompleted, true);
  assert.equal(res.data.postconditionVerified, false);
  assert.match(res.data.verificationHint, /assert|snapshot/i);
  assert.match(res.text, /trang thai ung dung chua duoc kiem chung/i);
  assert.equal(res.data.ref, ref);
  assert.equal(cdp.callsOf("Input.dispatchMouseEvent").length, 3);
  assert.equal(cdp.clicks.length, 0);
});

test("click falls back to DOM click on a hidden/background tab", async () => {
  const { cdp } = setup({ visibility: "hidden" });
  const snap = await call("snapshot", { tabId: 1 });
  const alpha = /- button "Alpha" \[ref=(e\d+)\]/.exec(snap.text);
  const res = await call("click", { tabId: 1, ref: alpha[1] });
  assert.equal(res.data.via, "dom");
  assert.equal(res.data.dispatchCompleted, true);
  assert.equal(res.data.postconditionVerified, false);
  assert.match(res.data.domFallbackReason, /tab dang an/);
  assert.equal(cdp.clicks.length, 1);
});

test("click rejects an unknown ref with E_REF_NOT_FOUND", async () => {
  setup();
  await assert.rejects(
    () => call("click", { tabId: 1, ref: "e999999" }),
    (e) => e.code === "E_NEED_SNAPSHOT" || e.code === "E_REF_NOT_FOUND",
  );
});

test("type with clear+submit inserts text then presses Enter", async () => {
  const { cdp } = setup();
  const snap = await call("snapshot", { tabId: 1 });
  const ref = /textbox "Name" \[ref=(e\d+)\]/.exec(snap.text)[1];
  const res = await call("type", { tabId: 1, ref, text: "hello", clear: true, submit: true });
  assert.equal(res.data.chars, 5);
  assert.equal(res.data.submitted, true);
  assert.equal(cdp.callsOf("Input.insertText").length, 1);
  const keys = cdp.callsOf("Input.dispatchKeyEvent").filter((c) => c.params.type === "keyDown");
  assert.equal(keys.at(-1).params.key, "Enter");
});

test("press_key maps chord to key/code/modifiers", async () => {
  const { cdp } = setup();
  const res = await call("press_key", { tabId: 1, key: "Control+a" });
  assert.deepEqual({ key: res.data.key, code: res.data.code, m: res.data.modifiers }, { key: "a", code: "KeyA", m: 2 });
  const down = cdp.callsOf("Input.dispatchKeyEvent").find((c) => c.params.type === "keyDown");
  assert.equal(down.params.code, "KeyA");
  assert.equal(down.params.modifiers, 2);
});

test("press_key brings a background tab to front before sending keys", async () => {
  let vis = "hidden";
  const { cdp } = setup({
    overrides: {
      "Runtime.evaluate": (_t, params) => {
        const e = String(params.expression ?? "");
        if (e.includes("visibilityState")) return { result: { value: vis } };
        return { result: { value: true } };
      },
      "Page.bringToFront": () => {
        vis = "visible";
        return {};
      },
    },
  });
  const res = await call("press_key", { tabId: 1, key: "a" });
  assert.equal(res.data.activated, true);
  assert.equal(cdp.callsOf("Page.bringToFront").length, 1);
});

test("press_key with activate:false refuses instead of silently dropping keys", async () => {
  setup({
    overrides: {
      "Runtime.evaluate": () => ({ result: { value: "hidden" } }),
    },
  });
  await assert.rejects(
    () => call("press_key", { tabId: 1, key: "a", activate: false }),
    (e) => e.code === "E_TAB_BACKGROUND" && /tabs_activate/.test(e.hint),
  );
});

test("type with slowly activates the tab; plain insertText does not need to", async () => {
  let vis = "hidden";
  const { cdp } = setup({
    overrides: {
      "Runtime.evaluate": (_t, params) => {
        const e = String(params.expression ?? "");
        if (e.includes("visibilityState")) return { result: { value: vis } };
        if (e.includes("document.readyState")) return { result: { value: { readyState: "complete", url: "", title: "" } } };
        return { result: { value: true } };
      },
      "DOM.getBoxModel": () => ({ model: { border: [0, 0, 10, 0, 10, 10, 0, 10] } }),
      "Page.bringToFront": () => {
        vis = "visible";
        return {};
      },
    },
  });
  const snap = await call("snapshot", { tabId: 1 });
  const ref = /textbox "Name" \[ref=(e\d+)\]/.exec(snap.text)[1];

  const plain = await call("type", { tabId: 1, ref, text: "abc" });
  assert.equal(plain.data.via, "insertText");
  assert.equal(cdp.callsOf("Page.bringToFront").length, 0);

  const slow = await call("type", { tabId: 1, ref, text: "xyz", slowly: true });
  assert.equal(slow.data.via, "keys");
  assert.equal(slow.data.activated, true);
  assert.equal(cdp.callsOf("Page.bringToFront").length, 1);
});

test("wait_for reports the in-page elapsed time, not a bogus number", async () => {
  const { cdp } = setup({
    overrides: {
      "Runtime.evaluate": (_t, params) => {
        if (String(params.expression).includes("performance.now")) {
          return { result: { value: { ok: true, value: true, elapsedMs: 321 } } };
        }
        return { result: { value: true } };
      },
    },
  });
  const res = await call("wait_for", { tabId: 1, expression: "true", timeoutMs: 1000 });
  assert.equal(res.data.elapsedMs, 321);
  assert.match(res.text, /321ms/);
});

test("wait_for timeout is an actionable error, not a fake success", async () => {
  setup({
    overrides: {
      "Runtime.evaluate": () => ({
        result: { value: { ok: false, timeout: true, elapsedMs: 1000, lastError: "nope" } },
      }),
    },
  });
  await assert.rejects(
    () => call("wait_for", { tabId: 1, expression: "false", timeoutMs: 1000 }),
    (e) => e.code === "E_TIMEOUT" && /timeoutMs/.test(e.hint),
  );
});

test("navigate waits for the new document, then reports elapsed", async () => {
  const { mock } = setup();
  const res = await call("navigate", { tabId: 1, url: "example.com", waitUntil: "none" });
  const upd = mock.callsOf("tabs.update")[0];
  assert.equal(upd.args[1].url, "https://example.com");
  assert.ok(res.data.waitedMs >= 0);
});

test("navigate rejects dangerous schemes", async () => {
  setup();
  await assert.rejects(
    () => call("navigate", { tabId: 1, url: "javascript:alert(1)" }),
    (e) => e.code === "E_BAD_ARGS",
  );
});

test("tabs_close cleans snapshots for every client", async () => {
  const { store } = setup();
  await call("snapshot", { tabId: 1, __clientId: "c1" });
  await call("snapshot", { tabId: 1, __clientId: "c2" });
  await call("tabs_close", { tabId: 1 });
  assert.equal(store.get("c1", 1), null);
  assert.equal(store.get("c2", 1), null);
});

test("tabs_close detaches the debugger before removing the tab", async () => {
  const { mock, cdp } = setup();
  cdp.detach = async () => mock.calls.push({ name: "cdp.detach", args: [] });
  await call("tabs_close", { tabId: 1 });
  const names = mock.calls.map((c) => c.name);
  assert.ok(names.includes("cdp.detach"), "detach must run");
  assert.ok(
    names.indexOf("cdp.detach") < names.indexOf("tabs.remove"),
    "detach must precede tabs.remove (otherwise a pending CDP command can hang the close)",
  );
});

test("checkbox returns the real checked state", async () => {
  const { } = setup();
  const snap = await call("snapshot", { tabId: 1 });
  const ref = /checkbox "Agree" \[ref=(e\d+)\]/.exec(snap.text)[1];
  const res = await call("checkbox", { tabId: 1, ref, checked: true });
  assert.equal(res.data.checked, true);
});

test("select_option returns applied value", async () => {
  setup();
  const snap = await call("snapshot", { tabId: 1 });
  const ref = /combobox "Pick" \[ref=(e\d+)\]/.exec(snap.text)[1];
  const res = await call("select_option", { tabId: 1, ref, value: "b" });
  assert.equal(res.data.value, "b");
});

test("fill_form reports per-field results and does not abort everything", async () => {
  setup();
  const snap = await call("snapshot", { tabId: 1 });
  const ref = /textbox "Name" \[ref=(e\d+)\]/.exec(snap.text)[1];
  const res = await call("fill_form", {
    tabId: 1,
    fields: [{ ref, value: "ok" }, { element_index: 999, value: "bad" }],
  });
  assert.equal(res.data.okCount, 1);
  assert.equal(res.data.total, 2);
  assert.match(res.text, /LOI/);
});

test("upload_file passes absolute paths to DOM.setFileInputFiles", async () => {
  const { cdp } = setup({ field: { type: "file", multiple: true } });
  const snap = await call("snapshot", { tabId: 1 });
  const ref = /textbox "Name" \[ref=(e\d+)\]/.exec(snap.text)[1];
  const res = await call("upload_file", { tabId: 1, ref, files: ["C:/tmp/a.pdf"] });
  const sent = cdp.callsOf("DOM.setFileInputFiles")[0];
  assert.deepEqual(sent.params.files, ["C:/tmp/a.pdf"]);
  assert.equal(res.data.files.length, 1);
  assert.equal(res.data.count, 1, "FileList count must be verified after upload");
  assert.deepEqual(res.data.names, ["a.pdf"]);
});

test("screenshot returns base64 and byte estimate", async () => {
  setup();
  const res = await call("screenshot", { tabId: 1, format: "jpeg", quality: 70 });
  assert.ok(res.data.base64.length > 0);
  assert.ok(res.data.bytes > 0);
});

test("find returns refs that can be used immediately", async () => {
  setup();
  const res = await call("find", { tabId: 1, text: "Beta" });
  const ref = /\[ref=(e\d+)\]/.exec(res.text)[1];
  assert.ok(ref);
  const clicked = await call("click", { tabId: 1, ref });
  assert.equal(clicked.data.ref, ref);
  assert.equal(clicked.data.via, "cdp");
});

test("read_text truncation is reported, not silent", async () => {
  const { cdp } = setup({
    overrides: {
      "Runtime.evaluate": () => ({ result: { value: { text: "x".repeat(5000) } } }),
    },
  });
  const res = await call("read_text", { tabId: 1, maxChars: 500 });
  assert.equal(res.data.truncated, true);
  assert.equal(res.data.totalChars, 5000);
  assert.match(res.text, /da cat/);
});

test("console_messages formats relative time and filters level", async () => {
  const { cdp } = setup();
  cdp.pushConsole(1, "log", "one");
  cdp.pushConsole(1, "error", "two");
  const res = await call("console_messages", { tabId: 1, level: "error" });
  assert.match(res.text, /\[error\] two/);
  assert.doesNotMatch(res.text, /one/);
});

test("console_messages enables console capture before it reads the buffer", async () => {
  const { cdp } = setup();
  const order = [];
  cdp.enableConsole = async (id) => {
    order.push(`enable:${id}`);
  };
  const read = cdp.getConsole.bind(cdp);
  cdp.getConsole = (id, limit) => {
    order.push(`read:${id}`);
    return read(id, limit);
  };
  cdp.pushConsole(1, "log", "before");

  const res = await call("console_messages", { tabId: 1 });

  assert.deepEqual(order, ["enable:1", "read:1"], "capture is enabled before the read");
  assert.match(res.text, /before/, "cached messages still come back");
});

test("cdp_raw refuses when the user disabled it", async () => {
  const mock = createChromeMock();
  const cdp = makeCdp();
  registerTools({}, cdp, { store: new SnapshotStore(), getConfig: () => ({ allowRawCdp: false }) });
  await assert.rejects(
    () => call("cdp_raw", { tabId: 1, method: "Runtime.evaluate", params: {} }),
    (e) => e.code === "E_UNSUPPORTED",
  );
});

test("status reports identity, store and capabilities", async () => {
  setup();
  const res = await call("status", {});
  assert.match(res.text, /Extension san sang/);
  assert.ok(res.data.store);
  assert.equal(res.data.config.allowRawCdp, true);
});

test("click by CSS selector resolves the node when AX has no ref", async () => {
  setup();
  const res = await call("click", { tabId: 1, selector: "#submit" });
  assert.equal(res.data.via, "cdp");
  assert.equal(res.data.tag, "BUTTON");
  assert.equal(res.data.frame, null);
});

test("click selector retries before effect with confirmRetry", async () => {
  let tries = 0;
  const { cdp } = setup({
    overrides: {
      "DOM.describeNode": (_tab, params) => {
        if (params.objectId === "obj-sel") {
          tries++;
          if (tries <= 2) throw new Error("timeout");
        }
        return { node: { backendNodeId: 4242, nodeName: "BUTTON" } };
      },
    },
  });
  const res = await call("click", { tabId: 1, selector: "#submit", confirmRetry: true });
  assert.equal(res.data.retryAttempts, 3);
  assert.equal(res.data.retried, true);
  assert.deepEqual(res.data.retryCodes, ["E_CDP_TIMEOUT", "E_CDP_TIMEOUT"]);
  assert.equal(tries, 3);
  assert.equal(cdp.callsOf("Input.dispatchMouseEvent").length, 3);
});

test("click does NOT retry without confirmRetry", async () => {
  let tries = 0;
  setup({
    overrides: {
      "DOM.describeNode": (_tab, params) => {
        if (params.objectId === "obj-sel" && tries++ < 2) throw new Error("timeout");
        return { node: { backendNodeId: 4242, nodeName: "BUTTON" } };
      },
    },
  });
  await assert.rejects(
    () => call("click", { tabId: 1, selector: "#submit" }),
    (e) => e.code === "E_CDP_TIMEOUT" && e.attempts === 1,
  );
  assert.equal(tries, 1);
});

test("click does NOT retry after the effect may have been dispatched", async () => {
  setup({
    visibility: "hidden",
    overrides: {
      "Runtime.callFunctionOn": (_tab, params) => {
        const decl = String(params.functionDeclaration ?? "");
        if (decl.includes("el.click()")) throw new Error("timeout");
        if (decl.includes("getBoundingClientRect")) {
          return { result: { value: { x: 10, y: 20, w: 100, h: 30, cx: 60, cy: 35 } } };
        }
        if (decl.includes("el.innerText")) {
          return { result: { value: { tag: "BUTTON", type: null, text: "Submit", disabled: false, value: null } } };
        }
        return { result: { value: {} } };
      },
    },
  });
  await assert.rejects(
    () => call("click", { tabId: 1, selector: "#submit", confirmRetry: true }),
    (e) => e.code === "E_CDP_TIMEOUT" && e.attempts === 1 && /da dispatch/.test(e.hint || ""),
  );
});

test("click retry stops after 2 retries and reports exhaustion", async () => {
  let tries = 0;
  setup({
    overrides: {
      "DOM.describeNode": (_tab, params) => {
        if (params.objectId === "obj-sel") {
          tries++;
          throw new Error("timeout");
        }
        return { node: { backendNodeId: 4242, nodeName: "BUTTON" } };
      },
    },
  });
  await assert.rejects(
    () => call("click", { tabId: 1, selector: "#submit", confirmRetry: true }),
    (e) => {
      assert.equal(e.code, "E_CDP_TIMEOUT");
      assert.equal(e.attempts, 3);
      assert.equal(e.retryExhausted, true);
      return true;
    },
  );
  assert.equal(tries, 3);
});

test("click does not fall back to DOM click after mousePressed was sent", async () => {
  let released = 0;
  const { cdp } = setup({
    overrides: {
      "Input.dispatchMouseEvent": (_tab, params) => {
        if (params.type === "mouseReleased") {
          released++;
          throw new Error("timeout");
        }
        return {};
      },
    },
  });
  await assert.rejects(
    () => call("click", { tabId: 1, selector: "#submit", confirmRetry: true }),
    (e) => e.code === "E_CDP_TIMEOUT" && e.attempts === 1 && /da dispatch/.test(e.hint || ""),
  );
  assert.equal(released, 1);
  assert.equal(cdp.clicks.length, 0, "must not dispatch a second DOM click");
});

test("type does not retry after insertText may have landed", async () => {
  const { cdp } = setup({
    overrides: {
      "Input.insertText": () => {
        throw new Error("timeout");
      },
    },
  });
  await assert.rejects(
    () => call("type", { tabId: 1, selector: "#name", text: "hello", confirmRetry: true }),
    (e) => e.code === "E_CDP_TIMEOUT" && e.attempts === 1 && /text co the da duoc go/.test(e.hint || ""),
  );
  assert.equal(cdp.callsOf("Input.insertText").length, 1);
});

test("retry snapshot refresh does not replace the agent's snapshot store", async () => {
  let tries = 0;
  const { store } = setup({
    overrides: {
      "DOM.describeNode": (_tab, params) => {
        if (params.objectId === "obj-sel") {
          tries++;
          if (tries <= 2) throw new Error("timeout");
        }
        return { node: { backendNodeId: 4242, nodeName: "BUTTON" } };
      },
    },
  });
  await call("snapshot", { tabId: 1 });
  const before = store.get("default", 1);
  assert.ok(before);
  const res = await call("click", { tabId: 1, selector: "#submit", confirmRetry: true });
  assert.equal(res.data.retryAttempts, 3);
  const after = store.get("default", 1);
  assert.equal(after.generation, before.generation, "agent snapshot must not be replaced");
  assert.equal(store.get("__retry_probe", 1), null, "probe snapshot must be cleared");
});

test("click waitActionable waits for visible/enabled/stable", async () => {
  const { cdp } = setup({
    overrides: {
      "Runtime.callFunctionOn": (_tab, params) => {
        const decl = String(params.functionDeclaration ?? "");
        if (decl.includes("getComputedStyle")) {
          return {
            result: {
              value: { visible: true, disabled: false, rect: { x: 0, y: 0, w: 10, h: 10 }, tag: "BUTTON" },
            },
          };
        }
        if (decl.includes("getBoundingClientRect")) {
          return { result: { value: { x: 0, y: 0, w: 10, h: 10, cx: 5, cy: 5 } } };
        }
        if (decl.includes("elementFromPoint")) return { result: { value: { hit: true } } };
        if (decl.includes("el.innerText")) {
          return { result: { value: { tag: "BUTTON", type: null, text: "Go", disabled: false, value: null } } };
        }
        return { result: { value: {} } };
      },
    },
  });
  const res = await call("click", {
    tabId: 1,
    selector: "#go",
    waitActionable: true,
    actionableStableMs: 40,
    actionableTimeoutMs: 1000,
  });
  assert.equal(res.data.actionable.stable, true);
  assert.ok(res.data.actionable.waitedMs >= 40);
  assert.equal(cdp.callsOf("Input.dispatchMouseEvent").length, 3);
});

test("click waitActionable reports E_NOT_INTERACTIVE for disabled element", async () => {
  setup({
    overrides: {
      "Runtime.callFunctionOn": (_tab, params) => {
        const decl = String(params.functionDeclaration ?? "");
        if (decl.includes("getComputedStyle")) {
          return {
            result: {
              value: { visible: true, disabled: true, rect: { x: 0, y: 0, w: 10, h: 10 }, tag: "BUTTON" },
            },
          };
        }
        if (decl.includes("getBoundingClientRect")) {
          return { result: { value: { x: 0, y: 0, w: 10, h: 10, cx: 5, cy: 5 } } };
        }
        return { result: { value: {} } };
      },
    },
  });
  await assert.rejects(
    () =>
      call("click", {
        tabId: 1,
        selector: "#go",
        waitActionable: true,
        actionableTimeoutMs: 120,
        actionableStableMs: 40,
      }),
    (e) => e.code === "E_NOT_INTERACTIVE" && /disabled=true/.test(e.message),
  );
});

test("click self-heals a stale ref by unique role/name", async () => {
  const { cdp } = setup();
  await call("snapshot", { tabId: 1 });
  const res = await call("click", {
    tabId: 1,
    ref: "e999999",
    confirmRetry: true,
    healRole: "button",
    healName: "Alpha",
  });
  assert.equal(res.data.healed.matches, 1);
  assert.equal(res.data.healed.role, "button");
  assert.equal(res.data.healed.name, "Alpha");
  assert.equal(cdp.callsOf("Input.dispatchMouseEvent").length, 3);
});

test("self-heal refuses ambiguous role/name and does not click", async () => {
  const tree = axTree([
    { role: "RootWebArea" },
    { role: "main", parent: 0 },
    { role: "button", name: "Dup", parent: 1 },
    { role: "button", name: "Dup", parent: 1 },
  ]);
  const { cdp } = setup({ tree });
  await call("snapshot", { tabId: 1 });
  await assert.rejects(
    () =>
      call("click", {
        tabId: 1,
        ref: "e999999",
        confirmRetry: true,
        healRole: "button",
        healName: "Dup",
      }),
    (e) => e.code === "E_AMBIGUOUS" && /2 phan tu/.test(e.message),
  );
  assert.equal(cdp.clicks.length, 0);
  assert.equal(cdp.callsOf("Input.dispatchMouseEvent").length, 0);
});

test("self-heal uses cached ref hint when no healRole/Name", async () => {
  const { store } = setup();
  const snap = await call("snapshot", { tabId: 1 });
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.text)[1];
  // Gia lap re-render: snapshot moi khong con ref, nhung hint van con.
  store.set("default", 1, { url: "https://a.test/", title: "A", entries: [] });
  const res = await call("click", { tabId: 1, ref, confirmRetry: true, selfHeal: true });
  assert.equal(res.data.healed.source, "cache");
  assert.equal(res.data.healed.name, "Alpha");
  assert.equal(res.data.healed.matches, 1);
});

test("self-heal recovers ref hint from chrome.storage.session after service worker restart", async () => {
  const { mock, cdp } = setup();
  globalThis.chrome = mock.chrome;
  const snap = await call("snapshot", { tabId: 1 });
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.text)[1];
  await new Promise((r) => setTimeout(r, 5));

  // Simulate MV3 worker restart: registerTools with a brand-new empty SnapshotStore
  const freshStore = new SnapshotStore();
  registerTools({}, cdp, { store: freshStore, getConfig: () => ({ allowRawCdp: true }) });
  assert.equal(freshStore.get("default", 1), null);
  assert.equal(freshStore.hintFor("default", ref), null);

  const res = await call("click", { tabId: 1, ref, confirmRetry: true, selfHeal: true });
  assert.equal(res.data.healed.source, "cache");
  assert.equal(res.data.healed.name, "Alpha");
  assert.equal(res.data.healed.role, "button");
  assert.equal(res.data.healed.matches, 1);
});

test("self-heal refuses explicit role/name from a different URL hint", async () => {
  const { store } = setup();
  const snap = await call("snapshot", { tabId: 1 });
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.text)[1];
  const hint = store.hintFor("default", ref);
  hint.url = "https://other.test/page";
  store.hints.set(`default:${ref}`, hint);
  store.set("default", 1, { url: "https://a.test/", title: "A", entries: [] });
  await assert.rejects(
    () => call("click", { tabId: 1, ref, confirmRetry: true, selfHeal: true }),
    (e) => e.code === "E_REF_NOT_FOUND" && /trang khac/.test(e.message),
  );
});

test("self-heal requires confirmRetry", async () => {
  setup();
  await call("snapshot", { tabId: 1 });
  await assert.rejects(
    () =>
      call("click", {
        tabId: 1,
        ref: "e999999",
        healRole: "button",
        healName: "Alpha",
      }),
    (e) => e.code === "E_REF_NOT_FOUND" || e.code === "E_NEED_SNAPSHOT",
  );
});

test("type self-heals a stale ref by unique role/name", async () => {
  const { cdp } = setup();
  await call("snapshot", { tabId: 1 });
  const res = await call("type", {
    tabId: 1,
    ref: "e999999",
    text: "hello",
    confirmRetry: true,
    healRole: "textbox",
    healName: "Name",
  });
  assert.equal(res.data.healed.matches, 1);
  assert.equal(res.data.chars, 5);
  assert.equal(cdp.callsOf("Input.insertText").length, 1);
});

test("type selector retries before typing when confirmRetry", async () => {
  let tries = 0;
  const { cdp } = setup({
    overrides: {
      "DOM.describeNode": (_tab, params) => {
        if (params.objectId === "obj-sel") {
          tries++;
          if (tries <= 2) throw new Error("timeout");
        }
        return { node: { backendNodeId: 4242, nodeName: "INPUT" } };
      },
    },
  });
  const res = await call("type", { tabId: 1, selector: "#name", text: "hello", confirmRetry: true });
  assert.equal(res.data.retryAttempts, 3);
  assert.equal(res.data.retried, true);
  assert.equal(res.data.chars, 5);
  assert.equal(cdp.callsOf("Input.insertText").length, 1);
});


test("assert visible/count/hidden/text", async () => {
  const probe = {
    exists: true,
    visible: true,
    disabled: false,
    text: "done",
    value: "hello",
    count: 2,
    attr: "x",
    hasAttr: true,
  };
  const { cdp } = setup({
    overrides: {
      "Runtime.evaluate": (_tab, params) => {
        if (String(params.expression).includes("__oc_assert_probe__")) {
          return { result: { value: probe } };
        }
        return { result: { value: true } };
      },
    },
  });
  const visible = await call("assert", { tabId: 1, selector: "#x", assertState: "visible" });
  assert.equal(visible.data.pass, true);
  const count = await call("assert", { tabId: 1, selector: ".row", assertState: "count", expectedCount: 2 });
  assert.equal(count.data.actual, 2);
  const text = await call("assert", { tabId: 1, selector: "#x", assertState: "text", text: "done" });
  assert.equal(text.data.pass, true);
  assert.equal(cdp.callsOf("Runtime.evaluate").length >= 3, true);
});

test("assert text failure is E_ASSERTION_FAILED with actual", async () => {
  setup({
    overrides: {
      "Runtime.evaluate": (_tab, params) => {
        if (String(params.expression).includes("__oc_assert_probe__")) {
          return {
            result: {
              value: { exists: true, visible: true, disabled: false, text: "hello", value: "", count: 1, attr: null, hasAttr: false },
            },
          };
        }
        return { result: { value: true } };
      },
    },
  });
  await assert.rejects(
    () => call("assert", { tabId: 1, selector: "#x", assertState: "text", text: "done", timeoutMs: 120, pollMs: 30 }),
    (e) => e.code === "E_ASSERTION_FAILED" && e.details.actual === "hello",
  );
});

test("assert hidden passes when selector is missing", async () => {
  setup({
    overrides: {
      "Runtime.evaluate": (_tab, params) => {
        if (String(params.expression).includes("__oc_assert_probe__")) {
          return {
            result: {
              value: { exists: false, visible: false, disabled: false, text: "", value: "", count: 0, attr: null, hasAttr: false },
            },
          };
        }
        return { result: { value: true } };
      },
    },
  });
  const r = await call("assert", { tabId: 1, selector: "#gone", assertState: "hidden", timeoutMs: 200 });
  assert.equal(r.data.pass, true);
});

test("screenshot of a ref sets a clip and returns the target ref", async () => {
  const { cdp } = setup();
  const snap = await call("snapshot", { tabId: 1 });
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.text)[1];
  const res = await call("screenshot", { tabId: 1, ref, padding: 4 });
  assert.equal(res.data.ref, ref);
  assert.ok(res.data.base64);
  const shot = cdp.callsOf("Page.captureScreenshot")[0];
  assert.ok(shot.params.clip.width > 0);
  assert.equal(shot.params.captureBeyondViewport, undefined, "element clip must stay inside the viewport");
});

test("downloads wait returns a completed download", async () => {
  const { cdp } = setup();
  cdp.downloads.set(1, [
    { state: "completed", filename: "report.pdf", receivedBytes: 120, totalBytes: 120, url: "https://a.test/report.pdf" },
  ]);
  const res = await call("downloads", { tabId: 1, action: "wait", timeoutMs: 1000 });
  assert.equal(res.data.download.filename, "report.pdf");
});

test("network body returns the stored response body", async () => {
  const { cdp } = setup();
  cdp.pushRequest(1, { requestId: "req-1", method: "GET", url: "https://a.test/api", status: 200 });
  const res = await call("network", { tabId: 1, action: "body", requestId: "req-1" });
  assert.equal(res.data.body, "hello-body");
  assert.equal(res.data.requestId, "req-1");
});

test("wait_for networkIdle returns when no request is in flight", async () => {
  setup();
  const res = await call("wait_for", { tabId: 1, networkIdle: true, idleMs: 10, timeoutMs: 1000 });
  assert.equal(res.data.value.inflight, 0);
});

test("pdf returns base64 pdf bytes", async () => {
  setup();
  const res = await call("pdf", { tabId: 1, paperWidth: 8.27, paperHeight: 11.69 });
  assert.ok(res.data.base64.length > 0);
  assert.ok(res.data.bytes > 0);
  assert.equal(res.data.format, "pdf");
});

test("audit reports errors/warnings and a score", async () => {
  setup();
  const res = await call("audit", { tabId: 1, maxIssues: 5 });
  assert.equal(res.data.counts.errors, 1);
  assert.equal(res.data.counts.warnings, 1);
  assert.equal(res.data.score, 94);
  assert.match(res.text, /Accessibility audit/);
  assert.match(res.text, /img-alt/);
});

test("emulate viewport/network/cpu sends CDP emulation commands", async () => {
  const { cdp } = setup();
  await call("emulate", { tabId: 1, action: "viewport", width: 390, height: 844, mobile: true });
  const vp = cdp.callsOf("Emulation.setDeviceMetricsOverride")[0];
  assert.deepEqual({ w: vp.params.width, h: vp.params.height, m: vp.params.mobile }, { w: 390, h: 844, m: true });

  await call("emulate", { tabId: 1, action: "network", offline: true, latency: 200 });
  const net = cdp.callsOf("Network.emulateNetworkConditions")[0];
  assert.equal(net.params.offline, true);
  assert.equal(net.params.latency, 200);

  await call("emulate", { tabId: 1, action: "cpu", rate: 6 });
  assert.equal(cdp.callsOf("Emulation.setCPUThrottlingRate")[0].params.rate, 6);

  await call("emulate", { tabId: 1, action: "reset" });
  assert.ok(cdp.callsOf("Emulation.clearDeviceMetricsOverride").length >= 1);
});

test("highlight uses Overlay.highlightNode for a ref", async () => {
  const { cdp } = setup();
  const snap = await call("snapshot", { tabId: 1 });
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.text)[1];
  const res = await call("highlight", { tabId: 1, ref, color: "red" });
  assert.equal(res.data.ref, ref);
  assert.equal(cdp.callsOf("Overlay.enable").length, 1);
  const h = cdp.callsOf("Overlay.highlightNode")[0];
  assert.equal(h.params.highlightConfig.borderColor.r, 239);
});

test("network har builds a HAR 1.2 document", async () => {
  const { cdp } = setup();
  cdp.pushRequest(1, { requestId: "h1", method: "GET", url: "https://a.test/", status: 200, mimeType: "text/html" });
  cdp.pushRequest(1, { requestId: "h2", method: "POST", url: "https://a.test/api", status: 500, mimeType: "application/json" });
  const res = await call("network", { tabId: 1, action: "har", maxEntries: 10 });
  assert.equal(res.data.har.log.version, "1.2");
  assert.equal(res.data.har.log.entries.length, 2);
  assert.equal(res.data.har.log.entries[1].request.method, "POST");
  assert.equal(res.data.har.log.entries[1].response.status, 500);
});

test("click with includeDiff=true attaches snapshot diff in one round-trip", async () => {
  setup();
  const snap = await call("snapshot", { tabId: 1, interactiveOnly: true });
  const ref = /button "Alpha" \[ref=(e\d+)\]/.exec(snap.text)[1];
  const res = await call("click", { tabId: 1, ref, includeDiff: true });
  assert.ok(res.text.includes("[diff]"));
  assert.ok(res.data.diff !== undefined);
});

test("read_text mode=extract extracts structured JSON items using fields map", async () => {
  setup({
    overrides: {
      "Runtime.evaluate": (_tab, params) => {
        if (String(params.expression ?? "").includes("mode==='extract'")) {
          const items = [{ region: "Hà Nội", revenue: "$62,000" }];
          return {
            result: {
              value: {
                url: "https://a.test/",
                title: "A",
                mode: "extract",
                count: 1,
                items,
                text: JSON.stringify(items),
              },
            },
          };
        }
        return undefined;
      },
    },
  });
  const res = await call("read_text", {
    tabId: 1,
    mode: "extract",
    selector: "#metrics-table tbody tr",
    fields: { region: "td:first-child", revenue: "td:nth-child(3)" },
  });
  assert.equal(res.data.mode, "extract");
  assert.equal(res.data.count, 1);
  assert.equal(res.data.items[0].region, "Hà Nội");
});

test("click by deep shadow selector >>> resolves shadow root elements", async () => {
  setup({
    overrides: {
      "Runtime.evaluate": (_tab, params) => {
        const e = String(params.expression ?? "");
        if (e.includes(".split(/\\s*>>>\\s*/)")) return { result: { objectId: "obj-shadow", subtype: "node" } };
        if (e.includes("visibilityState")) return { result: { value: "visible" } };
        if (e.includes("innerWidth")) return { result: { value: "1200,800" } };
        return { result: { value: true } };
      },
    },
  });
  const res = await call("click", { tabId: 1, selector: "#shadow-host >>> button.inner-btn" });
  assert.equal(res.data.tabId, 1);
});

test("network events decodes fetch POST SSE streams and filters by graphqlOperationName", async () => {
  const { cdp } = setup({
    overrides: {
      "Network.getResponseBody": (_tab, params) => {
        if (params.requestId === "gql-1") {
          return {
            body: 'event: token\nid: 1\ndata: {"delta":"Hello AI"}\n\nevent: token\nid: 2\ndata: {"delta":" World"}\n\n',
            base64Encoded: false,
          };
        }
        return { body: "", base64Encoded: false };
      },
    },
  });
  cdp.pushRequest(1, {
    requestId: "gql-1",
    method: "POST",
    url: "https://a.test/graphql",
    status: 200,
    mimeType: "text/event-stream",
    graphqlOperationName: "StreamChat",
  });
  cdp.pushRequest(1, {
    requestId: "gql-2",
    method: "POST",
    url: "https://a.test/graphql",
    status: 200,
    mimeType: "application/json",
    graphqlOperationName: "GetProfile",
  });
  const listRes = await call("network", { tabId: 1, action: "list", graphqlOperationName: "StreamChat" });
  assert.equal(listRes.data.count, 1);
  assert.equal(listRes.data.requests[0].graphqlOperationName, "StreamChat");

  const evRes = await call("network", {
    tabId: 1,
    action: "events",
    source: "fetch_stream",
    graphqlOperationName: "StreamChat",
  });
  assert.equal(evRes.data.count, 2);
  assert.match(evRes.data.events[0].payload, /Hello AI/);
});

test("audit mode=performance reports LoAF script attribution and CLS element culprits", async () => {
  setup({
    overrides: {
      "Runtime.evaluate": (_tab, params) => {
        if (String(params.expression ?? "").includes("long-animation-frame")) {
          return {
            result: {
              value: {
                url: "https://a.test/",
                title: "Perf Page",
                domNodes: 120,
                ttfbMs: 50,
                fcpMs: 180,
                lcpMs: 420,
                lcpElement: "h1#hero-title",
                cls: 0.145,
                clsCulprits: [{ selector: "div.promo-banner", value: 0.145 }],
                loafEntries: [
                  {
                    startTimeMs: 110,
                    durationMs: 185,
                    blockingDurationMs: 135,
                    scripts: [{ invoker: "TimerHandler:renderFeed", invokerType: "classic-script", sourceURL: "https://a.test/app.js", sourceFunctionName: "renderFeed", durationMs: 170 }],
                  },
                ],
                longTasks: [{ startTimeMs: 110, durationMs: 185, name: "self", attribution: [] }],
                domContentLoadedMs: 250,
                loadMs: 500,
                resourceCount: 8,
                slowResources: [],
              },
            },
          };
        }
        return undefined;
      },
    },
  });
  const res = await call("audit", { tabId: 1, mode: "performance" });
  assert.equal(res.data.lcpElement, "h1#hero-title");
  assert.equal(res.data.clsCulprits[0].selector, "div.promo-banner");
  assert.equal(res.data.loafEntries[0].scripts[0].sourceFunctionName, "renderFeed");
});

test("emulate action=tabs_batch executes parallel read_text across multiple tabs via Promise.all", async () => {
  setup({
    overrides: {
      "Runtime.evaluate": () => ({
        result: {
          value: {
            url: "https://a.test/doc",
            title: "Doc",
            mode: "article",
            matchedSelector: "article",
            text: "Parallel article content.",
          },
        },
      }),
    },
  });
  const res = await call("emulate", {
    tabId: 1,
    action: "tabs_batch",
    tabIds: [1, 1],
    subAction: "read_text",
    mode: "article",
  });
  assert.equal(res.data.parallel, true);
  assert.equal(res.data.count, 2);
  assert.equal(res.data.okCount, 2);
});


