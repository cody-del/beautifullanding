// The fixed mobile Call / Free Quote bar stays out of the way of the quote form: it is hidden
// (from the first paint, in index.html) while the form is on screen or the on-screen keyboard
// is open, and shows once the visitor scrolls the form away. Same pattern as
// cody-del/johncrawfordlanding's .mobile-contact bar. Focused fields also hide it in CSS.
(() => {
  const bar = document.querySelector('.mobile-conversion-bar');
  const quote = document.querySelector('#consultation');
  if (!bar) return;
  if (!quote || !('IntersectionObserver' in window)) {
    bar.hidden = false;
    return;
  }
  let formVisible = true;
  const sync = () => {
    const keyboardOpen = window.visualViewport ? window.visualViewport.height < window.innerHeight * 0.75 : false;
    bar.hidden = formVisible || keyboardOpen;
  };
  new IntersectionObserver(entries => {
    formVisible = entries[entries.length - 1].isIntersecting;
    sync();
  }, {rootMargin: '0px 0px 80px 0px'}).observe(quote);
  window.visualViewport?.addEventListener('resize', sync);
})();
