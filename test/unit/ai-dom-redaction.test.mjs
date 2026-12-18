import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import test from "node:test";

import { inspectPageDomForAgent } from "../../lib/ai/dom-actions.mjs";

function makeElement({ tag, type = "", role = "", value, ariaLabel = "", placeholder = "", title = "", text = "", editable = false }) {
  const attributes = {
    role,
    "aria-label": ariaLabel,
    placeholder,
    title,
    name: ""
  };
  return {
    tagName: tag.toUpperCase(),
    type,
    isContentEditable: editable,
    get innerText() { return text; },
    get value() { throw new Error(`DOM value accessed: ${value}`); },
    href: "",
    id: "",
    closest: () => null,
    getAttribute: (name) => attributes[name] || "",
    setAttribute() {},
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 120, height: 24 })
  };
}

async function inspectWithDom(elements) {
  let expression = "";
  const document = {
    querySelectorAll: () => elements,
    documentElement: { outerHTML: "<html></html>" },
    title: "Test page"
  };
  const result = await inspectPageDomForAgent({
    tabId: 7,
    sendCdp: async (_tabId, method, params) => {
      assert.equal(method, "Runtime.evaluate");
      expression = params.expression;
      return {
        result: {
          value: runInNewContext(expression, {
            document,
            location: { href: "https://example.test/form" },
            window: {}
          })
        }
      };
    }
  });
  return { expression, result };
}

test("DOM distiller excludes password and typed field values while preserving safe labels", async () => {
  const secretValues = ["hunter2-super-secret", "alice@example.test", "private note", "canvas draft secret"];
  const elements = [
    makeElement({ tag: "input", type: "password", value: secretValues[0], ariaLabel: "Account password" }),
    makeElement({ tag: "input", type: "text", value: secretValues[1], placeholder: "Email address" }),
    makeElement({ tag: "textarea", value: secretValues[2], ariaLabel: "Message" }),
    makeElement({ tag: "div", role: "textbox", value: secretValues[3], ariaLabel: "Document editor", editable: true }),
    makeElement({ tag: "button", text: "Save changes" })
  ];

  const { expression, result } = await inspectWithDom(elements);
  const returned = JSON.stringify(result);
  assert.doesNotMatch(expression, /\b(?:el|element|node)\.value\b/);
  for (const secret of secretValues) assert.equal(returned.includes(secret), false);
  assert.match(result.compactDomMap, /Account password/);
  assert.match(result.compactDomMap, /Email address/);
  assert.match(result.compactDomMap, /Document editor/);
  assert.match(result.compactDomMap, /Save changes/);
  assert.equal(result.interactive[0].x, 70);
  assert.equal(result.interactive[0].y, 32);
});

test("CDP results are whitelisted before object and compact-map output", async () => {
  const secretValues = ["raw-password-from-cdp", "ordinary-input-from-cdp", "editable-content-from-cdp"];
  const items = [
    { index: 1, tag: "input", type: "password", safeLabel: "Password", text: secretValues[0], value: secretValues[0], x: 12, y: 13 },
    { index: 2, tag: "input", type: "text", safeLabel: "Email", text: secretValues[1], value: secretValues[1], x: 22, y: 23 },
    { index: 3, tag: "div", role: "textbox", isEditable: true, safeLabel: "Editor", text: secretValues[2], value: secretValues[2], x: 32, y: 33 },
    { index: 4, tag: "button", text: "Continue", value: "ignored" }
  ];
  const result = await inspectPageDomForAgent({
    tabId: 7,
    sendCdp: async () => ({ result: { value: {
      url: "https://example.test",
      title: "Example",
      rawHtmlLen: 400,
      password: secretValues[0],
      interactive: items
    } } })
  });

  const returned = JSON.stringify(result);
  for (const secret of secretValues) assert.equal(returned.includes(secret), false);
  assert.equal(result.interactive[0].text, "Password");
  assert.equal(result.interactive[1].text, "Email");
  assert.equal(result.interactive[2].text, "Editor");
  assert.equal(result.interactive[3].text, "Continue");
  assert.equal(result.interactive[0].value, undefined);
  assert.match(result.compactDomMap, /Password/);
  assert.match(result.compactDomMap, /Continue/);
});
