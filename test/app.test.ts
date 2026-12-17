import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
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
import { HIDDEN_HOMEPAGE_PRODUCT_IDS } from '../src/data/hiddenProducts';
import { withoutAccessibilityMenu } from './accessibilityMenu';

const TEST_JWT_SECRET = 'test-only-profile-secret-with-at-least-32-bytes';
const BACKEND_ORIGIN = 'https://backend.example.test';

/** Products the fake basket API accepts. */
const BASKET_PRODUCTS = [
  { id: 'jeans-1', name: 'Swaggy Jeans', price: '24.99' },
] as const;
const BASKET_PRODUCT = BASKET_PRODUCTS[0];

function catalogueItem(id: string, name: string, stock = 10) {
  return {
    id,
    name,
    category: 'Test category',
    price: 12.5,
    image: `data:image/png;base64,${id}`,
    description: `${name} description`,
    stock,
  };
}

function assertOnlySharedNavigationScript(html: string): void {
  assert.deepEqual(html.match(/<script\b[^>]*>/g), [
    '<script src="/client/script.js" defer>',
  ]);
}

const FEATURED_IDS = [
  'feat-1',
  'feat-2',
  'feat-3',
  'feat-4',
  'feat-5',
  'feat-6',
];
const CONVEYOR_POOL_IDS = Array.from({ length: 8 }, (_, i) => `more-${i + 1}`);

/** The catalogue GET /api/products returns, used by the /products tests. */
const CATALOGUE = [
  {
    id: 'database-product',
    name: 'Backend Product',
    category: 'Test category',
    price: 25,
    image: 'https://example.com/product.jpg',
    description: 'Loaded from the mocked backend response.',
    stock: 12,
  },
  ...[0, '7', undefined, null, '', ' ', 'invalid', -1, 1.5].map(
    (stock, index) => ({
      id: `stock-${index}`,
      name: `Stock fixture ${index}`,
      category: ['Audio', 'Photography', 'Test category'][index % 3],
      price: 10,
      image: 'https://example.com/product.jpg',
      description: 'Stock test product.',
      stock,
    }),
  ),
];

/**
 * The catalogue GET /api/products returns while the homepage tests run. The
 * hidden products and an out-of-stock product come first to show they are
 * skipped.
 */
const HOMEPAGE_CATALOGUE = [
  ...[...HIDDEN_HOMEPAGE_PRODUCT_IDS].map((id) =>
    catalogueItem(id, `Hidden ${id}`),
  ),
  catalogueItem('sold-out', 'Sold Out Product', 0),
  ...FEATURED_IDS.map((id) => catalogueItem(id, `Featured ${id}`)),
  ...CONVEYOR_POOL_IDS.map((id) => catalogueItem(id, `Conveyor ${id}`)),
];
let homepageCatalogue: unknown[] | null = null;
let isCatalogueFailing = false;

/** Canned responses from the backend's GET /api/products/:id. */
const DETAIL_PRODUCTS: Record<string, unknown> = {
  'hoodie-1': {
    id: 'hoodie-1',
    name: 'Kainos Hoodie',
    category: 'Hoodie',
    price: 8.99,
    image: 'data:image/png;base64,iVBORw0KGgo=',
    description: 'A cozy hoodie for everyday wear.',
    stock: 65,
  },
  'jeans-1': {
    id: 'jeans-1',
    name: 'Swaggy Jeans',
    category: 'Jeans',
    price: 24.99,
    image: 'data:image/png;base64,iVBORw0KGgo=',
    description: 'Stylish and comfortable jeans.',
    stock: 18,
  },
  'sold-out': {
    id: 'sold-out',
    name: "Lee's Hair",
    category: 'Home',
    price: 5,
    image: 'data:image/png;base64,iVBORw0KGgo=',
    description: 'Out of stock.',
    stock: 0,
  },
  'shirt-1': {
    id: 'shirt-1',
    name: 'POU Shirt',
    category: 'Shirt',
    price: 12.5,
    image: 'data:image/png;base64,iVBORw0KGgo=',
    description: 'POU Shirt description',
    stock: 40,
  },
  'shirt-2': {
    id: 'shirt-2',
    name: 'Band Shirt',
    category: 'Shirt',
    price: 15.99,
    image: 'data:image/png;base64,iVBORw0KGgo=',
    description: 'Band Shirt description',
    stock: 0,
  },
};

function searchItem(id: string, name: string, price: string, isInStock = true) {
  return {
    id,
    name,
    description: `${name} description`,
    imageUrl: 'data:image/png;base64,iVBORw0KGgo=',
    price,
    keywords: [],
    isInStock,
  };
}

/** Canned responses from the backend's GET /api/products/search, keyed by q. */
const SEARCH_RESPONSES: Record<
  string,
  { products: unknown[]; isClosestMatch: boolean }
> = {
  hoodie: {
    products: [searchItem('hoodie-1', 'Kainos Hoodie', '8.99')],
    isClosestMatch: false,
  },
  hodie: {
    products: [searchItem('hoodie-1', 'Kainos Hoodie', '8.99')],
    isClosestMatch: true,
  },
  shirt: {
    products: [
      searchItem('shirt-1', 'POU Shirt', '12.50'),
      searchItem('shirt-2', 'Band Shirt', '15.99', false),
    ],
    isClosestMatch: false,
  },
  '<b>shirt</b>': {
    products: [searchItem('shirt-1', 'POU Shirt', '12.50')],
    isClosestMatch: true,
  },
};
const fetch = globalThis.fetch;

/** In-memory stand-in for the backend basket API (/api/baskets). */
const fakeBaskets = new Map<string, Map<string, number>>();

function basketBody(id: string, quantities: Map<string, number>) {
  const items = [...quantities].map(([productId, quantity]) => {
    const product = BASKET_PRODUCTS.find((p) => p.id === productId);
    const unitPricePence = Math.round(Number(product?.price) * 100);
    return {
      id: productId,
      name: product?.name ?? productId,
      unitPricePence,
      quantity,
      lineTotalPence: unitPricePence * quantity,
    };
  });
  return {
    id,
    items,
    itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
    totalPence: items.reduce((sum, item) => sum + item.lineTotalPence, 0),
    maxQuantity: 99,
  };
}

