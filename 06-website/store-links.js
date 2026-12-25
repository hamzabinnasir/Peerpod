// Set these URLs after the official listings are published. Leave blank until
// launch: the page will retain a clearly disabled, accessible coming-soon state.
window.PEERPOD_STORE_LINKS = window.PEERPOD_STORE_LINKS || {
  apple: '',
  google: '',
};

document.addEventListener('DOMContentLoaded', () => {
  const links = window.PEERPOD_STORE_LINKS;
  document.querySelectorAll('[data-store]').forEach((element) => {
    const platform = element.getAttribute('data-store');
    const url = platform === 'apple' ? links.apple : links.google;
    if (!url) return;
    element.setAttribute('href', url);
    element.removeAttribute('aria-disabled');
    element.classList.remove('is-coming-soon');
  });
});
