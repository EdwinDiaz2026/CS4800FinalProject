/** Follow the visible phone viewport, including Safari's keyboard pan.
 * Keep pinch zoom native and scroll fields within their own form containers.
 */
export function installMobileViewport(view = window, doc = document) {
  const viewport = view.visualViewport;
  if (!viewport) {
    return;
  }
  const root = doc.documentElement;
  let expandedHeight = viewport.height;
  let width = view.innerWidth;
  let frame;
  let revealField = false;
  const reset = () => {
    root.style.removeProperty('--mobile-app-height');
    root.style.removeProperty('--mobile-app-top');
    delete root.dataset.keyboardOpen;
    delete root.dataset.mobileViewport;
  };
  const reveal = () => {
    const field = doc.activeElement;
    if (!field?.getBoundingClientRect) {
      return;
    }
    // Do not use scrollIntoView: it can pan the document again on iOS.
    for (
      let parent = field.parentElement;
      parent && parent !== doc.body;
      parent = parent.parentElement
    ) {
      if (!/(auto|scroll)/.test(view.getComputedStyle(parent).overflowY)) {
        continue;
      }
      const bounds = parent.getBoundingClientRect();
      const rect = field.getBoundingClientRect();
      const padding = parent.matches('dialog') ? 80 : 16;
      const top = Math.max(bounds.top, viewport.offsetTop || 0) + padding;
      const bottom =
        Math.min(bounds.bottom, (viewport.offsetTop || 0) + viewport.height) -
        16;
      if (rect.bottom > bottom) {
        parent.scrollTop += rect.bottom - bottom;
      } else if (rect.top < top) {
        parent.scrollTop -= top - rect.top;
      }
    }
  };
  const update = () => {
    frame = undefined;
    if (
      !view.matchMedia('(max-width: 720px)').matches ||
      Math.abs(viewport.scale - 1) > 0.01
    ) {
      reset();
      revealField = false;
      return;
    }
    if (width !== view.innerWidth) {
      // A rotation gets a fresh baseline, not the portrait screen's height.
      width = view.innerWidth;
      expandedHeight = Math.max(viewport.height, view.innerHeight);
    }
    const typing = doc.activeElement?.matches(
      'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]),textarea,[contenteditable="true"]',
    );
    expandedHeight = Math.max(expandedHeight, viewport.height);
    const keyboard =
      Math.max(expandedHeight, view.innerHeight) - viewport.height > 120;
    root.dataset.mobileViewport = 'true';
    root.style.setProperty('--mobile-app-height', `${viewport.height}px`);
    root.style.setProperty(
      '--mobile-app-top',
      `${Math.max(0, viewport.offsetTop || 0)}px`,
    );
    root.dataset.keyboardOpen = String(Boolean(typing && keyboard));
    if (revealField && typing && keyboard) {
      reveal();
    }
    revealField = false;
  };
  const schedule = (revealInput = false) => {
    revealField ||= revealInput;
    if (frame === undefined) {
      frame = view.requestAnimationFrame(update);
    }
  };
  viewport.addEventListener('resize', () => schedule(true));
  viewport.addEventListener('scroll', () => schedule());
  view.addEventListener('resize', () => schedule(true));
  doc.addEventListener('focusin', () => schedule(true));
  doc.addEventListener('focusout', () => schedule());
  update();
}
