/**
 * Roving focus over the `.mp-tool` buttons in a pill (the APG toolbar pattern): the pill is one Tab stop,
 * and the arrow keys, Home and End move between its tools. Ported from the first build's roving().
 * Give the pill role="toolbar" and an aria-label. Returns a function that stops it.
 */
export function toolbar(container: HTMLElement): () => void {
  const items = () => [...container.querySelectorAll<HTMLElement>('.mp-tool')];
  const sync = (current?: Element | null) => {
    const list = items();
    const active = list.find((item) => item === current) ?? list.find((item) => item.tabIndex === 0) ?? list[0];
    for (const item of list) item.tabIndex = item === active ? 0 : -1;
  };
  const onKeydown = (event: KeyboardEvent) => {
    const list = items();
    const index = list.indexOf(event.target as HTMLElement);
    if (index < 0) return;
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: list.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const target = list[(next + list.length) % list.length]!;
    sync(target);
    target.focus();
    target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  };
  const onFocusin = (event: FocusEvent) => sync((event.target as Element).closest('.mp-tool'));
  const observer = new container.ownerDocument.defaultView!.MutationObserver(() => sync());
  sync();
  observer.observe(container, { childList: true, subtree: true });
  container.addEventListener('keydown', onKeydown);
  container.addEventListener('focusin', onFocusin);
  return () => {
    observer.disconnect();
    container.removeEventListener('keydown', onKeydown);
    container.removeEventListener('focusin', onFocusin);
  };
}
