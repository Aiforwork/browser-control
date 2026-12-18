// Shared CDP Runtime.evaluate helper (T5b).
export const evalCdp = (cdp, tabId, expression, sessionId = null, awaitPromise = false) =>
  cdp.send(Number(tabId), "Runtime.evaluate", { expression, returnByValue: true, ...(awaitPromise ? { awaitPromise: true } : {}) }, { sessionId });
