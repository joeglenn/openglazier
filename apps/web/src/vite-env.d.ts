/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** '1' serves the MSW mock api in dev (`pnpm --filter @openglazier/web dev:mock`). */
  readonly VITE_API_MOCK?: string;
}
