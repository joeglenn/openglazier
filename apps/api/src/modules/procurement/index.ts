/** The procurement context's public face: app.ts wires the service; reporting reads overdue POs. */
import type { PurchaseOrderSummary } from '@openglazier/contracts';
import type { PrismaClient } from '@prisma/client';
import { listPurchaseOrders } from './application/purchase-orders.js';

export {
  createPurchaseOrderService,
  type PurchaseOrderService,
} from './application/purchase-orders.js';
export { createReworkService, type ReworkService } from './application/reworks.js';
export { createStockService, lowStock, type StockService } from './application/stock.js';
export { procurementRoutes } from './interface/routes.js';

/** Sent, not fully received, expected before `today` (`YYYY-MM-DD`, the company's date). */
export const overduePurchaseOrders = (
  prisma: PrismaClient,
  today: string,
): Promise<PurchaseOrderSummary[]> => listPurchaseOrders(prisma, { overdue: true }, today);
