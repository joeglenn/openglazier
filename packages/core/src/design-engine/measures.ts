type Accuracy = 'accurate' | 'approximate';

export interface MeasureField {
  readonly path: string;
  readonly valueTicks: number;
  readonly accuracy: Accuracy;
}

export class MeasurePathError extends Error {
  constructor(readonly path: string) {
    super(`No measure at ${path}`);
    this.name = 'MeasurePathError';
  }
}

const isMeasure = (v: unknown): v is { valueTicks: number; accuracy: Accuracy } => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const keys = Object.keys(v);
  if (keys.length !== 2 || !('valueTicks' in v) || !('accuracy' in v)) return false;
  return (
    Number.isInteger(v.valueTicks) &&
    (v.valueTicks as number) >= 0 &&
    (v.accuracy === 'accurate' || v.accuracy === 'approximate')
  );
};

/** Every `{ valueTicks, accuracy }` object in a design input, depth-first in key order (arrays by index). */
export function measureFields(input: unknown): MeasureField[] {
  const out: MeasureField[] = [];
  const walk = (v: unknown, path: string): void => {
    if (isMeasure(v)) out.push({ path, valueTicks: v.valueTicks, accuracy: v.accuracy });
    else if (typeof v === 'object' && v !== null)
      for (const [k, child] of Object.entries(v)) walk(child, path ? `${path}.${k}` : k);
  };
  walk(input, '');
  return out;
}

/** A copy with the measures at those paths replaced; an unknown path throws `MeasurePathError(path)`. */
export function withMeasures(input: unknown, updates: readonly MeasureField[]): unknown {
  // Only paths measureFields found are walked, so a hostile path can't reach a prototype.
  const known = new Set(measureFields(input).map((m) => m.path));
  // Design inputs are JSON (stored as jsonb); core has no DOM/Node lib for structuredClone.
  const copy: unknown = JSON.parse(JSON.stringify(input));
  for (const { path, valueTicks, accuracy } of updates) {
    if (!known.has(path)) throw new MeasurePathError(path);
    const keys = path.split('.');
    const last = keys.pop() ?? '';
    const parent = keys.reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], copy);
    (parent as Record<string, unknown>)[last] = { valueTicks, accuracy };
  }
  return copy;
}
