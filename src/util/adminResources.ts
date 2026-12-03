export const ADMIN_SUMMARY_CARDS = [
  {
    label: 'Products',
    value: 0,
    href: '/admin/inventory',
    icon: 'inventory',
    hint: 'In the catalogue',
  },
  {
    label: 'Orders',
    value: 0,
    href: '/admin/orders',
    icon: 'orders',
    hint: 'All time',
  },
  {
    label: 'Customers',
    value: 0,
    href: '/admin/customers?sort=newest',
    icon: 'customers',
    hint: 'Registered accounts',
  },
  {
    label: 'Stock Alerts',
    value: 0,
    href: '/admin/stock?low=1',
    icon: 'alert',
    hint: 'Low or out of stock',
  },
] as const;

export const ADMIN_QUICK_ACTIONS = [
  {
    label: 'Add Product',
    href: '/admin/inventory/new',
    icon: 'plus',
    primary: true,
  },
  {
    label: 'View Orders',
    href: '/admin/orders',
    icon: 'orders',
    primary: false,
  },
  {
    label: 'Manage Customers',
    href: '/admin/customers',
    icon: 'customers',
    primary: false,
  },
  {
    label: 'Inventory Management',
    href: '/admin/stock',
    icon: 'stock',
    primary: false,
  },
] as const;

export const CUSTOMER_SERVICE_SHORTCUTS = [
  {
    label: 'Customers',
    href: '/admin/customers',
    description: 'Look up customer accounts and their details.',
  },
  {
    label: 'Orders',
    href: '/admin/orders',
    description: 'Review customer orders.',
  },
  {
    label: 'Support Tickets',
    href: '/admin/support',
    description: 'Respond to and manage support requests.',
  },
  {
    label: 'Settings',
    href: '/admin/settings',
    description: 'Manage your profile and display preferences.',
  },
] as const;

export const ADMIN_SYSTEM_STATUS = [
  { label: 'Database Connection' },
  { label: 'Backend Service' },
  { label: 'API Status' },
  { label: 'Email Service' },
] as const;
