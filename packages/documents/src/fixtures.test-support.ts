import type { Branding } from './layout.js';

export { SYNTHETIC_SNAPSHOT } from '../../contracts/src/fixtures.test-support.js';

/** SYNTHETIC: a made-up company for template and PDF tests. TODO(real-data): the owner's branding. */
export const BRANDING: Branding = {
  name: 'Example Glass Co.',
  address: '100 Sample Rd, Calgary AB',
  phone: '+14035550100',
  email: 'office@example.com',
  gstNumber: '123456789 RT0001',
  logoDataUrl: null,
  timezone: 'America/Edmonton',
};
