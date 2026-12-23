/** A pure RFC 5545 writer for the read-only calendar feed: UTC times, no VTIMEZONE. */
export interface IcsEvent {
  readonly uid: string;
  readonly sequence: number;
  readonly start: Date;
  readonly end: Date;
  readonly stamp: Date;
  readonly summary: string;
  readonly location: string | null;
  readonly description: string;
  readonly status: 'CONFIRMED' | 'TENTATIVE';
  readonly url: string | null;
}

const utc = (d: Date): string =>
  d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

/** RFC 5545 §3.3.11 TEXT: backslash, semicolon, comma and newlines. */
export const escapeText = (s: string): string =>
  s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r\n|\r|\n/g, '\\n');

const encoder = new TextEncoder();

/** §3.1: at most 75 octets per line, continuation lines start with a space; whole code points only. */
export const foldLine = (line: string): string => {
  const out: string[] = [];
  let cur = '';
  let octets = 0;
  for (const ch of line) {
    const n = encoder.encode(ch).length;
    if (octets + n > (out.length === 0 ? 75 : 74)) {
      out.push(cur);
      cur = '';
      octets = 0;
    }
    cur += ch;
    octets += n;
  }
  out.push(cur);
  return out.join('\r\n ');
};

export function icsCalendar(events: readonly IcsEvent[], o: { readonly name: string }): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//OpenGlazier//Scheduling//EN',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeText(o.name)}`,
    ...events.flatMap((e) => [
      'BEGIN:VEVENT',
      `UID:${e.uid}`,
      `DTSTAMP:${utc(e.stamp)}`,
      `DTSTART:${utc(e.start)}`,
      `DTEND:${utc(e.end)}`,
      `SEQUENCE:${String(e.sequence)}`,
      `SUMMARY:${escapeText(e.summary)}`,
      ...(e.location === null ? [] : [`LOCATION:${escapeText(e.location)}`]),
      `DESCRIPTION:${escapeText(e.description)}`,
      `STATUS:${e.status}`,
      ...(e.url === null ? [] : [`URL:${e.url}`]),
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ];
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
