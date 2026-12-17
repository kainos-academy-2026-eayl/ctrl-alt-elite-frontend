import type { BasketResponseDto } from '../dtos/basketDto';
import { t } from '../i18n/runtime';
import type { CatalogProduct } from '../services/catalog-service';
import { WHEEL_SECTORS } from '../util/wheel';
import { type BasketSummary, toBasketSummary } from './basket.page';

/*
 * Page model for homepage.njk: the account menu, the product conveyor, the
 * product cards with their "Add to Basket" forms, and the header basket count.
 */

export interface HomepageProductView {
  id: string;
  name: string;
  price: string;
  imageUrl: string;
  detailsUrl: string;
}

/** One card on the looping product conveyor; it links to the product page. */
export interface ConveyorCardView {
  name: string;
  imageUrl: string;
  price: string;
  url: string;
}

export interface HomepagePage {
  isAuthenticated: boolean;
  accountName: string;
  headline: TypedHeadline;
  wheelSectors: typeof WHEEL_SECTORS;
  products: HomepageProductView[];
  conveyorCards: ConveyorCardView[];
  basketSummary: BasketSummary;
  addToBasketUrl: string;
}

/** One character of the typed hero headline, numbered in typing order. */
export interface TypedCharacter {
  char: string;
  index: number;
}

/**
 * The hero headline split for its typewriter animation (motion.css). Words stay
 * together so a line never breaks mid-word; spaces count towards the index so
 * there is a short pause between words.
 */
export interface TypedHeadline {
  text: string;
  words: TypedCharacter[][];
  length: number;
  /** Letters in the longest part that cannot wrap, so the headline can size to fit it. */
  longestRun: number;
}

export function typedHeadline(text: string): TypedHeadline {
  let index = 0;
  const words = text
    .split(' ')
    .filter((word) => word !== '')
    .map((word, wordIndex) => {
      if (wordIndex > 0) index += 1;
      // Array.from splits by code point, so accented letters stay whole.
      return Array.from(word, (char) => ({ char, index: index++ }));
    });
  // Lines can also break after a hyphen, as in "Déconnectez-vous."
  const runs = text.split(/\s+|(?<=-)/).map((run) => Array.from(run).length);
  return { text, words, length: index, longestRun: Math.max(0, ...runs) };
}

export interface HomepageInput {
  account: { name: string } | null;
  /** The Featured products, each shown with an Add to Basket form. */
  products: readonly CatalogProduct[];
  conveyorProducts?: readonly CatalogProduct[];
  basket: BasketResponseDto | null;
}

function productUrl(id: CatalogProduct['id']): string {
  return `/products/${encodeURIComponent(String(id))}`;
}

export function buildHomepage({
  account,
  products,
  conveyorProducts = [],
  basket,
}: HomepageInput): HomepagePage {
  return {
    isAuthenticated: account !== null,
    accountName: account?.name ?? t('account.label'),
    headline: typedHeadline(t('home.heading')),
    wheelSectors: WHEEL_SECTORS,
    products: products.map(({ id, name, priceLabel, image }) => ({
      id: String(id),
      name,
      price: priceLabel,
      imageUrl: image,
      detailsUrl: productUrl(id),
    })),
    conveyorCards: conveyorProducts.map((product) => ({
      name: product.name,
      imageUrl: product.image,
      price: product.priceLabel,
      url: productUrl(product.id),
    })),
    basketSummary: toBasketSummary(basket),
    addToBasketUrl: '/basket/items',
  };
}
