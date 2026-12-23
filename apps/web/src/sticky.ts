import type { CSSProperties } from 'react';

/** A wide table's first column stays put while the rest scrolls sideways (phones). */
export const STICKY_FIRST: CSSProperties = {
  position: 'sticky',
  left: 0,
  zIndex: 2, // above Mantine input sections (z-index 1) scrolling under it
  background: 'var(--mantine-color-body)',
};
