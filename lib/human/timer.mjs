// Page-context delay for human pacing.
//
// MV3 service workers throttle `setTimeout` after an idle period: a requested
// 250ms dwell can take tens of seconds, which breaks gestures and hits bridge
// timeouts. The active tab's own timers are not throttled, so pacing waits in
// the page and only reports the wall clock actually spent.
export async function pageSleep(cdp, tabId, ms, { sessionId = null } = {}) {
  const total = Math.max(0, Math.round(Number(ms) || 0));
  if (!total) return 0;
  const t0 = Date.now();
  let ok = false;
  try {
    const pageWait = cdp
      .send(
        tabId,
        "Runtime.evaluate",
        {
          expression: `document.hidden?Promise.resolve(false):new Promise((resolve)=>setTimeout(()=>resolve(true),${total}))`,
          awaitPromise: true,
          returnByValue: true,
        },
        { sessionId, timeoutMs: total + 5000 },
      )
      .then((r) => r?.result?.value === true)
      .catch(() => false);
    const swWait = new Promise((resolve) => setTimeout(() => resolve(true), total));
    ok = await Promise.race([pageWait, swWait]);
  } catch {
    ok = false;
  }
  const elapsed = Date.now() - t0;
  // Mock CDP (unit tests) or hidden background tab returns immediately. Keep a
  // real fallback so a dwell still has a measurable duration without 1Hz background throttling.
  const rem = total - elapsed;
  if (!ok || rem > 1) await new Promise((resolve) => setTimeout(resolve, Math.max(1, rem)));
  return Math.max(0, Date.now() - t0);
}
