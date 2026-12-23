import type { WorkOrderKind } from '@openglazier/contracts';
import { esc } from './escape.js';
import { calendarDate, layout, type Branding } from './layout.js';

export interface RunSheetVisit {
  readonly startsAt: string;
  readonly endsAt: string;
  readonly arrivalTo: string;
  readonly kind: WorkOrderKind;
  readonly workOrderNumber: string;
  readonly jobNumber: string;
  readonly customer: string;
  readonly phone: string | null;
  readonly address: string | null;
  readonly access: string;
  readonly crew: readonly string[];
  readonly highlight: string;
  readonly notes: string;
  readonly items: readonly string[]; // job item descriptions on the WO
  readonly status: 'SCHEDULED' | 'CONFIRMED' | 'CHANGE_REQUESTED';
}

const KIND = { measure: 'Measure', install: 'Install', service: 'Service' } as const;
const STATUS = {
  SCHEDULED: 'Not confirmed',
  CONFIRMED: 'Confirmed',
  CHANGE_REQUESTED: 'Change requested',
} as const;

const row = (label: string, html: string): string =>
  html ? `<tr><th>${label}</th><td>${html}</td></tr>` : '';

/** The day's run sheet (F10): one block per visit in time order, times in the company zone. */
export function runSheetHtml(
  b: Branding,
  o: {
    readonly date: string;
    readonly crew: string | null;
    readonly visits: readonly RunSheetVisit[];
  },
): string {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: b.timezone,
    hour: '2-digit',
    minute: '2-digit',
  });
  const span = (a: string, z: string): string =>
    esc(`${f.format(new Date(a))}–${f.format(new Date(z))}`);
  const title = `Run sheet — ${calendarDate(o.date)}${o.crew ? ` — ${o.crew}` : ''}`;
  const blocks = [...o.visits]
    .sort((x, y) => Date.parse(x.startsAt) - Date.parse(y.startsAt))
    .map(
      (v) => `<section style="break-inside: avoid">
<h2>${span(v.startsAt, v.endsAt)} · ${KIND[v.kind]} · ${esc(v.customer)}</h2>
<table><colgroup><col style="width: 1.2in"><col></colgroup><tbody>
${row('Arrival', `Arrive ${span(v.startsAt, v.arrivalTo)}`)}
${row('Work order', esc(`${v.workOrderNumber} · Job ${v.jobNumber}`))}
${row('Phone', v.phone ? `<a href="tel:${esc(v.phone)}">${esc(v.phone)}</a>` : '')}
${row('Address', esc(v.address ?? ''))}
${row('Access', esc(v.access))}
${row('Crew', esc(v.crew.join(', ')))}
${row('Important', v.highlight ? `<strong>${esc(v.highlight)}</strong>` : '')}
${row('Items', v.items.length ? `<ul style="margin: 0; padding-left: 1.2em">${v.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '')}
${row('Notes', v.notes ? `<span class="pre">${esc(v.notes)}</span>` : '')}
${row('Status', STATUS[v.status])}
</tbody></table>
</section>`,
    )
    .join('\n');
  return layout(b, title, `<h1>${esc(title)}</h1>\n${blocks || '<p>No visits</p>'}`);
}
