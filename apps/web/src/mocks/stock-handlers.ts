import { StockUseSchema } from '@openglazier/contracts';
import { http, type HttpHandler } from 'msw';
import { loadCatalog, saveCatalog } from './catalog-db.js';
import { created, notFound, parseBody, withWork } from './crm-handlers.js';
import { replayable } from './field-handlers.js';
import { diary } from './procurement-handlers.js';

/**
 * docs/contracts/procurement.md v1.4 "Use from stock". Its own file: procurement-handlers
 * importing field-handlers' `replayable` would be an import cycle.
 */
export const stockHandlers: HttpHandler[] = [
  http.post(
    '/api/jobs/:id/stock-uses',
    withWork(async (c) => {
      // The api validates the body before the Idempotency-Key; a clone keeps the body for its hash.
      const b = await parseBody(c.request.clone(), StockUseSchema);
      if (!b.ok) return b.res;
      return replayable(c, 'owner:stock-use', () => {
        const { db, id } = c;
        if (!db.jobs.some((j) => j.id === id)) return notFound('Job');
        const catalog = loadCatalog();
        const item = catalog.hardware.find((h) => h.id === b.data.hardwareItemId);
        if (!item) return notFound('Hardware item');
        item.onHand -= b.data.qty;
        item.version += 1;
        saveCatalog(catalog);
        const what = b.data.qty > 0 ? 'Used from stock' : 'Returned to stock';
        diary(
          db,
          id,
          `${what}: ${String(Math.abs(b.data.qty))} × ${item.sku} ${item.name} (${String(item.onHand)} left)`,
        );
        return created(item);
      });
    }),
  ),
];
