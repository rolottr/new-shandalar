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
  atk,
  end,
  target,
  until,
  mode,
  chooseCard,
  call,
  spell,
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
      'banding',
      ['Battering Ram', bear],
      ['Wall of Ice'],
      h,
      {},
      async () => {
        await atk('Battering Ram', bear);
        if ((await kind()) !== 'choose_cards')
          throw Error('Missing band choice');
        await pick(0);
        await end();
      },
    ],
    [
      'defender',
      ['Wall of Stone', 'Island', 'Plains'],
      [bear, 'Gray Ogre'],
      [call, 'Blaze of Glory'],
      { opp: true },
      async () => {
        await spell(call);
        await until((s) => s[2] === 'declare_attackers' && s[3] === 'priority');
      },
    ],
    [
      'liege',
      ["Gaea's Liege", forest, forest],
      [forest, forest, forest],
      h,
      {},
      async () => {
        await atk("Gaea's Liege");
        await until((s) => s[2] === 'declare_blockers');
      },
    ],
    [
      'eye',
      [...lands(3, 'Plains'), 'Island'],
      h,
      ['Eye for an Eye', call],
      { opp: true },
      async () => {
        await spell(call);
        await until((s) => s[2] === 'declare_blockers' && s[3] === 'priority');
        await cast('Eye for an Eye');
        await pass();
        if ((await kind()) === 'choose_mode')
          await mode(
            (await decision()).modes.findIndex((x) => x.label.includes(h[0])),
          );
        if ((await kind()) === 'choose_cards')
          await chooseCard(
            (await view()).choiceCards.find((c) => c.cardName === h[0])
              .objectId,
          );
        await resolve();
        await end();
      },
    ],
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
        if (['banding', 'defender', 'liege', 'eye'].includes(key)) {
          const legal = (d) =>
            (d.legalActions || []).map((x) => x.actionId).sort();
          record.sameActions = require('node:util').isDeepStrictEqual(
            legal(before.decision),
            legal(now.decision),
          );
          if (!record.sameActions) throw Error('Changed legal actions');
        }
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
