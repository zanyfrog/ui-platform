/** A panel or tab can move DOM focus without the user leaving the Builder. */
export function observeWorkspaceReturn(
  browser: Window,
  page: Document,
  revalidate: () => void,
) {
  let away = page.visibilityState === 'hidden';
  const returnIfActive = () => {
    if (!away || page.visibilityState !== 'visible' || !page.hasFocus()) return;
    away = false;
    revalidate();
  };
  browser.addEventListener('blur', event => {
    if (event.target === browser && event.isTrusted) away = true;
  });
  browser.addEventListener('focus', event => {
    if (event.target === browser && event.isTrusted) returnIfActive();
  });
  page.addEventListener('visibilitychange', event => {
    if (event.target !== page || !event.isTrusted) return;
    if (page.visibilityState === 'hidden') away = true;
    else returnIfActive();
  });
}
