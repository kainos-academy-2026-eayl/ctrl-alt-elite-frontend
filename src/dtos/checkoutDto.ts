/*
 * Shapes of the backend checkout API (GET /api/account, GET
 * /api/delivery-options, GET /api/payment-methods, POST /api/orders, GET
 * /api/orders/:id and its card payment refresh and cancel). All money is
 * whole pence. Responses are checked before they are shown.
 */

export const PAYMENT_METHODS = ['credit', 'card'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** A card order's status until Stripe confirms the payment. */
export const AWAITING_PAYMENT = 'AWAITING_PAYMENT';

// Only Stripe's hosted Checkout page may be the target of a redirect.
export const STRIPE_CHECKOUT_HOST = 'checkout.stripe.com';

export interface AccountDto {
  firstName: string;
  lastName: string;
  email: string;
  creditBalancePence: number;
}

export interface DeliveryOptionDto {
  id: string;
  kind: 'delivery' | 'collection';
  name: string;
  description: string;
  pricePence: number;
}

export interface PlaceOrderRequestDto {
  items: { productId: string; quantity: number }[];
  customer: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
  };
  address: {
    line1: string;
    line2: string;
    town: string;
    postcode: string;
  };
  deliveryOption: string;
  /** Left out for credit, which older backends assume. */
  paymentMethod?: 'card';
}

export interface OrderItemDto {
  productId: string;
  name: string;
  unitPricePence: number;
  quantity: number;
  lineTotalPence: number;
}

export interface OrderDto {
  id: string;
  status: string;
  createdAt: string;
  items: OrderItemDto[];
  itemsTotalPence: number;
  deliveryPricePence: number;
  totalPence: number;
  /** Missing from backends that only take credit. */
  paymentMethod?: PaymentMethod;
  delivery: { id: string; name: string; description: string } | null;
  customer: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
  };
  address: {
    line1: string;
    line2: string | null;
    town: string;
    postcode: string;
  };
}

export interface OrderResultDto {
  order: OrderDto;
  creditBalancePence: number;
  /** For a new card order: the Stripe Checkout page to pay on. */
  checkoutUrl?: string;
}

type Fields = Record<string, unknown>;

function isObject(value: unknown): value is Fields {
  return value !== null && typeof value === 'object';
}

function isPence(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function hasStrings(value: unknown, keys: readonly string[]): value is Fields {
  return isObject(value) && keys.every((key) => typeof value[key] === 'string');
}

export function isAccountResponse(
  value: unknown,
): value is { account: AccountDto } {
  return (
    isObject(value) &&
    hasStrings(value.account, ['firstName', 'lastName', 'email']) &&
    isPence(value.account.creditBalancePence)
  );
}

function isDeliveryOptionDto(value: unknown): value is DeliveryOptionDto {
  return (
    hasStrings(value, ['id', 'name', 'description']) &&
    (value.kind === 'delivery' || value.kind === 'collection') &&
    isPence(value.pricePence)
  );
}

export function isDeliveryOptionsResponse(
  value: unknown,
): value is { deliveryOptions: DeliveryOptionDto[] } {
  return (
    isObject(value) &&
    Array.isArray(value.deliveryOptions) &&
    value.deliveryOptions.every(isDeliveryOptionDto)
  );
}

function isOrderItemDto(value: unknown): value is OrderItemDto {
  return (
    hasStrings(value, ['productId', 'name']) &&
    isPence(value.unitPricePence) &&
    Number.isSafeInteger(value.quantity) &&
    (value.quantity as number) >= 1 &&
    value.lineTotalPence ===
      (value.unitPricePence as number) * (value.quantity as number)
  );
}

function isOrderDto(value: unknown): value is OrderDto {
  if (
    !hasStrings(value, ['id', 'status', 'createdAt']) ||
    !Array.isArray(value.items) ||
    !value.items.every(isOrderItemDto) ||
    !isPence(value.itemsTotalPence) ||
    !isPence(value.deliveryPricePence) ||
    !isPence(value.totalPence) ||
    !hasStrings(value.customer, ['firstName', 'lastName', 'email', 'phone']) ||
    !hasStrings(value.address, ['line1', 'town', 'postcode']) ||
    !(value.address.line2 === null || typeof value.address.line2 === 'string')
  ) {
    return false;
  }
  if (
    value.delivery !== null &&
    !hasStrings(value.delivery, ['id', 'name', 'description'])
  ) {
    return false;
  }
  if (
    value.paymentMethod !== undefined &&
    !isPaymentMethod(value.paymentMethod)
  ) {
    return false;
  }
  const items = value.items as OrderItemDto[];
  const itemsTotal = items.reduce((sum, item) => sum + item.lineTotalPence, 0);
  return (
    value.itemsTotalPence === itemsTotal &&
    value.totalPence === itemsTotal + (value.deliveryPricePence as number)
  );
}

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return (PAYMENT_METHODS as readonly unknown[]).includes(value);
}

export function isPaymentMethodsResponse(
  value: unknown,
): value is { paymentMethods: PaymentMethod[] } {
  return (
    isObject(value) &&
    Array.isArray(value.paymentMethods) &&
    value.paymentMethods.every(isPaymentMethod)
  );
}

export function isStripeCheckoutUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.host === STRIPE_CHECKOUT_HOST;
  } catch {
    return false;
  }
}

export function isOrderResultDto(value: unknown): value is OrderResultDto {
  return (
    isObject(value) &&
    isOrderDto(value.order) &&
    isPence(value.creditBalancePence) &&
    (value.checkoutUrl === undefined || isStripeCheckoutUrl(value.checkoutUrl))
  );
}
