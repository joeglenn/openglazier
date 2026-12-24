import type { Stripe } from '@stripe/stripe-js';

/**
 * Mock-only stand-in for `@stripe/stripe-js/pure` (dev with VITE_API_MOCK=1, and tests): a "Payment
 * Element" that is a native picker of the mock api's SYNTHETIC cards (MOCK_CARDS in
 * billing-handlers.ts), so the pay page runs with no Stripe keys and no network.
 */

const CARDS = [
  ['ctoken_mockcredit', 'Visa credit •••• 4242 (Alberta)'],
  ['ctoken_mockdebit', 'Visa debit •••• 5556 (Alberta)'],
  ['ctoken_mockqc', 'Mastercard credit •••• 4444 (Quebec)'],
  ['ctoken_mockdeclined', 'Visa credit •••• 0002 (declines)'],
] as const;

function fakeStripe(): Stripe {
  let select: HTMLSelectElement | null = null;
  const element = {
    mount(target: HTMLElement) {
      select = document.createElement('select');
      select.setAttribute('aria-label', 'Test card');
      select.style.cssText = 'width:100%;min-height:44px;font:inherit';
      for (const [value, label] of CARDS) select.append(new Option(label, value));
      target.replaceChildren(select);
    },
    destroy() {
      select?.remove();
      select = null;
    },
  };
  const elements = {
    create: () => element,
    update: () => Promise.resolve(),
    submit: () => Promise.resolve({}),
  };
  const stripe = {
    elements: () => elements,
    createConfirmationToken: () =>
      Promise.resolve({ confirmationToken: { id: select?.value ?? CARDS[0][0] } }),
    handleNextAction: () => Promise.resolve({}),
  };
  return stripe as unknown as Stripe;
}

export function loadStripe(publishableKey: string): Promise<Stripe | null> {
  // Like Stripe.js: a secret key in the browser is a mistake worth failing loudly on.
  if (!publishableKey.startsWith('pk_')) throw new Error('Stripe needs a publishable key (pk_…)');
  return Promise.resolve(fakeStripe());
}
