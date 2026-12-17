import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  it,
  vi,
} from 'vitest';
import { createApp } from '../src/app';
import {
  type DiscountQuoteDto,
  isOrderResultDto,
  type PlaceOrderRequestDto,
} from '../src/dtos/checkoutDto';
import {
  PostcodeService,
  PostcodeServiceError,
} from '../src/services/postcodeService';
import type { ProfileDetails } from '../src/services/profile-service';
import {
  isValidEmail,
  normalisePostcode,
  normaliseUkPhone,
  readCheckoutForm,
  validateDelivery,
  validateDetails,
} from '../src/util/checkoutForm';
import { withoutAccessibilityMenu } from './accessibilityMenu';

const BACKEND_ORIGIN = 'https://backend.example.test';
const POSTCODES_ORIGIN = 'https://api.postcodes.io';
// The only script a storefront page loads: the shared navigation script.
const SHARED_NAV_SCRIPT = '<script src="/client/script.js" defer>';
/** Postcodes the fake postcodes.io knows, with their council area. */
const REAL_POSTCODES: Record<string, string> = {
  BT11AA: 'Belfast',
  BT71NN: 'Belfast',
  BT95AB: 'Belfast',
  SW1A1AA: 'Westminster',
  // A real postcode with no council area: postcodes.io sends null for it.
  BT11AB: '',
};

function fakePostcodesIo(req: Request): Response {
  if (backend.isPostcodesDown) {
    throw new TypeError('fetch failed');
  }
  const key = decodeURIComponent(
    new URL(req.url).pathname.replace('/postcodes/', ''),
  );
  const district = REAL_POSTCODES[key];
  if (district === undefined) {
    return Response.json(
      { status: 404, error: 'Postcode not found' },
      { status: 404 },
    );
  }
  const postcode = `${key.slice(0, -3)} ${key.slice(-3)}`;
  return Response.json({
    status: 200,
    result: {
      postcode,
      admin_district: district || null,
      country: 'Northern Ireland',
    },
  });
}

const TEST_JWT_SECRET = 'test-only-profile-secret-with-at-least-32-bytes';
const ORDER_ID = 'dcfea2c5-bd8f-4297-91dd-7f791e7e07e3';
const TOKEN = 'customer.jwt.token';
const STRIPE_URL = 'https://checkout.stripe.com/c/pay/cs_test_123';
const DISCOUNT_CODE = `SPIN-${'AB'.repeat(16)}`;
const QUOTE = {
  itemsTotalPence: 4998,
  deliveryPricePence: 499,
  discountPence: 1250,
  totalPence: 4247,
};

const DETAILS = {
  firstName: 'Sam',
  lastName: 'Jones',
  email: 'sam@example.com',
  phone: '07700 900123',
  postcode: 'bt11aa',
  addressLine1: '1 High Street',
  addressLine2: '',
  town: 'Belfast',
};

const DELIVERY_OPTIONS = [
  ['standard', 'delivery', 'Standard delivery', '3–5 working days', 0],
  ['express', 'delivery', 'Express delivery', '1–2 working days', 499],
  ['collection-1', 'collection', 'Collection point', '0.5 miles away', 0],
  ['collection-2', 'collection', 'Collection point', '1.2 miles away', 0],
  ['collection-3', 'collection', 'Collection point', '2.4 miles away', 0],
].map(([id, kind, name, description, pricePence]) => ({
  id,
  kind,
  name,
  description,
  pricePence,
}));

function orderResult(
  creditBalancePence: number,
  card: { status: string } | null = null,
) {
  return {
    order: {
      id: ORDER_ID,
      status: card?.status ?? 'PENDING',
      ...(card ? { paymentMethod: 'card' } : {}),
      createdAt: '2026-11-04T10:08:00.000Z',
      items: [
        {
          productId: 'lamp-1',
          name: 'Desk Lamp',
          unitPricePence: 2499,
          quantity: 2,
          lineTotalPence: 4998,
        },
      ],
      itemsTotalPence: 4998,
      deliveryPricePence: 499,
      ...(backend.orderDiscount
        ? { discountPence: backend.orderDiscount }
        : {}),
      totalPence: 5497 - backend.orderDiscount,
      delivery: {
        id: 'express',
        name: 'Express delivery',
        description: '1–2 working days',
      },
      customer: {
        firstName: 'Sam',
        lastName: 'Jones',
        email: 'sam@example.com',
        phone: '07700900123',
      },
      address: {
        line1: '1 High Street',
        line2: null,
        town: 'Belfast',
        postcode: 'BT1 1AA',
      },
    },
    creditBalancePence,
  };
}

interface FakeBackend {
  profile: ProfileDetails;
  profileStatus: number;
  profileRequests: { method: string; authorization: string | null }[];
  creditBalancePence: number;
  orderStatus: number;
  orderMessage: string;
  orderReason?: string;
  orderDiscount: number;
  quotes: unknown[];
  quote: DiscountQuoteDto | { reason: string };
  isAccountExpired: boolean;
  orders: PlaceOrderRequestDto[];
  /** Holds POST /api/orders open until released, to test double submits. */
  holdOrders: Promise<void> | null;
  isPostcodesDown: boolean;
  paymentMethods: string[];
  /** The status of the card order after Stripe; null for a credit order. */
  cardOrderStatus: string | null;
  paymentRequests: string[];
}

let backend: FakeBackend;
// Each test gets its own basket, because an ordered basket is remembered.
let BASKET_ID: string;
let CUSTOMER_COOKIES: string;
let LOGIN_COOKIES: string;

function resetBackend(): void {
  BASKET_ID = randomUUID();
  backend = {
    profile: {
      id: 'customer-1',
      username: null,
      firstName: 'Sam',
      lastName: 'Jones',
      email: 'sam@example.com',
      addressLine1: null,
      addressLine2: null,
      postcode: null,
      phoneNumber: null,
      hasPhoto: false,
    },
    profileStatus: 200,
    profileRequests: [],
    creditBalancePence: 50000,
    orderStatus: 201,
    orderMessage: '',
    orderDiscount: 0,
    quotes: [],
    quote: QUOTE,
    isAccountExpired: false,
    orders: [],
    holdOrders: null,
    isPostcodesDown: false,
    paymentMethods: ['credit'],
    cardOrderStatus: null,
    paymentRequests: [],
  };
}

