import { DEFAULT_ORDER_SORT } from './adminOrders';
import type { OrdersApi } from './adminOrdersApi';
import {
  type Customer,
  type CustomerSource,
  customerFullName,
  formatRegistrationDate,
} from './customers';
import { escapeHtml } from './customerViews';
import type { StockApi } from './stockApi';

const PENDING_STATUS = 'PENDING';

const RECENT_ACTIVITY_LIMIT = 5;
const NEW_CUSTOMER_WINDOW_DAYS = 7;
const NEWEST_PAGE_SIZE = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const UNKNOWN_STATUS = 'Status unavailable';
const PRODUCTS_COUNT_PATH = '/api/products';

export interface DashboardCustomerData {
  available: boolean;
  totalCustomers: number;
  recentCustomers: Customer[];
  newCustomers: number;
}

export const UNAVAILABLE_CUSTOMER_DATA: DashboardCustomerData = {
  available: false,
  totalCustomers: 0,
  recentCustomers: [],
  newCustomers: 0,
};

// Never throws: the dashboard must stay usable when the backend is down.
export async function loadDashboardCustomerData(
  source: CustomerSource,
  now: Date = new Date(),
): Promise<DashboardCustomerData> {
  try {
    const result = await source.query({
      search: '',
      email: '',
      sort: 'newest',
      page: 1,
      pageSize: NEWEST_PAGE_SIZE,
    });
    const cutoff = new Date(
      now.getTime() - (NEW_CUSTOMER_WINDOW_DAYS - 1) * DAY_MS,
    )
      .toISOString()
      .slice(0, 10);
    return {
      available: true,
      totalCustomers: result.totalCustomers,
      recentCustomers: result.customers.slice(0, RECENT_ACTIVITY_LIMIT),
      newCustomers: result.customers.filter(
        (customer) => customer.registrationDate >= cutoff,
      ).length,
    };
  } catch (error) {
    console.error('Unable to load dashboard customer data:', error);
    return UNAVAILABLE_CUSTOMER_DATA;
  }
}

