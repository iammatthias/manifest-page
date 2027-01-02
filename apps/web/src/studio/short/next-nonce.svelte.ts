// The nonce the next short-link prompt signs, kept young while a control that spends it is on screen. A tap
// with an old one would ask the network first, and iOS may refuse a passkey sheet that has lost its tap.
import { isReady, warm, type ShortDeps } from '@manifest/short/client';
import { failureText } from './words';

/** A nonce lapses while a page stays open or sleeps, so it is looked at this often. */
const LOOK_MS = 30_000;

export class NextNonce {
  /** One is on its way: a tap now would have to wait for it, so the controls wait instead. */
  refreshing = $state(false);

  constructor(
    private readonly deps: () => Promise<ShortDeps>,
    private readonly publisher: string,
    /** Shows what went wrong, or nothing for an empty text. */
    private readonly say: (problem: string) => void,
  ) {}

  /** Asks for a nonce unless a young one is here. */
  async refresh(): Promise<void> {
    if (isReady(this.publisher)) return;
    this.refreshing = true;
    try {
      await warm(await this.deps(), this.publisher);
    } finally {
      this.refreshing = false;
    }
  }

  /** Whether a tap can open the sheet at once. If not, a nonce is asked for, and the control is offered again. */
  canSign(): boolean {
    if (isReady(this.publisher)) return true;
    this.say('');
    void this.refresh().catch((error: unknown) => this.say(failureText(error)));
    return false;
  }

  /** Keeps it young until the returned function is called. */
  keep(): () => void {
    const fresh = () => void (document.visibilityState === 'visible' && this.refresh().catch(() => {}));
    const tick = setInterval(fresh, LOOK_MS);
    document.addEventListener('visibilitychange', fresh);
    return () => {
      clearInterval(tick);
      document.removeEventListener('visibilitychange', fresh);
    };
  }
}
