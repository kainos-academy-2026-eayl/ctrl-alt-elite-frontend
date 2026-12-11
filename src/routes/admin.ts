import { Router } from 'express';
import type { AdminController } from '../controllers/admin-controller';
import {
  createAdminGuard,
  requireDashboardRole,
  requirePermission,
} from '../middleware/admin-guard';
import type { LoginSession } from '../util/loginSession';

export function createAdminRouter(
  backendOrigin: string,
  controller: AdminController,
  loginSession: LoginSession,
): Router {
  const router = Router();

  router.use(createAdminGuard(backendOrigin, loginSession));

  router.get('/', requireDashboardRole('ADMIN'), controller.showDashboard);
  router.get(
    '/customer-service',
    requireDashboardRole('CUSTOMER_SERVICE'),
    controller.showCustomerServiceDashboard,
  );
  router.get('/orders', requirePermission('orders'), controller.showOrders);
  router.get(
    '/orders/:id',
    requirePermission('orders'),
    controller.showOrderDetail,
  );
  router.get('/reports', requirePermission('reports'), controller.showReports);
  router.get(
    '/customers',
    requirePermission('customers'),
    controller.showCustomers,
  );
  router.get(
    '/customers/:id',
    requirePermission('customers'),
    controller.showCustomerDetail,
  );
  router.get('/support', requirePermission('support'), controller.showSupport);
  router.get(
    '/support/:id',
    requirePermission('support'),
    controller.showSupportDetail,
  );
  router.get(
    '/settings',
    requirePermission('settings'),
    controller.showSettings,
  );
  router.get(
    '/inventory',
    requirePermission('inventory'),
    controller.showInventory,
  );
  router.get(
    '/inventory/new',
    requirePermission('inventory'),
    controller.showNewProduct,
  );
  router.get(
    '/inventory/:id',
    requirePermission('inventory'),
    controller.showEditProduct,
  );
  router.get(
    '/stock/dashboard',
    requireDashboardRole('INVENTORY_MANAGEMENT'),
    controller.showStockDashboard,
  );
  router.get('/stock', requirePermission('stock'), controller.showStock);
  router.get('/:section', controller.showModule);

  return router;
}
