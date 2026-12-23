/** The procurement context's public face: app.ts wires the service; reporting reads overdue POs. */
export {
  createPurchaseOrderService,
  type PurchaseOrderService,
} from './application/purchase-orders.js';
export { procurementRoutes } from './interface/routes.js';
