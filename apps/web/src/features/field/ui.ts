/** Buttons and links on the field pages are at least 44 px tall (touch targets). */
export const TOUCH = { size: 'lg' } as const;
/** Switch and checkbox labels padded so the tappable label is 44 px tall. */
export const TALL_LABEL = { body: { alignItems: 'center' }, label: { paddingBlock: 10 } } as const;

export const clock = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, hour: 'numeric', minute: '2-digit' }).format(
    new Date(iso),
  );
