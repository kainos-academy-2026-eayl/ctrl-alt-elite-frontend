# Ctrl-Alt-Elite Frontend

The web frontend for Ctrl-Alt-Elite. A Node.js 22 / TypeScript Express service that serves the static pages and proxies `/api/*` requests to the backend.

Select the star beside the storefront footer copyright to open Astra 6.3’s
Corner. It combines localised lines into three-line poems in the browser,
without an AI service. Choose **Write another** for a fresh poem.

## Image vulnerability scan

[The CI workflow](.github/workflows/ci.yml) scans the built image with Trivy and
adds any fixable critical or high vulnerabilities to the job summary. Trivy
findings do not block the pipeline.

## Secret scanning

[The CI workflow](.github/workflows/ci.yml) runs a Gitleaks scan on the commits
in each pull request and fails if it finds a secret.

## Dependency updates

[Dependabot](.github/dependabot.yml) checks weekly for updates to npm
dependencies, GitHub Actions and the Dockerfile base image.

Dependabot PRs run the normal test, build and image scan jobs, but skip
preview-image publishing because Dependabot workflows do not receive ordinary
Actions secrets. The Playwright job needs `TEST_HARNESS_READ_TOKEN`, so add it
as a Dependabot secret for that job to pass on Dependabot PRs.

## CI image publishing

After a push to `main` passes the test, image-build and Playwright jobs, the
[CI workflow](.github/workflows/ci.yml) rebuilds the frontend image and pushes
it to Azure Container Registry with the commit SHA as its tag. A separate job
updates `latest`, serialises those updates and checks that the commit is still
the current `main` HEAD immediately before pushing. The published image is
rebuilt separately from the image smoke-tested in CI. Publishing does not
deploy the application.

For Azure Container Apps, set `TRUST_PROXY=true` to trust the single ingress
proxy's forwarded protocol when checking same-origin forms. Azure ingress
overwrites client-supplied `X-Forwarded-Proto`; only enable this setting behind
an ingress that does the same and prevents direct access to the app. It defaults
to `false` for local use. Publish the frontend image first, then configure the
Container App with the published commit-SHA image and `TRUST_PROXY=true`.
Verify login and another form submission after the new revision is deployed.

The workflow uses a frontend-specific Azure identity with OIDC authentication
and requires repository variables `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`,
`AZURE_SUBSCRIPTION_ID`, `ACR_CTRL` and `ACR_LOGIN_SERVER`. The identity needs
an appropriate federated credential for the repository's `main` branch and
push access to the registry. On an RBAC-only registry, `AcrPush` grants access
across the registry. Publishing is automatic and has no GitHub Environment
approval gate.

### Publishing a PR image

Add the `publish-image` label to a pull request from this repository to request
an image tagged `ctrl-alt-elite-frontend:pr-<PR-number>-<merge-SHA>`.
Fork pull requests cannot publish. The build job saves the smoke-tested image;
publishing downloads that image only after the build and Playwright jobs pass.
It does not update `latest` or deploy the application. New commits do not
automatically publish another PR image: remove and re-add the label to request one.

Unlike the existing automatic `main` publishing, PR publishing uses the
`pr-images` GitHub Environment. Before using it:

- Create that environment in repository settings, configure required reviewers,
  and allow pull request merge refs in its deployment rules.
- Add an Azure federated credential to the frontend identity with subject
  `repo:kainos-academy-2026-eayl/ctrl-alt-elite-frontend:environment:pr-images`.
  Match the issuer actually used by this organisation (including any enterprise
  customisation) and audience `api://AzureADTokenExchange`. If customised OIDC
  subjects are enabled, use the actual subject from the login logs instead.
  Keep the existing `main` branch credential.

