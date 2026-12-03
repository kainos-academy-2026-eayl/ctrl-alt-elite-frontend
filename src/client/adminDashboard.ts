import {
  buildNotifications,
  buildSystemStatus,
  type DashboardCustomerData,
  type DashboardOrderData,
  loadDashboardCustomerData,
  loadDashboardOrderData,
  loadProductCount,
  loadStockAlertSummary,
  renderActivity,
  renderNotifications,
  renderSystemStatus,
  renderWidgetUnavailable,
  UNAVAILABLE_CUSTOMER_DATA,
  UNAVAILABLE_ORDER_DATA,
} from '../util/adminDashboard';
import { createOrdersApi } from '../util/adminOrdersApi';
import { createStockApi } from '../util/stockApi';
import { createApiCustomerSource } from './customerApi';

const DASHBOARD_TIMEOUT_MS = 3000;
const UNAVAILABLE_VALUE = '\u2014';

let customerData: DashboardCustomerData = UNAVAILABLE_CUSTOMER_DATA;
let orderData: DashboardOrderData = UNAVAILABLE_ORDER_DATA;
let ordersSettled = false;

function formatCount(value: number): string {
  return value.toLocaleString('en-GB');
}

// Fills in one summary card. A null value means the figure could not be
// loaded, which replaces the loading placeholder with a dash.
function setCard(
  label: string,
  value: number | null,
  hint?: string,
  needsAttention = false,
): void {
  const valueElement = document.querySelector(`[data-summary-card="${label}"]`);
  if (valueElement) {
    valueElement.textContent =
      value === null ? UNAVAILABLE_VALUE : formatCount(value);
  }
  const hintElement = document.querySelector(`[data-summary-hint="${label}"]`);
  if (hintElement) {
    if (value === null) hintElement.textContent = 'Unavailable right now';
    else if (hint) hintElement.textContent = hint;
  }
  document
    .querySelector(`[data-stat="${label}"]`)
    ?.classList.toggle('is-attention', needsAttention);
}

// Customer and order data load independently, so notifications are rebuilt
// from whatever has arrived so far.
function updateNotifications(): void {
  const notifications = document.querySelector(
    '[data-dashboard-notifications]',
  );
  if (notifications && ordersSettled) {
    notifications.innerHTML = renderNotifications(
      buildNotifications(customerData, orderData),
    );
  }
}

async function updateOrders(): Promise<void> {
  orderData = await loadDashboardOrderData(
    createOrdersApi({ timeoutMs: DASHBOARD_TIMEOUT_MS }),
  );
  ordersSettled = true;
  if (orderData.available) {
    const pending = orderData.pendingOrders;
    setCard(
      'Orders',
      orderData.totalOrders,
      pending > 0
        ? `${formatCount(pending)} awaiting processing`
        : 'All processed',
      pending > 0,
    );
  } else {
    setCard('Orders', null);
  }
  updateNotifications();
}

async function updateProductCount(): Promise<void> {
  setCard('Products', await loadProductCount(undefined, DASHBOARD_TIMEOUT_MS));
}

async function updateStockAlerts(): Promise<void> {
  const summary = await loadStockAlertSummary(
    createStockApi({ timeoutMs: DASHBOARD_TIMEOUT_MS }),
  );
  if (!summary) {
    setCard('Stock Alerts', null);
    return;
  }
  const total = summary.lowStock + summary.outOfStock;
  setCard(
    'Stock Alerts',
    total,
    total > 0
      ? `${formatCount(summary.lowStock)} low \u00B7 ${formatCount(summary.outOfStock)} out of stock`
      : 'Everything is in stock',
    total > 0,
  );
}

async function updateDashboard(): Promise<void> {
  const data = await loadDashboardCustomerData(
    createApiCustomerSource({ timeoutMs: DASHBOARD_TIMEOUT_MS }),
  );
  const activity = document.querySelector('[data-dashboard-activity]');
  if (!data.available) {
    setCard('Customers', null);
    if (activity) {
      activity.innerHTML = renderWidgetUnavailable(
        'Recent activity is unavailable right now',
      );
    }
    return;
  }

  setCard(
    'Customers',
    data.totalCustomers,
    data.newCustomers > 0
      ? `+${formatCount(data.newCustomers)} in the last 7 days`
      : 'No new sign-ups this week',
  );

  customerData = data;
  updateNotifications();

  if (activity) activity.innerHTML = renderActivity(data.recentCustomers);

  const status = document.querySelector('[data-dashboard-status]');
  if (status) status.innerHTML = renderSystemStatus(buildSystemStatus(true));
}

void updateDashboard();
void updateProductCount();
void updateStockAlerts();
void updateOrders();
