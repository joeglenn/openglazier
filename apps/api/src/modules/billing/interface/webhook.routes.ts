import type { FastifyInstance } from 'fastify';
import type { PaymentService } from '../application/payments.js';

/**
 * docs/contracts/billing.md v1: Stripe's webhook. Its own plugin scope reads JSON bodies as raw
 * bytes, because the signature covers the exact bytes Stripe sent (re-serialised JSON would fail).
 */
export async function webhookRoutes(
  app: FastifyInstance,
  { payments }: { payments: PaymentService },
): Promise<void> {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body);
  });
  app.post(
    '/api/webhooks/stripe',
    { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const sig = req.headers['stripe-signature'];
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      await payments.webhook(body, typeof sig === 'string' ? sig : '');
      return reply.code(200).send({ received: true });
    },
  );
  return Promise.resolve();
}
