// Fails the build if any MSW code, the mock service worker or the SYNTHETIC report fixture reached dist/.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const MARKERS = ['mockServiceWorker', 'msw/', '[MSW]', 'og-mock-db', 'mock-setup-token', 'SYN-J1'];

const files = readdirSync(DIST, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name));

const hits = files.flatMap((file) => {
  const text = readFileSync(file, 'latin1');
  return MARKERS.filter((marker) => text.includes(marker) || file.includes(marker)).map(
    (marker) => `${file}: ${marker}`,
  );
});

if (files.length === 0) throw new Error(`No files in ${DIST}`);
if (hits.length > 0) {
  process.stderr.write(`MSW leaked into the production build:\n${hits.join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(`assert-no-msw: ${files.length} files in dist, no MSW code.\n`);
