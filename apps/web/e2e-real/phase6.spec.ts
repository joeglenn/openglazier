import { test } from '@playwright/test';
import { OWNER_STATE } from './owner.js';

/** Phase 6 against the real api and real Caddy, as phase1.spec.ts's signed-in owner. */
test.use({ storageState: OWNER_STATE });

// TODO(Task 21): turn on once lanes B (sales/reporting) and C (procurement) are on main. Steps:
// a job with an accepted quote for a shower design → job page "New PO" from a glass supplier →
// Send disabled, and POST send without the self-check answers 422 PO_SELF_CHECK_INCOMPLETE →
// tick the three boxes → Send → Receive all → the job badge reads "Awaiting install" → the dashboard's
// "Ready to install" card lists the job. Then GET /purchase-orders/:id/pdf starts with %PDF- and
// /dxf contains SECTION. Mirror e2e/procurement.spec.ts, which runs the same flow on the mock.
test.skip('PO from an accepted quote: self-check, send, receive all → Awaiting install and the dashboard card', () => {
  // Skipped until the api routes exist (see the TODO above).
});
