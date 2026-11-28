// DESIGN 33.6: the check points of the account this tab is logged into (R1, R4, N2, N5). The account is
// checked at every trusted input, on `visibilitychange`, `pageshow` and `storage`, once a minute while
// the page is visible, and before every bridge call and every prompt (passkey.ts `guardPrompts`). Once
// it is idle (30 minutes with no input in any tab of it) or locked elsewhere (Lock, a switch, another
// tab's idle check, a removal), the tab leaves: no prompt starts from then on ("Locked."), a ceremony
// already in flight (a prompt, or the commit after it, passkey.ts `holdCeremony`) ends first and its own
// outcome stays on the screen a moment (N2), the open draft is saved, and the page reloads into the gate
// whatever the save answered. A reload empties every holder in page memory (M2).
import { checkAccount, loginOf, noteActive } from './accounts';
import { ACCOUNT_PREFIX, LOCKS_PREFIX, studioStorage } from './local-keys';
import { ceremoniesSettled, ceremonyInFlight, guardPrompts } from './passkey';
import { ACTIVITY_EVENTS } from './session';

/** How long the outcome of a ceremony that was in flight when the account locked stays on the screen (N2). */
const OUTCOME_MS = 4000;

const tabSession = (): Storage | null => {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
};

/**
 * Watches the account `projectId` this tab is logged into. `save` saves the open draft before the page
 * leaves; its answer does not stop the leaving. Returns `check`, true while the account is open, and
 * `stop`, for a switch, which leaves without a reload.
 */
export function watchAccount(projectId: string, save: () => Promise<unknown>): { check: () => boolean; stop: () => void } {
  let leaving = false;
  let stopped = false;
  async function leave() {
    if (leaving || stopped) return;
    leaving = true;
    // From here no prompt starts in this tab (the check refuses it); a ceremony in flight ends as it would, to its own
    // outcome. A commit can start after its prompt has ended, so the count is asked again once the outcome has shown.
    if (ceremonyInFlight()) {
      await ceremoniesSettled();
      await new Promise((resolve) => setTimeout(resolve, OUTCOME_MS));
      await ceremoniesSettled();
    }
    await save().catch(() => {});
    location.replace('/');
  }
  const check = (input = false): boolean => {
    if (stopped) return false;
    const login = loginOf(tabSession());
    const now = Date.now();
    const state = login?.projectId === projectId ? checkAccount(studioStorage(), login, now) : 'locked';
    if (state !== 'open') {
      void leave();
      return false;
    }
    if (input) noteActive(studioStorage(), projectId, now);
    return true;
  };
  const visible = () => document.visibilityState === 'visible';
  const onInput = (event: Event) => {
    if (event.isTrusted && visible()) check(true);
  };
  const onLook = () => void check();
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === ACCOUNT_PREFIX + projectId || event.key === LOCKS_PREFIX + projectId) check();
  };
  for (const type of ACTIVITY_EVENTS) document.addEventListener(type, onInput, { capture: true, passive: true });
  document.addEventListener('visibilitychange', onLook);
  window.addEventListener('pageshow', onLook);
  window.addEventListener('storage', onStorage);
  const timer = setInterval(() => visible() && check(), 60_000);
  const unguard = guardPrompts(() => check());
  return {
    check: () => check(),
    stop() {
      stopped = true;
      for (const type of ACTIVITY_EVENTS) document.removeEventListener(type, onInput, { capture: true });
      document.removeEventListener('visibilitychange', onLook);
      window.removeEventListener('pageshow', onLook);
      window.removeEventListener('storage', onStorage);
      clearInterval(timer);
      unguard();
    },
  };
}
