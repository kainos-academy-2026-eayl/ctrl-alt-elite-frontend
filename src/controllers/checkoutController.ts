import type { Request, Response } from 'express';
import type { BasketResponseDto } from '../dtos/basketDto';
import {
  type AccountDto,
  AWAITING_PAYMENT,
  type DeliveryOptionDto,
  type OrderResultDto,
  type PaymentMethod,
} from '../dtos/checkoutDto';
import { t } from '../i18n/runtime';
import { renderErrorPage } from '../middleware/errorHandler';
import type {
  AddressLookupService,
  LookedUpAddress,
} from '../services/addressLookupService';
import {
  type BasketService,
  BasketServiceError,
} from '../services/basketService';
import {
  type CheckoutService,
  CheckoutServiceError,
  DiscountCodeError,
} from '../services/checkoutService';
import {
  type PostcodeService,
  PostcodeServiceError,
} from '../services/postcodeService';
import {
  ProfileAuthenticationError,
  type ProfileService,
} from '../services/profile-service';
import { clearAuthCookie, readAuthCookie } from '../util/authCookie';
import {
  clearBasketCookie,
  readBasketCookie,
  setBasketNotice,
} from '../util/basketCookie';
import {
  type CheckoutFieldError,
  type CheckoutForm,
  type CheckoutValues,
  normalisePostcode,
  normaliseUkPhone,
  readCheckoutForm,
  validateDelivery,
  validateDetails,
  validatePaymentMethod,
  validatePostcode,
} from '../util/checkoutForm';
import type { LoginSession } from '../util/loginSession';
import { loginUrl } from '../util/returnPath';
import { isWheelCode } from '../util/wheel';
import {
  buildCheckoutPage,
  buildOrderConfirmationPage,
  CHECKOUT_LOGIN_URL,
  type CheckoutPageInput,
} from '../views/checkout.page';

// Functions, not constants, so each message is in the visitor's language.
const POSTCODE_NOT_FOUND_MESSAGE = () => t('checkout.postcodeNotFound');
const POSTCODE_UNAVAILABLE_MESSAGE = () => t('checkout.postcodeUnavailable');
const CHOOSE_ADDRESS_MESSAGE = () => t('checkout.error.chooseAddress');
const TOTAL_CHANGED_MESSAGE = () => t('checkout.totalChanged');
// Long enough to catch a double-click or a refresh, short enough to forget.
const RECENT_ORDER_MS = 10 * 60 * 1000;
// A card order is reused only to absorb a double-click. After that, checking
// out again places a new order, and the backend cancels the unpaid one.
const RECENT_CARD_ORDER_MS = 5 * 1000;
const ORDER_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Everything a checkout step needs to render, apart from the time. */
type StepPage = Omit<CheckoutPageInput, 'now'> & { values: CheckoutValues };

interface BasketOrder {
  result: Promise<OrderResultDto>;
  card?: { totalPence: number; discountCode: string; orderId?: string };
}

function orderItems(basket: BasketResponseDto) {
  return basket.items.map(({ id, quantity }) => ({ productId: id, quantity }));
}

type LoadedCheckout =
  | { kind: 'redirect'; location: string }
  | { kind: 'unavailable' }
  | {
      kind: 'ready';
      basket: BasketResponseDto;
      token: string | null;
      account: AccountDto | null;
    };

/**
 * Handles the checkout steps and the order confirmation page. Customers must
 * be logged in, because orders are paid from their account's credit balance
 * or by card on Stripe's hosted Checkout page, which then returns them here.
 * Every step is a normal form post, so checkout works without JavaScript.
 */
export class CheckoutController {
  /** Order requests for each basket, including ambiguous outcomes. */
  private readonly ordersByBasket = new Map<string, BasketOrder>();

  constructor(
    private readonly checkoutService: CheckoutService,
    private readonly basketService: BasketService,
    private readonly loginSession: LoginSession,
    private readonly postcodeService: PostcodeService,
    private readonly profileService: ProfileService,
    private readonly addressLookup: AddressLookupService,
  ) {}

