/** The page embeds this static script with a fresh nonce. All variable copy and URLs come from escaped HTML attributes. */
export const checkoutScript = `
(() => {
  const root = document.querySelector('[data-status]');
  const check = document.querySelector('#check');
  const form = document.querySelector('form');
  const progress = document.querySelector('progress');
  const title = document.querySelector('h1');
  const hint = document.querySelector('#hint');
  let active;
  function show(state) {
    title.textContent = root.dataset[state];
    hint.textContent = root.dataset[state + 'Hint'];
    if (state === 'invalid') {
      document.querySelector('.lw-card').remove();
      root.remove();
      return;
    }
    progress.hidden = state !== 'pending';
    check.hidden = state !== 'waiting';
    if (form) {
      form.hidden = state !== 'pending' && state !== 'waiting';
      form.querySelector('button').textContent = root.dataset.reopen;
    }
    document.querySelector('#review').hidden = state !== 'failed';
    document.querySelector('#return').hidden = state !== 'paid';
  }
  function start() {
    if (active) return;
    show('pending');
    if (!root.dataset.status) return;
    active = new AbortController();
    const timeout = setTimeout(() => {
      active.abort();
      active = null;
      show('waiting');
    }, 60000);
    async function read(signal) {
      if (signal.aborted) return;
      try {
        const response = await fetch(root.dataset.status, {
          signal, cache: 'no-store', credentials: 'same-origin', redirect: 'error',
          headers: { accept: 'application/json' }
        });
        if (signal.aborted) return;
        if (response.status === 404 || response.status === 410) {
          clearTimeout(timeout);
          active = null;
          show('invalid');
          return;
        }
        if (response.ok) {
          const { status } = await response.json();
          if (signal.aborted) return;
          if (status === 'paid' || status === 'failed') {
            clearTimeout(timeout);
            active = null;
            show(status);
            return;
          }
        }
      } catch {
        if (signal.aborted) return;
      }
      setTimeout(() => read(signal), 2000);
    }
    read(active.signal);
  }
  check.addEventListener('click', start);
  form?.addEventListener('submit', start);
  if (root.dataset.initial === 'pending') start();
})();
`;
