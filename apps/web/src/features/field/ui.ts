/** Buttons and links on the field pages are at least 44 px tall (touch targets). */
export const TOUCH = { size: 'lg' } as const;

export const clock = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, hour: 'numeric', minute: '2-digit' }).format(
    new Date(iso),
  );
