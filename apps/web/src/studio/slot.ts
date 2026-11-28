// What a button that writes the passkey holds before its tap (DESIGN 32.18, "One tap, two prompts"):
// a prepared ceremony, or nothing yet because no write can be prepared before the passkey is read
// (`read-first`). In both the button is enabled; act.ts decides at the tap whether the read comes first.
import { tick } from 'svelte';
import type { StudioStore } from '@manifest/adapters-browser';
import type { Ceremony } from '@manifest/core';
import type { VerifierProfile } from '@manifest/protocol';
import { act, readNeeded, type Act, type ActContext, type ActResult } from './act';
import { armAny, committing, type ArmedCeremony, type ArmedRead, type Performed } from './passkey';
import { counted } from './usage';

export type Slot = { kind: 'ready'; ready: ArmedCeremony } | { kind: 'read-first' };

/** A prepare's answer as a slot: its ceremony armed, `read-first` for `read-needed`, null for no ceremony or any other refusal. */
export async function armSlot(profile: VerifierProfile, prepare: () => Promise<{ ceremony: Ceremony | null }>): Promise<Slot | null> {
  try {
    const { ceremony } = await prepare();
    return ceremony ? { kind: 'ready', ready: armAny(profile, ceremony) } : null;
  } catch (error) {
    return readNeeded(error) ? { kind: 'read-first' } : null;
  }
}

/** The ceremony a slot holds, for Covers.svelte and the held-ceremony checks. */
export const slotCeremony = (slot: Slot | null | undefined): Ceremony | null => (slot?.kind === 'ready' ? slot.ready.ceremony : null);
/** The armed ceremony a slot holds, or null when its tap reads first. */
export const slotReady = (slot: Slot | null | undefined): ArmedCeremony | null => (slot?.kind === 'ready' ? slot.ready : null);

/**
 * A slot's act (act.ts): its tap is the prompt it holds, or the read and then the prompt. `again`
 * prepares the slot once more after the read and sets the screen's own state; the screen's covers are
 * drawn before the prompt (act.ts waits for them).
 */
export function slotAct<R>(context: ActContext, slot: Slot, reading: ArmedRead | null, again: () => Promise<Slot | null>, finish: Act<R>['finish'], status: (line: string) => void, actLine: string): Promise<ActResult<R>> {
  return act(context, {
    ready: slotReady(slot),
    reading,
    prepare: async () => {
      const next = await again();
      await tick();
      return slotReady(next);
    },
    finish,
    status,
    actLine,
  });
}

/** ceremony.commit for a performed tap, with the session settled after it (passkey.ts `committing`); counted (usage.ts) unless `uncounted`. */
export function commitTap(context: ActContext & { store: StudioStore }, ready: ArmedCeremony, performed: Performed, uncounted = false) {
  const { author } = context;
  const commit = (p: Performed) => committing(ready.armed.write, p, () => author.call2('ceremony.commit', { projectId: author.projectId, ceremonyId: ready.ceremony.ceremonyId, proof: p.proof, written: p.written }));
  return uncounted ? commit(performed) : counted(author, context.store, ready.ceremony, Promise.resolve(performed), commit);
}

/** What the prompt did to the passkey, for the line a refusal shows. */
export const wroteBy = (ready: ArmedCeremony, performed: Performed): boolean | null => (ready.armed.write ? performed.written : false);
