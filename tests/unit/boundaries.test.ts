/**
 * Package boundaries (MP-ARC-002). protocol, content, core and print must compile and run outside
 * a browser, so their sources may not reach DOM, IndexedDB, credential or framework globals or
 * modules, and may import only the packages below them.
 *
 * ARCHITECTURE.md section 5 names each package's purpose but draws no dependency graph. This
 * graph is inferred from it (and amendments.md row 1, which only renames packages): protocol is
 * the base, content turns Markdown into protocol records, and core and print consume both. None
 * of the four may depend on a browser adapter, an editor, the reader, the brand package or the app.
 */
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '../..');
// TypeScript is a pinned dev dependency of every package; the root has none of its own.
const ts: typeof import('typescript') = createRequire(join(ROOT, 'packages/core/package.json'))('typescript');

const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  protocol: [],
  content: ['protocol'],
  short: ['protocol'],
  core: ['protocol', 'content', 'short'],
  print: ['protocol', 'content'],
  rss: ['protocol', 'content'],
};

/**
 * Imports outside the graph that are known and tracked. Each names its unblock condition and the
 * test fails once it is no longer needed, so it gets deleted.
 */
const EXCEPTIONS: readonly { file: string; specifier: string; names: readonly string[]; unblock: string }[] = [];

/** Framework and browser-only modules no core package may load. */
const FORBIDDEN_MODULE = /^(svelte|astro|@astrojs\/|@sveltejs\/|prosemirror-|fake-indexeddb|happy-dom|jsdom)/;

/** DOM, storage and credential globals, matched only when the name resolves to the DOM lib. */
const FORBIDDEN_GLOBAL =
  /^(document|window|navigator|indexedDB|localStorage|sessionStorage|location|history|Document|Window|Navigator|Element|Storage|IDB\w*|HTML\w*|SVG\w*|PublicKeyCredential\w*|Credential\w*|Authenticator\w*)$/;

type Violation = string;

const packageOf = (specifier: string) => {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|mts|js|mjs)$/.test(name) && !name.endsWith('.d.ts') ? [path] : [];
  });
}

type ImportEdge = { specifier: string; names: string[]; typeOnly: boolean };

