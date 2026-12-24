import { MantineProvider } from '@mantine/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { downloadCsv } from '../design/cut-list-csv.js';
import { ExportCsvButton, pct } from './ExportCsvButton.js';

vi.mock('../design/cut-list-csv.js', () => ({ downloadCsv: vi.fn() }));

const columns = [{ header: 'Reason', value: (r: { reason: string }) => r.reason }];

describe('ExportCsvButton', () => {
  it('hands downloadCsv a BOM-led CSV whose formula-like text is defused', async () => {
    render(
      <MantineProvider>
        <ExportCsvButton filename="x.csv" columns={columns} rows={[{ reason: '=1+2' }]} />
      </MantineProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(downloadCsv).toHaveBeenCalledWith('\uFEFFReason\r\n"\'=1+2"\r\n', 'x.csv');
  });

  it('is disabled with no rows', () => {
    render(
      <MantineProvider>
        <ExportCsvButton filename="x.csv" columns={columns} rows={[]} />
      </MantineProvider>,
    );
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
  });

  it('pct turns basis points into a percentage without floats', () => {
    expect([pct('2594'), pct('-5'), pct('10000'), pct(null)]).toEqual([
      '25.94',
      '-0.05',
      '100.00',
      null,
    ]);
  });
});
