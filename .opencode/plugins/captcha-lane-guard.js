// .opencode/plugins/captcha-lane-guard.js — backend enforcement for OpenCode.
//
// Prompt text is advisory. This plugin sits in front of every tool call and
// refuses the ones the captcha policy forbids, using the same decision function
// as the Qoder hook (scripts/lane-guard-core.mjs). Throwing in
// "tool.execute.before" blocks the call before it runs.
//
// Agent attribution: OpenCode reports the active agent on "chat.message"; the
// tool hook only carries sessionID, so the agent name is cached per session.
// If no agent is known the call is treated as the orchestrator: destructive
// commands, product edits and secrets are still refused.

import { guardToolCall, formatDeny } from "../../scripts/lane-guard-core.mjs";
import { loadPolicy } from "../../scripts/agent-policy.mjs";

const agentsBySession = new Map();
let cached = { at: 0, policy: null };

function policy() {
  if (!cached.policy || Date.now() - cached.at > 5000) {
    cached = { at: Date.now(), policy: loadPolicy() };
  }
  return cached.policy;
}

function agentOf(input) {
  const raw = input?.agent ?? input?.message?.agent ?? null;
  if (typeof raw === "string") return raw;
  return raw?.name ?? null;
}

export const CaptchaLaneGuard = async () => ({
  "chat.message": async (input) => {
    const sessionID = input?.sessionID;
    const agent = agentOf(input);
    if (sessionID && agent) agentsBySession.set(sessionID, agent);
  },

  "tool.execute.before": async (input, output) => {
    const agent = agentsBySession.get(input?.sessionID) ?? null;
    const result = guardToolCall({
      policy: policy(),
      tool: input?.tool,
      args: output?.args ?? {},
      agent,
    });
    if (!result.ok) throw new Error(formatDeny(result));
  },
});