async function handleBackend(req: Request): Promise<Response> {
  const { pathname } = new URL(req.url);
  const isLoggedIn = req.headers.get('authorization') === `Bearer ${TOKEN}`;
  if (pathname === `/api/baskets/${BASKET_ID}`) {
    return Response.json({
      id: BASKET_ID,
      items: [
        {
          id: 'lamp-1',
          name: 'Desk Lamp',
          unitPricePence: 2499,
          quantity: 2,
          lineTotalPence: 4998,
        },
      ],
      itemCount: 2,
      totalPence: 4998,
      maxQuantity: 99,
    });
  }
  if (pathname === '/api/delivery-options') {
    return Response.json({ deliveryOptions: DELIVERY_OPTIONS });
  }
  if (pathname === '/api/payment-methods') {
    return Response.json({ paymentMethods: backend.paymentMethods });
  }
  if (pathname === '/api/auth/login') {
    return Response.json({
      user: {
        id: 'customer-1',
        firstName: 'Sam',
        lastName: 'Jones',
        email: 'sam@example.com',
        role: 'CUSTOMER',
      },
      token: TOKEN,
    });
  }
  if (
    !isLoggedIn ||
    (backend.isAccountExpired && pathname !== '/api/profile')
  ) {
    return Response.json(
      { message: 'Authentication required.' },
      { status: 401 },
    );
  }
  if (pathname === '/api/profile') {
    backend.profileRequests.push({
      method: req.method,
      authorization: req.headers.get('authorization'),
    });
    return Response.json(
      backend.profileStatus === 200
        ? backend.profile
        : { message: 'Profile unavailable.' },
      { status: backend.profileStatus },
    );
  }
  if (pathname === '/api/account') {
    return Response.json({
      account: {
        firstName: 'Sam',
        lastName: 'Jones',
        email: 'sam@example.com',
        creditBalancePence: backend.creditBalancePence,
      },
    });
  }
  if (pathname === '/api/orders/discount' && req.method === 'POST') {
    backend.quotes.push(await req.json());
    return Response.json(backend.quote, {
      status: 'reason' in backend.quote ? 409 : 200,
    });
  }
  if (pathname === '/api/orders' && req.method === 'POST') {
    const order = (await req.json()) as PlaceOrderRequestDto;
    backend.orders.push(order);
    await backend.holdOrders;
    if (backend.orderStatus !== 201) {
      return Response.json(
        { message: backend.orderMessage, reason: backend.orderReason },
        { status: backend.orderStatus },
      );
    }
    backend.orderDiscount =
      order.discountCode === DISCOUNT_CODE ? QUOTE.discountPence : 0;
    if (order.paymentMethod === 'card') {
      return Response.json(
        {
          ...orderResult(50000, { status: 'AWAITING_PAYMENT' }),
          checkoutUrl: STRIPE_URL,
        },
        { status: 201 },
      );
    }
    return Response.json(orderResult(44503 + backend.orderDiscount), {
      status: 201,
    });
  }
  if (
    req.method === 'POST' &&
    (pathname === `/api/orders/${ORDER_ID}/payment/refresh` ||
      pathname === `/api/orders/${ORDER_ID}/payment/cancel`)
  ) {
    backend.paymentRequests.push(pathname.split('/').pop() ?? '');
    return Response.json(
      orderResult(50000, { status: backend.cardOrderStatus ?? 'PENDING' }),
    );
  }
  if (pathname === `/api/orders/${ORDER_ID}`) {
    return Response.json(
      backend.cardOrderStatus
        ? orderResult(50000, { status: backend.cardOrderStatus })
        : orderResult(44503 + backend.orderDiscount),
    );
  }
  if (pathname.startsWith('/api/orders/')) {
    return Response.json({ message: 'Order not found.' }, { status: 404 });
  }
  throw new Error(`Unexpected backend request: ${req.method} ${req.url}`);
}

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    });
  });
}