// Never throws: the dashboard must stay usable when the backend is down.
// Returns null when the count cannot be read, so the placeholder stays.
export async function loadProductCount(
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  timeoutMs = 3000,
): Promise<number | null> {
  try {
    const response = await fetchImpl(PRODUCTS_COUNT_PATH, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const body: unknown = await response.json();
    const list =
      typeof body === 'object' && body !== null && 'products' in body
        ? body.products
        : body;
    return Array.isArray(list) ? list.length : null;
  } catch (error) {
    console.error('Unable to load the product count:', error);
    return null;
  }
}

export interface StockAlertSummary {
  lowStock: number;
  outOfStock: number;
}

// Never throws. Null keeps the placeholder when the summary is unavailable.
export async function loadStockAlertSummary(
  api: Pick<StockApi, 'getDashboard'>,
): Promise<StockAlertSummary | null> {
  try {
    const { summary } = await api.getDashboard();
    return { lowStock: summary.lowStock, outOfStock: summary.outOfStock };
  } catch (error) {
    console.error('Unable to load the stock alert count:', error);
    return null;
  }
}

/**
 * Products needing attention: low on stock or out of stock, as counted by the
 * inventory dashboard. Null keeps the placeholder when the count is unavailable.
 */
export async function loadStockAlertCount(
  api: Pick<StockApi, 'getDashboard'>,
): Promise<number | null> {
  const summary = await loadStockAlertSummary(api);
  return summary ? summary.lowStock + summary.outOfStock : null;
}

export interface DashboardOrderData {
  available: boolean;
  totalOrders: number;
  pendingOrders: number;
}

export const UNAVAILABLE_ORDER_DATA: DashboardOrderData = {
  available: false,
  totalOrders: 0,
  pendingOrders: 0,
};

// Never throws: the dashboard must stay usable when the backend is down or the
// signed-in role may not read orders. Only the totals are needed, so each query
// asks for a single row.
export async function loadDashboardOrderData(
  api: Pick<OrdersApi, 'listOrders'>,
): Promise<DashboardOrderData> {
  const base = { search: '', sort: DEFAULT_ORDER_SORT, page: 1 } as const;
  try {
    const [all, pending] = await Promise.all([
      api.listOrders({ ...base, status: '' }, 1),
      api.listOrders({ ...base, status: PENDING_STATUS }, 1),
    ]);
    return {
      available: true,
      totalOrders: all.total,
      pendingOrders: pending.total,
    };
  } catch (error) {
    console.error('Unable to load dashboard order data:', error);
    return UNAVAILABLE_ORDER_DATA;
  }
}

export interface DashboardNotification {
  text: string;
  href: string;
}

export function buildNotifications(
  customers: DashboardCustomerData,
  orders: DashboardOrderData = UNAVAILABLE_ORDER_DATA,
): DashboardNotification[] {
  const notifications: DashboardNotification[] = [];
  if (orders.available && orders.pendingOrders > 0) {
    const noun = orders.pendingOrders === 1 ? 'order is' : 'orders are';
    notifications.push({
      text: `${orders.pendingOrders} ${noun} awaiting processing`,
      href: `/admin/orders?status=${PENDING_STATUS}`,
    });
  }
  if (customers.newCustomers > 0) {
    const noun = customers.newCustomers === 1 ? 'customer' : 'customers';
    notifications.push({
      text: `${customers.newCustomers} new ${noun} registered in the last ${NEW_CUSTOMER_WINDOW_DAYS} days`,
      href: '/admin/customers?sort=newest',
    });
  }
  return notifications;
}

const SYSTEM_SERVICES = [
  { label: 'Database Connection', upText: 'Connected', backendDerived: true },
  { label: 'Backend Service', upText: 'Operational', backendDerived: true },
  { label: 'API Status', upText: 'Operational', backendDerived: true },
  { label: 'Email Service', upText: '', backendDerived: false },
] as const;

// A successful customer query proves the backend, API and database are all up.
export function buildSystemStatus(backendAvailable: boolean) {
  return SYSTEM_SERVICES.map((service) => {
    const isUp = backendAvailable && service.backendDerived;
    return {
      label: service.label,
      text: isUp ? service.upText : UNKNOWN_STATUS,
      ok: isUp,
    };
  });
}

function icon(name: string): string {
  return `<svg class="admin-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-${name}"/></svg>`;
}

// Orders waiting on staff are flagged as warnings; anything else is information.
function notificationStyle(href: string): { icon: string; tone: string } {
  return href.startsWith('/admin/orders')
    ? { icon: 'orders', tone: 'warning' }
    : { icon: 'user-plus', tone: 'info' };
}

export function renderNotifications(
  notifications: DashboardNotification[],
): string {
  if (notifications.length === 0) {
    return `<p class="admin-empty admin-empty-state">${icon('bell')}No active notifications</p>`;
  }
  const items = notifications
    .map(({ text, href }) => {
      const style = notificationStyle(href);
      return `<li class="admin-feed-item tone-${style.tone}"><span class="admin-feed-icon">${icon(style.icon)}</span><a href="${escapeHtml(href)}">${escapeHtml(text)}</a></li>`;
    })
    .join('');
  return `<ul class="admin-feed">${items}</ul>`;
}

const RELATIVE_DAYS = new Intl.RelativeTimeFormat('en-GB', { numeric: 'auto' });

// "today", "yesterday", "3 days ago"; older dates fall back to the full date.
export function formatRelativeDay(
  isoDate: string,
  now: Date = new Date(),
): string {
  const day = Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(day)) return formatRegistrationDate(isoDate);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((today - day) / DAY_MS);
  if (days < 0 || days > 6) return formatRegistrationDate(isoDate);
  return RELATIVE_DAYS.format(-days, 'day');
}

export function renderActivity(
  customers: Customer[],
  now: Date = new Date(),
): string {
  if (customers.length === 0) {
    return `<p class="admin-empty admin-empty-state">${icon('clock')}No recent activity available</p>`;
  }
  const items = customers
    .map((customer) => {
      const name = customerFullName(customer);
      const initial = escapeHtml(name.trim().charAt(0).toUpperCase() || '?');
      const absolute = escapeHtml(
        formatRegistrationDate(customer.registrationDate),
      );
      return `<li class="admin-feed-item"><span class="admin-feed-avatar" aria-hidden="true">${initial}</span><span><a href="/admin/customers/${encodeURIComponent(customer.id)}">${escapeHtml(name)}</a> registered <time datetime="${escapeHtml(customer.registrationDate)}" title="${absolute}">${escapeHtml(formatRelativeDay(customer.registrationDate, now))}</time></span></li>`;
    })
    .join('');
  return `<ul class="admin-feed">${items}</ul>`;
}

export function renderWidgetUnavailable(message: string): string {
  return `<p class="admin-empty admin-empty-state">${icon('alert')}${escapeHtml(message)}</p>`;
}

export function renderSystemStatus(
  statuses: ReturnType<typeof buildSystemStatus>,
): string {
  return statuses
    .map(
      (service) =>
        `<li><span>${escapeHtml(service.label)}</span><span class="admin-status-badge${service.ok ? ' is-ok' : ''}">${escapeHtml(service.text)}</span></li>`,
    )
    .join('');
}
