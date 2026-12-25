// Tiny synchronous event bus. Event names and payloads are listed in docs/TECH.md.
const map = new Map();
export function on(name, fn) {
  if (!map.has(name)) map.set(name, new Set());
  map.get(name).add(fn);
  return () => map.get(name).delete(fn);
}
export function emit(name, data) { map.get(name)?.forEach((fn) => fn(data)); }
