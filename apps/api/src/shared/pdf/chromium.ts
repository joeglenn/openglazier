import type { Logger } from 'pino';
import puppeteer, { TimeoutError, type Browser, type Page } from 'puppeteer-core';
import { ExternalServiceError } from '../errors.js';
import type { PdfRenderer } from './pdf-renderer.js';

export interface ChromiumOptions {
  readonly executablePath: string;
  readonly pages: number;
  readonly restartAfter?: number;
  readonly timeoutMs?: number;
  /**
   * Chromium's own sandbox stays on by default. Docker's default seccomp profile refuses the user
   * namespace it needs (without CAP_SYS_ADMIN), so a container either runs with a seccomp profile
   * that allows it or sets this; JS is off and only our escaped HTML is loaded either way.
   */
  readonly noSandbox?: boolean;
  readonly log: Pick<Logger, 'warn'>;
}

interface Generation {
  readonly browser: Browser;
  readonly free: Page[];
  renders: number;
  active: number;
  retired: boolean;
}

class BrowserDied extends Error {}

const failed = (e: unknown) =>
  e instanceof ExternalServiceError
    ? e
    : new ExternalServiceError(
        'chromium',
        true,
        e instanceof TimeoutError ? 'Chromium timed out' : 'Chromium failed',
        { cause: e },
      );

/** ADR-012: a lazily launched Chromium with a small FIFO pool of reused, locked-down pages. */
export function createChromiumPdfRenderer(
  o: ChromiumOptions,
): PdfRenderer & { pid(): number | undefined } {
  const restartAfter = o.restartAfter ?? 200;
  const timeout = o.timeoutMs ?? 30_000;
  let current: Promise<Generation> | undefined;
  let live: Generation | undefined;
  let closed = false;
  let busy = 0;
  const waiting: (() => void)[] = [];

  function retire(gen: Generation): void {
    if (gen.retired) return;
    gen.retired = true;
    if (live === gen) {
      live = undefined;
      current = undefined;
    }
    if (gen.active === 0) void gen.browser.close().catch(() => undefined);
  }

  function launch(): Promise<Generation> {
    const p = puppeteer
      .launch({
        executablePath: o.executablePath,
        headless: true,
        // No DevTools port on localhost; our shutdown hook, not puppeteer's, owns the signals.
        pipe: true,
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
        timeout,
        args: [
          ...(o.noSandbox ? ['--no-sandbox'] : []),
          '--disable-gpu',
          '--disable-dev-shm-usage',
        ],
      })
      .then((browser) => {
        const gen: Generation = { browser, free: [], renders: 0, active: 0, retired: false };
        browser.on('disconnected', () => {
          if (!gen.retired) o.log.warn('chromium disconnected; relaunching on the next render');
          retire(gen);
        });
        live = gen;
        return gen;
      });
    p.catch(() => {
      if (current === p) current = undefined;
    });
    return p;
  }

  async function acquire(): Promise<Generation> {
    if (closed) throw new ExternalServiceError('chromium', true, 'PDF renderer is closed');
    current ??= launch();
    const gen = await current;
    if (gen.retired || gen.renders >= restartAfter) {
      retire(gen);
      return acquire();
    }
    gen.renders++;
    gen.active++;
    return gen;
  }

  async function newPage(browser: Browser): Promise<Page> {
    const page = await browser.newPage();
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    // Only inline data: (our logo, QR); no http(s), no file://.
    page.on('request', (req) => {
      // A page closed mid-request rejects here; that must not become an unhandled rejection.
      (req.url().startsWith('data:') ? req.continue() : req.abort()).catch(() => undefined);
    });
    return page;
  }

  async function renderOn(html: string, retry: boolean): Promise<Uint8Array> {
    const gen = await acquire();
    let page: Page | undefined;
    try {
      page = gen.free.pop() ?? (await newPage(gen.browser));
      await page.setContent(html, { waitUntil: 'load', timeout });
      const out = await page.pdf({ format: 'Letter', printBackground: true, timeout });
      gen.free.push(page);
      return out;
    } catch (e) {
      void page?.close().catch(() => undefined);
      if (gen.browser.connected) throw failed(e);
      retire(gen);
      if (retry) throw new BrowserDied();
      throw failed(e);
    } finally {
      gen.active--;
      if (gen.retired && gen.active === 0) void gen.browser.close().catch(() => undefined);
    }
  }

  async function render(html: string): Promise<Uint8Array> {
    if (busy < o.pages) busy++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await renderOn(html, true).catch((e: unknown) => {
        if (e instanceof BrowserDied) return renderOn(html, false);
        throw failed(e);
      });
    } finally {
      const next = waiting.shift();
      if (next) next();
      else busy--;
    }
  }

  return {
    render,
    ping: async () => {
      await render('<p>ok</p>');
    },
    close: async () => {
      closed = true;
      const gen = await current?.catch(() => undefined);
      current = undefined;
      live = undefined;
      if (gen) {
        gen.retired = true;
        await gen.browser.close().catch(() => undefined);
      }
    },
    pid: () => live?.browser.process()?.pid,
  };
}
