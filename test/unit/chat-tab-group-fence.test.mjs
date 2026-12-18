import test from "node:test";
import assert from "node:assert/strict";
import { runTabGroupSkill } from "../../lib/ai/ui-showcase.mjs";

test("chat tab grouping returns a preview without moving or grouping browser tabs", async () => {
  const previous = globalThis.chrome;
  let moves = 0, groups = 0;
  globalThis.chrome = {
    tabs: {
      async query() { return [{ id: 4, windowId: 1, title: "Search", url: "https://search.test" }]; },
      async move() { moves++; },
      async group() { groups++; return 1; },
    },
    tabGroups: { async update() {} },
  };
  try {
    const result = await runTabGroupSkill();
    assert.equal(result.status, "preview");
    assert.equal(result.applied, false);
    assert.equal(result.reorderedCount, 0);
    assert.equal(result.groupedCount, 0);
    assert.equal(moves, 0);
    assert.equal(groups, 0);
  } finally { globalThis.chrome = previous; }
});
