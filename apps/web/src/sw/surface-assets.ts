// Which built files only Studio loads (release review W2), from the bundler's own graph. A Vite
// plugin records every chunk of the server and client builds with what it imports; after the build,
// each page and each page script is a root for its surface, and a file is Studio's alone when only
// Studio's roots reach it. The reader host answers 404 for those files (worker.ts).
import type { Plugin } from 'vite';

/** One output file and the files it loads. */
export type GraphNode = { fileName: string; root: 'reader' | 'studio' | null; loads: string[] };

/**
 * Studio's sources: its pages, the page component and islands they mount, and the probe page that
 * only Studio's host serves. Svelte is Studio's alone, so the framework's island loader is Studio's
 * too; a reader page that mounted an island would load nothing and fail its own journeys.
 */
const STUDIO_SOURCE = /(\/apps\/web\/src\/(studio|pages\/studio|probe)\/|^virtual:astro:page:src\/(pages\/studio|probe)\/|\/@astrojs\/svelte\/)/;
const PAGE = /^virtual:astro:page:/;

/**
 * The surface a chunk starts, or null when only other chunks load it. A client entry is a page
 * script or an island loader; a server page chunk carries its page's stylesheets. Anything else
 * counts as the reader's, so a doubtful file stays served on both hosts.
 */
function rootOf(environment: string, module: string | null, isEntry: boolean): GraphNode['root'] {
  if (module === null) return null;
  // A virtual module's id starts with a NUL byte.
  const facade = module.replace(/^\0/, '');
  const studio = STUDIO_SOURCE.test(facade);
  if (environment === 'client' && isEntry) return studio ? 'studio' : 'reader';
  if (environment === 'ssr' && PAGE.test(facade)) return studio ? 'studio' : 'reader';
  return null;
}

type Chunk = {
  type: 'chunk' | 'asset';
  fileName: string;
  isEntry?: boolean;
  facadeModuleId?: string | null;
  imports?: string[];
  dynamicImports?: string[];
  viteMetadata?: { importedCss: Set<string>; importedAssets: Set<string> };
};

/** Records the graph of the client and server builds into `graph`. */
export function surfaceGraph(graph: GraphNode[]): Plugin {
  return {
    name: 'manifest:surface-graph',
    apply: 'build',
    generateBundle(_options, bundle) {
      const environment = this.environment?.name ?? '';
      if (environment !== 'client' && environment !== 'ssr') return;
      for (const file of Object.values(bundle) as Chunk[]) {
        if (file.type !== 'chunk') continue;
        const meta = file.viteMetadata;
        graph.push({
          fileName: file.fileName,
          root: rootOf(environment, file.facadeModuleId ?? null, file.isEntry ?? false),
          loads: [...(file.imports ?? []), ...(file.dynamicImports ?? []), ...(meta?.importedCss ?? []), ...(meta?.importedAssets ?? [])],
        });
      }
    },
  };
}

/** The `/_astro/` paths that Studio's roots reach and no reader root does. */
export function studioOnlyAssets(graph: readonly GraphNode[], assetsDir: string): string[] {
  const byName = new Map(graph.map((node) => [node.fileName, node]));
  const reach = (surface: 'reader' | 'studio') => {
    const seen = new Set<string>();
    const queue = graph.filter((node) => node.root === surface).map((node) => node.fileName);
    while (queue.length > 0) {
      const name = queue.pop()!;
      if (seen.has(name)) continue;
      seen.add(name);
      queue.push(...(byName.get(name)?.loads ?? []));
    }
    return seen;
  };
  const reader = reach('reader');
  return [...reach('studio')]
    .filter((name) => !reader.has(name) && name.startsWith(`${assetsDir}/`))
    .map((name) => `/${name}`)
    .sort();
}
