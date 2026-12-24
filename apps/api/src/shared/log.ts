import type { FastifyRequest } from 'fastify';
import { pino, type DestinationStream, type Logger } from 'pino';

const PORTAL_TOKEN = /^(\/api\/(?:portal|appointments|calendar|customer-invoices)\/)[^/?]+/;

/** A portal, appointment, calendar or invoice link's token is a credential: it never reaches a log line (spec §5 item 9). */
export const maskUrl = (url: string): string => url.replace(PORTAL_TOKEN, '$1[token]');

export function createLogger(level: string, destination?: DestinationStream): Logger {
  return pino(
    {
      level,
      redact: {
        paths: [
          'req.headers.cookie',
          'req.headers["x-csrf-token"]',
          'res.headers["set-cookie"]',
          '*.password',
          '*.currentPassword',
          '*.newPassword',
          '*.setupToken',
          '*.totp',
          '*.secret',
          '*.confirmationTokenId',
          '*.clientSecret',
          '*.client_secret',
          '*.customerSessionClientSecret',
        ],
        censor: '[redacted]',
      },
      serializers: {
        // Fastify's own fields, with the URL masked.
        req: (req: FastifyRequest) => ({
          method: req.method,
          url: maskUrl(req.url),
          host: req.host,
          remoteAddress: req.ip,
        }),
      },
    },
    destination,
  );
}