describe('checkout (server-rendered, no JavaScript)', () => {
  const fetchFrontend = globalThis.fetch;
  let frontend: Server;
  let base: string;

  beforeAll(async () => {
    frontend = createServer(
      createApp(BACKEND_ORIGIN, {
        jwtSecret: TEST_JWT_SECRET,
        rateLimit: false,
      }),
    );
    base = await listen(frontend);
  });

  afterAll(async () => {
    await new Promise((resolve) => frontend.close(resolve));
  });

  beforeEach(async () => {
    resetBackend();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const req = new Request(input, init);
      if (new URL(req.url).origin === POSTCODES_ORIGIN) {
        return fakePostcodesIo(req);
      }
      assert.equal(new URL(req.url).origin, BACKEND_ORIGIN);
      return handleBackend(req);
    });
    // Log in through the real form, so the site's login session is set too.
    const login = await fetchFrontend(`${base}/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        origin: base,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        email: 'sam@example.com',
        password: 'Password1@',
      }),
    });
    LOGIN_COOKIES = login.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0])
      .join('; ');
    CUSTOMER_COOKIES = `basket_id=${BASKET_ID}; ${LOGIN_COOKIES}`;
    backend.profileRequests.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function getCheckout(cookies: string = CUSTOMER_COOKIES) {
    return fetchFrontend(`${base}/checkout`, {
      redirect: 'manual',
      headers: { cookie: cookies },
    });
  }

  function postCheckout(
    form: Record<string, string>,
    cookies: string = CUSTOMER_COOKIES,
  ) {
    return fetchFrontend(`${base}/checkout`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        origin: base,
        cookie: cookies,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(form),
    });
  }

  it('asks guests to log in or create an account first', async () => {
    const res = await getCheckout(`basket_id=${BASKET_ID}`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /Log in to check out/);
    assert.match(
      html,
      /<a class="basket-button" href="\/login\?returnTo=%2Fcheckout">Log in<\/a>/,
    );
    assert.match(
      html,
      /<a class="checkout-secondary-button" href="\/register">Create an account<\/a>/,
    );
    assert.doesNotMatch(html, /name="firstName"/);
    assert.deepEqual(withoutAccessibilityMenu(html).match(/<script\b[^>]*>/g), [
      SHARED_NAV_SCRIPT,
    ]);
  });

  it('treats an expired login like a guest', async () => {
    backend.isAccountExpired = true;
    const html = await (await getCheckout()).text();
    assert.match(html, /Log in to check out/);
  });

  it('needs the site login session, not just a backend token', async () => {
    const html = await (
      await getCheckout(`basket_id=${BASKET_ID}; auth_token=${TOKEN}`)
    ).text();
    assert.match(html, /Log in to check out/);
    assert.doesNotMatch(html, /name="firstName"/);
  });

  it('sends people without a basket back to the basket page', async () => {
    const res = await getCheckout(`auth_token=${TOKEN}`);
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/basket');
  });

  it('starts with an empty details form', async () => {
    const res = await getCheckout();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const html = await res.text();
    assert.match(html, /id="firstName" name="firstName" type="text" value=""/);
    assert.match(html, /id="email" name="email" type="email" value=""/);
    assert.match(html, /id="phone" name="phone" type="tel" value=""/);
    assert.match(html, /id="addressLine1" name="addressLine1"/);
    assert.match(html, /value="find-address" formnovalidate>Find address/);
    assert.doesNotMatch(html, /Choose your address|name="selectedAddress"/);
    assert.match(html, /value="continue-to-delivery">Continue to delivery/);
    const checkoutForm =
      html.match(/<form class="checkout-form"[\s\S]*?<\/form>/)?.[0] ?? '';
    const firstSubmitButton = checkoutForm.match(
      /<button\b[^>]*type="submit"[^>]*>/,
    )?.[0];
    assert.match(
      firstSubmitButton ?? '',
      /name="action" value="continue-to-delivery"/,
    );
    assert.match(html, /2 × Desk Lamp/);
    assert.deepEqual(withoutAccessibilityMenu(html).match(/<script\b[^>]*>/g), [
      SHARED_NAV_SCRIPT,
    ]);
    assert.match(html, /value="use-profile-details" formnovalidate/);
    assert.match(html, /value="use-manual-details" formnovalidate/);
    assert.match(html, /name="detailsSource" value="manual"/);
    assert.deepEqual(backend.profileRequests, []);
  });

  it('keeps the signed-in navigation on every rendered checkout submission', async () => {
    const forms = [
      { ...DETAILS, action: 'use-profile-details' },
      { ...DETAILS, action: 'use-manual-details' },
      { ...DETAILS, action: 'continue-to-delivery' },
      { ...DETAILS, action: 'continue-to-payment' },
      { ...DETAILS, action: 'edit-delivery' },
      { ...DETAILS, action: 'edit-details' },
      { ...DETAILS, town: '', action: 'continue-to-delivery' },
    ];
    for (const form of forms) {
      const response = await postCheckout({
        ...form,
        detailsSource: 'profile',
        deliveryOption: 'express',
      });
      assert.equal(response.status, form.town ? 200 : 400);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const html = await response.text();
      const menu = html.match(
        /<details class="account-menu"[\s\S]*?<\/details>/,
      )?.[0];
      assert.ok(menu, form.action);
      assert.match(menu, /href="\/profile"/, form.action);
      assert.match(menu, /action="\/logout"/, form.action);
      assert.doesNotMatch(
        menu,
        /href="\/login"|href="\/register"/,
        form.action,
      );
      assert.doesNotMatch(
        response.headers.getSetCookie().join('\n'),
        /(?:auth_token|ctrl_alt_elite_login)=;/,
      );
    }
  });

  it('fills only the signed-in profile on explicit request, without JavaScript', async () => {
    backend.profile = {
      ...backend.profile,
      firstName: 'Saved',
      phoneNumber: DETAILS.phone,
      addressLine1: '12 Saved Street',
      addressLine2: 'Flat "A" & B <not-markup>',
      postcode: 'BT1 1AA',
    };
    const res = await postCheckout({
      action: 'use-profile-details',
      userId: 'someone-else',
      firstName: 'Wrong',
      town: 'Belfast',
      deliveryOption: 'express',
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const html = await res.text();
    assert.match(html, /name="firstName" type="text" value="Saved"/);
    assert.match(html, /name="phone" type="tel" value="07700 900123"/);
    assert.match(
      html,
      /name="addressLine1" type="text" value="12 Saved Street"/,
    );
    assert.match(html, /value="Flat &quot;A&quot; &amp; B &lt;not-markup&gt;"/);
    assert.match(html, /name="town" type="text" value="Belfast"/);
    assert.match(html, /name="deliveryOption" value="express"/);
    assert.match(html, /name="detailsSource" value="profile"/);
    assert.match(
      html,
      /value="use-profile-details" formnovalidate aria-pressed="true"/,
    );
    assert.match(html, /Complete any missing fields, including town or city/);
    assert.doesNotMatch(html, /<not-markup>|someone-else|value="Wrong"/);
    assert.deepEqual(backend.profileRequests, [
      { method: 'GET', authorization: `Bearer ${TOKEN}` },
    ]);
    assert.deepEqual(withoutAccessibilityMenu(html).match(/<script\b[^>]*>/g), [
      SHARED_NAV_SCRIPT,
    ]);
  });

  it('leaves missing profile fields empty and requires town and contact details', async () => {
    const res = await postCheckout({ action: 'use-profile-details' });
    const html = await res.text();
    assert.match(html, /name="phone" type="tel" value=""/);
    assert.match(html, /name="addressLine1" type="text" value=""/);
    assert.match(html, /name="town" type="text" value=""/);
    const continued = await postCheckout({
      firstName: 'Sam',
      lastName: 'Jones',
      email: 'sam@example.com',
      detailsSource: 'profile',
      action: 'continue-to-delivery',
    });
    assert.equal(continued.status, 400);
    const errors = await continued.text();
    assert.match(errors, /Enter your phone number/);
    assert.match(errors, /Enter your town or city/);
    assert.match(errors, /name="detailsSource" value="profile"/);
    assert.equal(backend.profileRequests.length, 1);
  });

  it.each([
    { savedTown: 'Saved Town', expected: 'Saved Town' },
    { savedTown: null, expected: 'Entered Town' },
    { savedTown: undefined, expected: 'Entered Town' },
  ])(
    'uses the saved profile town $savedTown, retaining entered town if unavailable',
    async ({ savedTown, expected }) => {
      backend.profile = {
        ...backend.profile,
        ...(savedTown === undefined ? {} : { town: savedTown }),
      };
      const response = await postCheckout({
        town: 'Entered Town',
        action: 'use-profile-details',
      });
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.match(
        html,
        new RegExp(`name="town" type="text" value="${expected}"`),
      );
      assert.match(html, /name="detailsSource" value="profile"/);
    },
  );

  it('checks saved values against checkout limits instead of truncating them', async () => {
    backend.profile.addressLine1 = 'x'.repeat(101);
    backend.profile.phoneNumber = 'not a UK phone';
    const filled = await postCheckout({ action: 'use-profile-details' });
    assert.match(await filled.text(), new RegExp(`value="${'x'.repeat(101)}"`));
    const res = await postCheckout({
      ...DETAILS,
      addressLine1: backend.profile.addressLine1,
      phone: backend.profile.phoneNumber,
      detailsSource: 'profile',
      action: 'continue-to-delivery',
    });
    assert.equal(res.status, 400);
    const html = await res.text();
    assert.match(html, /Address line 1 must be 100 characters or fewer/);
    assert.match(html, /Enter a UK phone number/);
    assert.equal(backend.orders.length, 0);
  });

  it('switches to manual details without discarding edits or fetching the profile', async () => {
    const res = await postCheckout({
      ...DETAILS,
      firstName: 'Edited',
      detailsSource: 'profile',
      action: 'use-manual-details',
    });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /name="detailsSource" value="manual"/);
    assert.match(html, /name="firstName" type="text" value="Edited"/);
    assert.match(html, /name="town" type="text" value="Belfast"/);
    assert.deepEqual(backend.profileRequests, []);
  });

  it('preserves profile selection and edits across delivery, payment and returning to details', async () => {
    for (const action of [
      'continue-to-delivery',
      'continue-to-payment',
      'edit-delivery',
      'edit-details',
    ]) {
      const res = await postCheckout({
        ...DETAILS,
        firstName: 'Edited',
        deliveryOption: 'express',
        detailsSource: 'profile',
        action,
      });
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.match(html, /name="detailsSource" value="profile"/);
      assert.match(html, /name="firstName"[^>]*value="Edited"/);
    }
    assert.deepEqual(backend.profileRequests, []);
  });

  it.each([404, 500])(
    'keeps entered details and allows manual checkout after profile API status %s',
    async (status) => {
      backend.profileStatus = status;
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = await postCheckout({
        ...DETAILS,
        firstName: 'Keep me',
        action: 'use-profile-details',
      });
      assert.equal(res.status, 503);
      const html = await res.text();
      assert.match(html, /We could not load your profile details/);
      assert.match(html, /name="firstName" type="text" value="Keep me"/);
      assert.match(html, /name="detailsSource" value="manual"/);
      assert.ok(
        log.mock.calls.some(
          ([message]) =>
            message === 'Unable to load profile details for checkout:',
        ),
      );
      const continued = await postCheckout({
        ...DETAILS,
        action: 'continue-to-delivery',
      });
      assert.equal(continued.status, 200);
      assert.equal(backend.profileRequests.length, 1);
    },
  );

  it.each([401, 403])(
    'clears expired authentication when the profile API returns %s',
    async (status) => {
      backend.profileStatus = status;
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const res = await postCheckout({ action: 'use-profile-details' });
      assert.equal(res.status, 303);
      assert.equal(res.headers.get('location'), '/login?returnTo=%2Fcheckout');
      const cookies = res.headers.getSetCookie().join('\n');
      assert.match(cookies, /auth_token=;/);
      assert.match(cookies, /ctrl_alt_elite_login=;/);
    },
  );

  it('never loads a profile for guests requesting saved checkout details', async () => {
    const res = await postCheckout(
      { action: 'use-profile-details' },
      `basket_id=${BASKET_ID}`,
    );
    assert.equal(res.status, 303);
    assert.deepEqual(backend.profileRequests, []);
  });

  it('places an order with edited profile details without updating the profile', async () => {
    const original = { ...backend.profile };
    await postCheckout({ action: 'use-profile-details' });
    const res = await postCheckout({
      ...DETAILS,
      firstName: 'Different recipient',
      deliveryOption: 'express',
      detailsSource: 'profile',
      confirmedTotalPence: '5497',
      action: 'place-order',
    });
    assert.equal(res.status, 303);
    assert.equal(backend.orders[0]?.customer.firstName, 'Different recipient');
    assert.equal(backend.orders[0]?.address.town, 'Belfast');
    assert.deepEqual(backend.profile, original);
    assert.deepEqual(
      backend.profileRequests.map((request) => request.method),
      ['GET'],
    );
  });

  it('suggests addresses for a real postcode and fills in the chosen one', async () => {
    const found = await postCheckout({
      ...DETAILS,
      postcode: 'sw1a1aa',
      addressLine1: '',
      town: '',
      action: 'find-address',
    });
    assert.equal(found.status, 200);
    const html = await found.text();
    assert.match(
      html,
      /<legend class="checkout-label">Choose your address<\/legend>/,
    );
    const labels = [
      ...html.matchAll(/<label for="address-\d">([^<]+)<\/label>/g),
    ].map((match) => match[1]);
    assert.equal(labels.length, 6);
    for (const label of labels) {
      assert.match(label ?? '', /^\d [A-Za-z ]+, London, SW1A 1AA$/);
    }

    const chosen = await postCheckout({
      ...DETAILS,
      postcode: 'SW1A 1AA',
      addressLine1: '',
      town: '',
      selectedAddress: '2',
      action: 'use-address',
    });
    assert.equal(chosen.status, 200);
    const filled = await chosen.text();
    assert.match(
      filled,
      /id="addressLine1" name="addressLine1" type="text" value="3 [A-Za-z ]+"/,
    );
    assert.match(filled, /id="town" name="town" type="text" value="London"/);
    assert.doesNotMatch(filled, /Choose your address/);
  });

  it('asks you to pick an address and rejects unknown postcodes when finding one', async () => {
    const noChoice = await postCheckout({
      ...DETAILS,
      action: 'use-address',
    });
    assert.equal(noChoice.status, 400);
    assert.match(
      await noChoice.text(),
      /<a href="#selectedAddress">Choose your address from the list<\/a>/,
    );

    const unknown = await postCheckout({
      ...DETAILS,
      postcode: 'ZZ99 9ZZ',
      action: 'find-address',
    });
    assert.equal(unknown.status, 400);
    assert.match(
      await unknown.text(),
      /We could not find that postcode\. Check it and try again\./,
    );
  });

  it('keeps manually entered addresses and rejects invalid postcodes', async () => {
    const badPostcode = await postCheckout({
      ...DETAILS,
      postcode: 'nope',
      action: 'continue-to-delivery',
    });
    assert.equal(badPostcode.status, 400);
    assert.match(
      await badPostcode.text(),
      /<a href="#postcode">Enter a real UK postcode, like BT1 1AA<\/a>/,
    );

    const manualAddress = await postCheckout({
      ...DETAILS,
      action: 'continue-to-delivery',
    });
    assert.equal(manualAddress.status, 200);
    assert.match(
      await manualAddress.text(),
      /1 High Street<br \/>Belfast<br \/>BT1 1AA/,
    );
  });

  it('only accepts postcodes that really exist', async () => {
    const res = await postCheckout({
      ...DETAILS,
      postcode: 'ZZ99 9ZZ',
      action: 'continue-to-delivery',
    });
    assert.equal(res.status, 400);
    assert.match(
      await res.text(),
      /<a href="#postcode">We could not find that postcode\. Check it and try again\.<\/a>/,
    );
  });

  it('asks you to try again if postcodes cannot be checked', async () => {
    backend.isPostcodesDown = true;
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await postCheckout({
      ...DETAILS,
      postcode: 'BT9 5AB',
      action: 'continue-to-delivery',
    });
    assert.equal(res.status, 503);
    assert.match(
      await res.text(),
      /We could not check your postcode right now\. Please try again in a moment\./,
    );
    assert.equal(errorLog.mock.calls.length, 1);
  });

  it('rejects email addresses and phone numbers that are not valid', async () => {
    const res = await postCheckout({
      ...DETAILS,
      email: 'sam@example',
      phone: '07700 9OO123',
      action: 'continue-to-delivery',
    });
    assert.equal(res.status, 400);
    const html = await res.text();
    assert.match(
      html,
      /<a href="#email">Enter an email address in the correct format/,
    );
    assert.match(
      html,
      /<a href="#phone">Enter a UK phone number using only numbers/,
    );
  });

  it('lists every missing detail before moving on', async () => {
    const res = await postCheckout({ action: 'continue-to-delivery' });
    assert.equal(res.status, 400);
    const html = await res.text();
    assert.match(html, /<title>Error: Checkout/);
    assert.match(html, /There is a problem/);
    for (const [field, message] of [
      ['firstName', 'Enter your first name'],
      ['email', 'Enter your email address'],
      ['phone', 'Enter your phone number'],
      ['postcode', 'Enter your postcode'],
      ['addressLine1', 'Enter address line 1'],
      ['town', 'Enter your town or city'],
    ]) {
      assert.match(html, new RegExp(`<a href="#${field}">${message}`));
    }
    assert.match(html, /id="email"[^>]*aria-invalid="true"/);
  });

  it('shows home delivery and three collection points after your details', async () => {
    const res = await postCheckout({
      ...DETAILS,
      action: 'continue-to-delivery',
    });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<dd>Sam Jones<\/dd>/);
    assert.match(
      html,
      /<input type="hidden" name="email" value="sam@example\.com" \/>/,
    );
    assert.match(html, /value="standard" checked \/>/);
    assert.match(
      html,
      /Standard delivery<\/strong> \(3–5 working days\) <span class="checkout-option-price">Free/,
    );
    assert.match(
      html,
      /Express delivery<\/strong> \(1–2 working days\) <span class="checkout-option-price">£4\.99/,
    );
    for (const distance of ['0.5', '1.2', '2.4']) {
      assert.match(
        html,
        new RegExp(`Collection point</strong>, ${distance} miles away`),
      );
    }
    // Collection points only give a distance, never an address.
    const options =
      html.match(
        /<fieldset[^>]*id="deliveryOption"[\s\S]*?<\/fieldset>/,
      )?.[0] ?? '';
    assert.match(options, /0\.5 miles away/);
    assert.doesNotMatch(options, /Street|Road|Lane|Belfast/);
  });

  it('shows the credit balance and totals before you check out', async () => {
    const res = await postCheckout({
      ...DETAILS,
      deliveryOption: 'express',
      action: 'continue-to-payment',
    });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<dt>Credit balance<\/dt><dd>£500\.00<\/dd>/);
    assert.match(html, /<dt>Order total<\/dt><dd>£54\.97<\/dd>/);
    assert.match(html, /<dt>Balance after this order<\/dt><dd>£445\.03<\/dd>/);
    assert.match(
      html,
      /<details id="checkout-discount" class="checkout-discount">\s*<summary>Add a discount code<\/summary>/,
    );
    assert.match(html, /id="discountCode" name="discountCode" type="text"/);
    assert.match(html, /value="apply-discount"[^>]*>Apply<\/button>/);
    assert.equal(backend.quotes.length, 0);
    assert.match(
      html,
      /<button class="basket-button checkout-submit" type="submit" name="action" value="place-order">Checkout<\/button>/,
    );
  });

  describe('Spin to win discount codes', () => {
    const form = {
      ...DETAILS,
      deliveryOption: 'express',
      discountCode: ` ${DISCOUNT_CODE.toLowerCase()} `,
      action: 'apply-discount',
    };
    const place = {
      ...form,
      action: 'place-order',
      confirmedTotalPence: '4247',
    };

    it('previews the saving without ordering and updates credit affordability; Remove restores the total', async () => {
      backend.creditBalancePence = 4500;
      const response = await postCheckout(form);
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.deepEqual(backend.quotes, [
        {
          items: [{ productId: 'lamp-1', quantity: 2 }],
          deliveryOption: 'express',
          discountCode: DISCOUNT_CODE,
        },
      ]);
      assert.match(html, /Discount applied/);
      assert.match(html, /<dt>Discount<\/dt><dd>-£12\.50<\/dd>/);
      assert.match(html, /<dt>Order total<\/dt><dd>£42\.47<\/dd>/);
      assert.match(html, /Balance after this order<\/dt><dd>£2\.53/);
      assert.match(html, /name="confirmedTotalPence" value="4247"/);
      assert.match(html, /value="place-order">Checkout/);
      assert.match(html, /value="remove-discount"/);
      const removed = await (
        await postCheckout({ ...form, action: 'remove-discount' })
      ).text();
      assert.doesNotMatch(removed, /Discount applied|SPIN-AB/);
      assert.match(removed, /name="confirmedTotalPence" value="5497"/);
      assert.match(removed, /value="place-order" disabled/);
      assert.equal(backend.quotes.length, 1);
      assert.equal(backend.orders.length, 0);
    });

    it('rechecks the price and sends the code and confirmed amount, not the saving, to pay from credit', async () => {
      const changed = await postCheckout({
        ...place,
        confirmedTotalPence: '5497',
      });
      assert.equal(changed.status, 409);
      assert.match(
        await changed.text(),
        /name="confirmedTotalPence" value="4247"/,
      );
      assert.equal(backend.orders.length, 0);
      const paid = await postCheckout(place);
      assert.equal(paid.status, 303);
      assert.equal(backend.orders[0]?.discountCode, DISCOUNT_CODE);
      assert.equal(backend.orders[0]?.confirmedTotalPence, 4247);
      assert.ok(!Object.hasOwn(backend.orders[0] ?? {}, 'discountPence'));
      const receipt = await fetchFrontend(
        `${base}${paid.headers.get('location')}`,
        {
          headers: { cookie: LOGIN_COOKIES },
        },
      );
      const html = await receipt.text();
      assert.match(html, /<dt>Discount<\/dt><dd>-£12\.50<\/dd>/);
      assert.match(html, /<dt>Paid from credit<\/dt><dd>£42\.47<\/dd>/);
      assert.match(html, /Remaining credit balance<\/dt><dd>£457\.53/);
    });

    it('keeps the field open for mistakes and never falls back to a full-price order if a code expires', async () => {
      for (const discountCode of ['', 'not a code']) {
        const invalid = await postCheckout({ ...form, discountCode });
        assert.equal(invalid.status, 400);
        const html = await invalid.text();
        assert.match(html, /class="checkout-discount" open/);
        assert.match(html, /id="discountCode"[^>]*aria-invalid="true"/);
        assert.match(html, /href="#discountCode"/);
        assert.match(html, /value="place-order" disabled/);
      }
      assert.equal((await postCheckout(form)).status, 200);
      backend.quote = { reason: 'DISCOUNT_UNAVAILABLE' };
      const expired = await postCheckout(place);
      assert.equal(expired.status, 409);
      const html = await expired.text();
      assert.match(html, /invalid, expired or unavailable/);
      assert.match(html, /value="place-order" disabled/);
      assert.equal(backend.orders.length, 0);
    });

    it('preserves the code and card selection across edits, and explains when delivery is already free', async () => {
      backend.paymentMethods = ['credit', 'card'];
      const card = { ...form, paymentMethod: 'card' };
      const edited = await (
        await postCheckout({ ...card, action: 'edit-delivery' })
      ).text();
      assert.match(edited, /type="hidden" name="discountCode" value="SPIN-AB/);
      assert.match(edited, /type="hidden" name="paymentMethod" value="card"/);
      backend.quote = { reason: 'DELIVERY_ALREADY_FREE' };
      const payment = await postCheckout({
        ...card,
        deliveryOption: 'standard',
        action: 'continue-to-payment',
      });
      assert.equal(payment.status, 409);
      const html = await payment.text();
      assert.match(html, /Choose express delivery to use this code/);
      assert.match(html, /value="card" checked/);
      assert.equal(backend.orders.length, 0);
    });

    it('removes the saving and shows an inline message if the reward becomes unavailable during placement', async () => {
      backend.orderStatus = 409;
      backend.orderReason = 'DISCOUNT_UNAVAILABLE';
      const response = await postCheckout(place);
      assert.equal(response.status, 409);
      const html = await response.text();
      assert.doesNotMatch(html, /Discount applied/);
      assert.match(html, /id="discountCode-error"/);
      assert.match(html, /value="place-order" disabled/);
    });

    it('rejects inconsistent quotes, a mismatched basket and invalid receipt amounts', async () => {
      backend.quote = { ...QUOTE, discountPence: 1 };
      assert.equal((await postCheckout(place)).status, 503);
      backend.quote = { ...QUOTE, itemsTotalPence: 5000, totalPence: 4249 };
      assert.equal((await postCheckout(form)).status, 409);
      assert.equal(backend.orders.length, 0);
      const receipt = orderResult(44503);
      assert.equal(
        isOrderResultDto({
          ...receipt,
          order: { ...receipt.order, discountPence: 1 },
        }),
        false,
      );
    });
  });

  it('asks for a delivery choice before payment', async () => {
    const res = await postCheckout({
      ...DETAILS,
      deliveryOption: 'rocket',
      action: 'continue-to-payment',
    });
    assert.equal(res.status, 400);
    assert.match(
      await res.text(),
      /Choose how you would like to get your order/,
    );
  });

  it('disables Checkout when the credit balance is too low', async () => {
    backend.creditBalancePence = 1000;
    const html = await (
      await postCheckout({
        ...DETAILS,
        deliveryOption: 'standard',
        action: 'continue-to-payment',
      })
    ).text();
    assert.match(
      html,
      /Your credit balance is not enough to pay for this order/,
    );
    assert.match(html, /value="place-order" disabled>Checkout/);
  });

  it('clears the basket on placement and cached redirect, then shows confirmation', async () => {
    const res = await postCheckout({
      ...DETAILS,
      deliveryOption: 'express',
      confirmedTotalPence: '5497',
      action: 'place-order',
    });
    assert.equal(res.status, 303);
    assert.equal(
      res.headers.get('location'),
      `/checkout/confirmation/${ORDER_ID}`,
    );
    assert.match(res.headers.getSetCookie().join('\n'), /^basket_id=;/m);
    assert.deepEqual(backend.orders, [
      {
        items: [{ productId: 'lamp-1', quantity: 2 }],
        customer: {
          firstName: 'Sam',
          lastName: 'Jones',
          email: 'sam@example.com',
          phone: '07700900123',
        },
        address: {
          line1: '1 High Street',
          line2: '',
          town: 'Belfast',
          postcode: 'BT1 1AA',
        },
        deliveryOption: 'express',
      },
    ]);

    const retry = await postCheckout({
      ...DETAILS,
      deliveryOption: 'express',
      confirmedTotalPence: '5497',
      action: 'place-order',
    });
    assert.equal(retry.status, 303);
    assert.equal(
      retry.headers.get('location'),
      `/checkout/confirmation/${ORDER_ID}`,
    );
    assert.match(retry.headers.getSetCookie().join('\n'), /^basket_id=;/m);
    assert.equal(backend.orders.length, 1);

    const page = await fetchFrontend(
      `${base}/checkout/confirmation/${ORDER_ID}`,
      {
        headers: { cookie: LOGIN_COOKIES },
      },
    );
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /Thank you, Sam! You have successfully made an order\./);
    assert.match(html, new RegExp(ORDER_ID));
    assert.match(html, /<th scope="row">Desk Lamp<\/th>/);
    assert.match(html, /<dt>Paid from credit<\/dt><dd>£54\.97<\/dd>/);
    assert.match(html, /<dt>Remaining credit balance<\/dt><dd>£445\.03<\/dd>/);
    assert.match(html, /Express delivery, 1–2 working days/);
    assert.match(html, /1 High Street<br \/>Belfast<br \/>BT1 1AA/);
    assert.match(
      html,
      /<span class="basket-badge" aria-hidden="true">0<\/span>/,
    );
  });

  it('places only one order when Checkout is pressed twice', async () => {
    let release = () => {};
    backend.holdOrders = new Promise((resolve) => {
      release = resolve;
    });
    const form = {
      ...DETAILS,
      deliveryOption: 'standard',
      confirmedTotalPence: '4998',
      action: 'place-order',
    };
    const first = postCheckout(form);
    const second = postCheckout(form);
    await vi.waitFor(() => assert.equal(backend.orders.length, 1));
    release();
    const responses = await Promise.all([first, second]);
    for (const res of responses) {
      assert.equal(res.status, 303);
      assert.equal(
        res.headers.get('location'),
        `/checkout/confirmation/${ORDER_ID}`,
      );
    }
    assert.equal(backend.orders.length, 1);
  });

  it('never charges a total the customer has not seen', async () => {
    // The payment step showed £49.98, but express delivery makes it £54.97.
    const res = await postCheckout({
      ...DETAILS,
      deliveryOption: 'express',
      confirmedTotalPence: '4998',
      action: 'place-order',
    });
    assert.equal(res.status, 409);
    const html = await res.text();
    assert.match(html, /Your basket or its prices have changed/);
    assert.match(html, /<dt>Order total<\/dt><dd>£54\.97<\/dd>/);
    assert.match(
      html,
      /<input type="hidden" name="confirmedTotalPence" value="5497" \/>/,
    );
    assert.equal(backend.orders.length, 0);
  });

  it('shows the backend’s reason when it refuses the order', async () => {
    backend.orderStatus = 409;
    backend.orderMessage =
      'Your credit balance of £10.00 is not enough to pay £54.97.';
    const res = await postCheckout({
      ...DETAILS,
      deliveryOption: 'express',
      confirmedTotalPence: '5497',
      action: 'place-order',
    });
    assert.equal(res.status, 409);
    const html = await res.text();
    assert.match(
      html,
      /role="alert">Your credit balance of £10\.00 is not enough to pay £54\.97\.<\/p>/,
    );
    assert.match(html, /value="place-order">Checkout/);
  });

  it('does not offer a retry when the order outcome is unknown', async () => {
    backend.orderStatus = 503;
    const form = {
      ...DETAILS,
      deliveryOption: 'express',
      confirmedTotalPence: '5497',
      action: 'place-order',
    };
    const uncertain = await postCheckout(form);
    assert.equal(uncertain.status, 503);
    const html = await uncertain.text();
    assert.match(
      html,
      /We could not confirm whether your order was placed\. Please contact support before trying again\./,
    );
    assert.doesNotMatch(html, /value="place-order"/);

    const retry = await postCheckout(form);
    assert.equal(retry.status, 503);
    assert.equal(backend.orders.length, 1);
  });

  it('sends guests who post the form back to the login prompt', async () => {
    const res = await postCheckout(
      { ...DETAILS, action: 'place-order' },
      `basket_id=${BASKET_ID}`,
    );
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/checkout');
    assert.equal(backend.orders.length, 0);
  });

  it('rejects checkout form posts from other sites', async () => {
    const res = await fetchFrontend(`${base}/checkout`, {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        cookie: CUSTOMER_COOKIES,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ ...DETAILS, action: 'place-order' }),
    });
    assert.equal(res.status, 403);
    assert.equal(backend.orders.length, 0);
  });

  it('shows a 404 for an order that is not yours and asks guests to log in', async () => {
    const missing = await fetchFrontend(
      `${base}/checkout/confirmation/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa`,
      { headers: { cookie: LOGIN_COOKIES } },
    );
    assert.equal(missing.status, 404);

    // A backend token without the site login session is not enough.
    const tokenOnly = await fetchFrontend(
      `${base}/checkout/confirmation/${ORDER_ID}`,
      { redirect: 'manual', headers: { cookie: `auth_token=${TOKEN}` } },
    );
    assert.equal(tokenOnly.status, 303);
    assert.equal(tokenOnly.headers.get('location'), '/login');

    const guest = await fetchFrontend(
      `${base}/checkout/confirmation/${ORDER_ID}`,
      { redirect: 'manual' },
    );
    assert.equal(guest.status, 303);
    assert.equal(guest.headers.get('location'), '/login');
  });

  it('shows the account’s credit balance on the profile page', async () => {
    backend.creditBalancePence = 44503;
    const res = await fetchFrontend(`${base}/profile`, {
      headers: { cookie: LOGIN_COOKIES },
    });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(
      html,
      /<h3 class="profile-credit-label" id="profile-credit-heading">Credit balance<\/h3>/,
    );
    assert.match(html, /<p class="profile-credit-amount">£445\.03<\/p>/);

    backend.creditBalancePence = 0;
    const zeroBalance = await fetchFrontend(`${base}/profile`, {
      headers: { cookie: LOGIN_COOKIES },
      redirect: 'manual',
    });
    assert.equal(zeroBalance.status, 200);
    assert.match(
      await zeroBalance.text(),
      /<p class="profile-credit-amount">£0\.00<\/p>/,
    );

    backend.isAccountExpired = true;
    const unavailable = await fetchFrontend(`${base}/profile`, {
      headers: { cookie: LOGIN_COOKIES },
      redirect: 'manual',
    });
    assert.equal(unavailable.status, 200);
    const unavailableHtml = await unavailable.text();
    assert.match(
      unavailableHtml,
      /Your credit balance is not available right now/,
    );
    assert.doesNotMatch(unavailableHtml, /class="profile-credit-amount"/);
    assert.match(unavailableHtml, /name="firstName" value="Sam"/);
  });

  describe('paying by card with Stripe', () => {
    const PAYMENT_FORM = {
      ...DETAILS,
      deliveryOption: 'express',
      confirmedTotalPence: '5497',
      action: 'place-order',
    };

    beforeEach(() => {
      backend.paymentMethods = ['credit', 'card'];
    });

    function getReturn(outcome: string, orderId: string = ORDER_ID) {
      return fetchFrontend(
        `${base}/checkout/payment/${outcome}?orderId=${orderId}`,
        { redirect: 'manual', headers: { cookie: CUSTOMER_COOKIES } },
      );
    }

    it('offers credit or card, choosing card when the credit is too low', async () => {
      const form = {
        ...DETAILS,
        deliveryOption: 'express',
        action: 'continue-to-payment',
      };
      const html = await (await postCheckout(form)).text();
      assert.match(html, /How would you like to pay\?/);
      assert.match(html, /value="credit" checked \/>/);
      assert.match(html, /Balance after this order: £445\.03\./);
      assert.doesNotMatch(html, /<dt>Credit balance<\/dt>/);

      backend.creditBalancePence = 1000;
      const poor = await (await postCheckout(form)).text();
      assert.match(poor, /value="credit" disabled \/>/);
      assert.match(poor, /value="card" checked \/>/);
      assert.match(poor, /value="place-order">Checkout<\/button>/);
    });

    it('places a card order and sends the customer to Stripe, keeping the basket', async () => {
      const res = await postCheckout({
        ...PAYMENT_FORM,
        paymentMethod: 'card',
      });
      assert.equal(res.status, 303);
      assert.equal(res.headers.get('location'), STRIPE_URL);
      assert.doesNotMatch(res.headers.getSetCookie().join('\n'), /basket_id=/);
      assert.equal(backend.orders[0]?.paymentMethod, 'card');

      // Coming back to checkout starts again instead of showing the order.
      const again = await getCheckout();
      assert.equal(again.status, 200);
    });

    it('sends a double-clicked card checkout to the same Stripe page', async () => {
      const form = { ...PAYMENT_FORM, paymentMethod: 'card' };
      const first = await postCheckout(form);
      const second = await postCheckout(form);
      assert.equal(first.headers.get('location'), STRIPE_URL);
      assert.equal(second.headers.get('location'), STRIPE_URL);
      assert.equal(backend.orders.length, 1);
    });

    it('keeps discounted card retries on the right Stripe session and forgets a cancelled session', async () => {
      const form = {
        ...PAYMENT_FORM,
        paymentMethod: 'card',
        discountCode: DISCOUNT_CODE,
        confirmedTotalPence: '4247',
      };
      const first = await postCheckout(form);
      assert.equal(first.headers.get('location'), STRIPE_URL);
      assert.equal(backend.orders[0]?.discountCode, DISCOUNT_CODE);
      assert.equal(backend.orders[0]?.confirmedTotalPence, 4247);
      assert.equal(backend.orders[0]?.paymentMethod, 'card');
      const retry = await postCheckout(form);
      assert.equal(retry.headers.get('location'), STRIPE_URL);
      assert.equal(backend.quotes.length, 1);
      const different = await postCheckout({
        ...PAYMENT_FORM,
        paymentMethod: 'card',
      });
      assert.equal(different.status, 409);
      assert.equal(different.headers.get('location'), null);
      assert.equal(backend.orders.length, 1);
      backend.cardOrderStatus = 'CANCELLED';
      assert.equal(
        (await getReturn('cancelled')).headers.get('location'),
        '/basket',
      );
      assert.equal(
        (await postCheckout(form)).headers.get('location'),
        STRIPE_URL,
      );
      assert.equal(backend.orders.length, 2);
    });

    it('only accepts card when the backend offers it', async () => {
      backend.paymentMethods = ['credit'];
      const res = await postCheckout({
        ...PAYMENT_FORM,
        paymentMethod: 'card',
      });
      assert.equal(res.status, 400);
      assert.match(await res.text(), /Choose how you would like to pay/);
      assert.equal(backend.orders.length, 0);
    });

    it('confirms a paid card order when Stripe sends the customer back', async () => {
      const res = await getReturn('complete');
      assert.equal(res.status, 303);
      assert.equal(
        res.headers.get('location'),
        `/checkout/confirmation/${ORDER_ID}`,
      );
      assert.match(res.headers.getSetCookie().join('\n'), /^basket_id=;/m);
      assert.deepEqual(backend.paymentRequests, ['refresh']);

      backend.cardOrderStatus = 'PENDING';
      const html = await (
        await fetchFrontend(`${base}/checkout/confirmation/${ORDER_ID}`, {
          headers: { cookie: LOGIN_COOKIES },
        })
      ).text();
      assert.match(html, /Order confirmed/);
      assert.match(html, /<dt>Paid by card<\/dt><dd>£54\.97<\/dd>/);
      assert.doesNotMatch(html, /Remaining credit balance/);
    });

    it('says when a card payment is still being confirmed', async () => {
      backend.cardOrderStatus = 'AWAITING_PAYMENT';
      const res = await getReturn('complete');
      assert.equal(res.status, 303);
      const html = await (
        await fetchFrontend(`${base}${res.headers.get('location')}`, {
          headers: { cookie: LOGIN_COOKIES },
        })
      ).text();
      assert.match(html, /Order received/);
      assert.match(html, /waiting for your card payment to be confirmed/);
      assert.match(html, /<dt>Order total<\/dt><dd>£54\.97<\/dd>/);
    });

    it('cancels the unpaid order and returns to the kept basket', async () => {
      backend.cardOrderStatus = 'CANCELLED';
      const res = await getReturn('cancelled');
      assert.equal(res.status, 303);
      assert.equal(res.headers.get('location'), '/basket');
      const cookies = res.headers.getSetCookie().join('\n');
      assert.doesNotMatch(cookies, /^basket_id=/m);
      assert.match(
        decodeURIComponent(cookies),
        /basket_notice=.*Your card payment was not completed/,
      );
      assert.deepEqual(backend.paymentRequests, ['cancel']);
    });

    it('does not promise that no payment was taken while Stripe is still processing', async () => {
      backend.cardOrderStatus = 'AWAITING_PAYMENT';
      const res = await getReturn('cancelled');
      const notice = decodeURIComponent(res.headers.getSetCookie().join('\n'));
      assert.equal(res.headers.get('location'), '/basket');
      assert.match(notice, /waiting for your card payment to be confirmed/);
      assert.doesNotMatch(notice, /not been charged/);
    });

    it('asks guests to log in and ignores made-up order ids', async () => {
      const guest = await fetchFrontend(
        `${base}/checkout/payment/complete?orderId=${ORDER_ID}`,
        { redirect: 'manual', headers: { cookie: `basket_id=${BASKET_ID}` } },
      );
      assert.equal(guest.status, 303);
      assert.equal(
        guest.headers.get('location'),
        `/login?returnTo=${encodeURIComponent(`/checkout/payment/complete?orderId=${ORDER_ID}`)}`,
      );

      const madeUp = await getReturn('complete', '../account');
      assert.equal(madeUp.status, 404);
      assert.deepEqual(backend.paymentRequests, []);
    });
  });

  it('returns to checkout after logging in, but never to another site', async () => {
    const loginPage = await (
      await fetchFrontend(`${base}/login?returnTo=%2Fcheckout`)
    ).text();
    assert.match(
      loginPage,
      /<input type="hidden" name="returnTo" value="\/checkout" \/>/,
    );
    const evilPage = await (
      await fetchFrontend(`${base}/login?returnTo=https%3A%2F%2Fevil.example`)
    ).text();
    assert.doesNotMatch(withoutAccessibilityMenu(evilPage), /name="returnTo"/);

    async function logIn(returnTo: string) {
      return fetchFrontend(`${base}/login`, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          origin: base,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          email: 'sam@example.com',
          password: 'Password1@',
          returnTo,
        }),
      });
    }
    assert.equal(
      (await logIn('/checkout')).headers.get('location'),
      '/checkout',
    );
    assert.equal(
      (await logIn('https://evil.example')).headers.get('location'),
      '/',
    );
  });
});

describe('checkout form checks', () => {
  it('reads the fields and action, ignoring unknown actions', () => {
    const form = readCheckoutForm({
      ...DETAILS,
      firstName: '  Sam  ',
      action: 'hack',
    });
    assert.equal(form.values.firstName, 'Sam');
    assert.equal(form.action, 'edit-details');
    assert.equal(form.detailsSource, 'manual');
    assert.equal(
      readCheckoutForm({ detailsSource: 'profile' }).detailsSource,
      'profile',
    );
    assert.equal(
      readCheckoutForm({ detailsSource: 'someone-else' }).detailsSource,
      'manual',
    );
    assert.equal(readCheckoutForm(null).values.email, '');
  });

  it('normalises UK postcodes', () => {
    assert.equal(normalisePostcode(' bt71nn '), 'BT7 1NN');
    assert.equal(normalisePostcode('SW1A 1AA'), 'SW1A 1AA');
    assert.equal(normalisePostcode('12345'), null);
  });

  it('accepts good details and explains bad ones', () => {
    assert.deepEqual(validateDetails(readCheckoutForm(DETAILS).values), []);
    const errors = validateDetails(
      readCheckoutForm({
        ...DETAILS,
        email: 'not-an-email',
        phone: '12345',
        postcode: 'ZZZ',
        firstName: 'x'.repeat(101),
      }).values,
    );
    assert.deepEqual(
      errors.map((error) => error.field),
      ['firstName', 'email', 'phone', 'postcode'],
    );
    assert.equal(
      errors[0]?.message,
      'First name must be 100 characters or fewer',
    );
  });

  it('only accepts valid email addresses', () => {
    for (const email of ['sam@example.com', 'sam.jones+shop@mail.co.uk']) {
      assert.equal(isValidEmail(email), true, email);
    }
    for (const email of [
      'sam@example',
      'sam@@example.com',
      '.sam@example.com',
      'sam..jones@example.com',
      'sam jones@example.com',
      'sam@-example.com',
      `${'a'.repeat(65)}@example.com`,
    ]) {
      assert.equal(isValidEmail(email), false, email);
    }
  });

  it('only accepts UK phone numbers made of numbers', () => {
    assert.equal(normaliseUkPhone('07700 900123'), '07700900123');
    assert.equal(normaliseUkPhone('+44 (0)7700 900-123'), '07700900123');
    assert.equal(normaliseUkPhone('+447700900123'), '07700900123');
    assert.equal(normaliseUkPhone('028 9012 3456'), '02890123456');
    assert.equal(normaliseUkPhone('0800 123 456'), '0800123456');
    for (const phone of [
      '07700 9OO123',
      '0770090012',
      '077009001234',
      '+1 202 555 0123',
      '12345',
      '07700#900123',
      // Valid digits, but longer than the 20 characters the backend accepts.
      '0 7 7 0 0 9 0 0 1 2 3',
    ]) {
      assert.equal(normaliseUkPhone(phone), null, phone);
    }
  });

  it('only accepts the delivery options the backend offers', () => {
    const values = readCheckoutForm({ deliveryOption: 'express' }).values;
    assert.deepEqual(validateDelivery(values, ['standard', 'express']), []);
    assert.equal(validateDelivery(values, ['standard']).length, 1);
  });
});

describe('PostcodeService', () => {
  it('checks each postcode once and reports when postcodes.io is down', async () => {
    resetBackend();
    const calls: string[] = [];
    const service = new PostcodeService(POSTCODES_ORIGIN, async (input) => {
      calls.push(String(input));
      return fakePostcodesIo(new Request(input));
    });
    assert.deepEqual(await service.findPostcode('bt7 1nn'), {
      postcode: 'BT7 1NN',
      district: 'Belfast',
    });
    assert.deepEqual(await service.findPostcode('BT7 1NN'), {
      postcode: 'BT7 1NN',
      district: 'Belfast',
    });
    assert.equal(await service.findPostcode('ZZ99 9ZZ'), null);
    assert.deepEqual(calls, [
      'https://api.postcodes.io/postcodes/BT71NN',
      'https://api.postcodes.io/postcodes/ZZ999ZZ',
    ]);

    // No council area: a wider area is used instead.
    assert.deepEqual(await service.findPostcode('BT1 1AB'), {
      postcode: 'BT1 1AB',
      district: 'Northern Ireland',
    });

    backend.isPostcodesDown = true;
    await assert.rejects(service.findPostcode('BT1 1AA'), PostcodeServiceError);
  });
});
