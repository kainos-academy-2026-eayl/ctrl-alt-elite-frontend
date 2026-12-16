import {
  createPreferencesMiddleware,
  createPreferencesRouter,
} from './i18n/preferences';
import './i18n/server';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import express, { type Express, type RequestHandler } from 'express';
import helmet from 'helmet';
import nunjucks from 'nunjucks';
import { AccountController } from './controllers/account-controller';
import { AdminController } from './controllers/admin-controller';
import { BasketController } from './controllers/basketController';
import { CatalogController } from './controllers/catalog-controller';
import { CheckoutController } from './controllers/checkoutController';
import { EntraLoginController } from './controllers/entra-login';
import { HomeController } from './controllers/home-controller';
import { LoginController } from './controllers/login';
import { ProductDetailController } from './controllers/productDetailController';
import { SearchController } from './controllers/searchController';
import { StatusController } from './controllers/status-controller';
import { SupportController } from './controllers/support-controller';
import { STRIPE_CHECKOUT_HOST } from './dtos/checkoutDto';
import { addI18nGlobals } from './i18n/templates';
import { errorHandler, renderErrorPage } from './middleware/errorHandler';
import {
  createApiRateLimit,
  createAuthRateLimit,
} from './middleware/rateLimit';
import { requestLogger } from './middleware/requestLogger';
import { requireSameOrigin } from './middleware/requireSameOrigin';
import { securityHeaders } from './middleware/securityHeaders';
import {
  addSiteNavigationGlobal,
  createSiteNavigationMiddleware,
} from './middleware/siteNavigation';
import { createAdminRouter } from './routes/admin';
import { createBasketRouter } from './routes/basketRouter';
import { createCheckoutRouter } from './routes/checkoutRouter';
import { AddressLookupService } from './services/addressLookupService';
import { BasketService } from './services/basketService';
import { CatalogService } from './services/catalog-service';
import { CheckoutService } from './services/checkoutService';
import { PostcodeService } from './services/postcodeService';
import { ProductService } from './services/productService';
import { ProductTranslationService } from './services/productTranslationService';
import { ProfileService } from './services/profile-service';
import { createApiProxy } from './util/apiProxy';
import { createCustomerGuard } from './util/customerGuard';
import type { EntraConfig } from './util/entraConfig';
import { LoginSession } from './util/loginSession';

const VIEWS_DIRECTORY = fileURLToPath(
  new URL('../src/views/', import.meta.url),
);
const PACKAGE_JSON_PATH = fileURLToPath(
  new URL('../package.json', import.meta.url),
);
const ASSETS_DIRECTORY = fileURLToPath(
  new URL('../src/assets/', import.meta.url),
);
const CLIENT_DIRECTORY = fileURLToPath(
  new URL('../dist/public/client/', import.meta.url),
);

async function readAppVersion(): Promise<string> {
  try {
    const manifest: unknown = JSON.parse(
      await readFile(PACKAGE_JSON_PATH, 'utf8'),
    );
    if (
      typeof manifest === 'object' &&
      manifest !== null &&
      'version' in manifest &&
      typeof manifest.version === 'string'
    ) {
      return manifest.version;
    }
  } catch (error) {
    console.error('Unable to read the application version:', error);
  }
  return 'Unknown';
}

function parseProductImageOrigins(value: string | undefined): string[] {
  if (!value?.trim()) return [];

  return value.split(',').map((entry) => {
    const origin = entry.trim();
    const url = URL.parse(origin);
    if (!url || !/^https:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i.test(origin)) {
      throw new Error(
        'PRODUCT_IMAGE_ORIGINS must contain only comma-separated HTTPS origins',
      );
    }
    return url.origin;
  });
}

export interface AppOptions {
  jwtSecret?: string;
  productImageOrigins?: string;
  trustProxy?: boolean;
  /** Per-IP request limits. Only switch off in tests that share one app. */
  rateLimit?: boolean;
  staffEntra?: EntraConfig;
}

const noLimit: RequestHandler = (_req, _res, next) => next();