function importsOf(file: string, source: import('typescript').SourceFile): ImportEdge[] {
  const edges: ImportEdge[] = [];
  const visit = (node: import('typescript').Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
      const bindings = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements.map((e) => (e.propertyName ?? e.name).text) : [];
      const typeOnly = ts.isImportDeclaration(node) ? Boolean(clause?.isTypeOnly) : node.isTypeOnly;
      edges.push({ specifier: node.moduleSpecifier.text, names: bindings, typeOnly });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      edges.push({ specifier: node.argument.literal.text, names: [], typeOnly: true });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      edges.push({ specifier: node.arguments[0].text, names: [], typeOnly: false });
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
      edges.push({ specifier: `require() in ${file}`, names: [], typeOnly: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return edges;
}

/** Walks each package's import graph and reports every boundary violation. */
export function checkBoundaries(packages: Readonly<Record<string, readonly string[]>>, root = ROOT): { violations: Violation[]; usedExceptions: Set<string> } {
  const violations: Violation[] = [];
  const usedExceptions = new Set<string>();
  const allFiles: string[] = [];

  for (const [name, allowed] of Object.entries(packages)) {
    const pkgDir = join(root, 'packages', name);
    const srcDir = join(pkgDir, 'src');
    const manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as { exports?: Record<string, string>; dependencies?: Record<string, string> };
    const allowedPackages = new Set(allowed.map((p) => `@manifest/${p}`));
    const exceptionFor = (file: string, edge: ImportEdge) =>
      EXCEPTIONS.find((e) => e.file === relative(root, file) && e.specifier === edge.specifier && edge.typeOnly && edge.names.length > 0 && edge.names.every((n) => e.names.includes(n)));

    for (const dependency of Object.keys(manifest.dependencies ?? {})) {
      if (dependency.startsWith('@manifest/') && !allowedPackages.has(dependency) && !EXCEPTIONS.some((e) => e.specifier === dependency && e.file.startsWith(`packages/${name}/`))) {
        violations.push(`packages/${name}/package.json depends on ${dependency}`);
      }
    }

    // Every export entry and every source file is a root, so unexported files are checked too.
    const entries = Object.values(manifest.exports ?? {}).map((e) => resolve(pkgDir, e));
    const queue = [...entries, ...sourceFiles(srcDir)].map((file) => ({ file, via: [] as string[] }));
    const seen = new Set<string>();
    while (queue.length > 0) {
      const { file, via } = queue.shift()!;
      if (seen.has(file)) continue;
      seen.add(file);
      allFiles.push(file);
      const chain = [...via, relative(root, file)].join(' -> ');
      if (!file.startsWith(srcDir)) {
        violations.push(`${chain} leaves packages/${name}/src`);
        continue;
      }
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
      for (const edge of importsOf(file, source)) {
        const { specifier } = edge;
        if (specifier.startsWith('.')) {
          const base = resolve(dirname(file), specifier);
          const target = [base, `${base}.ts`, join(base, 'index.ts')].find((p) => {
            try {
              return statSync(p).isFile();
            } catch {
              return false;
            }
          });
          if (target) queue.push({ file: target, via: [...via, relative(root, file)] });
          else violations.push(`${chain} imports ${specifier}, which does not resolve`);
          continue;
        }
        const dependency = packageOf(specifier);
        if (dependency.startsWith('@manifest/')) {
          if (allowedPackages.has(dependency)) continue;
          const exception = exceptionFor(file, edge);
          if (exception) usedExceptions.add(exception.file);
          else violations.push(`${chain} imports ${specifier}; ${name} may import only ${[...allowedPackages].join(', ') || 'no workspace package'}`);
        } else if (FORBIDDEN_MODULE.test(specifier) || specifier.startsWith('require()')) {
          violations.push(`${chain} imports ${specifier}`);
        }
      }
    }
  }

  // Globals: a program with the DOM lib loaded, so a DOM name resolves to lib.dom.d.ts exactly
  // when it is a free reference rather than a local binding or a property of a local type.
  const program = ts.createProgram(allFiles, {
    noEmit: true,
    noResolve: true,
    allowJs: true,
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2024.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
    types: [],
  });
  const checker = program.getTypeChecker();
  for (const file of allFiles) {
    const source = program.getSourceFile(file);
    if (!source) continue;
    const visit = (node: import('typescript').Node) => {
      if (ts.isIdentifier(node) && FORBIDDEN_GLOBAL.test(node.text)) {
        const declarations = checker.getSymbolAtLocation(node)?.declarations ?? [];
        if (declarations.length > 0 && declarations.every((d) => /lib\.dom(\.iterable)?\.d\.ts$/.test(d.getSourceFile().fileName))) {
          const { line } = source.getLineAndCharacterOfPosition(node.getStart());
          violations.push(`${relative(root, file)}:${line + 1} uses the browser global ${node.text}`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { violations, usedExceptions };
}

describe('package boundaries', () => {
  test('protocol, content, core and print import no browser, credential or framework API and only the packages below them', () => {
    const { violations } = checkBoundaries(ALLOWED);
    expect(violations).toEqual([]);
  });

  test('every recorded exception is still needed', () => {
    const { usedExceptions } = checkBoundaries(ALLOWED);
    expect(EXCEPTIONS.map((e) => e.file).filter((file) => !usedExceptions.has(file))).toEqual([]);
  });

  test('the check catches a planted violation and ignores a local binding with a DOM name', () => {
    const root = mkdtempSync(join(tmpdir(), 'boundaries-'));
    try {
      const src = join(root, 'packages/planted/src');
      mkdirSync(src, { recursive: true });
      writeFileSync(join(root, 'packages/planted/package.json'), JSON.stringify({ exports: { '.': './src/index.ts' }, dependencies: { '@manifest/editor': 'workspace:*' } }));
      writeFileSync(
        join(src, 'index.ts'),
        [
          "import { mount } from 'svelte';",
          "import type { Draft } from '@manifest/adapters-browser';",
          "export { helper } from './helper';",
          'export const title = () => document.title;',
          'export function local(document: { title: string }) { return document.title; }',
          'const window = 3; export const w = window;',
          'export const db = (factory: IDBFactory) => factory;',
          'export const stored = globalThis.localStorage;',
          'export { mount, type Draft };',
        ].join('\n'),
      );
      writeFileSync(join(src, 'helper.ts'), 'export const helper = () => navigator.credentials;\n');
      const { violations } = checkBoundaries({ planted: ['protocol'] }, root);
      expect(violations.map((v) => v.replace(/^packages\/planted\//, ''))).toEqual([
        'package.json depends on @manifest/editor',
        "src/index.ts imports svelte",
        'src/index.ts imports @manifest/adapters-browser; planted may import only @manifest/protocol',
        'src/index.ts:4 uses the browser global document',
        'src/index.ts:7 uses the browser global IDBFactory',
        'src/index.ts:8 uses the browser global localStorage',
        'src/helper.ts:1 uses the browser global navigator',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
