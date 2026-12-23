/** `prefix` + 16 hex characters, the id format of Draft for macOS (Node.swift, `newId`). */
export function newId(prefix = "") {
  return prefix + globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16);
}

export const nowMs = () => Date.now();