async function handleFakeBasketApi(req: Request): Promise<Response> {
  const [, , , basketId, , productId] = new URL(req.url).pathname.split('/');
  if (req.method === 'POST' && basketId === undefined) {
    const id = randomUUID();
    fakeBaskets.set(id, new Map());
    return Response.json(basketBody(id, new Map()), { status: 201 });
  }
  const quantities = fakeBaskets.get(basketId ?? '');
  if (!basketId || !quantities) {
    return Response.json({ message: 'Basket not found.' }, { status: 404 });
  }
  if (req.method === 'POST') {
    const { productId: added } = (await req.json()) as { productId: string };
    if (!BASKET_PRODUCTS.some((product) => product.id === added)) {
      return Response.json(
        { message: 'That product is not available.' },
        { status: 400 },
      );
    }
    quantities.set(added, (quantities.get(added) ?? 0) + 1);
  } else if (req.method === 'PATCH' && productId) {
    const { change } = (await req.json()) as { change: number };
    const id = decodeURIComponent(productId);
    quantities.set(id, (quantities.get(id) ?? 0) + change);
  } else if (req.method === 'DELETE' && productId) {
    quantities.delete(decodeURIComponent(productId));
    return new Response(null, { status: 204 });
  }
  return Response.json(basketBody(basketId, quantities));
}

/** Keeps the cookies a browser would send back, like a tiny cookie jar. */
function updateCookies(cookies: string, res: Response): string {
  const jar = new Map(
    cookies
      .split('; ')
      .filter(Boolean)
      .map((pair) => [pair.slice(0, pair.indexOf('=')), pair] as const),
  );
  for (const setCookie of res.headers.getSetCookie()) {
    const pair = setCookie.split(';')[0] ?? '';
    const name = pair.slice(0, pair.indexOf('='));
    if (pair.endsWith('=')) jar.delete(name);
    else jar.set(name, pair);
  }
  return [...jar.values()].join('; ');
}

