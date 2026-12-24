import { addDays, type BillingSettings } from '@openglazier/contracts';
import {
  Alert,
  Anchor,
  Button,
  Card,
  Checkbox,
  List,
  NumberInput,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { useMutation, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, errorMessage } from '../../api/client.js';
import { TALL_LABEL, TOUCH } from '../field/ui.js';
import { billingApi, billingSettingsQuery } from './api.js';
import { longDate } from './InvoiceDocument.js';

type Surcharge = BillingSettings['surcharge'];
const SOURCES = [
  ['Stripe: collect surcharges', 'https://docs.stripe.com/payments/cards/surcharge'],
  [
    'Visa Canada: surcharging FAQ for businesses',
    'https://www.visa.ca/content/dam/VCOM/regional/na/canada/Support/Documents/surcharging-faq-businesses-en.pdf',
  ],
  [
    'Mastercard Canada: merchant surcharge rules',
    'https://www.mastercard.com/ca/en/business/support/merchant-surcharge-rules.html',
  ],
  [
    'CRA GI-200: GST/HST on credit card surcharges',
    'https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/gi-200/application-gst-hst-credit-card-surcharges.html',
  ],
  [
    'Quebec OPC: card fees are prohibited',
    'https://www.opc.gouv.qc.ca/en/commercant/pratique-commerce/prix-rabais/frais-interdit/',
  ],
] as const;
const ready = (s: Surcharge) => s.noticeGivenOn !== null && s.attestNotified && s.attestNotQuebec;

function Form({ initial }: { initial: BillingSettings }) {
  const queryClient = useQueryClient();
  const [s, setS] = useState(initial);
  const [deposit, setDeposit] = useState<number | string>(initial.depositBp / 100);
  const [rate, setRate] = useState<number | string>(initial.surcharge.rateBp / 100);
  const save = useMutation({
    meta: { inlineErrors: true },
    mutationFn: billingApi.saveSettings,
    onSuccess: (next) => {
      queryClient.setQueryData(billingSettingsQuery.queryKey, next);
    },
  });
  // Unticking a requirement turns the surcharge off, so the form never holds an invalid "on".
  const surcharge = (patch: Partial<Surcharge>) => {
    setS((x) => {
      const next = { ...x.surcharge, ...patch };
      return { ...x, surcharge: { ...next, enabled: next.enabled && ready(next) } };
    });
    save.reset();
  };
  const depositBp = Math.round(Number(deposit) * 100);
  const rateBp = Math.round(Number(rate) * 100);
  const rateError =
    rate === '' || rateBp < 1
      ? 'A rate above 0%'
      : rateBp > 240
        ? 'At most 2.40%: the Visa and Mastercard cap in Canada'
        : undefined;
  const depositError = deposit === '' || depositBp > 10_000 ? 'From 0% to 100%' : undefined;
  const server = save.error instanceof ApiError ? save.error.fieldErrors : {};
  const sur = s.surcharge;
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!rateError && !depositError)
          save.mutate({ ...s, depositBp, surcharge: { ...sur, rateBp } });
      }}
    >
      <Stack>
        <NumberInput
          label="Deposit"
          description="Prefilled on a new deposit invoice"
          suffix="%"
          min={0}
          max={100}
          decimalScale={2}
          value={deposit}
          error={depositError ?? server['depositBp']}
          onChange={setDeposit}
        />
        <Textarea
          label="Invoice terms"
          description="Printed under Terms on every new invoice"
          autosize
          minRows={2}
          maxLength={4000}
          value={s.invoiceTerms}
          onChange={(e) => {
            const invoiceTerms = e.currentTarget.value;
            setS((x) => ({ ...x, invoiceTerms }));
          }}
        />
        <SegmentedControl
          aria-label="Invoice presentation"
          value={s.presentation.mode}
          onChange={(m) => {
            setS((x) => ({
              ...x,
              presentation: { ...x.presentation, mode: m === 'summary' ? 'summary' : 'itemised' },
            }));
          }}
          data={[
            { value: 'itemised', label: 'Itemised' },
            { value: 'summary', label: 'Summary' },
          ]}
        />
        <Card withBorder component="section" aria-label="Card surcharge">
          <Stack gap="sm">
            <Title order={3}>Card surcharge</Title>
            <Text size="sm">
              Off unless you turn it on. In Canada a surcharge is allowed on credit cards only, at
              most 2.40%, after 30 days’ written notice to Stripe and Mastercard, and never for
              Quebec customers. Debit and prepaid cards never pay one.
            </Text>
            <NumberInput
              label="Rate"
              suffix="%"
              min={0.01}
              decimalScale={2}
              value={rate}
              error={rateError ?? server['surcharge.rateBp']}
              onChange={(v) => {
                setRate(v);
                save.reset();
              }}
            />
            <TextInput
              label="Date I gave written notice to Stripe and Mastercard"
              type="date"
              value={sur.noticeGivenOn ?? ''}
              onChange={(e) => {
                surcharge({ noticeGivenOn: e.currentTarget.value || null });
              }}
            />
            <Checkbox
              styles={TALL_LABEL}
              label="I notified Stripe and Mastercard at least 30 days before charging a surcharge"
              checked={sur.attestNotified}
              onChange={(e) => {
                surcharge({ attestNotified: e.currentTarget.checked });
              }}
            />
            <Checkbox
              styles={TALL_LABEL}
              label="My business is not in Quebec, and I will not surcharge Quebec customers"
              checked={sur.attestNotQuebec}
              onChange={(e) => {
                surcharge({ attestNotQuebec: e.currentTarget.checked });
              }}
            />
            <Switch
              styles={TALL_LABEL}
              label="Add a surcharge to credit card payments"
              description={ready(sur) ? undefined : 'Needs the notice date and both boxes ticked'}
              disabled={!ready(sur)}
              checked={sur.enabled}
              error={server['surcharge.enabled']}
              onChange={(e) => {
                surcharge({ enabled: e.currentTarget.checked });
              }}
            />
            {sur.noticeGivenOn && (
              <Text size="sm" fw={500}>
                {`Surcharges start on ${longDate(addDays(sur.noticeGivenOn, 30))}.`}
              </Text>
            )}
            <div>
              <Text size="sm" fw={500}>
                Sources
              </Text>
              <List size="sm">
                {SOURCES.map(([label, href]) => (
                  <List.Item key={href}>
                    <Anchor href={href} target="_blank" rel="noreferrer">
                      {label}
                    </Anchor>
                  </List.Item>
                ))}
              </List>
            </div>
            <Text size="sm" c="dimmed">
              This is not legal advice.
            </Text>
          </Stack>
        </Card>
        {save.isSuccess && <Alert color="green">Saved.</Alert>}
        {save.error && <Alert color="red">{errorMessage(save.error)}</Alert>}
        <Button
          {...TOUCH}
          type="submit"
          loading={save.isPending}
          disabled={Boolean(rateError ?? depositError)}
          style={{ alignSelf: 'flex-start' }}
        >
          Save
        </Button>
      </Stack>
    </form>
  );
}

export function BillingSettingsPanel() {
  const { data } = useSuspenseQuery(billingSettingsQuery);
  return <Form initial={data} />;
}
