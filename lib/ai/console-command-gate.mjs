const PREFIX = "__OC_CHAT_CMD__:";
const COMMAND_TYPES = new Set(["chat", "upload_file", "switch_model", "focus_tab"]);

function integer(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** Accept commands only from the CDP isolated world used by the extension panel. */
export function createAiConsoleCommandGate() {
  const contexts = new Map();

  return {
    register(tabId, executionContextId) {
      const tab = integer(tabId);
      const context = integer(executionContextId);
      if (tab === null || context === null) return false;
      contexts.set(tab, context);
      return true;
    },

    contextFor(tabId) {
      const tab = integer(tabId);
      return tab === null ? null : contexts.get(tab) ?? null;
    },

    clear(tabId, executionContextId = null) {
      const tab = integer(tabId);
      if (tab === null) return false;
      const current = contexts.get(tab);
      if (current === undefined) return false;
      const expected = executionContextId === null ? null : integer(executionContextId);
      if (expected !== null && expected !== current) return false;
      contexts.delete(tab);
      return true;
    },

    read(source, method, params) {
      const tabId = integer(source?.tabId);
      if (tabId === null) return null;

      if (method === "Runtime.executionContextDestroyed") {
        this.clear(tabId, params?.executionContextId);
        return null;
      }
      if (method === "Runtime.executionContextsCleared") {
        this.clear(tabId);
        return null;
      }
      if (method !== "Runtime.consoleAPICalled") return null;

      const registeredContext = contexts.get(tabId);
      if (registeredContext === undefined || integer(params?.executionContextId) !== registeredContext) return null;
      const firstArg = params?.args?.[0]?.value;
      if (typeof firstArg !== "string" || !firstArg.startsWith(PREFIX)) return null;

      let command;
      try { command = JSON.parse(firstArg.slice(PREFIX.length)); } catch { return null; }
      if (!command || typeof command !== "object" || Array.isArray(command) || !COMMAND_TYPES.has(command.type)) return null;
      return { tabId, command };
    }
  };
}
