/**
 * Records API fixtures (MP-API-016, MP-API-020): request and response pairs from running each
 * operation in a seeded world. Each `*.fixtures.ts` module next to this file exports `record`,
 * runs in its own world, and names the cases it records. `bun test/fixtures/write.ts` rewrites
 * tests/api-fixtures/ from them; test/api-fixtures.test.ts checks the files.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthorService, OperationName, OperationName2, ParamsOf, ParamsOf2 } from '../../src';
import { seededRandom, seededUuid } from '../deterministic';
import { conform, world, type Options, type World } from '../harness';
import { deviationOf, type DeviationId } from '../schema';

export const FIXTURE_DIR = join(import.meta.dir, '../../../../tests/api-fixtures');
/** Fixtures recorded by a format 2 service, checked against the version 2 overlay (factory/protocol-v2). */
export const FIXTURE_DIR_V2 = join(FIXTURE_DIR, 'v2');

export type FixtureCase = {
  name: string;
  /** "invalid-request": the request breaks api.schema.json on purpose, and core must reject it. */
  expect: 'conforming' | 'invalid-request';
  /** A known shape the schema cannot express; schema.ts DEVIATIONS explains each. */
  deviation: DeviationId | null;
  request: unknown;
  response: unknown;
};

/** `format` 2: recorded by a format 2 service; absent for version 1. */
export type FixtureFile = { operation: string; format?: 2; cases: FixtureCase[] };

const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

export class Recorder {
  readonly cases: { operation: string; format: 1 | 2; case: FixtureCase }[] = [];
  private readonly requestId: () => string;

  constructor(
    readonly w: World,
    seed: string,
    readonly format: 1 | 2 = 1,
  ) {
    this.requestId = seededUuid(seededRandom(`${seed}/fixture-requests`));
  }

  /** Calls through the harness, which also checks both envelopes, and records the pair. */
  async call<Op extends OperationName>(name: string, operation: Op, params: ParamsOf<Op>, requestId = this.requestId()) {
    const response = await this.w.call(operation, params, requestId);
    this.push(name, operation, 'conforming', { apiVersion: 1, operation, requestId, params }, response);
    return response;
  }

  /** A format 2 call (the world must be format 2), checked against the version 2 overlay. */
  async call2<Op extends OperationName2>(name: string, operation: Op, params: ParamsOf2<Op>, requestId = this.requestId()) {
    const response = await this.w.call2(operation, params, requestId);
    this.push(name, operation, 'conforming', { apiVersion: 1, operation, requestId, params }, response);
    return response;
  }

  /** A format 2 call on another service (another browser of the same publisher), checked and recorded the same way. */
  async call2On<Op extends OperationName2>(service: AuthorService, name: string, operation: Op, params: ParamsOf2<Op>, requestId = this.requestId()) {
    const request = { apiVersion: 1 as const, operation, requestId, params };
    const response = await service.call2(request);
    conform(operation, request, response, 2);
    this.push(name, operation, 'conforming', request, response);
    return response;
  }

  /** Sends a request that breaks the schema on purpose, straight to the service. */
  async invalid(name: string, operation: OperationName2, request: Record<string, unknown>) {
    const response = await this.w.service.call(request);
    this.push(name, operation, 'invalid-request', request, response);
    return response;
  }

  newRequestId = () => this.requestId();

  private push(name: string, operation: string, expect: FixtureCase['expect'], request: unknown, response: unknown) {
    const deviation = deviationOf(operation, request, response, this.format);
    this.cases.push({ operation, format: this.format, case: { name, expect, deviation, request: json(request), response: json(response) } });
  }
}

/**
 * A fixture module records only its own domain's operations. `options` configures its world, such as host capabilities.
 * A function is called once for each run, for options that hold state of their own (a host session).
 */
type FixtureModule = { record: (recorder: Recorder) => Promise<void>; options?: Omit<Options, 'seed'> | (() => Omit<Options, 'seed'>) };

/** Runs every fixture module in a fresh seeded world and groups the cases by operation. */
export async function generate(): Promise<FixtureFile[]> {
  const files = new Map<string, FixtureCase[]>();
  for (const file of readdirSync(import.meta.dir).filter((f) => f.endsWith('.fixtures.ts')).sort()) {
    const seed = `api-fixtures/${file}`;
    const fixtures = (await import(join(import.meta.dir, file))) as FixtureModule;
    const options = typeof fixtures.options === 'function' ? fixtures.options() : fixtures.options;
    const recorder = new Recorder(await world({ ...options, seed }), seed, options?.format ?? 1);
    await fixtures.record(recorder);
    for (const { operation, format, case: recorded } of recorder.cases) {
      const key = `${format}/${operation}`;
      const cases = files.get(key) ?? [];
      if (cases.some((c) => c.name === recorded.name)) throw new Error(`${operation} records "${recorded.name}" twice`);
      files.set(key, [...cases, recorded]);
    }
  }
  return [...files]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, cases]) => {
      const [format, operation] = key.split('/') as [string, string];
      return format === '2' ? { operation, format: 2 as const, cases } : { operation, cases };
    });
}

export const serialize = (file: FixtureFile) => `${JSON.stringify(file, null, 2)}\n`;
