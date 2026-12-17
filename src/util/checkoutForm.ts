/*
 * Reads and checks the checkout form. The form posts every field on every
 * step (earlier steps as hidden inputs), so nothing is stored between steps.
 * The backend checks everything again when the order is placed.
 */

import { type MessageKey, t } from '../i18n/runtime';

export const CHECKOUT_FIELDS = [
  'firstName',
  'lastName',
  'email',
  'phone',
  'postcode',
  'addressLine1',
  'addressLine2',
  'town',
  'deliveryOption',
  'discountCode',
  'paymentMethod',
] as const;

export type CheckoutField = (typeof CHECKOUT_FIELDS)[number];
export type CheckoutValues = Record<CheckoutField, string>;

export const CHECKOUT_ACTIONS = [
  'use-profile-details',
  'use-manual-details',
  'find-address',
  'use-address',
  'continue-to-delivery',
  'edit-details',
  'continue-to-payment',
  'edit-delivery',
  'apply-discount',
  'remove-discount',
  'place-order',
] as const;

export type CheckoutAction = (typeof CHECKOUT_ACTIONS)[number];
export type CheckoutDetailsSource = 'manual' | 'profile';

export interface CheckoutFieldError {
  field: CheckoutField | 'selectedAddress';
  message: string;
}

export interface CheckoutForm {
  values: CheckoutValues;
  action: CheckoutAction;
  detailsSource: CheckoutDetailsSource;
  /** Index of the suggested address the customer picked, if any. */
  selectedAddress: number | null;
  /** The order total (pence) shown on the payment step when Checkout was pressed. */
  confirmedTotalPence: number | null;
}

const UK_POSTCODE = /^([A-Z]{1,2})(\d[A-Z\d]?)\s*(\d[A-Z]{2})$/;

/** "bt71nn" becomes "BT7 1NN"; returns null if it is not a UK postcode. */
export function normalisePostcode(postcode: string): string | null {
  const match = UK_POSTCODE.exec(postcode.trim().toUpperCase());
  return match ? `${match[1]}${match[2]} ${match[3]}` : null;
}

const MAX_LENGTHS: Record<CheckoutField, number> = {
  firstName: 100,
  lastName: 100,
  email: 254,
  phone: 20,
  postcode: 8,
  addressLine1: 100,
  addressLine2: 100,
  town: 60,
  deliveryOption: 20,
  discountCode: 37,
  paymentMethod: 10,
};

// The same pattern the backend's validator (zod) uses, so both agree.
const EMAIL =
  /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;
const PHONE_CHARACTERS = /^[\d\s+().-]+$/;
// UK numbers in national form: 01 has 9 or 10 digits after the 0, 08 has 9
// or 10, and 02, 03, 07 and 09 have 10.
const UK_PHONE = /^0(?:1\d{8,9}|[2379]\d{9}|8\d{8,9})$/;

/**
 * "+44 (0)7700 900-123" becomes "07700900123". Returns null if the number is
 * too long, has other characters or is not a valid UK number.
 */
export function normaliseUkPhone(phone: string): string | null {
  if (phone.length > MAX_LENGTHS.phone || !PHONE_CHARACTERS.test(phone)) {
    return null;
  }
  const national = phone
    .replace(/^\s*\+44\s*\(0\)/, '+44')
    .replace(/[\s().-]/g, '')
    .replace(/^(?:\+44|0044)/, '0');
  return UK_PHONE.test(national) ? national : null;
}

export function isValidEmail(email: string): boolean {
  const [local = ''] = email.split('@');
  return (
    email.length <= MAX_LENGTHS.email && local.length <= 64 && EMAIL.test(email)
  );
}

export function emptyCheckoutValues(): CheckoutValues {
  return Object.fromEntries(
    CHECKOUT_FIELDS.map((field) => [field, '']),
  ) as CheckoutValues;
}

function readText(body: Record<string, unknown>, field: string): string {
  const value = body[field];
  // Over-long input is cut short here and reported by the checks below.
  return typeof value === 'string' ? value.trim().slice(0, 300) : '';
}