  show = async (req: Request, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const loaded = await this.load(req, res);
    if (loaded.kind !== 'ready') {
      this.respondNotReady(res, loaded);
      return;
    }
    this.render(res, 200, { basket: loaded.basket, account: loaded.account });
  };

  submit = async (req: Request, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const loaded = await this.load(req, res);
    if (loaded.kind !== 'ready') {
      this.respondNotReady(res, loaded);
      return;
    }
    const { basket, token, account } = loaded;
    if (!token || !account) {
      res.redirect(303, '/checkout');
      return;
    }

    const form = readCheckoutForm(req.body);
    const page: StepPage = {
      basket,
      account,
      values: form.values,
      detailsSource: form.detailsSource,
    };
    switch (form.action) {
      case 'use-profile-details':
        await this.useProfileDetails(res, page, token);
        return;
      case 'use-manual-details':
        this.render(res, 200, { ...page, detailsSource: 'manual' });
        return;
      case 'find-address':
        await this.findAddress(res, page);
        return;
      case 'use-address':
        await this.useAddress(res, page, form);
        return;
      case 'continue-to-delivery':
      case 'edit-delivery':
      case 'continue-to-payment':
      case 'apply-discount':
      case 'remove-discount':
      case 'place-order':
        await this.continueCheckout(res, page, form, token);
        return;
      default:
        this.render(res, 200, page);
    }
  };

  private async useProfileDetails(
    res: Response,
    page: StepPage,
    token: string,
  ): Promise<void> {
    try {
      const profile = await this.profileService.getOwnProfile(token);
      this.render(res, 200, {
        ...page,
        detailsSource: 'profile',
        values: {
          ...page.values,
          firstName: profile.firstName,
          lastName: profile.lastName,
          email: profile.email,
          phone: profile.phoneNumber ?? '',
          addressLine1: profile.addressLine1 ?? '',
          addressLine2: profile.addressLine2 ?? '',
          town: profile.town ?? page.values.town,
          postcode: profile.postcode ?? '',
        },
      });
    } catch (error) {
      if (error instanceof ProfileAuthenticationError) {
        console.warn('Checkout profile access denied: login required.');
        clearAuthCookie(res);
        this.loginSession.clear(res);
        res.redirect(303, CHECKOUT_LOGIN_URL);
        return;
      }
      console.error('Unable to load profile details for checkout:', error);
      this.render(res, 503, {
        ...page,
        notice: t('checkout.profileUnavailable'),
      });
    }
  }

  showConfirmation = async (req: Request, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const session = await this.loginSession.getAccount(req, res);
    const token = readAuthCookie(req.headers.cookie);
    if (!session || !token) {
      res.redirect(303, '/login');
      return;
    }

    let result: OrderResultDto;
    try {
      result = await this.checkoutService.getOrder(
        token,
        String(req.params.orderId),
      );
    } catch (error) {
      if (error instanceof CheckoutServiceError && error.isUnauthenticated) {
        res.redirect(303, '/login');
      } else if (error instanceof CheckoutServiceError && error.isNotFound) {
        renderErrorPage(res, 404);
      } else {
        console.error('Unable to load the order confirmation:', error);
        renderErrorPage(res, 503);
      }
      return;
    }

    const basket = await this.loadHeaderBasket(req);
    res.render(
      'order-confirmation',
      buildOrderConfirmationPage({ result, basket, now: new Date() }),
      (error: Error | null, html: string) => {
        if (error) {
          console.error('Unable to load the order confirmation page:', error);
          renderErrorPage(res, 500);
          return;
        }
        res.type('html').send(html);
      },
    );
  };

  /** Stripe sends the customer here after a successful card payment. */
  showPaymentComplete = (req: Request, res: Response): Promise<void> =>
    this.returnFromStripe(req, res, 'complete');

  /** Stripe sends the customer here if they leave Checkout without paying. */
  showPaymentCancelled = (req: Request, res: Response): Promise<void> =>
    this.returnFromStripe(req, res, 'cancelled');

