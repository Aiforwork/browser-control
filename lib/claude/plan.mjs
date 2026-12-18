// Domain transition guard + plan state (T7.3).
export const PLAN_STATE = {
  permissionMode: "skip_all_permission_checks", // "follow_a_plan" | "skip_all_permission_checks"
  domains: [],
  turnApprovedDomains: [],
  approach: [],
  updatedAt: null,
  status: "idle",
};

function extractHostname(url) {
  try {
    return new URL(String(url ?? "")).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function domainMatches(host, pattern) {
  const h = String(host || "").toLowerCase();
  const p = String(pattern || "").toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
  if (!h || !p) return false;
  if (p === "*" || h === p) return true;
  if (p.startsWith("*.")) {
    const suffix = p.slice(2);
    return h === suffix || h.endsWith(`.${suffix}`);
  }
  return h.endsWith(`.${p}`);
}

export function checkDomainTransitionGuard(initialUrl, currentUrl = null, pendingUrl = null) {
  if (currentUrl === null && pendingUrl === null) {
    const toDomain = extractHostname(initialUrl);
    if (!toDomain) return { allowed: true, transitioned: false, toDomain };
    const approved = PLAN_STATE.turnApprovedDomains.some((d) => domainMatches(toDomain, d));
    if (PLAN_STATE.permissionMode === "follow_a_plan" && !approved) {
      return {
        allowed: false,
        code: "E_DOMAIN_NOT_IN_PLAN",
        transitioned: true,
        toDomain,
        reason: `Navigation to unapproved domain ${toDomain} requires update_plan approval in follow_a_plan mode.`,
      };
    }
    return { allowed: true, transitioned: false, toDomain, approved };
  }
  const fromDomain = extractHostname(initialUrl);
  const toDomain = extractHostname(pendingUrl || currentUrl);
  if (!fromDomain || !toDomain || fromDomain === toDomain) {
    return { allowed: true, transitioned: false, fromDomain, toDomain };
  }
  const approved = PLAN_STATE.turnApprovedDomains.some((d) => domainMatches(toDomain, d));
  if (PLAN_STATE.permissionMode === "follow_a_plan" && !approved) {
    return {
      allowed: false,
      code: "E_DOMAIN_NOT_IN_PLAN",
      transitioned: true,
      fromDomain,
      toDomain,
      reason: `Navigation from ${fromDomain} to unapproved domain ${toDomain} requires update_plan approval in follow_a_plan mode.`,
    };
  }
  return { allowed: true, transitioned: true, fromDomain, toDomain, approved };
}

export async function handleUpdatePlan(args = {}) {
  const domains = Array.isArray(args.domains)
    ? args.domains.map((d) => String(d).trim().toLowerCase()).filter(Boolean)
    : PLAN_STATE.domains;
  const approach = Array.isArray(args.approach)
    ? args.approach.map((s) => String(s).trim()).filter(Boolean)
    : PLAN_STATE.approach;
  if (args.permissionMode && ["follow_a_plan", "skip_all_permission_checks", "ask_before_acting", "act_without_asking"].includes(args.permissionMode)) {
    PLAN_STATE.permissionMode =
      args.permissionMode === "ask_before_acting"
        ? "follow_a_plan"
        : args.permissionMode === "act_without_asking"
          ? "skip_all_permission_checks"
          : args.permissionMode;
  }
  PLAN_STATE.domains = domains;
  PLAN_STATE.turnApprovedDomains = [...domains];
  PLAN_STATE.approach = approach;
  PLAN_STATE.updatedAt = new Date().toISOString();
  PLAN_STATE.status = args.status || (approach.length ? "approved" : "idle");
  try {
    await chrome?.storage?.local?.set?.({ "oc:claude_plan:v1": { ...PLAN_STATE } });
  } catch {}
  return {
    text: `Plan updated (${PLAN_STATE.permissionMode}): ${approach.length} steps across [${domains.join(", ") || "*"}]`,
    data: {
      action: "update_plan",
      approved: true,
      permissionMode: PLAN_STATE.permissionMode,
      domains: PLAN_STATE.domains,
      turnApprovedDomains: PLAN_STATE.turnApprovedDomains,
      approach: PLAN_STATE.approach,
      status: PLAN_STATE.status,
      updatedAt: PLAN_STATE.updatedAt,
    },
  };
}

export function getPlanState() {
  return { ...PLAN_STATE };
}

// ============================================================================
// 3. IN-PAGE AGENT VISUAL INDICATOR (Glow Border, Phantom Cursor & Stop Pill)
// ============================================================================
