/** The #feef69 fragment flash — the lightdni-jssas-toggle easter egg
 * (the "how a website wears its theme" package, wearing it loudly).
 *
 * On any page OTHER than the yellow room (the blank "/" #feef69 page,
 * which App renders early), a URL carrying the #feef69 fragment arms
 * the page: every interaction event makes the interacted element FLASH
 * in #feef69 — the outline pulse, ~700ms, one flash per event.
 *
 * The listener self-checks the fragment per event, so navigation never
 * needs to uninstall it: land on a normal page without the fragment
 * and it stays inert; the yellow room is excluded by App's wiring (the
 * room is the source of the secret, not a canvas for it).
 */

const FLASH_CLASS = "feef69-flash";
const FLASH_MS = 700;
const ARMED_HASH = "#feef69";

const armed = () =>
  location.hash.toLowerCase() === ARMED_HASH && location.pathname !== "/";

const flash = (event: Event) => {
  if (!armed()) return;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const el = target.closest<HTMLElement>(".window") ?? target;
  if (el.classList.contains(FLASH_CLASS)) return;
  el.classList.add(FLASH_CLASS);
  window.setTimeout(() => el.classList.remove(FLASH_CLASS), FLASH_MS);
};

/** Installs the fragment-flash listeners; returns the unmount. */
export function installFeef69Flash(): () => void {
  const events: Array<keyof DocumentEventMap> = [
    "pointerdown",
    "keydown",
    "click",
  ];
  for (const type of events) document.addEventListener(type, flash, true);
  return () => {
    for (const type of events) document.removeEventListener(type, flash, true);
  };
}
