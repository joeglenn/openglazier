import type { PaymentPreview, PortalInvoice } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { parseMoneyCell } from '@openglazier/pricing';
import type { Stripe, StripeElements } from '@stripe/stripe-js';
import {
  Alert,
  Button,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
  useComputedColorScheme,
} from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { invoicePortalApi } from '../billing/api.js';
import { plain } from '../billing/dialogs.js';
import { formatMoney } from '../catalog/format.js';
import { TOUCH } from '../field/ui.js';

type Pay = NonNullable<PortalInvoice['pay']>;

// Both checks are build-time constants, so production never ships the fake Payment Element.
const load = () =>
  import.meta.env.DEV && import.meta.env.VITE_API_MOCK === '1'
    ? import('../../mocks/stripe-mock.js')
    : import('@stripe/stripe-js/pure');

/**
 * Card payment through Stripe's Payment Element: the card never touches our server, which sees only
 * a ConfirmationToken. Review shows the surcharge (if any) and its statements before Pay; the server
 * recomputes it and a different amount is 409 SURCHARGE_CHANGED, so nothing is charged unseen.
 */
export function PayCard({
  token,
  pay,
  balance,
  onPaid,
}: {
  token: string;
  pay: Pay;
  balance: PortalInvoice['balance'];
  onPaid: () => void;
}) {
  const scheme = useComputedColorScheme('light');
  const mount = useRef<HTMLDivElement>(null);
  const [stripe, setStripe] = useState<{ stripe: Stripe; elements: StripeElements } | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [amount, setAmount] = useState(plain(balance));
  const [review, setReview] = useState<{ ctoken: string; preview: PaymentPreview } | null>(null);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const min = Money.fromJSON(pay.minAmount);
  const max = Money.fromJSON(balance);

  useEffect(() => {
    let live = true;
    let destroy: () => void = () => undefined;
    load()
      .then((m) => m.loadStripe(pay.publishableKey))
      .then((s) => {
        if (!live || !mount.current) return;
        if (!s) throw new Error('Stripe.js did not load');
        const elements = s.elements({
          mode: 'payment',
          amount: Number(max.cents),
          currency: 'cad',
          appearance: { theme: scheme === 'dark' ? 'night' : 'stripe' },
          ...(pay.customerSessionClientSecret
            ? { customerSessionClientSecret: pay.customerSessionClientSecret }
            : {}),
        });
        const el = elements.create('payment');
        el.mount(mount.current);
        destroy = () => {
          el.destroy();
        };
        setStripe({ stripe: s, elements });
      })
      .catch(() => {
        if (live) setLoadError(true);
      });
    return () => {
      live = false;
      destroy();
    };
    // Mount once: the element keeps its own state while the amount changes.
  }, []);

  async function toReview() {
    if (!stripe) return;
    const m = parseMoneyCell(amount);
    if (!m || m.compare(min) < 0 || m.compare(max) > 0) {
      setError(`Enter an amount from ${formatMoney(min.toJSON())} to ${formatMoney(balance)}.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await stripe.elements.update({ amount: Number(m.cents) });
      const submitted = await stripe.elements.submit();
      if (submitted.error) throw new Error(submitted.error.message ?? 'Check the card details.');
      const r = await stripe.stripe.createConfirmationToken({ elements: stripe.elements });
      if (r.error) throw new Error(r.error.message ?? 'The card could not be read.');
      const ctoken = r.confirmationToken.id;
      const preview = await invoicePortalApi.preview(token, {
        confirmationTokenId: ctoken,
        amount: m.toJSON(),
      });
      setReview({ ctoken, preview });
      setChanged(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function payNow() {
    if (!stripe || !review) return;
    setBusy(true);
    setError(null);
    const body = { confirmationTokenId: review.ctoken, amount: review.preview.amount };
    try {
      const r = await invoicePortalApi.pay(token, { ...body, surcharge: review.preview.surcharge });
      if (r.status === 'requires_action' && r.clientSecret) {
        const next = await stripe.stripe.handleNextAction({ clientSecret: r.clientSecret });
        if (next.error) throw new Error(next.error.message ?? 'The card check did not finish.');
      }
      onPaid();
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'SURCHARGE_CHANGED')) {
        setError(e instanceof Error ? e.message : errorMessage(e));
        return;
      }
      // Nothing was charged: show the new breakdown and ask again.
      try {
        setReview({ ...review, preview: await invoicePortalApi.preview(token, body) });
        setChanged(true);
      } catch (again) {
        setError(errorMessage(again));
      }
    } finally {
      setBusy(false);
    }
  }

  const p = review?.preview;
  const surcharged = p !== undefined && p.surcharge.cents !== '0';
  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={2} size="h3">
          Pay by card
        </Title>
        {loadError && (
          <Alert color="red">
            Card payment could not load. Check your connection and reload, or pay another way below.
          </Alert>
        )}
        <div hidden={review !== null}>
          <Stack gap="sm">
            <TextInput
              label="Amount to pay"
              description={`From ${formatMoney(pay.minAmount)} up to the balance of ${formatMoney(balance)}`}
              inputMode="decimal"
              size="lg"
              value={amount}
              onChange={(e) => {
                setAmount(e.currentTarget.value);
              }}
            />
            {!stripe && !loadError && <Loader aria-label="Loading card form" />}
            <div ref={mount} />
            <Button {...TOUCH} disabled={!stripe} loading={busy} onClick={() => void toReview()}>
              Review payment
            </Button>
          </Stack>
        </div>
        {p && (
          <Stack gap="xs" role="group" aria-label="Payment breakdown">
            {changed && <Alert color="yellow">The surcharge changed. Check the new total.</Alert>}
            <Group justify="space-between">
              <Text>Invoice</Text>
              <Text>{formatMoney(p.amount)}</Text>
            </Group>
            {surcharged && (
              <Group justify="space-between">
                <Text>Credit card surcharge</Text>
                <Text>{formatMoney(p.surcharge)}</Text>
              </Group>
            )}
            <Group justify="space-between" fw={700}>
              <Text inherit>Total</Text>
              <Text inherit>{formatMoney(p.total)}</Text>
            </Group>
            {surcharged && pay.surcharge && (
              <Text size="sm" c="dimmed">
                {pay.surcharge.notice}
              </Text>
            )}
            <Button {...TOUCH} color="green" loading={busy} onClick={() => void payNow()}>
              {`Pay ${formatMoney(p.total)}`}
            </Button>
            <Button
              {...TOUCH}
              variant="subtle"
              disabled={busy}
              h="auto"
              mih={44}
              styles={{ label: { whiteSpace: 'normal', textAlign: 'center' } }}
              onClick={() => {
                setReview(null);
              }}
            >
              Use another card or pay another way
            </Button>
          </Stack>
        )}
        {error && <Alert color="red">{error}</Alert>}
      </Stack>
    </Paper>
  );
}
