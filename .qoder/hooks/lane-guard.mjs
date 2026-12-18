#!/usr/bin/env node
// .qoder/hooks/lane-guard.mjs — PreToolUse hook for Qoder CLI.
//
// Qoder sends the hook input as JSON on stdin. Exit 2 blocks the tool and the
// stderr text is shown to the model. The decision comes from
// scripts/lane-guard-core.mjs so this hook and the OpenCode plugin cannot drift.
//
// This hook has no conversation history: it judges each call from its own
// tool_name/tool_input, exactly as the guard core expects.

import { guardToolCall, formatDeny } from "../../scripts/lane-guard-core.mjs";
import { loadPolicy } from "../../scripts/agent-policy.mjs";

async function readStdin() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  return raw;
}

// A subagent's own frontmatter hook passes --agent so the lane is bound even
// when the PreToolUse payload carries no agent field.
function flag(name) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] ?? null : null;
}

async function main() {
  let raw;
  try {
    raw = await readStdin();
  } catch (e) {
    process.stderr.write(`BLOCKED [E_HOOK_INPUT] lane-guard: ${e.message}\n`);
    return 2;
  }
  if (process.env.LANE_GUARD_DEBUG) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(process.env.LANE_GUARD_DEBUG, `${JSON.stringify({ argv: process.argv.slice(2), raw })}\n`);
  }
  let input;
  try {
    input = JSON.parse(raw || "{}");
  } catch (e) {
    process.stderr.write(`BLOCKED [E_HOOK_INPUT] lane-guard: ${e.message}\n`);
    return 2;
  }
  // Task-spawned subagents carry agent_type; top-level sessions carry none.
  const agent = flag("--agent") ?? input.agent_type ?? input.agent ?? input.agent_name ?? null;
  const lane = flag("--lane") ?? (agent ? null : process.env.AGENT_LANE || null);
  const result = guardToolCall({
    policy: loadPolicy(),
    tool: input.tool_name,
    args: input.tool_input ?? {},
    agent,
    lane,
    fromEnv: lane === "integrator",
  });
  if (result.ok) return 0;
  process.stderr.write(`${formatDeny(result)}\n`);
  return 2;
}

main().then((code) => process.exit(code), (e) => {
  process.stderr.write(`BLOCKED [E_HOOK_CRASH] lane-guard: ${e.message}\n`);
  process.exit(2);
});
