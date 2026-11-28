/**
 * The compiler for hosts without Workers, such as tests and command-line tools. It runs on the
 * calling thread, so a slow draft blocks that thread until it finishes; the service's deadline
 * cannot interrupt it. Browser hosts inject a Worker-backed compiler instead.
 */
import { compileMarkdown } from '@manifest/content';
import type { Compile } from './compile';

export const compileInProcess: Compile = async (markdown, assets) => ({ kind: 'compiled', result: compileMarkdown(markdown, assets) });
