module.exports = ({
  add,
  setup,
  view,
  check,
  cast,
  main,
  actions,
  activate,
  mana,
  perm,
  bf,
  shot,
  resolve,
  kind,
  tap,
  spell,
  decision,
  choose,
  pass,
  lands,
  events,
  pick,
  h,
  page,
  bear,
  angel,
  island,
  swamp,
  forest,
  mountain,
  plains,
  orc,
  shock,
  life,
  yard,
  second,
  wurm,
  ice,
  x,
  mode,
  skip,
}) => {
  add([21], async ({ name }) => {
    for (let olib of [bear, mountain]) {
      await setup([bear, orc, ...lands(3, forest)], [], [name], {
        olib,
        oh: [forest],
      });
      await main();
      await cast(name);
      await pass();
      await shot('arrival');
      check('opponent chosen by trigger', (await view()).stack[0]?.targets, [
        'opponent',
      ]);
      await choose('opponent');
      await resolve();
      await skip();
      check(
        'chosen type visible',
        await page()
          .locator('.sh-counter-tag[title="Chosen value"]')
          .allTextContents(),
        olib === bear ? ['Bear'] : [],
      );
      check(
        'matching type',
        (await actions()).some((a) => a.cardName === name),
        olib === bear,
      );
      if ((await actions()).some((a) => a.cardName === name)) {
        await activate();
        check('only bear', (await decision()).requirements[0].legalTargetIds, [
          (await perm(bear)).objectId,
        ]);
        await choose(bear);
        await resolve();
        check('buried', await yard(), [bear]);
      }
      await shot('after');
    }
  });
  add([56], async ({ name }) => {
    for (let enemy of [true, false]) {
      await setup(
        [...lands(3, swamp), mountain, ...(enemy ? [] : [bear])],
        enemy ? [bear] : [],
        [shock, name],
      );
      await main();
      await spell(shock, bear);
      await shot('before');
      await spell();
      check(
        'controlled and paid',
        [(await perm(bear, 'player'))?.owner, await life()],
        [enemy ? 'opponent' : 'player', [18, 20]],
      );
      await shot('after');
    }
  });
  add([137, 446], async ({ name, id }) => {
    let seen = new Set();
    for (let seed of [1, 2, 7, 9, 15]) {
      await setup(
        id === 137 ? [name, ...lands(3, forest)] : lands(3),
        [bear],
        id === 137 ? h : [name],
        { seed },
      );
      await main();
      await shot('before');
      if (id === 137) {
        const legal = (await actions()).some((a) => a.cardName === name);
        check('activate for 1GG', legal, true);
        if (!legal) break;
        await activate();
      } else {
        await cast(name);
        await x(1);
      }
      await pass();
      if ((await kind()) === 'choose_color') await tap('[data-pick-color=R]');
      await resolve();
      const v = await view();
      const effects = [
        v.self.libraryCount === 24,
        v.self.life !== 20,
        v.opponent.life !== 20,
        v.opponent.handCount === 0,
        !(await perm(bear)),
        id === 137 && (await perm()).power > 1,
        Object.values(await mana()).some((n) => n > 0),
      ];
      check('one effect', effects.filter(Boolean).length, 1);
      seen.add(effects.indexOf(true));
      await shot('after');
    }
    check('different outcomes', seen.size > 1, true);
    if (id === 446) {
      for (const n of [0, 3]) {
        await setup(lands(5), [bear], [name], { seed: 1, oh: lands(4, bear) });
        await main();
        await cast(name);
        await x(n);
        await shot('paid');
        const from = (await events()).length;
        await pass();
        for (let i = 0; i < n && (await kind()) === 'choose_color'; i++)
          await tap('[data-pick-color=R]');
        await resolve();
        const v = await view();
        const lifeChanges = (await events())
          .slice(from)
          .filter((e) => e.type === 'life_changed').length;
        const effects =
          25 -
          v.self.libraryCount +
          4 -
          v.opponent.handCount +
          lifeChanges +
          Object.values(await mana()).reduce((a, b) => a + b, 0);
        check('random effects equal X', effects, n);
        check(
          'X plus two blue',
          (await bf()).filter((c) => c.tapped).length,
          n + 2,
        );
        await shot('resolved');
      }
    }
  });
  add([162], async ({ name }) => {
    let colors = new Set();
    for (let seed of [1, 2, 7, 13]) {
      await setup([], [], [name], { seed });
      await main();
      await spell();
      await shot('chosen');
      for (let i = 0; i < 2; i++) {
        const names = {
          White: 'W',
          Blue: 'U',
          Black: 'B',
          Red: 'R',
          Green: 'G',
        };
        const shown = await page()
          .locator('.sh-counter-tag[title="Chosen value"]')
          .innerText();
        await activate();
        await resolve();
        const c = Object.entries(await mana()).filter(
          ([k, n]) => n === 1 && k !== 'C',
        );
        check('colored mana', c.length, 1);
        check('display matches mana', names[shown], c[0]?.[0]);
        colors.add(c[0]?.[0]);
        await shot('mana' + i);
        if (!i) {
          await skip();
          await main();
        }
      }
    }
    check('variation', colors.size > 1, true);
  });
  add([173], async ({ name }) => {
    for (let seed of [1, 2, 5, 8]) {
      await setup(
        [name, ...lands(5, mountain)],
        ["Mons's Goblin Raiders", bear],
        h,
        { seed },
      );
      await main();
      await activate();
      await x(2);
      await shot('cost');
      await resolve();
      const count = (await bf()).filter(
        (c) => c.cardName === mountain && c.tapped,
      ).length;
      const hit = (await bf())
        .filter((c) => c.controller === 'opponent' && c.tapped)
        .map((c) => c.cardName);
      check('cost 2RR', count, 4);
      check('random targets', hit.length >= 1 && hit.length <= 2, true);
      await second();
      for (let n of hit)
        check('only goblins stay tapped', (await perm(n)).tapped, n !== bear);
      await shot('after');
    }
  });
  add([285], async ({ name }) => {
    const results = new Set();
    for (let seed of [1, 2, 5, 7]) {
      await setup([...lands(6, mountain), ice], [angel, wurm], [name], {
        seed,
      });
      await main();
      await cast(name);
      await x(3);
      await shot('before');
      await resolve();
      let n = await Promise.all(
        [ice, angel, wurm].map(
          async (card, i) => [7, 4, 4][i] - (await perm(card))?.toughness,
        ),
      );
      check(
        'three distributed',
        n.reduce((a, b) => a + b),
        3,
      );
      results.add(n.join());
      await shot('after');
    }
    check('variation', results.size > 1, true);
  });
  add([320], async ({ name }) => {
    const results = new Set();
    for (let seed of [1, 2, 5, 8]) {
      await setup(lands(5, plains), [], [name], { seed });
      await main();
      await spell();
      let protections = (await perm()).keywords;
      check(
        'protection',
        protections.some((x) => x.toLowerCase().includes('protection')),
        true,
      );
      await activate(name, 0);
      await resolve();
      check(
        'first strike',
        (await perm()).keywords.some((x) =>
          x.toLowerCase().includes('first strike'),
        ),
        true,
      );
      await activate(name, 1);
      await resolve();
      let bonus = (await perm()).power - 2;
      check('random bonus', [0, 1, 2].includes(bonus), true);
      results.add(bonus);
      await shot('after');
      await second();
      check(
        'only permanent protection remains',
        [(await perm()).keywords, (await perm()).power],
        [protections, 2],
      );
    }
    check('variable', results.size > 1, true);
  });
  add([49, 246], async ({ name, id }) => {
    let results = new Set();
    for (let seed of [1, 2, 3, 7]) {
      await setup(
        id === 49 ? [name, island] : [mountain],
        [],
        id === 49 ? h : [name],
        { seed },
      );
      await main();
      if (id === 49) await activate();
      else {
        await cast(name);
        await choose('opponent');
      }
      await pass();
      await mode(0);
      await resolve();
      if (id === 49) {
        let token = (await bf()).find((c) => c.isToken);
        check('sacrificed', await yard(), [name]);
        if (token)
          check(
            'djinn',
            [token.power, token.toughness, token.keywords, token.colors],
            [5, 5, ['Flying'], []],
          );
        check('damage instead', await life(), [token ? 20 : 15, 20]);
      } else {
        const damage = (await events()).filter(
          (e) => e.type === 'damage_dealt',
        );
        check(
          'each tail deals one',
          damage.every((e) => e.amount === 1),
          true,
        );
        check(
          'coin damage totals',
          await life(),
          ['player', 'opponent'].map(
            (t) => 20 - damage.filter((e) => e.targetId === t).length,
          ),
        );
        check('spell finished', (await yard()).includes(name), true);
      }
      results.add((await life()).join());
      await shot('after');
    }
    check('multiple outcomes', results.size > 1, true);
  });
};
