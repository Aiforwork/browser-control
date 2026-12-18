/** Return true/false only when Chrome reports the user-controlled file URL setting. */
export async function readFileSchemeAccess(extensionApi = globalThis.chrome?.extension) {
  const check = extensionApi?.isAllowedFileSchemeAccess;
  if (typeof check !== "function") return null;
  try {
    const allowed = await check.call(extensionApi);
    return typeof allowed === "boolean" ? allowed : null;
  } catch {
    return null;
  }
}

export function createFileUrlAccessGuard(extensionApi = globalThis.chrome?.extension) {
  return async (url) => {
    if (!/^file:/i.test(String(url ?? ""))) return true;
    return readFileSchemeAccess(extensionApi);
  };
}
