const fs = require('node:fs'),
  { execFileSync } = require('node:child_process');
const manifest = require('../../public/data/pack0.manifest.json');
const historicalIds = new Map(
  manifest.excludedUncodedAbu.map((c) => [c.name, c.microproseCardId]),
);
const campaignIds = manifest.cards.map((c) => c.microproseCardId);
if (
  campaignIds.some((n) => !Number.isInteger(n)) ||
  new Set(campaignIds).size !== manifest.counts.totalUniqueCards
)
  throw Error('Missing or repeated campaign IDs');
const pack = fs
  .readFileSync('public/data/pack0_cards.txt', 'utf8')
  .split('@@@@ ')
  .slice(1);
const names = pack
  .filter((x) => x.startsWith('card'))
  .map((x) => x.match(/^Name:(.+)/m)[1]);
const tokens = pack
  .filter((x) => x.startsWith('token'))
  .map((x) => x.split('\n')[0]);
if (new Set(names).size !== names.length) throw Error('repeated card scripts');
const extras = names.filter(
  (name) => !manifest.cards.some((c) => c.name === name),
);
const cards = [
  ...manifest.cards,
  ...extras.map((name) => ({
    name,
    preferredSet: name.includes('Workshop') ? 'atq' : 'leb',
    bucket: 'pack-only',
  })),
];
const sets = new Map();
const result = cards.map(
  (
    { name, microproseCardId, oracleId, scryfallId, preferredSet, bucket },
    id,
  ) => {
    const set = preferredSet.toUpperCase(),
      path = '.validation/' + set + '.json',
      source = 'https://mtgjson.com/api/v5/' + set + '.json';
    if (!fs.existsSync(path)) {
      fs.mkdirSync('.validation', { recursive: true });
      execFileSync('curl', ['-fsSL', source, '-o', path]);
    }
    if (!sets.has(set))
      sets.set(set, JSON.parse(fs.readFileSync(path)).data.cards);
    const current = sets
      .get(set)
      .find((x) =>
        scryfallId ? x.identifiers.scryfallId === scryfallId : x.name === name,
      );
    if (
      current?.name !== name ||
      (oracleId && current.identifiers.scryfallOracleId !== oracleId) ||
      !names.includes(name)
    )
      throw Error(name);
    return {
      id,
      name,
      microproseCardId,
      excludedHistoricalId: historicalIds.get(name),
      availability:
        microproseCardId != null
          ? 'manifest'
          : historicalIds.has(name)
            ? 'excluded ABU, pack only'
            : 'pack only',
      oracleId: current.identifiers.scryfallOracleId,
      scryfallId: current.identifiers.scryfallId,
      bucket,
      preferredSet,
      source,
      rules: current.text || '',
      type: current.type,
      p: current.power,
      t: current.toughness,
      cost: current.manaCost,
    };
  },
);
for (let field of ['name', 'oracleId', 'scryfallId'])
  if (new Set(result.map((x) => x[field])).size !== names.length)
    throw Error(field);
console.log(manifest.counts, extras, tokens);
fs.writeFileSync('.validation/catalog.json', JSON.stringify(result, null, 2));
