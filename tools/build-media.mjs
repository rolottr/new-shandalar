/**
 * Pure Node.js production media staging & codegen (`tools/build-media.mjs`).
 * Zero external CLI dependencies (runs identically on macOS and Vercel Linux CI).
 *
 * Reads the single source of truth under `public/`:
 *   - 98 active lossless WebP sheets & 4 Full WOFF2 fonts from `public/assets/shandalar1997/`
 *   - Compressed dual-codec Ogg Opus + AAC M4A audio from `public/assets/audio/`
 *   - WASM binary from `public/wasm/shandalar_engine.wasm`
 *   - Pack-0 card data from `public/data/`
 *
 * Outputs:
 *   1. `src/contracts/generated-media.ts` (typed immutable URL maps + compact geometry)
 *   2. Exports `computeMediaPlan()` and `stageMediaToDist(distDir)` for `vite.config.ts`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const PUBLIC_DIR = path.join(REPO_ROOT, 'public');
const MEDIA_1997_DIR = path.join(PUBLIC_DIR, 'assets', 'shandalar1997');
const SRC_1997_MANIFEST = path.join(MEDIA_1997_DIR, 'manifest.json');
const AUDIO_DIR = path.join(PUBLIC_DIR, 'assets', 'audio');
const WASM_PATH = path.join(PUBLIC_DIR, 'wasm', 'shandalar_engine.wasm');
const DATA_DIR = path.join(PUBLIC_DIR, 'data');
const GENERATED_TS_PATH = path.join(REPO_ROOT, 'src', 'contracts', 'generated-media.ts');

const AUDIO_IDS = [
  'music-overworld',
  'music-town',
  'music-duel',
  'music-dungeon',
  'music-boss',
  'vo-siege',
  'vo-alsadim',
  'vo-starcryst',
  'vo-skavius',
  'vo-kzzyn',
  'vo-morgane',
  'vo-arzakon',
  'vo-victory',
];

const ACTIVE_MEDIA_DIRS = ['screens', 'sprites', 'overworld', 'duel'];
const REQUIRED_FONTS = [
  'GoudyMedieval-Pre8th',
  'MagicMedieval',
  'MPlantin-Regular',
  'MPlantin-Bold',
];

function sha8(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

/**
 * Compute the complete deterministic staging plan (pure Node.js, zero writes).
 */
