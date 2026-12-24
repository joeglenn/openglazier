// Fails the build if three.js or Stripe.js reached the initial bundle: index.html's scripts and their static imports.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
// An error string inside WebGLRenderer; minifiers keep strings.
const THREE_MARKER = 'THREE.WebGLRenderer';

const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const entries = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
if (entries.length === 0) throw new Error('index.html references no scripts');

const STATIC_IMPORT =
  /(?:^|[;}\s])(?:import|export)\s*(?:[\w$*{}\s,]+from\s*)?["']\.\/([^"']+\.js)["']/g;
const initial = new Set();
const visit = (file) => {
  if (initial.has(file)) return;
  initial.add(file);
  const text = readFileSync(join(DIST, file), 'utf8');
  for (const m of text.matchAll(STATIC_IMPORT)) visit(join('assets', m[1]));
};
entries.forEach(visit);

const all = readdirSync(join(DIST, 'assets')).filter((f) => f.endsWith('.js'));
const withThree = all.filter((f) =>
  readFileSync(join(DIST, 'assets', f), 'utf8').includes(THREE_MARKER),
);
if (withThree.length === 0)
  throw new Error(`No chunk contains ${THREE_MARKER}: the marker is stale`);
const leaked = [...initial].filter((f) => withThree.includes(f.replace(/^assets\//, '')));
if (leaked.length > 0) {
  process.stderr.write(`three.js is in the initial bundle:\n${leaked.join('\n')}\n`);
  process.exit(1);
}
// Stripe.js loads only on the customer's pay page (plan Phase 9 Task 15).
const withStripe = [...initial].filter((f) =>
  readFileSync(join(DIST, f), 'utf8').includes('js.stripe.com'),
);
if (withStripe.length > 0) {
  process.stderr.write(`Stripe.js is in the initial bundle:\n${withStripe.join('\n')}\n`);
  process.exit(1);
}
const kb = (files) =>
  Math.round([...files].reduce((n, f) => n + readFileSync(join(DIST, f)).length, 0) / 1024);
process.stdout.write(
  `assert-lazy-three: initial bundle ${initial.size} file(s), ${kb(initial)} kB; three only in ${withThree.join(', ')}\n`,
);
