const fs = require('node:fs');
module.exports = async ({
  start,
  D,
  wasm,
  duelUI,
  packHash,
  commit,
  lands,
  main,
  cast,
  choose,
  pass,
  resolve,
  yes,
  pick,
  kind,
  page,
  view,
  decision,
  activate,
  shot,
  h,
}) => {
  const creating = process.env.SAVE_MODE === 'capture',
    loadDir = process.env.LOAD_FROM || '.validation/legacy';
  const bolt = 'Lightning Bolt',
    forest = 'Forest',
    bear = 'Grizzly Bears',
    angel = 'Serra Angel',
    clone = 'Clone',
    box = "Pandora's Box",
    struggle = 'Power Struggle',
    contract = 'Contract from Below';
  const data = [
    [
      'bolt',
      ['Mountain'],
      [],
      [bolt],
      {},
      async () => {
        await main();
        await cast(bolt);
        await choose('opponent');
      },
    ],
    [
      'clone',
      lands(4),
      [bear],
      [clone],
      {},
      async () => {
        await main();
        await cast(clone);
        await pass();
        if ((await kind()) === 'yes_no') await yes();
        if ((await kind()) === 'choose_cards') await pick(0);
        await resolve();
      },
    ],
    ['power', [forest], [struggle, 'Island'], h, {}, resolve],
    [
      'box',
      [box, ...lands(3)],
      [],
      h,
      { seed: 2, olib: angel },
      async () => {
        await activate(box);
        await resolve();
      },
    ],
    [
      'ante',
      ['Swamp'],
      [],
      [contract, bear],
      { stake: 'Sol Ring', ostake: angel, ante: true },
      async () => {
        await main();
        await cast(contract);
        await resolve();
      },
    ],
  ];
  const audit = [];
  for (let [key, a, b, hand, opt, prepare] of data) {
    let record = { key, wasm, duelUI, packHash, commit };
    audit.push(record);
    try {
      let before = creating
        ? null
        : JSON.parse(fs.readFileSync(loadDir + '/' + key + '.save'));
      await start('save-' + key, a, b, hand, {
        ...opt,
        oh: h,
        snapshot: before?.snapshot,
      });
      if (creating) await prepare();
      const capture = async () => ({
        snapshot: await page().evaluate(() => port.serialize()),
        view: await view(),
        decision: await decision(),
      });
      const now = await capture();
      if (!now.view || !now.decision) throw Error('Missing resumed state');
      await shot('loaded');
      if (before) {
        const compare = (v) => [
          v.turnNumber,
          v.activeSeat,
          v.step,
          v.stack,
          v.self,
          v.opponent,
          v.battlefield,
        ];
        const equal = (v, w) =>
          require('node:util').isDeepStrictEqual(compare(v), compare(w));
        record.same = equal(before.view, now.view);
        record.choice = before.decision.kind === now.decision.kind;
        await pass();
        await shot('continued');
        const next = await capture();
        await start('again-' + key, a, b, hand, {
          ...opt,
          oh: h,
          snapshot: next.snapshot,
        });
        record.resaved = equal(next.view, await view());
        await shot('resumed');
        if (!record.same || !record.choice || !record.resaved)
          throw Error('Replay mismatch');
      }
      fs.writeFileSync(D + '/' + key + '.save', JSON.stringify(now));
      record.ok = true;
    } catch (e) {
      record.error = String(e);
      process.exitCode = 1;
      await shot('interrupted').catch(() => {});
    }
    console.log(key, record.ok || record.error);
    fs.writeFileSync(D + '/saves.json', JSON.stringify(audit, null, 2));
  }
};