export async function computeMediaPlan() {
  if (!existsSync(MEDIA_1997_DIR)) {
    throw new Error(`Missing 1997 media directory: ${MEDIA_1997_DIR}`);
  }

  /** @type {Array<{ destRel: string; srcPath?: string; content?: Buffer; url: string; bytes: number }>} */
  const stagedFiles = [];
  /** @type {Record<string, string>} */
  const prodMediaUrls = {};
  /** @type {Record<string, string>} */
  const cssUrlRewrites = {};

  // 1. 1997 lossless WebP sheets (screens, sprites, overworld, duel)
  let sheetCount = 0;
  for (const dir of ACTIVE_MEDIA_DIRS) {
    const absDir = path.join(MEDIA_1997_DIR, dir);
    if (!existsSync(absDir)) {
      throw new Error(`Missing 1997 media directory: ${absDir}`);
    }
    const files = (await fs.readdir(absDir)).filter((f) => f.endsWith('.webp')).sort();
    for (const file of files) {
      const stem = file.slice(0, -5);
      const srcPath = path.join(absDir, file);
      const buf = await fs.readFile(srcPath);
      const hash = sha8(buf);
      const destRel = `assets/media/${hash}/${dir}/${file}`;
      const url = `/${destRel}`;
      const key = `${dir}/${stem}`;
      prodMediaUrls[key] = url;
      cssUrlRewrites[`/assets/shandalar1997/${dir}/${file}`] = url;
      stagedFiles.push({ destRel, srcPath, url, bytes: buf.length });
      sheetCount++;
    }
  }
  if (sheetCount === 0) {
    throw new Error('No 1997 WebP sheets found in public/assets/shandalar1997/.');
  }
  if (!prodMediaUrls['overworld/cstline1']) {
    throw new Error('Invariant violated: overworld/cstline1 must exist in staged media!');
  }

  // 2. Full WOFF2 fonts
  const fontsDir = path.join(MEDIA_1997_DIR, 'fonts');
  for (const baseName of REQUIRED_FONTS) {
    const woff2File = `${baseName}.woff2`;
    const srcPath = path.join(fontsDir, woff2File);
    if (!existsSync(srcPath)) {
      throw new Error(`Missing font: ${srcPath}`);
    }
    const buf = await fs.readFile(srcPath);
    const hash = sha8(buf);
    const destRel = `assets/media/${hash}/fonts/${woff2File}`;
    const url = `/${destRel}`;
    prodMediaUrls[`fonts/${woff2File}`] = url;
    cssUrlRewrites[`/assets/shandalar1997/fonts/${woff2File}`] = url;
    stagedFiles.push({ destRel, srcPath, url, bytes: buf.length });
  }

  // 3. Audio: Ogg Opus + AAC M4A from public/assets/audio/
  /** @type {Record<string, { ogg?: string; m4a?: string; primary: string }>} */
  const prodAudioUrls = {};
  const audioMode = 'ogg+m4a';

  for (const id of AUDIO_IDS) {
    const entry = {};
    const oggSrc = path.join(AUDIO_DIR, `${id}.ogg`);
    const m4aSrc = path.join(AUDIO_DIR, `${id}.m4a`);
    if (existsSync(oggSrc)) {
      const buf = await fs.readFile(oggSrc);
      const hash = sha8(buf);
      const destRel = `assets/media/${hash}/audio/${id}.ogg`;
      entry.ogg = `/${destRel}`;
      stagedFiles.push({ destRel, srcPath: oggSrc, url: entry.ogg, bytes: buf.length });
    }
    if (existsSync(m4aSrc)) {
      const buf = await fs.readFile(m4aSrc);
      const hash = sha8(buf);
      const destRel = `assets/media/${hash}/audio/${id}.m4a`;
      entry.m4a = `/${destRel}`;
      stagedFiles.push({ destRel, srcPath: m4aSrc, url: entry.m4a, bytes: buf.length });
    }
    if (!entry.ogg && !entry.m4a) {
      throw new Error(`Missing audio source for ${id} in public/assets/audio/`);
    }
    entry.primary = entry.ogg ?? entry.m4a;
    prodAudioUrls[id] = entry;
  }

  // 4. WASM binary
  if (!existsSync(WASM_PATH)) {
    throw new Error(`Missing WASM binary: ${WASM_PATH}`);
  }
  const wasmBuf = await fs.readFile(WASM_PATH);
  const wasmHash = sha8(wasmBuf);
  const wasmDestRel = `wasm/${wasmHash}/shandalar_engine.wasm`;
  const prodWasmUrl = `/${wasmDestRel}`;
  stagedFiles.push({ destRel: wasmDestRel, srcPath: WASM_PATH, url: prodWasmUrl, bytes: wasmBuf.length });

  // 5. Data files: minified pack0.manifest.json, verbatim pack0_cards.txt, optional pack0-display.json
  const pack0ManifestRaw = await fs.readFile(path.join(DATA_DIR, 'pack0.manifest.json'), 'utf8');
  const pack0ManifestMin = Buffer.from(JSON.stringify(JSON.parse(pack0ManifestRaw)), 'utf8');
  const pack0ManifestHash = sha8(pack0ManifestMin);
  const pack0ManifestDest = `data/${pack0ManifestHash}/pack0.manifest.json`;
  const pack0ManifestUrl = `/${pack0ManifestDest}`;
  stagedFiles.push({
    destRel: pack0ManifestDest,
    content: pack0ManifestMin,
    url: pack0ManifestUrl,
    bytes: pack0ManifestMin.length,
  });

  const pack0CardsBuf = await fs.readFile(path.join(DATA_DIR, 'pack0_cards.txt'));
  // Only the spell itself can offer a drag target from hand. Include modal and
  // chained spell effects, excluding permanent abilities and triggered effects.
  const targetedSpells = pack0CardsBuf.toString().split(/^@@@@ /m)
    .filter(block => /^Types:.*\b(Instant|Sorcery)\b/m.test(block) &&
      /^(A:SP\$|SVar:[^:]+:DB\$).*\bValidTgts\$/m.test(block))
    .map(block => block.match(/^Name:(.+)$/m)[1].trim());
  const pack0CardsHash = sha8(pack0CardsBuf);
  const pack0CardsDest = `data/${pack0CardsHash}/pack0_cards.txt`;
  const pack0CardsUrl = `/${pack0CardsDest}`;
  stagedFiles.push({
    destRel: pack0CardsDest,
    srcPath: path.join(DATA_DIR, 'pack0_cards.txt'),
    url: pack0CardsUrl,
    bytes: pack0CardsBuf.length,
  });

  let pack0DisplayUrl = null;
  let pack0DisplayMin = null;
  const pack0DisplayPath = path.join(DATA_DIR, 'pack0-display.json');
  if (existsSync(pack0DisplayPath)) {
    const raw = await fs.readFile(pack0DisplayPath, 'utf8');
    pack0DisplayMin = Buffer.from(JSON.stringify(JSON.parse(raw)), 'utf8');
    const h = sha8(pack0DisplayMin);
    const destRel = `data/${h}/pack0-display.json`;
    pack0DisplayUrl = `/${destRel}`;
    stagedFiles.push({ destRel, content: pack0DisplayMin, url: pack0DisplayUrl, bytes: pack0DisplayMin.length });
  }

  // Pack revision hash for Cache API keying (sh-art:v3:<rev>)
  const packRevHash = crypto.createHash('sha256');
  packRevHash.update(pack0ManifestMin);
  packRevHash.update('\n');
  packRevHash.update(pack0CardsBuf);
  if (pack0DisplayMin) {
    packRevHash.update('\n');
    packRevHash.update(pack0DisplayMin);
  }
  const packRevision = packRevHash.digest('hex').slice(0, 8);

  // 6. Compact sheet geometry table + compact active-only manifest fallback
  const full1997Manifest = JSON.parse(await fs.readFile(SRC_1997_MANIFEST, 'utf8'));
  /** @type {Record<string, [number, number, number, number] | [number, number, number, number, Array<[number, number]>]>} */
  const compactSheetGeometry = {};
  const compactManifestForFetch = {
    schemaVersion: String(full1997Manifest.schemaVersion ?? '2'),
    terrain: {},
    screens: {},
    sprites: {},
    overworld: {},
    duel: {},
    fonts: {},
  };

  for (const dir of ['overworld', 'sprites']) {
    const section = full1997Manifest[dir] ?? {};
    for (const [stem, entry] of Object.entries(section)) {
      const key = `${dir}/${stem}`;
      const prodUrl = prodMediaUrls[key];
      if (!prodUrl) continue; // pruned unused sheet!
      if (typeof entry.cellW === 'number') {
        const tuple = entry.frameSizes
          ? [entry.cellW, entry.cellH, entry.cols, entry.frameCount, entry.frameSizes]
          : [entry.cellW, entry.cellH, entry.cols, entry.frameCount];
        compactSheetGeometry[key] = tuple;
        compactManifestForFetch[dir][stem] = {
          sheetWidth: entry.sheetWidth,
          sheetHeight: entry.sheetHeight,
          cellW: entry.cellW,
          cellH: entry.cellH,
          cols: entry.cols,
          rows: entry.rows,
          frameCount: entry.frameCount,
          bytes: entry.bytes,
          path: prodUrl,
          source: entry.source,
          ...(entry.frameSizes ? { frameSizes: entry.frameSizes } : {}),
        };
      } else {
        compactManifestForFetch[dir][stem] = {
          path: prodUrl,
          source: entry.source,
          width: entry.width,
          height: entry.height,
          bytes: entry.bytes,
        };
      }
    }
  }
  for (const dir of ['screens', 'duel']) {
    const section = full1997Manifest[dir] ?? {};
    for (const [stem, entry] of Object.entries(section)) {
      const key = `${dir}/${stem}`;
      const prodUrl = prodMediaUrls[key];
      if (!prodUrl) continue;
      compactManifestForFetch[dir][stem] = {
        path: prodUrl,
        source: entry.source,
        width: entry.width,
        height: entry.height,
        bytes: entry.bytes,
      };
    }
  }
  for (const baseName of REQUIRED_FONTS) {
    const key = `fonts/${baseName}.woff2`;
    compactManifestForFetch.fonts[`${baseName}.woff2`] = {
      path: prodMediaUrls[key],
      bytes: stagedFiles.find((s) => s.url === prodMediaUrls[key])?.bytes ?? 0,
    };
  }

  const compactManifestBuf = Buffer.from(JSON.stringify(compactManifestForFetch), 'utf8');
  const compactManifestHash = sha8(compactManifestBuf);
  const compactManifestDest = `data/${compactManifestHash}/shandalar1997-manifest.json`;
  const compactManifestUrl = `/${compactManifestDest}`;
  stagedFiles.push({
    destRel: compactManifestDest,
    content: compactManifestBuf,
    url: compactManifestUrl,
    bytes: compactManifestBuf.length,
  });

  const prodDataUrls = {
    pack0Manifest: pack0ManifestUrl,
    pack0CardsTxt: pack0CardsUrl,
    pack0Display: pack0DisplayUrl,
    shandalar1997Manifest: compactManifestUrl,
  };

  return {
    sheetCount,
    audioMode,
    packRevision,
    targetedSpells,
    prodMediaUrls,
    prodAudioUrls,
    prodWasmUrl,
    prodDataUrls,
    compactSheetGeometry,
    cssUrlRewrites,
    stagedFiles,
  };
}