export function readCheckoutForm(body: unknown): CheckoutForm {
  const fields =
    typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>)
      : {};
  const values = emptyCheckoutValues();
  for (const field of CHECKOUT_FIELDS) {
    values[field] = readText(fields, field);
  }
  const action = readText(fields, 'action');
  values.discountCode =
    action === 'remove-discount' ? '' : values.discountCode.toUpperCase();
  const selected = readText(fields, 'selectedAddress');
  const confirmedTotal = readText(fields, 'confirmedTotalPence');
  return {
    values,
    detailsSource:
      readText(fields, 'detailsSource') === 'profile' ? 'profile' : 'manual',
    action: (CHECKOUT_ACTIONS as readonly string[]).includes(action)
      ? (action as CheckoutAction)
      : 'edit-details',
    selectedAddress: /^\d{1,2}$/.test(selected) ? Number(selected) : null,
    confirmedTotalPence: /^\d{1,9}$/.test(confirmedTotal)
      ? Number(confirmedTotal)
      : null,
  };
}

function checkLength(
  values: CheckoutValues,
  field: CheckoutField,
  labelKey: MessageKey,
): CheckoutFieldError | null {
  const max = MAX_LENGTHS[field];
  return values[field].length > max
    ? {
        field,
        message: t('checkout.error.tooLong', { label: t(labelKey), max }),
      }
    : null;
}

export function validatePostcode(
  values: CheckoutValues,
): CheckoutFieldError | null {
  if (!values.postcode) {
    return { field: 'postcode', message: t('checkout.error.postcodeMissing') };
  }
  if (!normalisePostcode(values.postcode)) {
    return {
      field: 'postcode',
      message: t('checkout.error.postcodeInvalid'),
    };
  }
  return null;
}

/** Checks step 1, your details and address, in the order they are shown. */
export function validateDetails(values: CheckoutValues): CheckoutFieldError[] {
  const errors: (CheckoutFieldError | null)[] = [
    values.firstName
      ? checkLength(values, 'firstName', 'checkout.firstName')
      : { field: 'firstName', message: t('checkout.error.firstName') },
    values.lastName
      ? checkLength(values, 'lastName', 'checkout.lastName')
      : { field: 'lastName', message: t('checkout.error.lastName') },
    !values.email
      ? { field: 'email', message: t('checkout.error.emailMissing') }
      : !isValidEmail(values.email)
        ? {
            field: 'email',
            message: t('checkout.error.emailInvalid'),
          }
        : null,
    !values.phone
      ? { field: 'phone', message: t('checkout.error.phoneMissing') }
      : !normaliseUkPhone(values.phone)
        ? {
            field: 'phone',
            message: t('checkout.error.phoneInvalid'),
          }
        : null,
    validatePostcode(values),
    values.addressLine1
      ? checkLength(values, 'addressLine1', 'checkout.addressLine1')
      : {
          field: 'addressLine1',
          message: t('checkout.error.addressLine1'),
        },
    checkLength(values, 'addressLine2', 'checkout.addressLine2'),
    values.town
      ? checkLength(values, 'town', 'checkout.town')
      : { field: 'town', message: t('checkout.error.town') },
  ];
  return errors.filter((error) => error !== null);
}

/** Checks step 2: one of the backend's delivery options is chosen. */
export function validateDelivery(
  values: CheckoutValues,
  optionIds: readonly string[],
): CheckoutFieldError[] {
  return optionIds.includes(values.deliveryOption)
    ? []
    : [
        {
          field: 'deliveryOption',
          message: t('checkout.error.delivery'),
        },
      ];
}

/**
 * Checks step 3: the payment method is one the backend offers. Pages with
 * only credit have no choice to post, so a missing one means credit.
 */
export function validatePaymentMethod(
  values: CheckoutValues,
  methods: readonly string[],
): CheckoutFieldError[] {
  return methods.includes(values.paymentMethod || 'credit')
    ? []
    : [
        {
          field: 'paymentMethod',
          message: t('checkout.error.paymentMethod'),
        },
      ];
}
