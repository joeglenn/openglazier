import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, describe, expect, it } from 'vitest';
import { ExternalServiceError } from '../errors.js';
import { createChromiumPdfRenderer } from './chromium.js';
import { pdfText } from './pdf-text.test-support.js';

const CHROMIUM_PATH = process.env['CHROMIUM_PATH'];
const log = { warn: () => undefined };

async function countingServer(): Promise<{ url: string; hits: () => number; stop: () => void }> {
  let n = 0;
  const server = createServer((_req, res) => {
    n++;
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}`, hits: () => n, stop: () => server.close() };
}

// Real Chromium: `pnpm --filter @openglazier/api test:pdf` on the dev box, CHROMIUM_PATH in CI.
describe.skipIf(!CHROMIUM_PATH)('Chromium PdfRenderer (needs CHROMIUM_PATH)', () => {
  const pdf = createChromiumPdfRenderer({
    executablePath: CHROMIUM_PATH ?? '',
    pages: 2,
    restartAfter: 3,
    log,
  });
  afterAll(() => pdf.close());

  it('renders a PDF whose text is the HTML text', async () => {
    const out = await pdf.render('<h1>Hello 42</h1>');
    expect(new TextDecoder().decode(out.subarray(0, 5))).toBe('%PDF-');
    expect(await pdfText(out)).toContain('Hello 42');
  });

  it('JavaScript is off', async () => {
    const t = await pdfText(
      await pdf.render(
        `<p id="x">static</p><script>document.getElementById('x').textContent='ran'</script>`,
      ),
    );
    expect([t.includes('static'), t.includes('ran')]).toEqual([true, false]);
  });

  it('no network: an <img>, a stylesheet and an iframe to a local server are never fetched', async () => {
    const { url, hits, stop } = await countingServer();
    try {
      await pdf.render(
        `<link rel="stylesheet" href="${url}/a.css"><img src="${url}/x.png"><iframe src="${url}/f"></iframe><p>ok</p>`,
      );
      expect(hits()).toBe(0);
    } finally {
      stop();
    }
  });

  it('no file:// access: a local file in an iframe or image is not rendered', async () => {
    const t = await pdfText(
      await pdf.render(`<iframe src="file:///etc/passwd"></iframe><p>shown</p>`),
    );
    expect([t.includes('shown'), t.includes('root:')]).toEqual([true, false]);
  });

  it('3 concurrent renders on a 2-page pool all succeed', async () => {
    const out = await Promise.all([1, 2, 3].map((n) => pdf.render(`<p>page ${String(n)}</p>`)));
    expect(await Promise.all(out.map(pdfText))).toEqual([
      expect.stringContaining('page 1'),
      expect.stringContaining('page 2'),
      expect.stringContaining('page 3'),
    ]);
  });

  it('restarts after restartAfter renders, and after a crash', async () => {
    const before = pdf.pid();
    for (let i = 0; i < 3; i++) await pdf.render('<p>r</p>');
    const after = pdf.pid();
    expect(after).not.toBe(before);
    process.kill(after ?? 0, 'SIGKILL');
    expect(await pdfText(await pdf.render('<p>after crash</p>'))).toContain('after crash');
  });

  it('ping renders, and a closed pool refuses with a typed error', async () => {
    const own = createChromiumPdfRenderer({ executablePath: CHROMIUM_PATH ?? '', pages: 1, log });
    await own.ping();
    await own.close();
    expect(own.pid()).toBeUndefined();
    await expect(own.render('<p>x</p>')).rejects.toBeInstanceOf(ExternalServiceError);
  });

  it('a render past the timeout is a retriable ExternalServiceError', async () => {
    const own = createChromiumPdfRenderer({
      executablePath: CHROMIUM_PATH ?? '',
      pages: 1,
      timeoutMs: 1,
      log,
    });
    try {
      await expect(own.render('<p>slow</p>')).rejects.toMatchObject({
        provider: 'chromium',
        retriable: true,
      });
    } finally {
      await own.close();
    }
  });
});

describe('Chromium PdfRenderer without a browser', () => {
  it('a missing executable is an ExternalServiceError, not a crash', async () => {
    const pdf = createChromiumPdfRenderer({ executablePath: '/nonexistent/chrome', pages: 1, log });
    await expect(pdf.ping()).rejects.toBeInstanceOf(ExternalServiceError);
    await pdf.close();
  });
});
