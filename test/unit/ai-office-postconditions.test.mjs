import test from "node:test";
import assert from "node:assert/strict";
import { editCanvaDesignOnTab, editPowerPointOnlineSlides, runPptCreateSkill, runWordEditSkill } from "../../lib/ai/office.mjs";

const result = (value) => ({ result: { value } });

test("Word live write reports success only after the editor text is read back", async () => {
  const calls = [];
  const responses = [
    result({ editorType: "google_docs", applied: true, selectedText: null, characterCount: 12 }),
    result({ text: "Quarterly Report Revenue plan" })
  ];
  const response = await runWordEditSkill({
    tabId: 7,
    sendCdp: async (_tabId, method, params) => { calls.push({ method, params }); return responses.shift(); },
    title: "Quarterly Report",
    content: "Revenue plan"
  });

  assert.equal(response.ok, true);
  assert.equal(response.applied, true);
  assert.equal(response.postconditionVerified, true);
  assert.equal(response.status, "verified");
  assert.equal(calls.length, 2);
});

test("Word live write keeps an unknown outcome when editor readback mismatches", async () => {
  const responses = [
    result({ editorType: "google_docs", applied: true }),
    result({ text: "Old document text" })
  ];
  await assert.rejects(
    () => runWordEditSkill({ tabId: 7, sendCdp: async () => responses.shift(), title: "New title", content: "New body" }),
    (error) => error.details?.effectState === "unknown" && error.details?.stage === "partial_action"
  );
});

test("Word live write keeps an unknown outcome when readback is unavailable", async () => {
  const responses = [result({ editorType: "google_docs", applied: true }), undefined];
  await assert.rejects(
    () => runWordEditSkill({ tabId: 7, sendCdp: async () => responses.shift(), title: "New title", content: "New body" }),
    (error) => error.details?.effectState === "unknown"
  );
});

async function withPptTarget(run) {
  const previousChrome = globalThis.chrome;
  globalThis.chrome = {
    debugger: {
      getTargets: async () => [{ id: "ppt-child", type: "iframe", url: "https://powerpoint.officeapps.live.com/pods/ppt.aspx" }]
    }
  };
  try { return await run(); }
  finally {
    if (previousChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = previousChrome;
  }
}

function pptTransport(readback) {
  const calls = [];
  const sendCdp = async () => result({ officeApp: "ppt", isPptOnline: true, hasOfficeIframe: true });
  sendCdp.toTarget = async (_tabId, targetId, method, params) => {
    calls.push({ targetId, method, params });
    if (calls.length === 1) return result({ count: 2, expected: ["AI Strategy", "Revenue Plan"] });
    return readback;
  };
  return { sendCdp, calls };
}

test("PowerPoint live write reads back text through the same owned child target", async () => {
  await withPptTarget(async () => {
    const { sendCdp, calls } = pptTransport(result({ verified: true }));
    const response = await editPowerPointOnlineSlides({
      tabId: 12,
      sendCdp,
      topic: "AI Strategy",
      slides: [{ title: "AI Strategy", subtitle: "Revenue Plan", bullets: ["Forecast"] }]
    });
    assert.equal(response.ok, true);
    assert.equal(response.postconditionVerified, true);
    assert.equal(response.effectState, "verified");
    assert.equal(calls.length, 2);
    assert.ok(calls.every((call) => call.targetId === "ppt-child"));
  });
});

test("PowerPoint readback mismatch keeps the dispatched edit uncertain", async () => {
  await withPptTarget(async () => {
    const { sendCdp } = pptTransport(result({ verified: false }));
    await assert.rejects(
      () => editPowerPointOnlineSlides({ tabId: 12, sendCdp, topic: "AI Strategy", slides: [{ title: "AI Strategy", subtitle: "Revenue Plan" }] }),
      (error) => error.details?.effectState === "unknown" && error.details?.stage === "partial_action"
    );
  });
});

test("PowerPoint unavailable readback keeps the dispatched edit uncertain", async () => {
  await withPptTarget(async () => {
    const { sendCdp } = pptTransport(undefined);
    await assert.rejects(
      () => editPowerPointOnlineSlides({ tabId: 12, sendCdp, topic: "AI Strategy", slides: [{ title: "AI Strategy", subtitle: "Revenue Plan" }] }),
      (error) => error.details?.effectState === "unknown" && error.details?.stage === "partial_action"
    );
  });
});

test("PPT wrapper does not report live success when the slide edit was not verified", async () => {
  await withPptTarget(async () => {
    const sendCdp = async () => result({ officeApp: "ppt", isPptOnline: true, hasOfficeIframe: true });
    sendCdp.toTarget = async () => result({ count: 0, expected: [] });
    const response = await runPptCreateSkill({
      tabId: 12,
      sendCdp,
      topic: "AI Strategy",
      slides: [{ title: "AI Strategy", subtitle: "Revenue Plan" }]
    });
    assert.equal(response.targetType, "ms_powerpoint_online");
    assert.equal(response.editedLivePpt, false);
    assert.equal(response.ok, false);
    assert.equal(response.postconditionVerified, false);
    assert.equal(response.status, "live_update_not_verified");
  });
});

test("PPT wrapper reports a live update only after the owned target confirms it", async () => {
  await withPptTarget(async () => {
    let outerCalls = 0;
    const sendCdp = async () => {
      outerCalls++;
      return outerCalls <= 2
        ? result({ officeApp: "ppt", isPptOnline: true, hasOfficeIframe: true })
        : result({ mounted: true, slideCount: 1 });
    };
    sendCdp.toTarget = async (_tabId, targetId, _method, params) => {
      assert.equal(targetId, "ppt-child");
      return params.expression.includes("const data =")
        ? result({ count: 2, expected: ["AI STRATEGY", "Revenue Plan"] })
        : result({ verified: true });
    };
    const response = await runPptCreateSkill({
      tabId: 12,
      sendCdp,
      topic: "AI Strategy",
      slides: [{ title: "AI Strategy", subtitle: "Revenue Plan" }]
    });
    assert.equal(response.ok, true);
    assert.equal(response.editedLivePpt, true);
    assert.equal(response.postconditionVerified, true);
    assert.equal(response.status, "live_update_verified");
  });
});

test("Canva write keeps an unknown outcome when live design readback mismatches", async () => {
  const methods = [];
  await assert.rejects(
    () => editCanvaDesignOnTab({
      tabId: 21,
      slides: [{ title: "Expected Heading", subtitle: "Expected subtitle" }],
      sendCdp: async (_tabId, method, params) => {
        methods.push(method);
        if (method === "Runtime.evaluate" && params.expression.includes("const boxes = []")) {
          return result([{ text: "Old heading", fontSize: 80, cx: 240, cy: 170, top: 160, left: 200 }]);
        }
        if (method === "Runtime.evaluate" && params.expression.includes("const expected =")) {
          return result({ verified: false });
        }
        return result({});
      }
    }),
    (error) => error.details?.effectState === "unknown" && error.details?.stage === "partial_action"
  );
  assert.equal(methods.filter((method) => method.startsWith("Input.")).length > 0, true);
});
