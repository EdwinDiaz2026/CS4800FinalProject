export function captureChatScroll(list) {
  if (!list) {
    return null;
  }
  const position = {
    top: list.scrollTop,
    atBottom: list.scrollHeight - list.clientHeight - list.scrollTop <= 48,
  };
  if (list.getBoundingClientRect && list.querySelectorAll) {
    const top = list.getBoundingClientRect().top;
    const anchor = [...list.querySelectorAll('[data-message-id]')].find(
      node => node.getBoundingClientRect().bottom > top,
    );
    if (anchor) {
      position.anchor = anchor.dataset.messageId;
      position.offset = anchor.getBoundingClientRect().top - top;
    }
  }
  return position;
}

export function restoreChatScroll(list, position) {
  if (!list || !position) {
    return;
  }
  if (position.atBottom) {
    list.scrollTop = Math.max(0, list.scrollHeight - list.clientHeight);
    return;
  }
  const anchor =
    position.anchor &&
    [...list.querySelectorAll('[data-message-id]')].find(
      node => node.dataset.messageId === position.anchor,
    );
  list.scrollTop = anchor
    ? list.scrollTop +
      anchor.getBoundingClientRect().top -
      list.getBoundingClientRect().top -
      position.offset
    : position.top;
}

// Keep the desired position while asynchronous file previews change height.
export function trackChatScroll(
  list,
  initial,
  Observer = globalThis.ResizeObserver,
) {
  let position = initial || {top: 0, atBottom: true};
  let appliedTop;
  const read = () => {
    if (list.scrollTop !== appliedTop) {
      position = captureChatScroll(list);
      appliedTop = list.scrollTop;
    }
    return position;
  };
  const restore = () => {
    restoreChatScroll(list, position);
    appliedTop = list.scrollTop;
  };
  restore();
  list.addEventListener('scroll', read, {passive: true});
  const observer = Observer ? new Observer(restore) : null;
  observer?.observe(list);
  for (const child of list.children) {
    observer?.observe(child);
  }
  return {
    stop() {
      const saved = read();
      observer?.disconnect();
      list.removeEventListener('scroll', read);
      return saved;
    },
  };
}
