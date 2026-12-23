import { esc } from './escape.js';

export interface Branding {
  readonly name: string | null;
  readonly address: string | null;
  readonly phone: string | null;
  readonly email: string | null;
  readonly gstNumber: string | null;
  /** Only `data:image/png|jpeg;base64,…` is embedded; the PDF renderer loads nothing else. */
  readonly logoDataUrl: string | null;
  /** IANA zone the dates print in (instance setting). */
  readonly timezone: string;
}

const DATA_IMAGE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/;

const CSS = `
@page { size: Letter; margin: 0.6in }
* { box-sizing: border-box }
body { font: 10pt/1.4 system-ui, sans-serif; color: #111; margin: 0 }
header { display: flex; justify-content: space-between; gap: 1rem; border-bottom: 2px solid #111; padding-bottom: 0.5rem; margin-bottom: 1rem }
header img { max-height: 0.9in; max-width: 2.5in }
h1 { font-size: 16pt; margin: 0 } h2 { font-size: 12pt; margin: 1.2rem 0 0.4rem; break-after: avoid }
.muted { color: #555 } .pre { white-space: pre-wrap }
table { width: 100%; border-collapse: collapse; page-break-inside: auto }
tr { page-break-inside: avoid }
th, td { padding: 0.25rem 0.4rem; border-bottom: 1px solid #ccc; text-align: left; vertical-align: top }
.num { text-align: right; white-space: nowrap }
tfoot td { border: 0 } tfoot tr.total td { font-weight: bold; border-top: 2px solid #111 }
.cols { display: flex; gap: 2rem }
.portal { display: flex; align-items: center; gap: 1rem; margin-top: 1.5rem; page-break-inside: avoid }
.portal svg { width: 1.1in; height: 1.1in }
figure { margin: 0.5rem 0; page-break-inside: avoid } figure svg { display: block; width: 100%; height: auto; max-height: 4.5in }
.watermark { position: fixed; top: 40%; left: 0; right: 0; text-align: center; transform: rotate(-30deg); font-size: 48pt; color: rgba(200, 0, 0, 0.18); pointer-events: none }
`;

/** An instant (ISO timestamp) as a long date in the instance time zone, escaped. */
export const longDate = (iso: string, timeZone: string): string =>
  esc(new Intl.DateTimeFormat('en-CA', { dateStyle: 'long', timeZone }).format(new Date(iso)));

/** A calendar date (`YYYY-MM-DD`), which has no zone: printed as written. */
export const calendarDate = (ymd: string): string => longDate(ymd, 'UTC');

const line = (s: string | null, prefix = '') => (s ? `<div>${esc(prefix + s)}</div>` : '');

/** A whole printable document: inline CSS, no script, nothing external. */
export function layout(branding: Branding, title: string, body: string): string {
  const b = branding;
  const logo =
    b.logoDataUrl && DATA_IMAGE.test(b.logoDataUrl)
      ? `<img src="${esc(b.logoDataUrl)}" alt="${esc(b.name ?? '')}">`
      : '';
  return `<!doctype html>
<html lang="en-CA"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head>
<body>
<header>
<div>${logo}${b.name ? `<h1>${esc(b.name)}</h1>` : ''}</div>
<div class="muted">${line(b.address)}${line(b.phone)}${line(b.email)}${line(b.gstNumber, 'GST/HST no. ')}</div>
</header>
${body}
</body></html>`;
}
