export function captureChatScroll(list) {
  if (!list) {
    return null;
  }
  return {
    top: list.scrollTop,
    atBottom: list.scrollHeight - list.clientHeight - list.scrollTop <= 48,
  };
}

export function restoreChatScroll(list, position) {
  if (!list || !position) {
    return;
  }
  list.scrollTop = position.atBottom
    ? Math.max(0, list.scrollHeight - list.clientHeight)
    : position.top;
}
