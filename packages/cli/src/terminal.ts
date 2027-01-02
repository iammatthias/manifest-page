/**
 * The approval prompt of the approval-required policy (HUMAN-AGENTS.md MP-ACT-004). It reads and
 * writes the controlling terminal device, not standard input, so text piped into the command
 * cannot answer it. With no terminal attached the answer is `no-terminal`, and the command
 * reports INTERACTION_REQUIRED. A typed answer shows that someone at this terminal answered; it
 * does not show who.
 */
import { closeSync, openSync, readSync, writeSync } from 'node:fs';
import type { ApprovalAnswer, ApprovalRequest } from './review';

/** The word that approves a request. */
const answerWord = (request: ApprovalRequest) => (request.operation === 'publisher.create' ? 'create' : 'sign');

const QUESTIONS: Record<ApprovalRequest['operation'], string> = {
  'publisher.create': 'Create a signing key on this machine?',
  'edition.publish': 'Sign and publish with the signing key on this machine?',
  'publication.sign': 'Sign this publication’s settings with the signing key on this machine?',
  'edition.delete': 'Delete this issue and sign the deletion with the signing key on this machine?',
  'short.write': 'Change what manifest.page keeps for this publisher, with the signing key on this machine?',
  'publication.delete': 'Delete this publication and sign the deletion with the signing key on this machine?',
};

/** The prompt text for a request. Every value in it was made terminal-safe by review.ts. */
export function promptText(request: ApprovalRequest): string {
  const width = Math.max('Commitment'.length, ...request.lines.map(([label]) => label.length));
  const row = (label: string, value: string) => `  ${label.padEnd(width)}  ${value}`;
  const creating = request.operation === 'publisher.create';
  return [
    '',
    QUESTIONS[request.operation],
    ...request.lines.map(([label, value]) => row(label, value)),
    ...(request.commitment ? [row('Commitment', request.commitment)] : []),
    ...(request.content.length ? ['', '  Content:', ...request.content.map((line) => `  | ${line}`)] : []),
    '',
    `Type "${answerWord(request)}" to ${creating ? 'create it' : request.commitment ? 'sign this commitment' : 'sign this'}. Anything else cancels: `,
  ].join('\n');
}

export async function terminalApproval(request: ApprovalRequest): Promise<ApprovalAnswer> {
  let tty: number;
  try {
    tty = openSync('/dev/tty', 'r+');
  } catch {
    return 'no-terminal';
  }
  try {
    writeSync(tty, promptText(request));
    const buffer = Buffer.alloc(64);
    const read = readSync(tty, buffer, 0, buffer.length, null);
    return buffer.subarray(0, read).toString('utf8').trim() === answerWord(request) ? 'approved' : 'denied';
  } finally {
    closeSync(tty);
  }
}
