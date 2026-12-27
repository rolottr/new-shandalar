#!/usr/bin/env node
/**
 * Build `public/data/pack0-display.json` — compact manifest-ordered Oracle/rules sidecar
 * for all 464 Pack-0 cards (448 populated rules + 16 intentional vanilla blanks, including
 * all 12 Astral `past` cards with preserved printed-era wording).
 *
 * Pure Node.js (zero external CLI tools). Fails loudly on any missing or duplicate card.
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');

const manifestPath = resolve(repoRoot, 'public/data/pack0.manifest.json');
const cardsTxtPath = resolve(repoRoot, 'public/data/pack0_cards.txt');
const outputPath = resolve(repoRoot, 'public/data/pack0-display.json');

function parsePack0CardsTxt(raw) {
  const oracleByName = new Map();
  // Match both `@@@@ card` and `@@@@ token ...` headers cleanly so the final card
  // block stops before any trailing token definitions.
  const headerRe = /^@@@@\s+(card|token)\b[^\r\n]*$/gm;
  const markers = [];
  let match;
  while ((match = headerRe.exec(raw)) !== null) {
    markers.push({
      kind: match[1],
      start: match.index + match[0].length,
      headerIndex: match.index,
    });
  }

  for (let i = 0; i < markers.length; i += 1) {
    const marker = markers[i];
    if (marker.kind !== 'card') continue;
    const end = i + 1 < markers.length ? markers[i + 1].headerIndex : raw.length;
    const block = raw.slice(marker.start, end);

    let name = '';
    const oracleLines = [];
    for (const rawLine of block.split(/\r?\n/)) {
      if (rawLine.startsWith('Name:')) {
        name = rawLine.slice(5).trim();
      } else if (rawLine.startsWith('Oracle:')) {
        const unescaped = rawLine.slice(7).trim().replace(/\\n/g, '\n');
        if (unescaped.length > 0) {
          oracleLines.push(unescaped);
        }
      }
    }

    if (!name) {
      throw new Error(`Malformed @@@@ card block #${i} in pack0_cards.txt: missing Name:`);
    }
    if (oracleByName.has(name)) {
      throw new Error(`Duplicate card script "${name}" in pack0_cards.txt`);
    }
    oracleByName.set(name, oracleLines.join('\n'));
  }

  return oracleByName;
}

function main() {
  const manifestRaw = readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(manifestRaw);
  if (!Array.isArray(manifest.cards) || manifest.cards.length === 0) {
    throw new Error('pack0.manifest.json has no cards array');
  }

  const cardsTxtRaw = readFileSync(cardsTxtPath, 'utf8');
  const oracleByName = parsePack0CardsTxt(cardsTxtRaw);

  const seenNames = new Set();
  const seenScryfallIds = new Set();
  const rules = [];
  let populated = 0;
  let vanilla = 0;
  let astralCount = 0;

  for (let i = 0; i < manifest.cards.length; i += 1) {
    const card = manifest.cards[i];
    const name = card?.name;
    const scryfallId = card?.scryfallId;
    if (!name || !scryfallId) {
      throw new Error(`Manifest entry #${i} is missing name or scryfallId`);
    }
    if (seenNames.has(name)) {
      throw new Error(`Duplicate manifest card name "${name}" at index ${i}`);
    }
    if (seenScryfallIds.has(scryfallId)) {
      throw new Error(`Duplicate manifest scryfallId "${scryfallId}" at index ${i}`);
    }
    seenNames.add(name);
    seenScryfallIds.add(scryfallId);

    if (!oracleByName.has(name)) {
      throw new Error(`Manifest card "${name}" (index ${i}) is missing from pack0_cards.txt`);
    }

    const oracle = oracleByName.get(name);
    if (card.bucket === 'astral-past') {
      astralCount += 1;
      if (!oracle) {
        throw new Error(`Astral card "${name}" unexpectedly has empty Oracle text`);
      }
    }
    if (oracle.length > 0) {
      populated += 1;
    } else {
      vanilla += 1;
    }
    rules.push(oracle);
  }

  const rev = createHash('sha256')
    .update(manifest.cards.map((c) => `${c.name}:${c.scryfallId}`).join('\n'))
    .digest('hex')
    .slice(0, 8);

  const payload = {
    v: 1,
    rev,
    count: rules.length,
    rules,
  };

  const json = JSON.stringify(payload);
  writeFileSync(outputPath, json, 'utf8');

  console.log(
    `[build-card-display] Wrote ${outputPath} (${Buffer.byteLength(json, 'utf8')} B) — ` +
      `rev=${rev}, total=${rules.length}, populated=${populated}, vanilla=${vanilla}, astral=${astralCount}`,
  );
}

main();