  private async returnFromStripe(
    req: Request,
    res: Response,
    outcome: 'complete' | 'cancelled',
  ): Promise<void> {
    res.setHeader('Cache-Control', 'no-store');
    const orderId = req.query.orderId;
    if (typeof orderId !== 'string' || !ORDER_ID.test(orderId)) {
      renderErrorPage(res, 404);
      return;
    }
    const session = await this.loginSession.getAccount(req, res);
    const token = readAuthCookie(req.headers.cookie);
    if (!session || !token) {
      res.redirect(303, loginUrl(req.originalUrl));
      return;
    }

    let result: OrderResultDto;
    try {
      result =
        outcome === 'complete'
          ? await this.checkoutService.refreshPayment(token, orderId)
          : await this.checkoutService.cancelPayment(token, orderId);
    } catch (error) {
      if (error instanceof CheckoutServiceError && error.isUnauthenticated) {
        res.redirect(303, loginUrl(req.originalUrl));
      } else if (error instanceof CheckoutServiceError && error.isNotFound) {
        renderErrorPage(res, 404);
      } else {
        console.error('Unable to check the card payment:', error);
        renderErrorPage(res, 503);
      }
      return;
    }

    const { status } = result.order;
    if (status === 'CANCELLED') {
      const basketId = readBasketCookie(req.headers.cookie);
      if (
        basketId &&
        this.ordersByBasket.get(basketId)?.card?.orderId === orderId
      ) {
        this.ordersByBasket.delete(basketId);
      }
    }
    // A cancelled return keeps the basket unless the payment went through.
    const keepBasket =
      status === 'CANCELLED' ||
      (outcome === 'cancelled' && status === AWAITING_PAYMENT);
    if (keepBasket) {
      setBasketNotice(res, {
        isError: true,
        message:
          status === 'CANCELLED'
            ? t('checkout.paymentNotCompleted')
            : t('confirmation.pending'),
      });
      res.redirect(303, '/basket');
      return;
    }
    clearBasketCookie(res);
    res.redirect(
      303,
      `/checkout/confirmation/${encodeURIComponent(result.order.id)}`,
    );
  }

  private async findAddress(res: Response, page: StepPage): Promise<void> {
    const values = {
      ...page.values,
      postcode: normalisePostcode(page.values.postcode) ?? page.values.postcode,
    };
    const problem = await this.checkPostcode(values);
    if (problem) {
      this.renderPostcodeProblem(res, { ...page, values }, problem);
      return;
    }
    let addresses: LookedUpAddress[];
    try {
      addresses = await this.addressLookup.findAddresses(values.postcode);
    } catch (error) {
      if (!(error instanceof PostcodeServiceError)) throw error;
      this.renderPostcodeProblem(res, { ...page, values }, error);
      return;
    }
    this.render(res, 200, {
      ...page,
      values: {
        ...values,
        postcode: addresses[0]?.postcode ?? values.postcode,
      },
      addresses,
    });
  }

  /** Copies the chosen suggested address into the address fields. */
  private async useAddress(
    res: Response,
    page: StepPage,
    form: CheckoutForm,
  ): Promise<void> {
    let addresses: LookedUpAddress[];
    try {
      addresses = await this.addressLookup.findAddresses(page.values.postcode);
    } catch (error) {
      if (!(error instanceof PostcodeServiceError)) throw error;
      this.renderPostcodeProblem(res, page, error);
      return;
    }
    const chosen =
      form.selectedAddress === null
        ? undefined
        : addresses[form.selectedAddress];
    if (!chosen) {
      this.render(res, 400, {
        ...page,
        addresses,
        errors: [
          { field: 'selectedAddress', message: CHOOSE_ADDRESS_MESSAGE() },
        ],
      });
      return;
    }
    this.render(res, 200, {
      ...page,
      values: {
        ...page.values,
        addressLine1: chosen.line1,
        addressLine2: '',
        town: chosen.town,
        postcode: chosen.postcode,
      },
    });
  }

