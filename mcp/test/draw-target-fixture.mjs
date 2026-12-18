import assert from 'node:assert/strict';

// Complete the trusted bridge identity boundary for legacy drawing fixtures.
// The separate continuity suite uses Bridge itself with competing browsers.
export function withDrawTarget(bridge) {
  let tabId;
  const stamp = fn => async (name, args = {}) => {
    const result = await fn(name, args);
    tabId ??= result?.data?.tabId ?? args.tabId ?? 7;
    return { ...result, data: { browserId: 'draw-fixture', tabId, ...result?.data } };
  };
  const call = stamp(bridge.callTool.bind(bridge));
  const once = stamp((bridge.callToolOnce ?? bridge.callTool).bind(bridge));
  return { ...bridge, callTool: call, callToolOnce: once,
    callToolExact(name, args, browserId) {
      assert.equal(browserId, 'draw-fixture');
      assert.equal(args.browser, browserId);
      assert.equal(args.tabId, tabId);
      return once(name, args);
    },
  };
}