function listen(server: Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe('frontend routes', () => {
  let frontend: Server;
  let base: string;
  const searchRequests: string[] = [];
  const loginRequests: {
    method: string | undefined;
    body: unknown;
    contentType: string | undefined;
  }[] = [];

  beforeEach(() => {
    loginRequests.length = 0;
    searchRequests.length = 0;
    fakeBaskets.clear();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const req = new Request(input, init);
      assert.equal(new URL(req.url).origin, BACKEND_ORIGIN);
      const path = new URL(req.url).pathname;
      if (path === '/api/auth/login') {
        const body = (await req.json()) as {
          email: string;
          password: string;
        };
        loginRequests.push({
          method: req.method,
          body,
          contentType: req.headers.get('content-type') ?? undefined,
        });
        if (body.email === 'unavailable@example.com') {
          return Response.json(
            { message: 'Private backend error' },
            { status: 500 },
          );
        } else if (
          body.email === 'user@example.com' &&
          body.password === 'CorrectPassword@1'
        ) {
          return Response.json({
            userId: 1,
            email: body.email,
            role: 'CUSTOMER',
          });
        } else if (
          body.email === 'admin@example.com' &&
          body.password === 'CorrectPassword@1'
        ) {
          return Response.json({
            userId: 2,
            email: body.email,
            role: 'ADMIN',
            token: 'admin.jwt.token',
          });
        } else if (body.email === 'unknownrole@example.com') {
          return Response.json({ userId: 3, role: 'SUPERUSER' });
        } else if (body.email === 'norole@example.com') {
          return Response.json({ userId: 4 });
        } else {
          return Response.json(
            { message: 'Incorrect email or password.' },
            { status: 401 },
          );
        }
      } else if (path === '/api/echo') {
        return Response.json(
          {
            method: req.method,
            body: await req.text(),
            auth: req.headers.get('authorization'),
          },
          {
            status: 201,
            headers: [
              ['Permissions-Policy', 'camera=*'],
              ['x-custom', 'yes'],
              ['X-Powered-By', 'Express'],
              ['set-cookie', 'a=1; Path=/'],
              ['set-cookie', 'b=2; Path=/'],
            ],
          },
        );
      } else if (path === '/api/missing') {
        return new Response('nope', {
          status: 404,
          headers: { 'content-security-policy': "default-src 'none'" },
        });
      } else if (path === '/api/products') {
        if (isCatalogueFailing) {
          return Response.json({ message: 'Down' }, { status: 500 });
        }
        if (homepageCatalogue) {
          return Response.json({ products: homepageCatalogue });
        }
        return Response.json({ products: CATALOGUE });
      } else if (path.startsWith('/api/baskets')) {
        return handleFakeBasketApi(req);
      } else if (path === '/api/products/search') {
        const q = new URL(req.url).searchParams.get('q') ?? '';
        searchRequests.push(q);
        if (q === 'backend-error') {
          return Response.json(
            { message: 'Unable to complete the request.' },
            { status: 500 },
          );
        }
        return Response.json({
          searchTerm: q,
          ...(SEARCH_RESPONSES[q] ?? { products: [], isClosestMatch: false }),
        });
      } else if (path.startsWith('/api/products/')) {
        const id = decodeURIComponent(path.slice('/api/products/'.length));
        if (id === 'backend-error') {
          return Response.json({ message: 'Down' }, { status: 500 });
        }
        const product =
          DETAIL_PRODUCTS[id] ??
          [...CATALOGUE, ...HOMEPAGE_CATALOGUE].find((item) => item.id === id);
        return product
          ? Response.json({ product })
          : Response.json({ message: 'Product not found.' }, { status: 404 });
      }
      throw new Error(`Unexpected backend request: ${req.method} ${req.url}`);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeAll(async () => {
    frontend = createServer(
      createApp(BACKEND_ORIGIN, {
        jwtSecret: TEST_JWT_SECRET,
        productImageOrigins: '',
        rateLimit: false,
      }),
    );
    base = await listen(frontend);
  });

  afterAll(async () => {
    await close(frontend);
  });

  it.each([
    ['/', 200],
    ['/assets/styles.css', 200],
    ['/api/missing', 404],
    ['/missing-page', 404],
  ])('enforces the frontend CSP on %s', async (path, status) => {
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, status);
    const policies = response.headers
      .get('content-security-policy')
      ?.split(',');
    assert.ok(policies?.length);
    const frontendPolicy = policies[0]?.split(';') ?? [];
    assert.ok(frontendPolicy.includes("default-src 'self'"));
    assert.ok(frontendPolicy.includes("script-src 'self'"));
    assert.ok(frontendPolicy.includes("img-src 'self' data: blob:"));
    if (path === '/api/missing') {
      assert.equal(policies[1]?.trim(), "default-src 'none'");
    }
    await response.arrayBuffer();
  });

  it('allows configured HTTPS product origins only for images', async () => {
    const server = createServer(
      createApp(BACKEND_ORIGIN, {
        jwtSecret: TEST_JWT_SECRET,
        productImageOrigins:
          'https://example.com/, https://cdn.example.com:8443',
      }),
    );
    const origin = await listen(server);
    try {
      const response = await fetch(`${origin}/products`);
      assert.equal(response.status, 200);
      assert.match(
        await response.text(),
        /src="https:\/\/example\.com\/product\.jpg"/,
      );
      const directives = response.headers
        .get('content-security-policy')
        ?.split(';');
      assert.deepEqual(
        directives?.filter((directive) => directive.includes('example.com')),
        [
          "img-src 'self' data: blob: https://example.com https://cdn.example.com:8443",
        ],
      );
    } finally {
      await close(server);
    }
  });

  it.each([
    'http://images.example.com',
    'https://*.example.com',
    'https://images.example.com/products',
    'https://images.example.com, https:',
  ])('rejects invalid product image origins: %s', (productImageOrigins) => {
    assert.throws(
      () => createApp(BACKEND_ORIGIN, { productImageOrigins }),
      /PRODUCT_IMAGE_ORIGINS/,
    );
  });

  describe('homepage Featured products and conveyor (no JavaScript)', () => {
    beforeEach(() => {
      homepageCatalogue = HOMEPAGE_CATALOGUE;
    });
    afterEach(() => {
      homepageCatalogue = null;
    });

    function featuredIds(html: string): string[] {
      return [
        ...html.matchAll(
          /<input type="hidden" name="productId" value="([^"]+)" \/>/g,
        ),
      ].map((match) => match[1] as string);
    }

    function conveyorIds(html: string): string[] {
      const group = html.match(
        /<ul class="conveyor-group">([\s\S]*?)<\/ul>/,
      )?.[1];
      return [...(group ?? '').matchAll(/href="\/products\/([^"]+)"/g)].map(
        (match) => decodeURIComponent(match[1] as string),
      );
    }

    it('shows the first six in-stock, non-hidden products as Featured', async () => {
      for (let visit = 0; visit < 3; visit++) {
        const html = await (await fetch(`${base}/`)).text();
        assert.deepEqual(featuredIds(html), FEATURED_IDS);
      }
    });

    it('fills the conveyor with other in-stock products, never Featured or hidden ones', async () => {
      const html = await (await fetch(`${base}/`)).text();
      const ids = conveyorIds(html);
      assert.equal(ids.length, 6);
      assert.equal(new Set(ids).size, 6);
      for (const id of ids) {
        assert.ok(
          CONVEYOR_POOL_IDS.includes(id),
          `${id} is a conveyor product`,
        );
      }
      for (const id of HIDDEN_HOMEPAGE_PRODUCT_IDS) {
        assert.doesNotMatch(html, new RegExp(id));
      }
      assert.doesNotMatch(html, /sold-out/);
    });

    it('loops the conveyor with a hidden copy linking to product pages', async () => {
      const html = await (await fetch(`${base}/`)).text();
      const cards = html.match(/class="conveyor-card" href="[^"]+"/g) ?? [];
      // Each product appears twice: the second copy makes the loop seamless.
      assert.equal(cards.length, 12);
      assert.match(html, /<span class="conveyor-price">£12\.50<\/span>/);
      assert.match(html, /<ul class="conveyor-group" aria-hidden="true">/);
      assert.match(
        html,
        /class="conveyor-card" href="\/products\/more-\d" tabindex="-1"/,
      );
    });

    it('picks a random set of conveyor products', async () => {
      const random = vi.spyOn(Math, 'random');
      random.mockReturnValue(0);
      const first = conveyorIds(await (await fetch(`${base}/`)).text());
      random.mockReturnValue(0.99);
      const last = conveyorIds(await (await fetch(`${base}/`)).text());
      assert.deepEqual(first, CONVEYOR_POOL_IDS.slice(0, 6));
      assert.deepEqual(last, CONVEYOR_POOL_IDS.slice(2).reverse());
    });

    it('still loads the homepage without products if the catalogue fails', async () => {
      isCatalogueFailing = true;
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const res = await fetch(`${base}/`);
        assert.equal(res.status, 200);
        const html = await res.text();
        assert.doesNotMatch(html, /class="conveyor"/);
        assert.doesNotMatch(html, /In stock now/);
        // Screen readers get the sentence once; the typed copy is aria-hidden.
        assert.match(
          html,
          /<h1 id="welcome-heading"><span class="visually-hidden">Log off\. Get dressed\.<\/span><span class="hero-type" aria-hidden="true">/,
        );
        assert.equal(errorLog.mock.calls.length, 1);
      } finally {
        isCatalogueFailing = false;
      }
    });
  });

  describe('product pages (server-rendered)', () => {
    it('shows a product page with an Add to Basket form', async () => {
      const res = await fetch(`${base}/products/hoodie-1`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.has('x-powered-by'), false);
      const html = await res.text();
      assert.match(html, /<h1 id="product-heading">Kainos Hoodie<\/h1>/);
      assert.match(html, /£8\.99/);
      assert.match(html, /65 in stock/);
      assert.match(
        html,
        /<input type="hidden" name="productId" value="hoodie-1" \/>/,
      );
      assertOnlySharedNavigationScript(withoutAccessibilityMenu(html));
    });

    it('disables Add to Basket for a product that is out of stock', async () => {
      const html = await (await fetch(`${base}/products/sold-out`)).text();
      assert.match(html, /Out of stock/);
      assert.match(
        html,
        /<button type="submit" class="basket-button" disabled>/,
      );
    });

    it('shows a 404 page for an unknown product', async () => {
      const res = await fetch(`${base}/products/not-a-product`);
      assert.equal(res.status, 404);
      assert.match(await res.text(), /Page not found/);
    });

    it('shows a 503 page when the product cannot be loaded', async () => {
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = await fetch(`${base}/products/backend-error`);
      assert.equal(res.status, 503);
      assert.match(await res.text(), /Service temporarily unavailable/);
      assert.equal(errorLog.mock.calls.length, 1);
    });
  });

  describe('GET /', () => {
    it('invites guests to sign up or log in without offering a spin', async () => {
      const html = await (await fetch(`${base}/`)).text();
      const dialog = html.match(
        /<dialog id="wheel-dialog"[\s\S]*?<\/dialog>/,
      )?.[0];
      assert.ok(dialog);
      assert.match(dialog, /href="\/register"[^>]*>Sign up now to spin/);
      assert.match(dialog, /href="\/login">Log in/);
      assert.doesNotMatch(dialog, /id="wheel-spin"/);
      assert.match(html, /<script src="\/client\/wheel\.js" defer>/);
    });

    it('serves the homepage as html', async () => {
      const res = await fetch(`${base}/`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /text\/html/);
      assert.match(await res.text(), /<html/i);
    });

    it('renders an Add to Basket form for each Featured product without JavaScript', async () => {
      homepageCatalogue = HOMEPAGE_CATALOGUE;
      let html: string;
      try {
        html = await (await fetch(`${base}/`)).text();
      } finally {
        homepageCatalogue = null;
      }
      const forms = html.match(
        /<form action="\/basket\/items" method="post">/g,
      );
      assert.equal(forms?.length, FEATURED_IDS.length);
      assert.match(
        html,
        /<input type="hidden" name="productId" value="feat-1" \/>/,
      );
      assert.match(
        html,
        /<img class="product-image" src="data:image\/png;base64,feat-1" alt="" width="400" height="500" \/>/,
      );
      assert.equal(
        (html.match(/class="details-button"/g) ?? []).length,
        FEATURED_IDS.length,
      );
      assert.match(
        html,
        /<a class="details-button" href="\/products\/feat-1" aria-label="View details of Featured feat-1">View details<\/a>/,
      );
      assert.doesNotMatch(html, /basket\.js/);
      assert.match(
        html,
        /<span class="basket-badge" aria-hidden="true">0<\/span>/,
      );
    });
  });

  describe('GET /search (server-rendered)', () => {
    it('redirects horse. to the standalone animation without searching products', async () => {
      const res = await fetch(`${base}/search?q=%20Horse.%20`, {
        redirect: 'manual',
      });
      assert.equal(res.status, 302);
      assert.equal(res.headers.get('location'), '/horse');
      assert.deepEqual(searchRequests, []);

      const horse = await fetch(`${base}/horse`);
      assert.equal(horse.status, 200);
      const html = await horse.text();
      assert.match(html, /src="\/client\/horse\.js"/);
      assert.match(html, /<a href="\/">.*Back to home/);
      assert.doesNotMatch(html, /<nav|<footer/);
    });

    it('keeps horse without the full stop as a normal search', async () => {
      const res = await fetch(`${base}/search?q=horse`, { redirect: 'manual' });
      assert.equal(res.status, 200);
      assert.deepEqual(searchRequests, ['horse']);
    });

    it('shows matching products with Add to Basket forms', async () => {
      const res = await fetch(`${base}/search?q=shirt`);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.match(html, /2 products found for &quot;shirt&quot;\./);
      assert.match(
        html,
        /<a class="product-name" href="\/products\/shirt-1">POU Shirt<\/a>/,
      );
      assert.match(html, /£12\.50/);
      assert.match(
        html,
        /<input type="hidden" name="productId" value="shirt-1" \/>/,
      );
      assert.match(
        html,
        /value="shirt-2" \/>\s*<button class="button button-primary" type="submit" disabled>/,
      );
      assert.match(html, /Out of Stock/);
      assertOnlySharedNavigationScript(withoutAccessibilityMenu(html));
    });

    it('explains when the closest match is shown and keeps the search term', async () => {
      const html = await (await fetch(`${base}/search?q=hodie`)).text();
      assert.match(
        html,
        /No exact matches for &quot;hodie&quot;\. Showing the closest match\./,
      );
      assert.match(html, /name="q" value="hodie"/);
    });

    it('escapes the search term everywhere it is shown', async () => {
      const html = await (
        await fetch(`${base}/search?q=${encodeURIComponent('<b>shirt</b>')}`)
      ).text();
      assert.doesNotMatch(html, /<b>shirt<\/b>/);
      assert.match(html, /&lt;b&gt;shirt&lt;\/b&gt;/);
    });

    it('shows a message when nothing matches', async () => {
      const html = await (await fetch(`${base}/search?q=zzzz`)).text();
      assert.match(html, /No products found for &quot;zzzz&quot;/);
    });

    it('sends the trimmed term to the backend and skips blank searches', async () => {
      await fetch(`${base}/search?q=${encodeURIComponent('  hoodie  ')}`);
      const blank = await (await fetch(`${base}/search?q=%20%20`)).text();
      assert.deepEqual(searchRequests, ['hoodie']);
      assert.match(blank, /Enter a product name or keyword to search\./);
    });

    it('shows an error on the search page (not a redirect) when the backend fails', async () => {
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = await fetch(`${base}/search?q=backend-error`, {
        redirect: 'manual',
      });
      assert.equal(res.status, 503);
      const html = await res.text();
      assert.match(html, /Search is unavailable right now/);
      assert.match(html, /name="q" value="backend-error"/);
      assert.equal(errorLog.mock.calls.length, 1);
    });

    it('adds a product to the basket from the search results', async () => {
      const added = await fetch(`${base}/basket/items`, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          origin: base,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ productId: BASKET_PRODUCT.id }),
      });
      assert.equal(added.status, 303);
      const cookie = added.headers
        .getSetCookie()
        .find((c) => c.startsWith('basket_id='));
      assert.ok(cookie);
      const html = await (
        await fetch(`${base}/search?q=hoodie`, {
          headers: { cookie: cookie.split(';')[0] ?? '' },
        })
      ).text();
      assert.match(
        html,
        /<span class="basket-badge" aria-hidden="true">1<\/span>/,
      );
    });
  });

  describe('GET /login', () => {
    it('inherits the shared layout and preserves page-specific metadata and styles', async () => {
      const template = await readFile(
        new URL('../src/views/login.njk', import.meta.url),
        'utf8',
      );
      assert.match(template, /{% extends "layout\.njk" %}/);
      assert.doesNotMatch(template, /<head>|<footer|<!doctype/i);

      const html = await (await fetch(`${base}/login`)).text();
      for (const tag of ['head', 'header', 'main', 'footer']) {
        assert.equal(
          [...html.matchAll(new RegExp(`<${tag}[\\s>]`, 'g'))].length,
          1,
        );
      }
      assert.match(html, /<title>Log in \| Ctrl-Alt-Elite<\/title>/);
      assert.match(
        html,
        /name="description" content="Log in to your Ctrl-Alt-Elite account\."/,
      );
      assert.match(html, /href="\/assets\/styles\.css"/);
      assert.match(html, /href="\/assets\/login\.css"/);
      assert.match(html, /<body class="login-page">/);
      assert.match(html, /class="site-header"/);
      assert.match(html, /class="site-footer"/);
    });

    it('configures the Express view engine and views directory', () => {
      const app = createApp('http://127.0.0.1:3001');
      assert.equal(app.get('view engine'), 'njk');
      assert.equal(
        app.get('views'),
        new URL('../src/views/', import.meta.url).pathname,
      );
    });

    it('redirects to the unavailable page if rendering fails', async () => {
      const app = createApp('http://127.0.0.1:3001');
      vi.spyOn(app, 'render').mockImplementationOnce(
        (
          _name: string,
          optionsOrCallback?: object | ((error: Error, html: string) => void),
          callback?: (error: Error, html: string) => void,
        ) => {
          const onRendered =
            typeof optionsOrCallback === 'function'
              ? optionsOrCallback
              : callback;
          assert.ok(onRendered);
          onRendered(new Error('Template rendering failed'), '');
        },
      );
      const server = createServer(app);
      const origin = await listen(server);
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const res = await fetch(`${origin}/login`, { redirect: 'manual' });
        assert.equal(res.status, 302);
        assert.equal(res.headers.get('location'), '/unavailable');
        assert.equal(errorLog.mock.calls.length, 1);
      } finally {
        errorLog.mockRestore();
        await close(server);
      }
    });

    it('renders a server-side form with an optional password visibility control', async () => {
      const res = await fetch(`${base}/login`, { redirect: 'manual' });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /text\/html/);
      const html = await res.text();
      assert.match(html, /action="\/login" method="post"/);
      assert.match(html, new RegExp(`© ${new Date().getFullYear()}`));
      assert.match(html, /id="password"[\s\S]*?type="password"/);
      const toggle = html.match(
        /<button\b[^>]*data-password-toggle[\s\S]*?<\/button>/,
      )?.[0];
      assert.ok(toggle);
      assert.match(toggle, /type="button"/);
      assert.match(toggle, /aria-controls="password"/);
      assert.match(toggle, /aria-label="Show password"/);
      assert.match(toggle, /title="Show password"/);
      assert.match(toggle, /\bhidden\s*>/);
      assert.match(toggle, /<svg\b[^>]*aria-hidden="true"/);
      assert.match(html, /<script src="\/client\/login\.js" defer><\/script>/);
      assert.doesNotMatch(html, /{{|{%|Incorrect email or password/);
    });
  });

  describe('POST /login', () => {
    async function submit(email: string, password: string) {
      return fetch(`${base}/login`, {
        method: 'POST',
        headers: { origin: base },
        body: new URLSearchParams({ email, password }),
        redirect: 'manual',
      });
    }

    it('offers the wheel to signed-in customers but not staff', async () => {
      const customer = await submit('user@example.com', 'CorrectPassword@1');
      const staff = await submit('admin@example.com', 'CorrectPassword@1');
      async function homepage(login: Response) {
        assert.equal(login.status, 303);
        const headers = { cookie: updateCookies('', login) };
        return (await fetch(`${base}/`, { headers })).text();
      }
      const html = await homepage(customer);
      assert.match(html, /id="wheel-spin"/);
      assert.doesNotMatch(html, /href="\/register"/);
      assert.doesNotMatch(
        await homepage(staff),
        /wheel-open|wheel-dialog|wheel\.js/,
      );
    });

    for (const status of [200, 401, 500, 302]) {
      it(`consumes the backend body for status ${status}`, async () => {
        const cancel = vi.fn();
        const upstream =
          status === 200
            ? new Response(JSON.stringify({ userId: 1, role: 'CUSTOMER' }), {
                status,
              })
            : new Response(new ReadableStream({ cancel }), { status });
        const originalFetch = fetch;
        const fetchMock = vi
          .spyOn(globalThis, 'fetch')
          .mockResolvedValueOnce(upstream);
        const errorLog = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        try {
          const res = await originalFetch(`${base}/login`, {
            method: 'POST',
            headers: { origin: base },
            body: new URLSearchParams({
              email: 'user@example.com',
              password: 'password',
            }),
            redirect: 'manual',
          });
          const expectedStatus =
            status === 200 ? 303 : status === 401 ? 401 : 502;
          assert.equal(res.status, expectedStatus);
          assert.equal(cancel.mock.calls.length, status === 200 ? 0 : 1);
          assert.equal(upstream.bodyUsed, true);
          await res.text();
        } finally {
          fetchMock.mockRestore();
          errorLog.mockRestore();
        }
      });
    }

    it('renders an error for a successful response without a body', async () => {
      const originalFetch = fetch;
      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response(null, { status: 200 }));
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const res = await originalFetch(`${base}/login`, {
          method: 'POST',
          headers: { origin: base },
          body: new URLSearchParams({
            email: 'user@example.com',
            password: 'password',
          }),
          redirect: 'manual',
        });
        assert.equal(res.status, 403);
        assert.equal(res.headers.get('location'), null);
        assert.match(await res.text(), /role is not recognised/);
      } finally {
        fetchMock.mockRestore();
        errorLog.mockRestore();
      }
    });

    it('redirects admins to the admin dashboard', async () => {
      const res = await submit('admin@example.com', 'CorrectPassword@1');
      assert.equal(res.status, 303);
      assert.equal(res.headers.get('location'), '/admin');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const cookie =
        res.headers
          .getSetCookie()
          .find((value) => value.startsWith('auth_token=')) ?? '';
      assert.match(cookie, /^auth_token=admin\.jwt\.token;/);
      assert.match(cookie, /HttpOnly/i);
      assert.match(cookie, /SameSite=Lax/i);
      assert.ok(
        res.headers
          .getSetCookie()
          .some((value) => value.startsWith('ctrl_alt_elite_login=')),
      );
      await res.text();
    });

    it('clears an existing auth cookie when the backend returns no token', async () => {
      const res = await fetch(`${base}/login`, {
        method: 'POST',
        headers: { origin: base, cookie: 'auth_token=admin.jwt.token' },
        body: new URLSearchParams({
          email: 'user@example.com',
          password: 'CorrectPassword@1',
        }),
        redirect: 'manual',
      });
      const cookie =
        res.headers
          .getSetCookie()
          .find((value) => value.startsWith('auth_token=')) ?? '';
      assert.match(cookie, /^auth_token=;/);
      assert.match(cookie, /Expires=Thu, 01 Jan 1970/);
      await res.text();
    });

    it('sends the auth cookie to the backend as a bearer token via the proxy', async () => {
      const res = await fetch(`${base}/api/echo`, {
        headers: { cookie: 'other=1; auth_token=admin.jwt.token' },
      });
      assert.equal(
        ((await res.json()) as { auth: string }).auth,
        'Bearer admin.jwt.token',
      );
    });

    for (const email of ['unknownrole@example.com', 'norole@example.com']) {
      it(`shows an error and stays on login for an unknown role (${email})`, async () => {
        const errorLog = vi
          .spyOn(console, 'error')
          .mockImplementation(() => {});
        try {
          const res = await submit(email, 'password');
          assert.equal(res.status, 403);
          assert.equal(res.headers.get('location'), null);
          assert.match(
            await res.text(),
            /role="alert">Your account role is not recognised\./,
          );
        } finally {
          errorLog.mockRestore();
        }
      });
    }

    it('logs cancellation failures and renders the existing backend error', async () => {
      const cancellationError = new Error('Unable to cancel response');
      const upstream = new Response(
        new ReadableStream({
          cancel: () => Promise.reject(cancellationError),
        }),
        { status: 500 },
      );
      const originalFetch = fetch;
      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(upstream);
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const res = await originalFetch(`${base}/login`, {
          method: 'POST',
          headers: { origin: base },
          body: new URLSearchParams({
            email: 'user@example.com',
            password: 'password',
          }),
          redirect: 'manual',
        });
        assert.equal(res.status, 502);
        assert.match(await res.text(), /Unable to reach the server\./);
        assert.deepEqual(errorLog.mock.calls, [
          ['Unable to reach the backend login API:', cancellationError],
        ]);
      } finally {
        fetchMock.mockRestore();
        errorLog.mockRestore();
      }
    });

    it('sends credentials from the frontend server to the backend and redirects', async () => {
      const res = await submit(' user@example.com ', 'CorrectPassword@1');
      assert.equal(res.status, 303);
      assert.equal(res.headers.get('location'), '/');
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.deepEqual(loginRequests.at(-1), {
        method: 'POST',
        body: { email: 'user@example.com', password: 'CorrectPassword@1' },
        contentType: 'application/json',
      });
      assert.doesNotMatch(await res.text(), /user-1|CorrectPassword/);
    });

    for (const email of ['user@example.com', 'unknown@example.com']) {
      it(`renders an error for invalid credentials (${email})`, async () => {
        const res = await submit(email, 'WrongPassword@1');
        assert.equal(res.status, 401);
        assert.equal(res.headers.get('location'), null);
        const html = await res.text();
        assert.match(html, /role="alert">Incorrect email or password\./);
        assert.ok(html.includes(`value="${email}"`));
        assert.doesNotMatch(html, /WrongPassword@1/);
      });
    }

    it('escapes the email when re-rendering and never repopulates the password', async () => {
      const res = await submit(
        '"><script>alert(1)</script>',
        'WrongPassword@1',
      );
      const html = await res.text();
      assert.equal(res.status, 401);
      assert.doesNotMatch(html, /<script>|WrongPassword@1/);
      assert.match(html, /&lt;script&gt;/);
    });

    it('rejects empty or oversized credentials without calling the backend', async () => {
      const count = loginRequests.length;
      for (const [email, password] of [
        ['', 'password'],
        ['user@example.com', ''],
        ['a'.repeat(255), 'password'],
        ['user@example.com', 'a'.repeat(129)],
      ] as const) {
        const res = await submit(email, password);
        assert.equal(res.status, 400);
        assert.match(
          await res.text(),
          /Please enter your email and password\./,
        );
      }
      assert.equal(loginRequests.length, count);
    });

    it('rejects JSON rather than accepting a browser API submission', async () => {
      const count = loginRequests.length;
      const res = await fetch(`${base}/login`, {
        method: 'POST',
        headers: { origin: base, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'user@example.com',
          password: 'password',
        }),
      });
      assert.equal(res.status, 415);
      assert.equal(loginRequests.length, count);
      assert.match(await res.text(), /Please submit the login form\./);
    });

    it('rejects cross-origin login submissions without calling the backend', async () => {
      const count = loginRequests.length;
      const res = await fetch(`${base}/login`, {
        method: 'POST',
        headers: {
          origin: 'https://attacker.example',
          cookie: 'auth_token=admin.jwt.token',
        },
        body: new URLSearchParams({
          email: 'user@example.com',
          password: 'CorrectPassword@1',
        }),
        redirect: 'manual',
      });
      assert.equal(res.status, 403);
      assert.equal(loginRequests.length, count);
      assert.equal(res.headers.get('set-cookie'), null);
      await res.text();
    });

    it('accepts same-origin HTTPS behind the configured proxy but rejects other origins', async () => {
      const server = createServer(
        createApp(BACKEND_ORIGIN, {
          jwtSecret: TEST_JWT_SECRET,
          trustProxy: true,
        }),
      );
      const proxyBase = await listen(server);
      try {
        const submitThroughProxy = (origin: string) =>
          fetch(`${proxyBase}/login`, {
            method: 'POST',
            headers: {
              origin,
              'x-forwarded-proto': 'https',
            },
            body: new URLSearchParams({
              email: 'user@example.com',
              password: 'CorrectPassword@1',
            }),
            redirect: 'manual',
          });

        const allowed = await submitThroughProxy(
          proxyBase.replace('http:', 'https:'),
        );
        assert.equal(allowed.status, 303, await allowed.clone().text());
        assert.equal(loginRequests.length, 1);
        await allowed.text();

        const denied = await submitThroughProxy('https://attacker.example');
        assert.equal(denied.status, 403);
        assert.equal(loginRequests.length, 1);
        await denied.text();
      } finally {
        await close(server);
      }
    });

    it('ignores a forwarded protocol when proxy trust is not enabled', async () => {
      const res = await fetch(`${base}/login`, {
        method: 'POST',
        headers: {
          origin: base.replace('http:', 'https:'),
          'x-forwarded-proto': 'https',
        },
        body: new URLSearchParams({
          email: 'user@example.com',
          password: 'CorrectPassword@1',
        }),
        redirect: 'manual',
      });
      assert.equal(res.status, 403);
      assert.equal(loginRequests.length, 0);
      await res.text();
    });

    it('renders a safe error when the backend fails', async () => {
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const res = await submit('unavailable@example.com', 'password');
        assert.equal(res.status, 502);
        const html = await res.text();
        assert.match(html, /Unable to log in\. Please try again later\./);
        assert.doesNotMatch(html, /Private backend error/);
        assert.equal(errorLog.mock.calls.length, 1);
      } finally {
        errorLog.mockRestore();
      }
    });

    it('renders an error when the backend cannot be reached', async () => {
      const connectionError = new TypeError('fetch failed');
      vi.mocked(globalThis.fetch).mockRejectedValueOnce(connectionError);
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const res = await fetch(`${base}/login`, {
          method: 'POST',
          headers: { origin: base },
          body: new URLSearchParams({
            email: 'user@example.com',
            password: 'password',
          }),
          redirect: 'manual',
        });
        assert.equal(res.status, 502);
        assert.match(await res.text(), /Unable to reach the server\./);
        assert.deepEqual(errorLog.mock.calls, [
          ['Unable to reach the backend login API:', connectionError],
        ]);
      } finally {
        errorLog.mockRestore();
      }
    });
  });

  describe('GET /register', () => {
    it('serves the register page as html', async () => {
      const res = await fetch(`${base}/register`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /text\/html/);
      assert.match(await res.text(), /<html/i);
    });
  });

  describe('basket (server-rendered, no JavaScript)', () => {
    const product = BASKET_PRODUCT;
    const productPath = `/basket/items/${encodeURIComponent(product.id)}`;

    function post(
      path: string,
      cookies: string,
      form: Record<string, string> = {},
    ) {
      return fetch(`${base}${path}`, {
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

    async function getBasketPage(cookies: string, path = '/basket') {
      const res = await fetch(`${base}${path}`, {
        headers: { cookie: cookies },
      });
      return { res, html: await res.text() };
    }

    it('renders an empty basket page with only the shared navigation script', async () => {
      const { res, html } = await getBasketPage('');
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /text\/html/);
      assert.equal(
        res.headers.get('referrer-policy'),
        'strict-origin-when-cross-origin',
      );
      assert.match(
        html,
        /<h1 id="basket-heading" tabindex="-1">Your basket<\/h1>/,
      );
      assert.match(html, /Your basket is empty\./);
      assertOnlySharedNavigationScript(withoutAccessibilityMenu(html));
    });

    it('adds, updates and removes items with form posts and redirects', async () => {
      let cookies = '';

      const added = await post('/basket/items', cookies, {
        productId: product.id,
      });
      assert.equal(added.status, 303);
      assert.equal(added.headers.get('location'), '/basket');
      cookies = updateCookies(cookies, added);
      assert.match(cookies, /basket_id=/);

      let page = await getBasketPage(cookies);
      cookies = updateCookies(cookies, page.res);
      assert.match(
        page.html,
        new RegExp(`${product.name} added to your basket`),
      );
      assert.match(page.html, /<span class="basket-quantity__value">1<\/span>/);

      const increased = await post(productPath, cookies, { change: '1' });
      assert.equal(increased.status, 303);
      assert.equal(
        increased.headers.get('location'),
        `/basket?focus=${encodeURIComponent(`${product.id}:increase`)}`,
      );
      page = await getBasketPage(
        cookies,
        increased.headers.get('location') ?? '/basket',
      );
      assert.match(page.html, /<span class="basket-quantity__value">2<\/span>/);
      assert.match(
        page.html,
        /aria-label="Increase quantity of Swaggy Jeans" autofocus/,
      );
      assert.match(page.html, /Total \(2 items\)/);

      const home = await (
        await fetch(`${base}/`, { headers: { cookie: cookies } })
      ).text();
      assert.match(
        home,
        /<span class="basket-badge" aria-hidden="true">2<\/span>/,
      );

      const checkout = await post('/basket/checkout', cookies);
      assert.equal(checkout.status, 303);
      assert.equal(checkout.headers.get('location'), '/checkout');
      const checkoutPage = await fetch(`${base}/checkout`, {
        headers: { cookie: cookies },
      });
      const checkoutHtml = await checkoutPage.text();
      assert.equal(checkoutPage.status, 200);
      assert.match(checkoutHtml, /<h1 id="checkout-heading">Checkout<\/h1>/);
      // Guests are asked to log in first, and their basket is kept.
      assert.match(checkoutHtml, /Log in to check out/);
      assert.match(checkoutHtml, /Your basket: 2 items, £49\.98/);
      assertOnlySharedNavigationScript(withoutAccessibilityMenu(checkoutHtml));

      const removed = await post(`${productPath}/remove`, cookies);
      assert.equal(removed.status, 303);
      cookies = updateCookies(cookies, removed);
      page = await getBasketPage(
        cookies,
        removed.headers.get('location') ?? '/basket',
      );
      assert.match(
        page.html,
        new RegExp(`${product.name} removed from your basket`),
      );
      assert.match(page.html, /Your basket is empty\./);
      assert.match(
        page.html,
        /<h1 id="basket-heading" tabindex="-1" autofocus>/,
      );
    });

    it('does not open checkout for an empty basket', async () => {
      const added = await post('/basket/items', '', { productId: product.id });
      const cookies = updateCookies('', added);
      const removed = await post(`${productPath}/remove`, cookies);
      assert.equal(removed.status, 303);
      const checkout = await post('/basket/checkout', cookies);
      assert.equal(checkout.status, 303);
      assert.equal(checkout.headers.get('location'), '/basket');
      const { html } = await getBasketPage(updateCookies(cookies, checkout));
      assert.match(html, /Your basket is empty\./);
    });

    it('shows the backend message when a product cannot be added', async () => {
      const res = await post('/basket/items', '', {
        productId: 'not-a-product',
      });
      assert.equal(res.status, 303);
      const { html } = await getBasketPage(updateCookies('', res));
      assert.match(html, /That product is not available\./);
    });

    it('starts again when the saved basket no longer exists', async () => {
      const { res, html } = await getBasketPage(`basket_id=${randomUUID()}`);
      assert.match(html, /We could not find your previous basket/);
      assert.match(res.headers.getSetCookie().join(), /basket_id=;/);
    });

    it('rejects form posts from other sites', async () => {
      const res = await fetch(`${base}/basket/items`, {
        method: 'POST',
        headers: {
          origin: 'https://evil.example',
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ productId: product.id }),
      });
      assert.equal(res.status, 403);
    });
  });

  describe('GET /products', () => {
    it('renders products returned by the backend API', async () => {
      const res = await fetch(`${base}/products`);
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.match(html, /Backend Product/);
      assert.match(html, /Test category/);
      assert.doesNotMatch(html, /Studio Wireless Headphones/);
    });

    it('removes search while keeping the product count', async () => {
      const html = await (await fetch(`${base}/products`)).text();
      assert.doesNotMatch(
        html,
        /productSearch|search-field|data-search|noSearchResults/,
      );
      assert.match(html, /10 products/);
    });

    it('tags product cards and links View details to each product page, with no scripts', async () => {
      const html = await (await fetch(`${base}/products`)).text();
      assert.equal(
        (html.match(/data-product-card data-category=/g) ?? []).length,
        10,
      );
      assert.match(
        html,
        /<a class="button button-secondary" href="\/products\/database-product" aria-label="View details of Backend Product">View details/,
      );
      assert.deepEqual(html.match(/<dialog\b[^>]*>/g), [
        '<dialog class="astra" aria-labelledby="astra-title" aria-describedby="astra-poem">',
      ]);
      assertOnlySharedNavigationScript(withoutAccessibilityMenu(html));
      assert.doesNotMatch(html, /data-category-filter/);
    });

    it('shows stock quantities and disables unavailable products', async () => {
      const html = await (await fetch(`${base}/products`)).text();
      const cards = [
        ...html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/g),
      ].map((match) => match[1] as string);
      assert.equal(cards.length, 10);
      for (const [index, card] of cards.entries()) {
        const form = card.match(
          /<form action="\/basket\/items" method="post">([\s\S]*?)<\/form>/,
        )?.[1];
        assert.ok(form, 'each product has an Add to basket form');
        assert.match(
          form,
          /<input type="hidden" name="productId" value="[^"]+" \/>/,
        );
        const button = form.match(/<button\b[^>]*>/)?.[0];
        assert.ok(button);
        assert.match(button, /type="submit"/);
        if (index === 0 || index === 2) {
          assert.match(card, index === 0 ? /12 in stock/ : /7 in stock/);
          assert.doesNotMatch(button, /\bdisabled\b/);
        } else {
          assert.match(
            card,
            index === 1 ? /Out of stock/ : /Stock unavailable/,
          );
          assert.match(button, /\bdisabled\b/);
        }
      }
    });
  });

  describe('GET /unavailable', () => {
    it('serves the unavailable page with 503', async () => {
      const res = await fetch(`${base}/unavailable`);
      assert.equal(res.status, 503);
      assert.match(res.headers.get('content-type') ?? '', /text\/html/);
    });
  });

  it.each([
    ['/', 200],
    ['/assets/styles.css', 200],
    ['/api/echo', 201],
    ['/unavailable', 503],
  ])(
    'disables camera, microphone and geolocation on %s',
    async (path, status) => {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, status);
      assert.equal(
        res.headers.get('permissions-policy'),
        'camera=(), microphone=(), geolocation=()',
      );
      await res.arrayBuffer();
    },
  );

  it.each([
    ['/', 200],
    ['/assets/styles.css', 200],
    ['/client/script.js', 200],
    ['/unavailable', 503],
  ])(
    'sets the X-Content-Type-Options header to nosniff on %s',
    async (path, status) => {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, status);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      await res.arrayBuffer();
    },
  );

  describe('GET /health', () => {
    it('returns status ok and numeric uptime', async () => {
      const res = await fetch(`${base}/health`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as { status: string; uptime: number };
      assert.equal(body.status, 'ok');
      assert.equal(typeof body.uptime, 'number');
    });
  });

  describe('static assets', () => {
    for (const [path, type] of [
      ['/assets/styles.css', /text\/css/],
      ['/assets/login.css', /text\/css/],
      ['/client/login.js', /javascript/],
      ['/client/script.js', /javascript/],
      ['/assets/register.css', /text\/css/],
      ['/client/register.js', /javascript/],
      ['/assets/basket.css', /text\/css/],
      ['/assets/admin.css', /text\/css/],
      ['/client/adminDashboard.js', /javascript/],
      ['/client/adminCustomers.js', /javascript/],
      ['/client/adminCustomerDetail.js', /javascript/],
      ['/assets/support.css', /text\/css/],
      ['/client/support.js', /javascript/],
    ] as const) {
      it(`serves ${path}`, async () => {
        const res = await fetch(`${base}${path}`);
        assert.equal(res.status, 200);
        assert.match(res.headers.get('content-type') ?? '', type);
      });
    }

    it('returns 404 for unknown paths', async () => {
      const res = await fetch(`${base}/does-not-exist`);
      assert.equal(res.status, 404);
      assert.equal(res.headers.has('x-powered-by'), false);
    });
  });

  describe('page references', () => {
    for (const page of [
      '/',
      '/login',
      '/register',
      '/basket',
      '/search?q=shirt',
      '/products/hoodie-1',
      '/unavailable',
      '/admin',
      '/admin/customers',
      '/admin/customers/abc-123',
    ]) {
      it(`every local href/src on ${page} resolves`, async () => {
        const html = await (await fetch(`${base}${page}`)).text();
        const refs = [...html.matchAll(/\b(?:href|src)="([^"#]+)"/g)]
          .map((match) => match[1] as string)
          .filter((ref) => !/^[a-z][a-z0-9+.-]*:/i.test(ref));
        assert.ok(refs.length > 0);
        for (const ref of refs) {
          const res = await fetch(new URL(ref, `${base}${page}`), {
            redirect: 'manual',
          });
          // Protected pages redirect to the login page when logged out.
          const resolves =
            res.status === 200 ||
            res.status === 503 ||
            (res.status === 303 && res.headers.get('location') === '/login');
          assert.ok(
            resolves,
            `${page} references ${ref} which returned ${res.status}`,
          );
        }
      });
    }
  });

  describe('/api proxy', () => {
    it('only forwards same-origin spin requests', async () => {
      const backend = vi.mocked(globalThis.fetch);
      backend.mockResolvedValueOnce(new Response(null, { status: 401 }));
      const spin = (origin: string) =>
        fetch(`${base}/api/wheel/spins`, {
          method: 'POST',
          headers: { origin, 'content-type': 'application/json' },
          body: '{}',
        });
      assert.equal((await spin('https://other.example')).status, 403);
      assert.equal(backend.mock.calls.length, 0);
      assert.equal((await spin(base)).status, 401);
      assert.equal(backend.mock.calls.length, 1);
    });

    it('forwards GET requests, status, headers and multiple cookies', async () => {
      const res = await fetch(`${base}/api/echo`, {
        headers: { authorization: 'Bearer token' },
      });
      assert.equal(res.status, 201);
      assert.equal(res.headers.get('x-custom'), 'yes');
      assert.equal(res.headers.has('x-powered-by'), false);
      assert.deepEqual(res.headers.getSetCookie(), [
        'a=1; Path=/',
        'b=2; Path=/',
      ]);
      assert.deepEqual(await res.json(), {
        method: 'GET',
        body: '',
        auth: 'Bearer token',
      });
    });

    it('forwards POST request bodies', async () => {
      const res = await fetch(`${base}/api/echo`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'a@b.c' }),
      });
      const body = (await res.json()) as { method: string; body: string };
      assert.equal(body.method, 'POST');
      assert.equal(body.body, JSON.stringify({ email: 'a@b.c' }));
    });

    it('passes through upstream error statuses', async () => {
      const res = await fetch(`${base}/api/missing`);
      assert.equal(res.status, 404);
      assert.equal(await res.text(), 'nope');
    });

    it('returns 502 when the backend is unreachable', async () => {
      const connectionError = new TypeError('fetch failed');
      vi.mocked(globalThis.fetch).mockRejectedValueOnce(connectionError);
      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const res = await fetch(`${base}/api/anything`);
        assert.equal(res.status, 502);
        assert.deepEqual(await res.json(), {
          message: 'Unable to reach the backend API.',
        });
        assert.deepEqual(errorLog.mock.calls, [
          ['Unable to reach the backend API:', connectionError],
        ]);
      } finally {
        errorLog.mockRestore();
      }
    });
  });
});
