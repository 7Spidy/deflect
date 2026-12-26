/**
 * Everything a fight surface needs from the browser: the earliest possible tap
 * (pointerdown, never click, with the event's own timestamp), Space on a
 * keyboard, and nothing else reacting. Returns the cleanup.
 */
export function bindTaps(
  surface: HTMLElement,
  onTap: (timeStamp: number) => void,
  /** While this returns true, taps and Space belong to a dialog or an overlay. */
  blocked: () => boolean = () => false,
): () => void {
  const isControl = (t: EventTarget | null) => t instanceof Element && t.closest("[data-notap]") !== null;

  const onPointerDown = (e: PointerEvent) => {
    if (isControl(e.target)) return;
    e.preventDefault();
    if (blocked()) return;
    // Any finger counts. A palm resting on the edge is the "primary" pointer,
    // and must not swallow the thumb that parries. A strike takes one tap anyway.
    if (e.pointerType === "mouse" && e.button !== 0) return;
    onTap(e.timeStamp);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // Enter works too, but only on the blade itself: elsewhere it presses a button.
    const onBlade = e.key === "Enter" && e.target instanceof Element && e.target.closest("[data-parry]") !== null;
    if (e.code !== "Space" && e.key !== " " && !onBlade) return;
    // Space is the blade even when the sound button was the last thing pressed.
    if (blocked()) return;
    e.preventDefault();
    if (!e.repeat) onTap(e.timeStamp);
  };
  // A screen reader's double tap may send only a click, with no pointer behind it.
  const onClick = (e: MouseEvent) => {
    if (e.detail === 0 && !blocked() && e.target instanceof Element && e.target.closest("[data-parry]")) onTap(e.timeStamp);
  };
  // Belt and braces against double-tap zoom, scroll, selection, callouts.
  const block = (e: Event) => {
    if (!isControl(e.target)) e.preventDefault();
  };
  const kinds = ["touchstart", "touchmove", "touchend", "dblclick", "contextmenu", "selectstart", "gesturestart"];

  surface.addEventListener("pointerdown", onPointerDown, { passive: false });
  kinds.forEach((k) => surface.addEventListener(k, block, { passive: false }));
  surface.addEventListener("click", onClick);
  window.addEventListener("keydown", onKeyDown);
  return () => {
    surface.removeEventListener("pointerdown", onPointerDown);
    surface.removeEventListener("click", onClick);
    kinds.forEach((k) => surface.removeEventListener(k, block));
    window.removeEventListener("keydown", onKeyDown);
  };
}
