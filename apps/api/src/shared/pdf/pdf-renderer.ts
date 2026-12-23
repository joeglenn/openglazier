import { ExternalServiceError } from '../errors.js';

/** Prints HTML to PDF. The adapter is the Chromium page pool (chromium.ts); tests use the fake. */
export interface PdfRenderer {
  render(html: string): Promise<Uint8Array>;
  /** Rejects when the renderer cannot print (for `/readyz`). */
  ping(): Promise<void>;
  close(): Promise<void>;
}

/** Returns the bytes of `%PDF-FAKE\n` + the HTML, so a test can read what would be printed. */
export function createFakePdfRenderer(): PdfRenderer {
  return {
    render: (html) => Promise.resolve(new TextEncoder().encode(`%PDF-FAKE\n${html}`)),
    ping: () => Promise.resolve(),
    close: () => Promise.resolve(),
  };
}

const down = () => new ExternalServiceError('chromium', true, 'No PDF renderer is running');

/** Until Chromium is wired: every render is 503 EXTERNAL_SERVICE_ERROR. */
export const unavailablePdf: PdfRenderer = {
  render: () => Promise.reject(down()),
  ping: () => Promise.reject(down()),
  close: () => Promise.resolve(),
};