  /**
   * Returns null for a real postcode, a field error for a badly formed or
   * unknown one, or the error if postcodes cannot be checked right now.
   */
  private async checkPostcode(
    values: CheckoutValues,
  ): Promise<CheckoutFieldError | PostcodeServiceError | null> {
    const formatError = validatePostcode(values);
    if (formatError) return formatError;
    try {
      const real = await this.postcodeService.findPostcode(values.postcode);
      return real
        ? null
        : { field: 'postcode', message: POSTCODE_NOT_FOUND_MESSAGE() };
    } catch (error) {
      if (error instanceof PostcodeServiceError) return error;
      throw error;
    }
  }

  private renderPostcodeProblem(
    res: Response,
    page: StepPage,
    problem: CheckoutFieldError | Error,
  ): void {
    if (problem instanceof Error) {
      console.error('Unable to check the postcode:', problem);
      this.render(res, 503, {
        ...page,
        step: 'details',
        notice: POSTCODE_UNAVAILABLE_MESSAGE(),
      });
      return;
    }
    this.render(res, 400, { ...page, step: 'details', errors: [problem] });
  }

  /** Checks each finished step in turn and shows the first one with errors. */
  private async continueCheckout(
    res: Response,
    page: StepPage,
    form: CheckoutForm,
    token: string,
  ): Promise<void> {
    const values = {
      ...page.values,
      postcode: normalisePostcode(page.values.postcode) ?? page.values.postcode,
    };
    const detailsErrors = validateDetails(values);
    if (detailsErrors.length > 0) {
      this.render(res, 400, { ...page, values, errors: detailsErrors });
      return;
    }
    const postcodeProblem = await this.checkPostcode(values);
    if (postcodeProblem) {
      this.renderPostcodeProblem(res, { ...page, values }, postcodeProblem);
      return;
    }

    let deliveryOptions: DeliveryOptionDto[];
    try {
      deliveryOptions = await this.checkoutService.getDeliveryOptions();
    } catch (error) {
      console.error('Unable to load the delivery options:', error);
      renderErrorPage(res, 503);
      return;
    }
    const deliveryPage = { ...page, values, deliveryOptions };
    if (
      form.action === 'continue-to-delivery' ||
      form.action === 'edit-delivery'
    ) {
      this.render(res, 200, { ...deliveryPage, step: 'delivery' });
      return;
    }

    const deliveryErrors = validateDelivery(
      values,
      deliveryOptions.map((option) => option.id),
    );
    if (deliveryErrors.length > 0) {
      this.render(res, 400, {
        ...deliveryPage,
        step: 'delivery',
        errors: deliveryErrors,
      });
      return;
    }
    const paymentPage: StepPage = {
      ...deliveryPage,
      paymentMethods: await this.loadPaymentMethods(),
      step: 'payment',
    };
    // A second click must reuse the in-flight order, not try to quote its
    // already-reserved reward or open a different Stripe session.
    if (
      form.action === 'place-order' &&
      form.confirmedTotalPence !== null &&
      this.ordersByBasket.has(page.basket.id)
    ) {
      await this.placeOrder(res, paymentPage, token, form.confirmedTotalPence);
      return;
    }
    const deliveryPence =
      deliveryOptions.find((option) => option.id === values.deliveryOption)
        ?.pricePence ?? 0;
    if (values.discountCode || form.action === 'apply-discount') {
      if (!isWheelCode(values.discountCode)) {
        this.renderDiscountProblem(
          res,
          paymentPage,
          400,
          t('checkout.error.discountCode'),
        );
        return;
      }
      try {
        const quote = await this.checkoutService.quoteDiscount(token, {
          items: orderItems(page.basket),
          deliveryOption: values.deliveryOption,
          discountCode: values.discountCode,
        });
        if (
          quote.itemsTotalPence !== page.basket.totalPence ||
          quote.deliveryPricePence !== deliveryPence
        ) {
          this.renderDiscountProblem(
            res,
            paymentPage,
            409,
            t('checkout.error.discountChanged'),
          );
          return;
        }
        paymentPage.discount = quote;
      } catch (error) {
        if (!(error instanceof CheckoutServiceError)) throw error;
        if (error.isUnauthenticated) {
          res.redirect(303, CHECKOUT_LOGIN_URL);
        } else {
          this.renderDiscountProblem(
            res,
            paymentPage,
            error.isRejected ? error.status : 503,
            error.message,
          );
        }
        return;
      }
    }
    if (form.action !== 'place-order') {
      this.render(res, 200, paymentPage);
      return;
    }
    const paymentErrors = validatePaymentMethod(
      values,
      paymentPage.paymentMethods ?? [],
    );
    if (paymentErrors.length > 0) {
      this.render(res, 400, { ...paymentPage, errors: paymentErrors });
      return;
    }

    // Charge only the total the customer saw. If another tab changed the
    // basket, or a price changed, show the new total instead.
    const totalPence =
      paymentPage.discount?.totalPence ??
      page.basket.totalPence + deliveryPence;
    if (form.confirmedTotalPence !== totalPence) {
      this.render(res, 409, {
        ...paymentPage,
        notice: TOTAL_CHANGED_MESSAGE(),
      });
      return;
    }
    await this.placeOrder(res, paymentPage, token, totalPence);
  }

