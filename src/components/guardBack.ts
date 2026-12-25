/**
 * One history entry for the whole fight, so the phone's back gesture asks
 * instead of leaving. Counted, because React may mount a fight twice in a row.
 */
let fights = 0;
const inFight = () => (window.history.state as { fight?: boolean } | null)?.fight === true;
export function guardBack(onBack: () => void): () => void {
  const arm = () => {
    if (!inFight()) window.history.pushState({ fight: true }, "");
  };
  const onPopState = () => {
    arm();
    onBack();
  };
  fights += 1;
  arm();
  window.addEventListener("popstate", onPopState);
  return () => {
    fights -= 1;
    window.removeEventListener("popstate", onPopState);
    window.setTimeout(() => {
      if (fights === 0 && inFight()) window.history.back();
    }, 0);
  };
}
