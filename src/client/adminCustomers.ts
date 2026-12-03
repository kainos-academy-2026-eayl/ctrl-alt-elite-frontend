import { CUSTOMERS_PER_PAGE, readCustomerQuery } from '../util/customers';
import {
  renderCustomersResults,
  renderErrorState,
  renderTotal,
} from '../util/customerViews';
import { createApiCustomerSource } from './customerApi';
import { attachLiveFilter } from './liveFilter';

function getElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Element not found: ${selector}`);
  }
  return element;
}

const results = getElement<HTMLElement>('[data-customers-results]');
const total = getElement<HTMLElement>('[data-total-customers]');
const searchInput = getElement<HTMLInputElement>('#customer-search');
const emailInput = getElement<HTMLInputElement>('#customer-email');
const sortSelect = getElement<HTMLSelectElement>('#customer-sort');

let query = readCustomerQuery(new URLSearchParams(window.location.search));
searchInput.value = query.search;
emailInput.value = query.email;
sortSelect.value = query.sort;

// Only the newest request may update the page.
let latestRequest = 0;

async function loadCustomers(): Promise<void> {
  const request = ++latestRequest;
  try {
    const page = await createApiCustomerSource().query({
      ...query,
      pageSize: CUSTOMERS_PER_PAGE,
    });
    if (request !== latestRequest) return;
    total.textContent = renderTotal(page.totalCustomers);
    total.hidden = false;
    results.innerHTML = renderCustomersResults(page, query);
  } catch (error) {
    if (request !== latestRequest) return;
    console.error('Unable to load customers:', error);
    total.hidden = true;
    results.innerHTML = renderErrorState(
      window.location.pathname + window.location.search,
    );
  }
}

attachLiveFilter(
  getElement<HTMLFormElement>('form[role="search"]'),
  (params) => {
    query = readCustomerQuery(params);
    void loadCustomers();
  },
);

void loadCustomers();
