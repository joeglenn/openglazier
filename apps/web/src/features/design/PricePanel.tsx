import type { PriceSummary } from '@openglazier/contracts';
import { Money } from '@openglazier/core/units';
import { Alert, Card, List, Stack, Text, Title } from '@mantine/core';

const money = (m: PriceSummary['sell']) => Money.fromJSON(m).format();
const percent = (bp: string) => `${(Number(bp) / 100).toFixed(1)}%`;
const SEVERITY_COLOR = { error: 'red', warning: 'yellow', info: 'blue' } as const;

/** The server's price of the last save: sell up front, cost and margin folded away. */
export function PricePanel({ price, stale }: { price: PriceSummary | null; stale: boolean }) {
  if (price === null) {
    return (
      <Card withBorder padding="sm" component="section" aria-labelledby="price-heading">
        <Title order={4} id="price-heading">
          Price
        </Title>
        <Text size="sm" c="dimmed">
          Save the design to price it.
        </Text>
      </Card>
    );
  }
  // One warning per priced line: two doors miss the same notch price twice.
  const missing = [
    ...new Set(price.warnings.flatMap((w) => (w.code === 'MISSING_PRICE' ? [w.key] : []))),
  ];
  const low = price.warnings.find((w) => w.code === 'MARGIN_BELOW_MIN');
  return (
    <Card withBorder padding="sm" component="section" aria-labelledby="price-heading">
      <Stack gap="xs">
        <Title order={4} id="price-heading">
          Price
        </Title>
        <Text fz={28} fw={700} lh={1.1} data-testid="sell-price">
          {money(price.sell)}
        </Text>
        {stale && (
          <Text size="xs" c="dimmed">
            As of the last save; save to update it.
          </Text>
        )}
        <details>
          <summary>Cost and margin</summary>
          <Text size="sm">{`Cost ${money(price.cost)} · margin ${percent(price.marginBp)}`}</Text>
        </details>
        {low && (
          <Alert color="yellow" title="MARGIN_BELOW_MIN" p="xs">
            {`Margin ${percent(low.marginBp)} is below the ${percent(low.minBp)} minimum.`}
          </Alert>
        )}
        {missing.length > 0 && (
          <Alert color="yellow" title="MISSING_PRICE" p="xs">
            No price in the price books for:
            <List size="sm">
              {missing.map((k) => (
                <List.Item key={k}>{k}</List.Item>
              ))}
            </List>
          </Alert>
        )}
        {price.diagnostics.map((d) => (
          <Alert key={d.code} color={SEVERITY_COLOR[d.severity]} title={d.code} p="xs">
            {d.message}
          </Alert>
        ))}
      </Stack>
    </Card>
  );
}