  private renderDiscountProblem(
    res: Response,
    page: StepPage,
    status: number,
    message: string,
  ): void {
    this.render(res, status, {
      ...page,
      discount: null,
      errors: [{ field: 'discountCode', message }],
    });
  }

  /** Falls back to credit only if the backend cannot say whether card works. */
  private async loadPaymentMethods(): Promise<PaymentMethod[]> {
    try {
      return await this.checkoutService.getPaymentMethods();
    } catch (error) {
      console.error('Unable to load the payment methods:', error);
      return ['credit'];
    }
  }

  private async placeOrder(
    res: Response,
    page: StepPage,
    token: string,
    totalPence: number,
  ): Promise<void> {
    const { basket, values } = page;
    let result: OrderResultDto;
    try {
      result = await this.placeOrderOnce(basket, values, token, totalPence);
    } catch (error) {
      if (error instanceof CheckoutServiceError && error.isUnauthenticated) {
        res.redirect(303, CHECKOUT_LOGIN_URL);
      } else if (error instanceof DiscountCodeError) {
        this.renderDiscountProblem(res, page, error.status, error.message);
      } else if (error instanceof CheckoutServiceError && error.isRejected) {
        this.render(res, 409, { ...page, notice: error.message });
      } else {
        console.error('Unable to place the order:', error);
        this.render(res, 503, {
          ...page,
          notice: t('checkout.unconfirmed'),
          orderOutcomeUnknown: true,
        });
      }
      return;
    }
    if (result.checkoutUrl) {
      // The basket is kept until Stripe confirms the payment.
      res.redirect(303, result.checkoutUrl);
      return;
    }
    // The basket has been bought, so the next visit starts a new one.
    clearBasketCookie(res);
    res.redirect(
      303,
      `/checkout/confirmation/${encodeURIComponent(result.order.id)}`,
    );
  }

  private placeOrderOnce(
    basket: BasketResponseDto,
    values: CheckoutValues,
    token: string,
    totalPence: number,
  ): Promise<OrderResultDto> {
    const existing = this.ordersByBasket.get(basket.id);
    if (existing) {
      if (
        existing.card &&
        (values.paymentMethod !== 'card' ||
          existing.card.totalPence !== totalPence ||
          existing.card.discountCode !== values.discountCode)
      ) {
        throw new CheckoutServiceError(409, t('checkout.paymentInProgress'));
      }
      return existing.result;
    }

    const order = this.checkoutService.placeOrder(token, {
      items: orderItems(basket),
      customer: {
        firstName: values.firstName,
        lastName: values.lastName,
        email: values.email,
        phone: normaliseUkPhone(values.phone) ?? values.phone,
      },
      address: {
        line1: values.addressLine1,
        line2: values.addressLine2,
        town: values.town,
        postcode: values.postcode,
      },
      deliveryOption: values.deliveryOption,
      ...(values.discountCode
        ? { discountCode: values.discountCode, confirmedTotalPence: totalPence }
        : {}),
      ...(values.paymentMethod === 'card'
        ? { paymentMethod: 'card' as const }
        : {}),
    });
    const submitted: BasketOrder = { result: order };
    if (values.paymentMethod === 'card') {
      submitted.card = { totalPence, discountCode: values.discountCode };
    }
    this.ordersByBasket.set(basket.id, submitted);
    order.then(
      (result) => {
        if (submitted.card) submitted.card.orderId = result.order.id;
        setTimeout(
          () => {
            if (this.ordersByBasket.get(basket.id) === submitted) {
              this.ordersByBasket.delete(basket.id);
            }
          },
          result.checkoutUrl ? RECENT_CARD_ORDER_MS : RECENT_ORDER_MS,
        ).unref();
      },
      (error: unknown) => {
        if (
          error instanceof CheckoutServiceError &&
          (error.isRejected || error.isUnauthenticated)
        ) {
          this.ordersByBasket.delete(basket.id);
        }
      },
    );
    return order;
  }