/**
 * Emit `src/contracts/generated-media.ts` cleanly and deterministically.
 */
export async function emitGeneratedMediaTs(plan) {
  const lines = [
    '/*',
    ' * AUTO-GENERATED BY `tools/build-media.mjs` — DO NOT EDIT MANUALLY.',
    ' * Re-run `node tools/build-media.mjs` (or `pnpm build`) after updating media/data.',
    ' */',
    '',
    'export interface ProdAudioEntry {',
    '  readonly ogg?: string;',
    '  readonly m4a?: string;',
    '  readonly primary: string;',
    '}',
    '',
    '/** Compact sprite-sheet geometry: [cellW, cellH, cols, frameCount, frameSizes?] */',
    'export type CompactSheetTuple =',
    '  | readonly [number, number, number, number]',
    '  | readonly [number, number, number, number, readonly (readonly [number, number])[]];',
    '',
    `export const PACK_REVISION = ${JSON.stringify(plan.packRevision)} as const;`,
    `export const TARGETED_SPELLS: readonly string[] = ${JSON.stringify(plan.targetedSpells)};`,
    '',
    `export const PROD_WASM_URL = ${JSON.stringify(plan.prodWasmUrl)} as const;`,
    '',
    `export const PROD_DATA_URLS = ${JSON.stringify(plan.prodDataUrls, null, 2)} as const;`,
    '',
    `export const PROD_MEDIA_URLS: Readonly<Record<string, string>> = ${JSON.stringify(
      plan.prodMediaUrls,
      null,
      2
    )};`,
    '',
    `export const PROD_AUDIO_URLS: Readonly<Record<string, ProdAudioEntry>> = ${JSON.stringify(
      plan.prodAudioUrls,
      null,
      2
    )};`,
    '',
    `export const COMPACT_SHEET_GEOMETRY: Readonly<Record<string, CompactSheetTuple>> = ${JSON.stringify(
      plan.compactSheetGeometry
    )};`,
    '',
  ];

  const content = lines.join('\n');
  let prev = null;
  try {
    prev = await fs.readFile(GENERATED_TS_PATH, 'utf8');
  } catch {
    // file does not exist yet
  }
  if (prev !== content) {
    await fs.writeFile(GENERATED_TS_PATH, content, 'utf8');
  }
}

