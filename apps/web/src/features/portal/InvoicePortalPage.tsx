import type { PortalInvoice } from '@openglazier/contracts';
import {
  Alert,
  Button,
  Container,
  Group,
  Image,
  Loader,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { Suspense, lazy, useEffect, useState } from 'react';
import { invoicePortalApi, invoicePortalQuery } from '../billing/api.js';
import { InvoiceDocument, KIND_LABEL, longDate } from '../billing/InvoiceDocument.js';
import { formatMoney } from '../catalog/format.js';
import { TOUCH } from '../field/ui.js';
import { CompanyHeader, LinkError, useNoIndex } from './PortalPage.js';

// Stripe's code is fetched only when the customer chooses to pay by card.
const PayCard = lazy(() => import('./PayCard.js').then((m) => ({ default: m.PayCard })));
const POLL_MS = 2000;
const POLL_FOR_MS = 30_000;
const TAG = { before: 'Before', after: 'After', other: 'Photo' } as const;

/** Phone, email or both: how to reach the company to pay another way. */
function contact(co: PortalInvoice['company']) {
  const ways = [co.phone, co.email].filter(Boolean).join(' or ');
  return `${co.name ?? 'the company'}${ways ? ` at ${ways}` : ''}`;
}

function PayOnline({ p, token, onPaid }: { p: PortalInvoice; token: string; onPaid: () => void }) {
  const [paying, setPaying] = useState(false);
  if (!p.pay)
    return (
      <Paper withBorder p="md">
        <Title order={2} size="h3">
          How to pay
        </Title>
        <Text mt="xs">Online card payment isn’t available for this invoice.</Text>
        <Text>{`To pay by cheque, e-Transfer or another way, contact ${contact(p.company)}.`}</Text>
      </Paper>
    );
  return (
    <Stack gap="sm">
      {p.pay.surcharge && (
        <Alert color="blue" title="Credit card surcharge">
          {p.pay.surcharge.notice}
        </Alert>
      )}
      {paying ? (
        <Suspense fallback={<Loader aria-label="Loading card form" />}>
          <PayCard token={token} pay={p.pay} balance={p.balance} onPaid={onPaid} />
        </Suspense>
      ) : (
        <Button
          {...TOUCH}
          onClick={() => {
            setPaying(true);
          }}
        >
          Pay by card
        </Button>
      )}
      <Text size="sm" c="dimmed">
        {`Or pay another way: contact ${contact(p.company)}.`}
      </Text>
    </Stack>
  );
}

/** The customer's view of an issued invoice or credit note through its link: phone first, no app chrome. */
export function InvoicePortalPage() {
  useNoIndex();
  const { token = '' } = useParams({ strict: false });
  // After a payment the page polls until the webhook (or the pay route) has recorded it.
  /** Payments seen when Pay was pressed; null until then. */
  const [waiting, setWaiting] = useState<number | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  useEffect(() => {
    if (waiting === null) return;
    const t = setTimeout(() => {
      setTimedOut(true);
    }, POLL_FOR_MS);
    return () => {
      clearTimeout(t);
    };
  }, [waiting]);
  const { data: p, error } = useQuery({
    ...invoicePortalQuery(token),
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (q) =>
      waiting !== null && !timedOut && (q.state.data?.payments.length ?? 0) <= waiting
        ? POLL_MS
        : false,
  });
  if (error) return <LinkError error={error} />;
  if (!p) return null;
  const inv = p.invoice;
  const credit = inv.kind === 'credit';
  const received = waiting !== null && p.payments.length > waiting;
  const owing = BigInt(p.balance.cents);
  return (
    <Container size="md" py="md" px="sm">
      <Stack gap="md">
        <CompanyHeader company={p.company} pdfUrl={invoicePortalApi.pdfUrl(token)} />
        <div>
          <Title order={2}>{`${KIND_LABEL[inv.kind]} ${inv.number}`}</Title>
          <Text fw={500}>{inv.customer.name}</Text>
          <Text>{inv.jobTitle}</Text>
          {inv.site && (
            <Text size="sm" c="dimmed">
              {inv.site.address}
            </Text>
          )}
          <Text size="sm" c="dimmed">
            {`Issued ${longDate(inv.issuedOn)}${inv.dueOn ? ` · due ${longDate(inv.dueOn)}` : ''}`}
          </Text>
          {credit && inv.creditedNumber && (
            <Text size="sm">{`Credits invoice ${inv.creditedNumber}`}</Text>
          )}
        </div>
        {received && (
          <Alert color="green" title="Thank you">
            Your payment was received. A receipt is on its way by email.
          </Alert>
        )}
        {waiting !== null && !received && (
          <Alert color="blue">
            {timedOut
              ? 'Your payment is still being confirmed. It will show here soon; reload the page to check.'
              : 'Confirming your payment…'}
          </Alert>
        )}
        {!credit && (
          <Paper withBorder p="md">
            <Group justify="space-between" fw={700}>
              <Text inherit>{owing < 0n ? 'Credit owing' : 'Balance'}</Text>
              <Text inherit>
                {formatMoney(owing < 0n ? { cents: (-owing).toString() } : p.balance)}
              </Text>
            </Group>
            {p.status === 'PAID' && <Text c="green">Paid in full. Thank you.</Text>}
          </Paper>
        )}
        <Paper withBorder p="md">
          <InvoiceDocument doc={inv} units={inv.units} />
        </Paper>
        {!credit && owing > 0n && !received && (
          <PayOnline
            p={p}
            token={token}
            onPaid={() => {
              setWaiting(p.payments.length);
            }}
          />
        )}
        {p.payments.length > 0 && (
          <Paper withBorder p="md">
            <Title order={2} size="h3" mb="xs">
              Payments
            </Title>
            <Stack gap="xs">
              {p.payments.map((x) => (
                <Group key={x.id} justify="space-between" wrap="nowrap">
                  <Text>
                    {`${longDate(x.receivedOn)} · ${x.cardLast4 ? `card •••• ${x.cardLast4}` : x.method}`}
                  </Text>
                  <Group gap="xs" wrap="nowrap">
                    <Text>{formatMoney(x.amount)}</Text>
                    <Button
                      component="a"
                      variant="default"
                      size="md"
                      href={invoicePortalApi.receiptUrl(token, x.id)}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Receipt for the ${longDate(x.receivedOn)} payment`}
                    >
                      Receipt
                    </Button>
                  </Group>
                </Group>
              ))}
            </Stack>
          </Paper>
        )}
        {p.photos.length > 0 && (
          <section aria-label="Before and after">
            <Title order={2} size="h3" mb="xs">
              Before and after
            </Title>
            <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="xs">
              {p.photos.map((ph, n) => (
                <figure key={n} style={{ margin: 0 }}>
                  <Image
                    src={ph.url}
                    alt={`${TAG[ph.tag]} photo ${String(n + 1)}`}
                    loading="lazy"
                    radius="sm"
                  />
                  <Text component="figcaption" size="sm" c="dimmed">
                    {TAG[ph.tag]}
                  </Text>
                </figure>
              ))}
            </SimpleGrid>
          </section>
        )}
      </Stack>
    </Container>
  );
}
