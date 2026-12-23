import {
  DEFAULT_THEME,
  type CSSVariablesResolver,
  MantineProvider,
  colorsTuple,
  createTheme,
  virtualColor,
} from '@mantine/core';
import { Notifications } from '@mantine/notifications';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { useEffect } from 'react';
import type { createAppRouter } from './router.js';

const theme = createTheme({
  primaryColor: 'cyan',
  // Black or white text, whichever contrasts more with the fill (0.179 is the WCAG crossover).
  // Mantine picks it from the light shade, so dark fills use the same shade.
  autoContrast: true,
  luminanceThreshold: 0.179,
  primaryShade: 6,
  // Chip only resolves its (auto-contrast) colours when given a variant.
  components: { Chip: { defaultProps: { variant: 'filled' } } },
  colors: {
    // Mantine's `dark` fill vanishes on a dark page: cancelled is near-black on light, near-white on dark.
    cancelled: virtualColor({ name: 'cancelled', light: 'dark', dark: 'ink' }),
    ink: colorsTuple([...DEFAULT_THEME.colors.gray].reverse()),
  },
});

// Mantine's dimmed grey (both schemes) and cyan links (light) are under WCAG AA, 4.5:1.
const readable: CSSVariablesResolver = () => ({
  variables: {},
  light: {
    '--mantine-color-dimmed': 'var(--mantine-color-gray-7)',
    '--mantine-color-anchor': 'var(--mantine-color-cyan-9)',
  },
  dark: { '--mantine-color-dimmed': 'var(--mantine-color-dark-1)' },
});

const SCHEME = 'data-mantine-color-scheme';

export function App({ router, queryClient }: ReturnType<typeof createAppRouter>) {
  useEffect(() => {
    // Paper is white: print in light even when the screen is dark.
    const html = document.documentElement;
    let screen: string | null = null;
    const before = () => {
      screen = html.getAttribute(SCHEME);
      html.setAttribute(SCHEME, 'light');
    };
    const after = () => {
      if (screen !== null) html.setAttribute(SCHEME, screen);
    };
    addEventListener('beforeprint', before);
    addEventListener('afterprint', after);
    return () => {
      removeEventListener('beforeprint', before);
      removeEventListener('afterprint', after);
    };
  }, []);

  return (
    <MantineProvider theme={theme} cssVariablesResolver={readable} defaultColorScheme="auto">
      <Notifications />
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </MantineProvider>
  );
}
