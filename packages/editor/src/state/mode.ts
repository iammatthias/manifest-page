import type { UnsupportedSyntax } from '../markdown/unsupported';
import type { EditMode } from './history';

export type Mode = EditMode | 'preview';

/**
 * Which surface the writer is on. Write mode is never entered over unsupported syntax without
 * the writer confirming the conversion first (MP-EDT-002, MP-ARC-014).
 */
export type ModeState =
  | { kind: 'editing'; mode: EditMode }
  | { kind: 'previewing'; returnTo: EditMode }
  /** Source is shown with the findings; the writer either converts or keeps editing source. */
  | { kind: 'confirmingWrite'; returnTo: 'source' | 'preview'; findings: readonly UnsupportedSyntax[] };

export type ModeEvent =
  | { type: 'request'; mode: Mode; findings: () => readonly UnsupportedSyntax[] }
  | { type: 'confirmConversion' }
  | { type: 'cancelConversion' };

/** The mode the toolbar shows as current. */
export function visibleMode(state: ModeState): Mode {
  switch (state.kind) {
    case 'editing':
      return state.mode;
    case 'previewing':
      return 'preview';
    case 'confirmingWrite':
      return 'source';
  }
}

/** The edit mode to return to from preview. */
function editMode(state: ModeState): EditMode {
  switch (state.kind) {
    case 'editing':
      return state.mode;
    case 'previewing':
      return state.returnTo;
    case 'confirmingWrite':
      return 'source';
  }
}

export function transitionMode(state: ModeState, event: ModeEvent): ModeState {
  switch (event.type) {
    case 'request': {
      if (event.mode === 'preview') return { kind: 'previewing', returnTo: editMode(state) };
      if (event.mode === 'source') return { kind: 'editing', mode: 'source' };
      if (state.kind === 'editing' && state.mode === 'write') return state;
      const findings = event.findings();
      if (findings.length === 0) return { kind: 'editing', mode: 'write' };
      return { kind: 'confirmingWrite', returnTo: state.kind === 'previewing' ? 'preview' : 'source', findings };
    }
    case 'confirmConversion':
      return state.kind === 'confirmingWrite' ? { kind: 'editing', mode: 'write' } : state;
    case 'cancelConversion':
      if (state.kind !== 'confirmingWrite') return state;
      return state.returnTo === 'preview' ? { kind: 'previewing', returnTo: 'source' } : { kind: 'editing', mode: 'source' };
  }
}

/** The mode a freshly opened draft starts in: Write, unless its source needs a decision first. */
export function initialMode(findings: readonly UnsupportedSyntax[]): ModeState {
  return findings.length === 0 ? { kind: 'editing', mode: 'write' } : { kind: 'confirmingWrite', returnTo: 'source', findings };
}
