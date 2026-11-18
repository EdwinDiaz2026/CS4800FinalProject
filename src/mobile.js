/** Keep phone content inside the visible area when a software keyboard opens.
 * Ignore pinch zoom so accessibility zoom never reflows the whole workspace.
 */
export function installMobileViewport(view = window, doc = document) {
  const viewport = view.visualViewport;
  if (!viewport) {
    return;
  }
  const root = doc.documentElement;
  const update = () => {
    if (
      !view.matchMedia('(max-width: 720px)').matches ||
      viewport.scale !== 1
    ) {
      root.style.removeProperty('--mobile-app-height');
      delete root.dataset.keyboardOpen;
      return;
    }
    root.style.setProperty('--mobile-app-height', `${viewport.height}px`);
    const typing = doc.activeElement?.matches('input,textarea');
    root.dataset.keyboardOpen = String(
      Boolean(typing && view.innerHeight - viewport.height > 120),
    );
  };
  viewport.addEventListener('resize', update);
  view.addEventListener('resize', update);
  doc.addEventListener('focusin', update);
  doc.addEventListener('focusout', update);
  update();
}