| Route | What it does |
| --- | --- |
| `GET /` | Homepage ([src/views/homepage.njk](src/views/homepage.njk)). Products come from the backend `/api/products` catalogue (via [CatalogService](src/services/catalog-service.ts)) and are chosen by [homepage-products.ts](src/services/homepage-products.ts): "Featured products" is the first six in-stock products, and a looping CSS-only conveyor shows six other in-stock products picked at random on each visit, each linking to its product page. The products listed in [src/data/hiddenProducts.ts](src/data/hiddenProducts.ts) are never shown on the homepage. |
| `GET /login` | Nunjucks login page ([src/views/login.njk](src/views/login.njk)), rendered by the [server-side login controller](src/controllers/login.ts). Safe `returnTo` paths return users to their intended page after login, provided the destination matches their role. |
| `GET /register` | Registration page ([src/views/register.njk](src/views/register.njk)) |
| `GET /profile` | Signed-in profile ([src/views/profile.njk](src/views/profile.njk)). [AccountController](src/controllers/account-controller.ts) uses [ProfileService](src/services/profile-service.ts) to load saved username, names, email, address and phone from authenticated `GET /api/profile`. Username is display-only; email is the read-only login identifier. Older sessions without a backend token show a sign-in notice with editing disabled. Rejected authentication clears the session and redirects to login; API outages redirect to `/unavailable`. |
| `POST /profile` | Same-origin protected form save through backend `PATCH /api/profile`. Preserves submitted values on validation/conflict errors, refreshes the displayed account name without extending login expiry, and redirects after success. Optional address/phone/username fields may be cleared; first and last names are required. |
| `GET /basket` | Basket page, rendered on the server with no client-side JavaScript: [basketRouter](src/routes/basketRouter.ts) → [BasketController](src/controllers/basketController.ts) → [BasketService](src/services/basketService.ts) (calls the backend `/api/baskets`) → [basket.page.ts](src/views/basket.page.ts) → [basket.njk](src/views/basket.njk). The basket id is kept in an httpOnly `basket_id` cookie. |
| `GET /products/:id` | Product page, rendered on the server with no client-side JavaScript: [ProductDetailController](src/controllers/productDetailController.ts) → [CatalogService](src/services/catalog-service.ts) (calls the backend `/api/products/:id`) → [product-detail.page.ts](src/views/product-detail.page.ts) → [product-detail.njk](src/views/product-detail.njk). Has an "Add to Basket" form; unknown products show a 404 page. |
| `GET /search?q=` | Product search, rendered on the server with no client-side JavaScript: [SearchController](src/controllers/searchController.ts) → [ProductService](src/services/productService.ts) (calls the backend `/api/products/search`) → [search.page.ts](src/views/search.page.ts) → [search.njk](src/views/search.njk). Results have "Add to Basket" forms and a **Filter & sort** dropdown (see below). |
| `GET /horse` | Submit `horse.` (including the full stop) in product search to meet the Three.js horse. Drag to rotate, scroll or pinch to zoom, and tap to pause or resume. Hold to pet, or use the walk, pet, feed and reset controls. With the horse focused, use the arrow keys and `+`/`-` to adjust the view. Reduced motion starts paused. WebGL 2 renders the procedural model at up to 4K UHD (3840×2160), with a simpler SVG version on other browsers. |
| `GET /products` | Product catalogue ([product.njk](src/views/product.njk)), loaded from the backend `/api/products` by [CatalogController](src/controllers/catalog-controller.ts). Has the same **Filter & sort** dropdown as search, and **View details** links to each product page. |
| `POST /basket/items` | "Add to Basket" form (`productId`), then redirects to `/basket` |
| `POST /basket/items/:productId` | Quantity +/− form (`change` = `1` or `-1`), then redirects to `/basket` |
| `POST /basket/items/:productId/remove` | Remove form, then redirects to `/basket` |
| `POST /basket/checkout` | Verifies the saved basket and redirects to `/checkout` |
| `GET /checkout` | Checkout, rendered on the server with no client-side JavaScript: [checkoutRouter](src/routes/checkoutRouter.ts) → [CheckoutController](src/controllers/checkoutController.ts) → [CheckoutService](src/services/checkoutService.ts) (calls the backend `/api/account`, `/api/delivery-options`, `/api/payment-methods` and `/api/orders`) → [checkout.page.ts](src/views/checkout.page.ts) → [checkout.njk](src/views/checkout.njk). Anyone without a login session sees only **Log in** (`/login?returnTo=/checkout`) and **Create an account** buttons, because orders are paid from the account's credit balance or by card. Logged-in customers go through three steps, starting with an empty form: 1. their details and home address, 2. delivery (standard 3–5 days, express 1–2 days, or one of three collection points), 3. payment, then **Checkout**. Payment is from their credit balance or, when the backend has Stripe configured, by debit or credit card on Stripe's hosted Checkout page (card details never reach this site). |
| `POST /checkout` | Every checkout step. The form posts all fields each time (earlier steps as hidden inputs), with `action` set to `find-address`, `use-address`, `continue-to-delivery`, `edit-details`, `continue-to-payment`, `edit-delivery`, `apply-discount`, `remove-discount` or `place-order`. Postcodes must really exist: [PostcodeService](src/services/postcodeService.ts) checks them with [postcodes.io](https://postcodes.io) (free, no API key; only the postcode is sent). **Find address** lists six made-up addresses (house numbers on a street generated from the postcode) in the postcode's real town, from [AddressLookupService](src/services/addressLookupService.ts). These are demo data, not real addresses; customers can still type their address in instead. Email addresses and UK phone numbers are checked before the customer can continue, and again by the backend. Placing a credit order clears the `basket_id` cookie and redirects to the confirmation. Placing a card order redirects to Stripe and keeps the basket until the payment is confirmed. Simultaneous submissions for one basket share the same in-process order request. |
| `GET /checkout/payment/complete?orderId=` | Where Stripe returns the customer after paying. Asks the backend to check the payment with Stripe, then clears the basket and redirects to the confirmation (which says if the payment is still being confirmed). A cancelled order goes back to the basket with a notice instead. |
| `GET /checkout/payment/cancelled?orderId=` | Where Stripe returns the customer who leaves without paying. The backend closes the Stripe session and cancels the unpaid order, releasing its stock, and the customer returns to their kept basket with a notice. If the payment went through after all, they see the confirmation. |
| `GET /checkout/confirmation/:orderId` | Order confirmation ([order-confirmation.njk](src/views/order-confirmation.njk)): says the order was successful and shows the order number, items, delivery, address and remaining credit balance (or "Paid by card"; unpaid card orders say the payment is being confirmed or was not completed). Only the customer who placed the order can see it. |
| `GET /admin` | Admin dashboard shell ([src/views/admin/dashboard.njk](src/views/admin/dashboard.njk)), Admin role only. [adminDashboard.ts](src/client/adminDashboard.ts) loads live customer figures in the browser. |
| `GET /admin/customer-service` | Customer Service dashboard ([customer-service-dashboard.njk](src/views/admin/customer-service-dashboard.njk)) linking to Customers, Orders, Support Tickets and Settings. Customer Service role only; other staff are redirected to their own dashboard. |
| `GET /dashboard` | Target of the **Dashboard** option in the homepage Account menu (staff only). Redirects staff to the dashboard of their role, and visitors to `/login`. |
| `GET /admin/customers` | Customer list shell. [adminCustomers.ts](src/client/adminCustomers.ts) reads `q`, `email`, `sort` and `page` from the URL and loads, searches, sorts and paginates customers from the backend. |
| `GET /admin/customers/:id` | Customer details shell. [adminCustomerDetail.ts](src/client/adminCustomerDetail.ts) loads the customer from the backend. |
| `GET /admin/settings` | Settings page ([settings.njk](src/views/admin/settings.njk)): profile (name, email, role) rendered by the server, a dark mode toggle and dashboard widget choices saved in the browser's `localStorage` ([adminPreferences.ts](src/client/adminPreferences.ts) applies them on every admin page), and system information whose backend and database status [adminSettings.ts](src/client/adminSettings.ts) loads in the browser. |
| `GET /admin/support` | Support ticket list shell ([support.njk](src/views/admin/support.njk)). [adminSupport.ts](src/client/adminSupport.ts) loads every ticket (ID, customer name, subject, category, status, date created) and applies `q` (ticket ID, customer name or subject), `status` and `category` from the URL. |
| `GET /admin/support/:id` | Ticket details (subject, category, description, customer, date created, status) with a status form and a comment thread (refreshes every 10 seconds; read-only once the ticket is closed). [adminSupportDetail.ts](src/client/adminSupportDetail.ts) loads the ticket, saves status changes and posts replies. |
| `GET /admin/inventory` | Product list shell (menu label **Products**), Admin role only |
| `GET /admin/inventory/new` | Add-product form shell, Admin role only |
| `GET /admin/inventory/:id` | Edit-product form shell, Admin role only |
| `GET /admin/stock/dashboard` | Inventory Dashboard shell ([stock-dashboard.njk](src/views/admin/stock-dashboard.njk)), Inventory Manager (`INVENTORY_MANAGEMENT`) role only and its landing page; other staff are redirected to their own dashboard. [adminStockDashboard.ts](src/client/adminStockDashboard.ts) loads the summary cards and low-stock table from `GET /api/admin/inventory/dashboard`. |
| `GET /admin/stock` | Inventory list shell ([stock.njk](src/views/admin/stock.njk)), Inventory Manager and Admin only. [adminStockList.ts](src/client/adminStockList.ts) lists every product with name search, a status filter (`status`), a low-stock-only toggle (`low`), inline stock and threshold editing, and an out-of-stock toggle with confirmation and undo, using the `/api/admin/inventory` endpoints. |
| `GET /admin/{orders,reports}` | "Coming soon" placeholders |
| `GET /account/support` | Customer support dashboard shell ([support.njk](src/views/support.njk)): lists the customer's tickets with ID, subject, status and created date. Requires a login cookie, otherwise redirects to `/login`. |
| `GET /account/support/new` | Create-ticket form (subject, category, description) with validation that blocks empty submissions |
| `GET /account/support/:id` | Ticket details (subject, description, created date, status) and a comment thread to reply to support (refreshes every 10 seconds; read-only once the ticket is closed). [support.ts](src/client/support.ts) loads and submits tickets in the browser. |
| `GET /unavailable` | Fallback page, served with `503`. Pages redirect here if they cannot be loaded. |
| `GET /assets/*` | Stylesheets from [src/assets/](src/assets) |
| `GET /client/*` | Browser scripts, compiled from [src/client/](src/client) TypeScript into `dist/public/client/` |
| `/api/*` | Proxied to `BACKEND_ORIGIN` |
| `GET /health` | Service status and uptime |

**Spin to win** opens on the first homepage visit in a tab. Use the close button
or press **Escape** to dismiss it. The button beside **Shop all** reopens it.
Guests can register or log in; registration does not sign them in. After
logging in, choose **Spin to win** to reopen the wheel.
Staff do not see it. The tab remembers only that the invitation was shown.

Opening the wheel as a customer checks `GET /api/wheel`. Only **Spin the wheel**
sends `POST /api/wheel/spins` with `{}` through the same-origin proxy. The
backend chooses the prize and issues a code valid for ten minutes. Reopening
shows the existing code and remaining time without replaying the celebration.
An expired, unused code can be replaced; reserved and redeemed codes block a
new spin.

Choose **Copy code**, then open **Add a discount code** in checkout step 3
(Payment). Paste the code and choose **Apply**. The server asks
`POST /api/orders/discount` for the saving and updates the total and available
payment options. **Remove** restores the original price. Neither action spends
the code. Percentages apply to items only. Free delivery covers the £4.99
express fee; standard delivery and collection are already free.

Place the order before the ten minutes are up. Checkout checks the code and
total again before paying. Credit spends the reward immediately. A Stripe
order reserves it until payment succeeds or the unpaid order is cancelled,
fails or expires. Release does not restart the timer. The confirmation shows
the saving and actual GBP total. Each account can redeem only one wheel code.

Profile pictures are loaded, previewed, uploaded and removed by the existing
[browser script](src/client/script.ts). Uploads go through the authenticated
API proxy as raw JPG, PNG or WebP bytes (20 MiB and 16 megapixels maximum).
Picture changes are saved separately from the details form. The homepage dropdown
loads the current display name and picture, with a default avatar when no picture
is saved and an explicit notice if profile data cannot be loaded.
JavaScript is required for picture changes, but the details form works without it.
The backend profile contact-details migration must be applied before using these
fields; email cannot be changed through the profile API.

### Login flow

Nunjucks is registered as Express's `.njk` view engine in [src/app.ts](src/app.ts),
with templates loaded from `src/views/` and automatic HTML escaping enabled.
Controllers render templates through `res.render()`.

The login view extends [src/views/layout.njk](src/views/layout.njk), which owns
the shared head, header, main wrapper and footer. New Nunjucks pages can extend
this layout and override the title, description, styles, bodyClass, navigation,
content and scripts blocks. Pass `currentYear` when rendering for the footer.

The browser submits the login form to `POST /login` as URL-encoded form data.
The frontend controller calls `BACKEND_ORIGIN/api/auth/login` with JSON.
Microsoft Entra staff sign-in is optional and disabled by default. When enabled
on both services, staff use **Sign in with Microsoft**, while customers retain
the form below. Entra determines when MFA is required; the tenant administrator
must configure and verify the relevant policies. The site still controls staff
permissions and only accepts explicitly linked Microsoft identities.
Staff sign-in requests fresh Microsoft authentication each time. Logging out
clears the website session but does not sign the user out of other Microsoft apps.

For local testing, configure `ENTRA_STAFF_ENABLED`, `ENTRA_TENANT_ID`,
`ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET`, and `ENTRA_REDIRECT_URI` as described
in the [backend rollout instructions](../ctrl-alt-elite-backend/README.md).
The redirect URI must exactly match the app registration; non-local callbacks
must use HTTPS. Keep client secrets out of the repository and logs. A real Entra
login and production rollout have not yet been verified.
A successful backend response produces a `303` redirect based on its `role`:
`ADMIN` goes to `/admin`, `CUSTOMER_SERVICE` goes to `/admin/customer-service`
and `CUSTOMER` goes to `/`. A missing or unknown role
renders the login page with an error.

Staff roles are defined in [staffRoles.ts](src/util/staffRoles.ts): each role has
a dashboard path, template and a list of permissions (`dashboard`, `orders`,
`customers`, `support`, `inventory`, `reports`, `settings`). The admin guard asks
the backend for the signed-in user's role (`/api/admin/profile`) and every
`/admin` route then checks the role's permissions, so the sidebar and the
reachable routes only include what the role may use. Adding a role (Finance,
Super Admin, ...) means adding one entry to `STAFF_ROLES`, a dashboard template
and a dashboard route. A role the portal does not know is denied.
Incorrect credentials render the login page with an error and retain the email,
but never the password. Backend failures also render an error.
Login submission does not require browser JavaScript. An optional browser script
adds an eye-icon button inside the password field with a Show password / Hide
password accessible label; without JavaScript the password
stays masked and the button stays hidden. This verifies credentials only; it
does not establish a persistent session or protect the homepage.

Server-side controllers live in `src/controllers/` and are not bundled for the
browser. Browser scripts live in `src/client/`; registration still uses its
existing browser script and API proxy.

## Saved details at checkout

The details step offers **Use my profile details** and **Enter different
details**, using ordinary form posts so both work without JavaScript.
Checkout POST responses load the same authenticated navigation as GET pages,
so changing details or moving between steps does not show guest account links.
`use-profile-details` loads the signed-in customer's existing `GET /api/profile`
through [ProfileService](src/server/services/profile-service.ts), replacing the
name, email, phone and address fields only when explicitly requested. Customers
can edit the result for this order; checkout never updates their profile.

The frontend supports an optional `town` profile API field (`string` or `null`).
The profile page includes a town/city input with a 60-character limit, and
checkout fills it from the saved profile when available. Existing APIs that
omit `town` remain supported: the profile input is disabled with an availability
notice, and customers can enter town/city at checkout as before. Once the backend
returns `town` (including `null` for an empty value), the input becomes editable
and is submitted to the existing profile PATCH endpoint. Backend persistence,
validation and a database migration are still required; none are implemented
by this frontend change.

Missing or invalid saved details are checked using the same checkout validation as
manual entries, including checkout's stricter address and phone limits.
Switching to manual entry keeps existing values so edits are not lost. The
`detailsSource` form field preserves the selection through validation and each
checkout step; it is not an identity or authorization field.

Profile failures are logged and show a message without discarding entered
values or preventing manual checkout. Expired profile authentication clears
the login cookies and returns the customer to login. No backend or database
changes are needed.

## Requirements

| Tool | Version | Notes |
| --- | --- | --- |
| [nvm](https://github.com/nvm-sh/nvm) | latest | Required. Manages your Node version per project. |
| Node.js | 22.15+ | Pinned in [.nvmrc](.nvmrc). Install it with nvm, not with a system installer. |
| npm | 10+ | Ships with Node 22. |

Install nvm, then from the repository root run:

```sh
nvm install   # reads .nvmrc and installs Node 22
nvm use       # switches this shell to Node 22
```

Run `nvm use` every time you open a new terminal in this project, or configure your shell to do it automatically. Using a different Node version may cause confusing build failures.

Verify you are on the right version:

```sh
node -v   # should print v22.x.x
```

## Quick start

```sh
nvm use
npm ci             # install exact dependency versions from package-lock.json
cp .env.example .env
npm run dev        # start the service with hot reload
```

Then in another terminal:

```sh
curl http://localhost:3000/health
# {"status":"ok","uptime":1.234}
```

Use `npm ci` rather than `npm install`. It installs the exact versions recorded in `package-lock.json`, so everyone on the team runs identical dependencies. Use `npm install` only when you are deliberately adding or upgrading a package.

## Scripts

| Script | Command | What it does |
| --- | --- | --- |
| `npm run dev` | `build:client` then `node --use-system-ca --import tsx --watch src/index.ts` | Compiles the browser scripts once, then runs the service from TypeScript source with the system CA store and restarts on file changes. Use this while developing. |
| `npm run dev:client` | `build:css` then `esbuild … --watch` | Rebuilds browser scripts when `src/client/*.ts` changes. Run it in another terminal alongside `npm run dev`. |
| `npm run dev:css` | `tailwindcss … --watch` | Rebuilds the dashboard Tailwind stylesheet when its template or input CSS changes. Run it in another terminal alongside `npm run dev`. |
| `npm run typecheck` | `tsc` and `tsc -p tsconfig.client.json` | Checks types without emitting files: the server code and tests, then the browser scripts (which use DOM types). |
| `npm run build:css` | `tailwindcss` | Compiles the admin Tailwind utilities into `dist/public/client/admin-tailwind.css`. |
| `npm run build:client` | `build:css` then `esbuild` | Builds the admin stylesheet and compiles browser JavaScript in `dist/public/client/`. Runs automatically before `build` and `test`. |
| `npm run build` | typecheck, `build:client`, then `esbuild` | Type-checks, compiles the browser scripts, then bundles the service into `dist/index.js` for production. |
| `npm start` | `node --use-system-ca dist/index.js` | Runs the built output with the system CA store. Requires `npm run build` first. |
| `npm run lint` | `biome check .` | Lints and checks formatting/import order with [Biome](https://biomejs.dev/). Reports issues without changing files. |
| `npm run lint:fix` | `biome check --write .` | Runs Biome and applies every safe fix it can (formatting, import order, safe lint fixes). |
| `npm run format` | `biome format --write .` | Formats files with Biome only (no lint rules or import sorting). |
| `npm test` | `vitest run --passWithNoTests` | Runs the route, static asset, link and proxy tests (`*.test.ts`) with [Vitest](https://vitest.dev/). Also runs as a Husky `pre-push` hook. |

Biome is configured in `biome.json`. A [Husky](https://typicode.github.io/husky/) `pre-push` hook runs `npm test` and `npm run lint` and blocks the push if either fails; hooks are installed automatically by `npm install`.

Before pushing, run `npm run lint`, `npm test`, `npm run typecheck` and `npm run build`.

## Project structure

```
.
├── src/
│   ├── index.ts          # entry point: config, server startup, shutdown
│   ├── app.ts            # builds the Express app: routes, static folders, API proxy
│   ├── views/            # Nunjucks page templates and admin/ shells
│   ├── assets/           # CSS served at /assets
│   ├── controllers/  # server-side controllers (home, account, admin, support, status, login, catalog, basket, checkout, search, product)
│   ├── routes/       # route tables that wire URLs to controllers (admin, basket, checkout)
│   ├── middleware/   # shared Express middleware (error handler, same-origin check, admin guard, site navigation)
│   ├── services/     # backend API clients and catalogue/profile data services
│   ├── client/           # browser-side TypeScript, compiled and served at /client
│   ├── util/
│   │   ├── apiProxy.ts   # forwards /api requests to the backend
│   │   ├── customers.ts  # customer types, query parsing and formatting (shared by controllers)
│   │   ├── customerViews.ts / adminDashboard.ts  # pure HTML rendering helpers used by the controllers
│   │   ├── adminPortal.ts # admin navigation
│   │   └── adminResources.ts # admin placeholder content
│   └── repos/            # reserved for data access code
├── test/
│   └── app.test.ts       # route, static asset, page link and proxy tests
├── .env                  # your local secrets and config (not committed)
├── .env.example          # template listing required env variables
├── .github/              # GitHub configuration and CI workflow
├── .gitignore            # files git should ignore
├── .npmrc                # pins the public npm registry for this project
├── .nvmrc                # the Node version this project uses
├── package.json          # project metadata, scripts and dependencies
├── package-lock.json     # exact dependency versions, committed
├── tsconfig.json         # TypeScript options for the server code
└── tsconfig.client.json  # TypeScript options for src/client (adds DOM types)
```

Generated folders — `node_modules/` and `dist/` — are ignored by git and safe to delete and regenerate.

### Why `app.ts` and `index.ts` are separate

[src/app.ts](src/app.ts) creates and configures the Express app but never starts listening. [src/index.ts](src/index.ts) reads configuration and starts the server. Keeping those responsibilities separate makes route registration independent from server startup, and lets the tests call `createApp()` directly.

## Accessibility, language and currency

Every customer page has a "Skip to main content" link and a floating accessibility button. The button opens a panel to choose:

- **Language:** English, Welsh (`cy`), Irish (`ga`) or French (`fr`). This translates page text and product names and descriptions.
- **Currency:** pounds or euros. Euros are display-only, at a fixed rate in [src/i18n/locales.ts](src/i18n/locales.ts). Checkout, order confirmation and credit balances always show the exact amount in pounds.
- **Button position:** any corner. You can also drag the button to a corner.

The panel is a plain form that posts to `POST /preferences`. It saves the choices in the `lang`, `currency` and `a11y_position` cookies, so it works without JavaScript. With JavaScript, Escape closes the panel and the search filters. Without a `lang` cookie, the language comes from the browser's `Accept-Language` header. Staff pages (`/admin`, `/dashboard`) always stay in English and pounds.

How it fits together:

- [src/i18n/messages/en.ts](src/i18n/messages/en.ts) holds every English string and is the source of truth. `cy.ts`, `ga.ts` and `fr.ts` translate the same keys, and any missing key falls back to English.
- Templates call `t('key')`, `tCount('key', n)` and `prefs()`. Server code imports `t` from [src/i18n/runtime.ts](src/i18n/runtime.ts). Keys starting with `js.` are also sent to browser scripts.
- Product translations come from the backend's `GET /api/product-translations?lang=` and are cached for five minutes.

To add a string, add the key to `en.ts` and each translation file. To add a language, add it to `LOCALES` in [src/i18n/locales.ts](src/i18n/locales.ts), add a messages file, register it in [src/i18n/server.ts](src/i18n/server.ts) and seed product translations in the backend. The translations were machine-made and should be checked by native speakers.

## Styling and theme

The storefront and admin portal share one theme, layered like this:

| File | Holds |
| --- | --- |
| [tokens.css](src/assets/tokens.css) | Every colour, radius, shadow and font, plus the page width (`--cae-page-max`) and side gutters (`--cae-gutter`), as `--cae-*` custom properties. Change the theme here. |
| [styles.css](src/assets/styles.css) | Base page layout, the header, footer and brand mark. |
| [components.css](src/assets/components.css) | Shared buttons, cards, inputs, labels and status pills. |
| Page files, e.g. [home.css](src/assets/home.css) | Layout and sizing for one page only. |

Page stylesheets should use `var(--cae-…)` rather than hex colours, and reuse a class from `components.css` (for example `basket-button` for a primary action or `details-button` for a secondary one) instead of restyling buttons, cards or inputs.

## Adding a new page

Say you want a `/about` page.

**1. Create the view** at `src/views/about.njk`. File names are lowercase, because Linux filesystems are case-sensitive. Customer pages should extend `layout.njk`, which already loads the shared stylesheets and site script; add page CSS in its `styles` block. Reference assets and scripts with absolute paths, so they resolve whatever the page URL is:

```html
{% extends "layout.njk" %}
{% block styles %}<link rel="stylesheet" href="/assets/about.css" />{% endblock %}
```

Put page-specific CSS in `src/assets/` and browser scripts in `src/client/` as TypeScript (e.g. `about.ts`). Reference the compiled output with `src="/client/about.js"`. Browsers cannot run `.ts`, so `npm run build:client` compiles each file to `dist/public/client/`. Keep server-side request handlers in `src/controllers/`.

**2. Register the route** in [src/app.ts](src/app.ts), following the existing pages:

```ts
// inside createApp()
app.get('/about', (_req: Request, res: Response) => {
  try {
    res.type('html').send(adminTemplates.render('about.njk'));
  } catch (error) {
    console.error('Unable to load the about page:', error);
    res.redirect('/unavailable');
  }
});
```

Link to it with `href="/about"`, not `./about.njk`. Views are only served through their routes.

Paths in `app.ts` use `../src/...` so they resolve both when running from source (`src/app.ts`) and from the production bundle (`dist/index.js`). Imports of TypeScript modules do not need a `.js` extension, as this project uses bundler-style module resolution.

**3. Add it to the link test** by appending the route to the page list in the `page references` test in [test/app.test.ts](test/app.test.ts), then verify:

```sh
npm test
npm run typecheck
npm run build
```

## Configuration

Environment variables are loaded from `.env` by [dotenv](https://github.com/motdotla/dotenv) at startup.

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | yes | Port the service listens on. The service exits at startup if it is missing or invalid. |
| `BACKEND_ORIGIN` | yes | Origin of the backend API, e.g. `http://localhost:8080`. Requests to `/api/*` are proxied here. The service exits at startup if it is missing or invalid. |

The server binds to `0.0.0.0` so it is reachable from outside a container. Add new variables to both your `.env` and [.env.example](.env.example).

### Rate limiting

Each visitor IP may make 10 login or registration attempts per 15 minutes
(`POST /login`, `/api/auth/login` and `/api/auth/register` share one count) and
100 `/api` requests per minute. Extra requests get HTTP 429: an error page for
the login form, JSON for the API. Counts are kept in memory, so they reset on
restart and are per replica. Behind Azure ingress, `TRUST_PROXY=true` is needed
so the limit applies to each visitor's IP, not the proxy's.

`RATE_LIMIT=false` switches both limits off. Only use it for automated test
runs where every request comes from one IP, such as the Playwright CI job.
Any value other than `true` or `false` stops the service at startup.

### Request logs and correlation ids

Every request gets an `x-correlation-id` (a safe incoming one is reused) and
[requestLogger.ts](src/middleware/requestLogger.ts) logs one JSON line in the
same shape as the backend's (`service: "frontend"`, route pattern, status,
`durationMs`). Health checks and static files are not logged.
[index.ts](src/index.ts) wraps `fetch` so every call to `BACKEND_ORIGIN` made
while handling that request sends the same id, so one id finds the frontend
and backend log lines for a request:

```kusto
ContainerAppConsoleLogs_CL
| extend j = parse_json(Log_s)
| where tostring(j.correlationId) == "<id>"
| project TimeGenerated, service = tostring(j.service), msg = tostring(j.msg),
          path = tostring(j.path), status = toint(j.status), j
| order by TimeGenerated asc
```

## Troubleshooting

**`Cannot find module` or unexpected type errors** — you may be on the wrong Node version. Run `nvm use`, then `rm -rf node_modules && npm ci`.

**`PORT` or `BACKEND_ORIGIN environment variable is not set`** — you have not created your `.env`. Run `cp .env.example .env` and fill in both values.

**`EADDRINUSE`** — another process is already using that port. Stop it, or change `PORT` in `.env`.

**A page redirects to `/unavailable`, or a stylesheet or script is missing (404)** — check the server log for `Unable to load ...`, and that the file name in `src/app.ts` matches the lowercase file in `src/views/` exactly.

**`npm start` fails with a missing file** — run `npm run build` first to generate `dist/`.
