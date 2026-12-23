import { createMemoryHistory } from '@tanstack/react-router';
import { render } from '@testing-library/react';
import { App } from '../App.js';
import { createAppRouter } from '../router.js';

export function renderApp(path: string) {
  const app = createAppRouter(createMemoryHistory({ initialEntries: [path] }));
  render(<App {...app} />);
  return app;
}
