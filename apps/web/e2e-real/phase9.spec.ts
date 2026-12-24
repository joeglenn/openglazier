import { test } from '@playwright/test';

/**
 * Phase 9 against the real api, Postgres, Caddy and Mailpit (plan Task 17). The web lane built
 * against the MSW mocks (e2e/billing.spec.ts) while the billing and comms api lanes ran.
 */
test.skip('phase 9: issue with email, Stripe webhooks, spec E2E #1 up to paid', () => {
  // TODO(Task 17): Mailpit has INV-000001.pdf; a forged webhook is 400 and a replay gives one
  // payment; quote → deposit → pay 4242 → PAID in Stripe test mode when a test key is set.
});