/**
 * Copy ONLY the allowlisted content-hashed media, wasm, and data files into `distDir`.
 */
export async function stageMediaToDist(distDir, plan) {
  let totalBytes = 0;
  for (const item of plan.stagedFiles) {
    const outPath = path.join(distDir, item.destRel);
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    if (item.content !== undefined) {
      await fs.writeFile(outPath, item.content);
    } else if (item.srcPath) {
      await fs.copyFile(item.srcPath, outPath);
    }
    totalBytes += item.bytes;
  }
  return { count: plan.stagedFiles.length, totalBytes };
}

// CLI entry point
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  computeMediaPlan()
    .then(async (plan) => {
      await emitGeneratedMediaTs(plan);
      const totalStagedBytes = plan.stagedFiles.reduce((s, f) => s + f.bytes, 0);
      console.log(
        `[build-media] Generated src/contracts/generated-media.ts: ` +
          `${plan.sheetCount} lossless WebP sheets, ${REQUIRED_FONTS.length} WOFF2 fonts, ` +
          `audio=${plan.audioMode}, packRev=${plan.packRevision}, ` +
          `${plan.stagedFiles.length} staged files (${(totalStagedBytes / 1_000_000).toFixed(2)} MB).`
      );
    })
    .catch((err) => {
      console.error('[build-media] FAILED:', err);
      process.exit(1);
    });
}
