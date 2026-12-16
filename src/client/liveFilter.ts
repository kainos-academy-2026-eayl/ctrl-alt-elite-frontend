const SEARCH_DELAY_MS = 300;

// The form fields that have a value, as they would appear in the page URL.
export function formParams(form: HTMLFormElement): URLSearchParams {
  const params = new URLSearchParams();
  for (const [name, value] of new FormData(form)) {
    if (typeof value === 'string' && value.trim() !== '') {
      params.append(name, value);
    }
  }
  return params;
}

/**
 * Applies a filter form without reloading the page: typing waits briefly,
 * selects and checkboxes apply straight away, and submitting (Apply or Enter)
 * applies immediately. The URL is updated so the filtered view can be shared
 * or reloaded. Without JavaScript the form still submits as a normal GET.
 */
export function attachLiveFilter(
  form: HTMLFormElement,
  onChange: (params: URLSearchParams) => void,
  delayMs = SEARCH_DELAY_MS,
): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let applied = formParams(form).toString();
  document.addEventListener('turbo:before-render', () => clearTimeout(timer), {
    once: true,
  });

  const apply = (): void => {
    clearTimeout(timer);
    const params = formParams(form);
    const key = params.toString();
    if (key === applied) return;
    applied = key;
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${key ? `?${key}` : ''}`,
    );
    onChange(params);
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    apply();
  });
  form.addEventListener('input', (event) => {
    const target = event.target;
    if (
      target instanceof HTMLInputElement &&
      (target.type === 'search' || target.type === 'text')
    ) {
      clearTimeout(timer);
      timer = setTimeout(apply, delayMs);
    }
  });
  form.addEventListener('change', apply);
}
