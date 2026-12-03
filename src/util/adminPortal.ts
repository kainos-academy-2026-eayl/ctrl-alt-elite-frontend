import {
  hasPermission,
  type StaffPermission,
  type StaffRole,
} from './staffRoles';

export interface AdminNavItem {
  // Identifies the menu entry so the current page can be highlighted.
  key: string;
  // The permission a role needs to see the entry.
  slug: StaffPermission;
  label: string;
  href: string;
  // Sidebar section heading the entry is listed under.
  group: string;
}

export const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = [
  {
    key: 'dashboard',
    slug: 'dashboard',
    label: 'Dashboard',
    href: '/admin',
    group: 'Overview',
  },
  {
    key: 'orders',
    slug: 'orders',
    label: 'Orders',
    href: '/admin/orders',
    group: 'Sales',
  },
  {
    key: 'customers',
    slug: 'customers',
    label: 'Customers',
    href: '/admin/customers',
    group: 'Sales',
  },
  {
    key: 'support',
    slug: 'support',
    label: 'Support Tickets',
    href: '/admin/support',
    group: 'Sales',
  },
  {
    key: 'inventory',
    slug: 'inventory',
    label: 'Products',
    href: '/admin/inventory',
    group: 'Catalogue',
  },
  {
    key: 'stock-dashboard',
    slug: 'stock-dashboard',
    label: 'Inventory Dashboard',
    href: '/admin/stock/dashboard',
    group: 'Catalogue',
  },
  {
    key: 'stock',
    slug: 'stock',
    label: 'Inventory',
    href: '/admin/stock',
    group: 'Catalogue',
  },
  {
    key: 'reports',
    slug: 'reports',
    label: 'Reports',
    href: '/admin/reports',
    group: 'Insights',
  },
  {
    key: 'settings',
    slug: 'settings',
    label: 'Settings',
    href: '/admin/settings',
    group: 'System',
  },
];

// These entries have their own pages, so they are not placeholder modules.
const NON_MODULE_KEYS: ReadonlySet<string> = new Set([
  'dashboard',
  'orders',
  'reports',
  'stock-dashboard',
  'stock',
]);

// The Dashboard entry points at the dashboard of the signed-in role.
export function navItemsForRole(role: StaffRole): AdminNavItem[] {
  return ADMIN_NAV_ITEMS.filter((item) => hasPermission(role, item.slug)).map(
    (item) =>
      item.key === 'dashboard' ? { ...item, href: role.dashboardPath } : item,
  );
}

export function findAdminModule(slug: string): AdminNavItem | undefined {
  return ADMIN_NAV_ITEMS.find(
    (item) => item.key === slug && !NON_MODULE_KEYS.has(item.key),
  );
}