export function createApp(
  backendOrigin: string,
  {
    jwtSecret = process.env.JWT_SECRET,
    productImageOrigins = process.env.PRODUCT_IMAGE_ORIGINS,
    trustProxy = false,
    rateLimit = true,
    staffEntra,
  }: AppOptions = {},
): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet.referrerPolicy({ policy: 'strict-origin-when-cross-origin' }));
  app.use(helmet.xContentTypeOptions());
  app.use(requestLogger);
  app.use(securityHeaders);
  app.use(
    helmet.contentSecurityPolicy({
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        styleSrcAttr: ["'unsafe-inline'"],
        imgSrc: [
          "'self'",
          'data:',
          'blob:',
          ...parseProductImageOrigins(productImageOrigins),
        ],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'", `https://${STRIPE_CHECKOUT_HOST}`],
      },
    }),
  );
  if (trustProxy) {
    app.set('trust proxy', 1);
  }
  app.use((_req, res, next) => {
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=()',
    );
    next();
  });
  app.set('views', VIEWS_DIRECTORY);
  const customerTemplates = nunjucks.configure([VIEWS_DIRECTORY], {
    autoescape: true,
    express: app,
    noCache: process.env.NODE_ENV !== 'production',
  });
  addI18nGlobals(customerTemplates);
  addSiteNavigationGlobal(customerTemplates);
  app.set('view engine', 'njk');
  const loginSession = new LoginSession(jwtSecret);
  const loginController = new LoginController(
    backendOrigin,
    loginSession,
    !!staffEntra,
  );
  if (staffEntra && !jwtSecret)
    throw new Error('JWT_SECRET is required for Microsoft sign-in.');
  const entraController =
    staffEntra && jwtSecret
      ? new EntraLoginController(
          staffEntra,
          jwtSecret,
          backendOrigin,
          loginController,
        )
      : undefined;
  const basketService = new BasketService(backendOrigin);
  const basketController = new BasketController(basketService);
  const checkoutService = new CheckoutService(backendOrigin);
  const postcodeService = new PostcodeService();
  const profileService = new ProfileService(backendOrigin);
  const checkoutController = new CheckoutController(
    checkoutService,
    basketService,
    loginSession,
    postcodeService,
    profileService,
    new AddressLookupService(postcodeService),
  );

  // noCache is a loader option, so it must be set on the loader to take effect.
  const adminTemplates = new nunjucks.Environment(
    new nunjucks.FileSystemLoader(VIEWS_DIRECTORY, {
      noCache: process.env.NODE_ENV !== 'production',
    }),
    { autoescape: true },
  );
  addI18nGlobals(adminTemplates);
  addSiteNavigationGlobal(adminTemplates);

  const productService = new ProductService(backendOrigin);
  const catalogService = new CatalogService(backendOrigin);
  const homeController = new HomeController(
    backendOrigin,
    loginSession,
    adminTemplates,
    basketController,
    catalogService,
  );
  const accountController = new AccountController(
    loginSession,
    adminTemplates,
    profileService,
    checkoutService,
  );
  const supportController = new SupportController();
  const statusController = new StatusController(adminTemplates);
  const adminController = new AdminController(
    backendOrigin,
    adminTemplates,
    readAppVersion,
  );

  // One shared counter, so the login page and the API cannot be combined to
  // get extra password guesses.
  const authRateLimit = rateLimit ? createAuthRateLimit() : noLimit;
  app.use('/api', authRateLimit);
  app.use('/api', rateLimit ? createApiRateLimit() : noLimit);

  app.use('/api/profile', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') {
      res.setHeader('Cache-Control', 'no-store');
      next();
      return;
    }
    requireSameOrigin(req, res, next);
  });
  app.use('/api', createApiProxy(backendOrigin, loginSession));

  app.use('/assets', express.static(ASSETS_DIRECTORY));
  app.use('/client', express.static(CLIENT_DIRECTORY));
  app.use(
    '/product-catalog',
    express.static(
      fileURLToPath(new URL('../product_catalog/', import.meta.url)),
      { index: false },
    ),
  );
  // Every page after this point is shown in the visitor's language and
  // currency (static files and the API proxy above do not need them).
  app.use(
    createPreferencesMiddleware(new ProductTranslationService(backendOrigin)),
  );
  app.use('/preferences', createPreferencesRouter());
  for (const model of ['horse', 'john']) {
    app.get(`/${model}`, (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.render('model-viewer', { model });
    });
  }
  app.use(
    createSiteNavigationMiddleware({
      backendOrigin,
      loginSession,
      catalogService,
      getHeaderBasket: basketController.getHeaderBasket,
    }),
  );

  const catalogController = new CatalogController(catalogService);
  app.get('/products', catalogController.showProducts);

  const productDetailController = new ProductDetailController(
    catalogService,
    basketController.getHeaderBasket,
  );
  app.get('/products/:id', productDetailController.show);

  const searchController = new SearchController(
    productService,
    basketController.getHeaderBasket,
  );
  app.get('/search', searchController.show);

  app.get('/', homeController.show);
  app.get('/dashboard', homeController.redirectToDashboard);

  app.get('/login', loginController.show);
  if (entraController) {
    const entraRateLimit = rateLimit ? createApiRateLimit() : noLimit;
    app.get('/auth/microsoft', entraRateLimit, entraController.start);
    app.get(
      '/auth/microsoft/callback',
      entraRateLimit,
      entraController.callback,
    );
  }
  app.post(
    '/login',
    authRateLimit,
    requireSameOrigin,
    express.urlencoded({ extended: false, limit: '16kb' }),
    loginController.submit,
  );

  app.get('/profile', accountController.showProfile);
  app.post(
    '/profile',
    requireSameOrigin,
    express.urlencoded({ extended: false, limit: '16kb' }),
    accountController.saveProfile,
  );
  app.post('/logout', requireSameOrigin, accountController.logout);
  app.get('/register', accountController.showRegister);

  app.use('/checkout', createCheckoutRouter(checkoutController));
  app.use('/basket', createBasketRouter(basketController));

  app.use('/account', createCustomerGuard());
  app.get('/account/support', supportController.showList);
  app.get('/account/support/new', supportController.showNew);
  app.get('/account/support/:id', supportController.showDetail);

  app.use(
    '/admin',
    createAdminRouter(backendOrigin, adminController, loginSession),
  );

  app.get('/unavailable', statusController.showUnavailable);
  app.get('/health', statusController.health);

  // Any other address shows the site's own "page not found" page.
  app.use((_req, res) => renderErrorPage(res, 404));

  // Must be registered after every route so it catches their errors.
  app.use(errorHandler);

  return app;
}
