// JSON in the form Draft for macOS writes it: sorted keys, slashes not escaped.

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, sortKeys(v[k])]));
  }
  return v;
}

export function encodeJSON(value, { pretty = false } = {}) {
  return JSON.stringify(sortKeys(value), null, pretty ? 2 : undefined);
}

export const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
export const sameJSON = (a, b) => a === b || encodeJSON(a) === encodeJSON(b);