  private async load(req: Request, res: Response): Promise<LoadedCheckout> {
    const basketId = readBasketCookie(req.headers.cookie);
    if (basketId === null) {
      return { kind: 'redirect', location: '/basket' };
    }

    // A basket that was just ordered goes to its confirmation, not checkout.
    const recentOrder = this.ordersByBasket.get(basketId);
    if (recentOrder) {
      try {
        const result = await recentOrder.result;
        if (!result.checkoutUrl) {
          clearBasketCookie(res);
          return {
            kind: 'redirect',
            location: `/checkout/confirmation/${encodeURIComponent(result.order.id)}`,
          };
        }
      } catch (error) {
        if (
          !(error instanceof CheckoutServiceError) ||
          (!error.isRejected && !error.isUnauthenticated)
        ) {
          return { kind: 'unavailable' };
        }
        this.ordersByBasket.delete(basketId);
      }
    }

    let basket: BasketResponseDto;
    try {
      basket = await this.basketService.getBasket(basketId);
    } catch (error) {
      if (error instanceof BasketServiceError && error.isNotFound) {
        return { kind: 'redirect', location: '/basket' };
      }
      console.error('Unable to load the basket for checkout:', error);
      return { kind: 'unavailable' };
    }
    if (basket.items.length === 0) {
      return { kind: 'redirect', location: '/basket' };
    }

    // Logged in means the same as in the site header: a valid login session.
    // The backend token is also needed to read the credit balance and pay.
    const session = await this.loginSession.getAccount(req, res);
    const token = readAuthCookie(req.headers.cookie);
    if (!session || !token) {
      return { kind: 'ready', basket, token: null, account: null };
    }
    try {
      const account = await this.checkoutService.getAccount(token);
      return { kind: 'ready', basket, token, account };
    } catch (error) {
      if (error instanceof CheckoutServiceError && error.isUnauthenticated) {
        // An expired login is treated like a guest, who is asked to log in.
        return { kind: 'ready', basket, token: null, account: null };
      }
      console.error('Unable to load the account for checkout:', error);
      return { kind: 'unavailable' };
    }
  }

  private respondNotReady(
    res: Response,
    loaded: Exclude<LoadedCheckout, { kind: 'ready' }>,
  ): void {
    if (loaded.kind === 'redirect') {
      res.redirect(303, loaded.location);
    } else {
      renderErrorPage(res, 503);
    }
  }

  private async loadHeaderBasket(
    req: Request,
  ): Promise<BasketResponseDto | null> {
    const basketId = readBasketCookie(req.headers.cookie);
    if (basketId === null) return null;
    try {
      return await this.basketService.getBasket(basketId);
    } catch {
      return null;
    }
  }

  private render(
    res: Response,
    status: number,
    input: Omit<CheckoutPageInput, 'now'>,
  ): void {
    const page = buildCheckoutPage({ ...input, now: new Date() });
    res.render('checkout', page, (error: Error | null, html: string) => {
      if (error) {
        console.error('Unable to load the checkout page:', error);
        renderErrorPage(res, 500);
        return;
      }
      res.status(status).type('html').send(html);
    });
  }
}
