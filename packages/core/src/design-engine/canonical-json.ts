/** Sorted keys, no whitespace, bigint as "123n"; undefined properties dropped (as JSON.stringify does). */
export function canonicalJson(v: unknown): string {
  if (typeof v === 'bigint') return JSON.stringify(`${v}n`);
  if (Array.isArray(v))
    return `[${v.map((x: unknown) => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}
