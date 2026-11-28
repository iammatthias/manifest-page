/** Rewrites page.html from the last build's out/stored.v8, without re-encoding anything. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deserialize } from 'node:v8';
import { writePage } from './page.ts';

const { samples, rows, stored } = deserialize(readFileSync(join(import.meta.dir, 'out/stored.v8')));
writePage(join(import.meta.dir, 'page.html'), samples, rows, stored);
