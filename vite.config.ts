import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import {
  computeMediaPlan,
  emitGeneratedMediaTs,
  stageMediaToDist,
} from './tools/build-media.mjs';

function rewriteShandalarCss(
  code: string,
  sourceName: string,
  rewrites: Record<string, string>,
): string {
  if (!code.includes('/assets/shandalar1997/')) return code;

  return code.replace(
    /url\(\s*(['"]?)(\/assets\/shandalar1997\/[^'")\s]+)\1\s*\)/g,
    (_match, _q1, origUrl: string) => {
      const next = rewrites[origUrl];
      if (!next) {
        throw new Error(
          `[shandalar-media] CSS ${sourceName} references pruned or missing 1997 asset: ${origUrl}`,
        );
      }
      return `url('${next}')`;
    },
  );
}

function shandalarMediaPlugin(): Plugin {
  let outDir = 'dist';
  let rootDir = process.cwd();
  let plan: Awaited<ReturnType<typeof computeMediaPlan>> | null = null;

  return {
    name: 'shandalar-immutable-media',
    apply: 'build',
    configResolved(config) {
      rootDir = config.root;
      outDir = config.build.outDir;
    },
    async buildStart() {
      plan = await computeMediaPlan();
      await emitGeneratedMediaTs(plan);
    },
    generateBundle(_options, bundle) {
      if (!plan) return;
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type === 'asset' && fileName.endsWith('.css') && typeof output.source === 'string') {
          output.source = rewriteShandalarCss(output.source, fileName, plan.cssUrlRewrites);
        }
      }
    },
    async closeBundle() {
      if (!plan) return;
      const absOutDir = path.resolve(rootDir, outDir);
      const { count, totalBytes } = await stageMediaToDist(absOutDir, plan);
      console.log(
        `[shandalar-media] Staged ${count} immutable hashed files into ${outDir}/ ` +
          `(${(totalBytes / 1_000_000).toFixed(2)} MB, audio=${plan.audioMode}, packRev=${plan.packRevision}).`,
      );
    },
  };
}

export default defineConfig({
  base: '/',
  plugins: [shandalarMediaPlugin()],
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    assetsDir: 'assets',
    copyPublicDir: false,
    sourcemap: false,
  },
  server: {
    port: 5173,
    strictPort: false,
  },
  preview: {
    port: 4173,
    strictPort: false,
  },
});
