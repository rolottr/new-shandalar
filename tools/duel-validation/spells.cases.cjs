module.exports = ({
  add,
  setup,
  yard,
  view,
  check,
  cast,
  main,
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
  until,
  target,
  pick,
  no,
  bear,
  fly,
  angel,
  ring,
  island,
  swamp,
  forest,
  mountain,
  plains,
  orc,
  shock,
  growth,
  giant,
  rock,
  life,
  stats,
  hand,
}) => {
  const x = async (n) => {
    let d = await decision();
    if (d.kind === 'choose_x_value') {
      for (let i = Math.max(1, d.minX); i < n; i++)
        await tap('[data-x-delta="1"]');
      await tap('[data-action=confirm-x]');
    }
  };
  const mode = async (n) => {
    if ((await kind()) === 'choose_mode') {
      await tap('[data-mode-index="' + n + '"]');
      if ((await kind()) === 'choose_mode')
        await tap('[data-action=confirm-modes]');
    }
  };
  const aim = async (t, n) => {
    if ((await kind()) === 'choose_targets') await choose(t);
    await x(n);
    if ((await kind()) === 'choose_targets') await choose(t);
    await resolve();
  };
  const scales = {
    50: [island, 'player'],
    106: [mountain, ring, 1],
    110: [mountain, bear],
    115: [swamp, bear],
    124: [mountain],
    144: [mountain, 'opponent'],
    188: [swamp, bear],
    193: [forest],
    260: [swamp, 'opponent'],
    378: [forest, 'player'],
    2: [plains, 'player'],
  };
  add(Object.keys(scales).map(Number), async ({ name, id }) => {
    const [color, t, n = 3] = scales[id];
    await setup(lands(5, color), [bear, ring, fly, angel], [name], {
      oh: [bear, angel],
    });
    await main();
    await cast(name);
    await mode(0);
    await x(n);
    await aim(t, n);
    await shot('result');
    const v = await view();
    if (id === 50)
      check('three drawn', [v.self.hand.length, v.self.libraryCount], [3, 22]);
    if (id === 106)
      check('one mana artifact in owner graveyard', await yard('opponent'), [
        ring,
      ]);
    if (id === 106)
      check(
        'artifact destroyed and deal X',
        [!!(await perm(ring)), v.opponent.life],
        [false, 19],
      );
    if (id === 110)
      check(
        'lethal exile',
        v.opponent.exile.map((c) => c.cardName),
        [bear],
      );
    if (id === 115)
      check(
        'gain capped by toughness',
        [v.self.life, !!(await perm(bear))],
        [22, false],
      );
    if (id === 124 || id === 193) {
      check('each player', await life(), [17, 17]);
      check(
        'selective damage',
        [
          !!(await perm(bear)),
          !!(await perm(fly)),
          (await perm(angel)).damageMarked,
        ],
        id === 124 ? [false, true, 0] : [true, false, 3],
      );
    }
    if (id === 144) {
      check('single target', await life(), [20, 17]);
      await setup(lands(5, mountain), [bear, angel], [name]);
      await main();
      await cast(name);
      await x(3);
      for (let t of [bear, angel])
        await tap('.is-legal-target[data-card-name="' + t + '"]:visible');
      if ((await kind()) === 'choose_targets') await pass();
      await shot('split');
      await resolve();
      check(
        'rounded down plus surcharge',
        [
          (await perm(bear))?.damageMarked,
          (await perm(angel))?.damageMarked,
          (await bf()).filter((c) => c.tapped).length,
        ],
        [1, 1, 5],
      );
      await shot('split-result');
    }
    if (id === 188) {
      check('pump', await stats(bear), [5, 2]);
      await until((s) => s[0] === 2);
      check('expires', await stats(bear), [2, 2]);
    }
    if (id === 260)
      check(
        'hand smaller than X',
        [v.opponent.handCount, v.opponent.graveyard.length],
        [0, 2],
      );
    if (id === 2 || id === 378) check('life gain', await life(), [23, 20]);
    if (id === 2) {
      await setup([...lands(4, plains), mountain, bear], [], [shock, name]);
      await main();
      await cast(shock);
      await choose(bear);
      await cast(name);
      await mode(1);
      await x(2);
      await choose(bear);
      await resolve();
      check('prevention mode', (await perm(bear))?.damageMarked, 1);
      await shot('prevent');
    }
  });
  add([165, 43, 215, 252], async ({ name, id }) => {
    await setup(
      [
        island,
        id === 165
          ? forest
          : id === 43
            ? mountain
            : id === 215
              ? island
              : swamp,
        giant,
      ],
      [bear],
      [name],
    );
    await spell(name, id === 252 ? undefined : bear);
    check(
      'modified stats',
      await stats(bear),
      id === 165 ? [5, 5] : id === 43 ? [6, 1] : id === 252 ? [0, 2] : [2, 2],
    );
    if (id === 215) check('flying', (await perm(bear)).keywords, ['Flying']);
    if (id === 252) check('both sides', await stats(giant), [1, 3]);
    await shot('effect');
    await until((s) => s[0] === 2);
    check(
      'cleanup',
      [await stats(bear), (await perm(bear)).keywords],
      [[2, 2], []],
    );
  });
  add([445, 453, 401], async ({ name, id }) => {
    await setup(
      lands(3, id === 401 ? island : mountain),
      [],
      [name, giant, bear],
      { oh: [angel] },
    );
    await main();
    await spell();
    let v = await view();
    check(
      'unequal hands',
      [v.self.hand.length, v.opponent.handCount],
      id === 453 ? [2, 1] : [7, 7],
    );
    check(
      'graveyards',
      [v.self.graveyard.length, v.opponent.graveyard.length],
      id === 445 ? [3, 1] : [1, 0],
    );
    check(
      'libraries',
      [v.self.libraryCount, v.opponent.libraryCount],
      id === 453 ? [25, 25] : id === 445 ? [18, 18] : [20, 19],
    );
    await shot('zones');
  });
  add([89, 123, 131, 190, 198, 249], async ({ name, id }) => {
    const color =
      id === 89 ? forest : [198, 123].includes(id) ? mountain : island;
    await setup(
      [...lands(id === 198 ? 7 : 3, color), giant, rock],
      [angel, ring, forest, swamp, bear],
      [name],
    );
    await main();
    await spell(
      name,
      { 89: ring, 123: angel, 131: giant, 190: 'opponent', 249: 'opponent' }[
        id
      ],
    );
    let v = await view();
    if (id === 89)
      check(
        'destroy and compensate',
        [!!(await perm(ring)), v.opponent.life],
        [false, 21],
      );
    if (id === 123)
      check(
        'flying removed and damage',
        [(await perm(angel)).keywords, (await perm(angel)).damageMarked],
        [['Vigilance'], 2],
      );
    if (id === 131)
      check(
        'tap for mana value',
        [(await perm(giant)).tapped, (await mana()).C],
        [true, 4],
      );
    if (id === 190)
      check(
        'other permanents stay in play',
        [
          !!(await perm(angel)),
          !!(await perm(bear)),
          v.opponent.graveyard.length,
        ],
        [true, true, 0],
      );
    if (id === 198)
      check(
        'noncreatures survive',
        [
          !!(await perm(ring)),
          !!(await perm(rock)),
          v.opponent.graveyard.map((c) => c.cardName).sort(),
        ],
        [true, true, [angel, bear].sort()],
      );
    if (id === 249)
      check(
        'opponent has no floated mana',
        Object.values(v.opponent.manaPool).some((n) => n > 0),
        false,
      );
    if (id === 190)
      check(
        'one owner only',
        [v.opponent.handCount, !!(await perm(rock)), !!(await perm(ring))],
        [2, true, false],
      );
    if (id === 198)
      check(
        'all creatures and both players',
        [
          ...(await life()),
          v.battlefield.filter((c) => c.power !== null).length,
        ],
        [14, 14, 0],
      );
    if (id === 249)
      check(
        'lands only',
        [
          (await perm(forest)).tapped,
          (await perm(swamp)).tapped,
          (await perm(ring)).tapped,
        ],
        [true, true, false],
      );
    await shot('after');
  });
  add([400], async ({ name }) => {
    await setup([island, island], [], [name]);
    await main();
    await spell();
    await until((s) => s[0] === 2);
    check('extra turn', (await view()).activeSeat, 'player');
    await until((s) => s[0] === 3);
    check('opponent follows', (await view()).activeSeat, 'opponent');
    await shot('turn');
  });
  add([44, 324], async ({ id, name }) => {
    const t = id === 44 ? orc : 'Air Elemental';
    await setup([id === 44 ? island : mountain], [bear, t], [name]);
    await main();
    await cast(name);
    await mode(1);
    await choose(t);
    await resolve();
    check(
      'permanent mode',
      [!!(await perm(t)), !!(await perm(bear))],
      [false, true],
    );
    await shot('destroy');
    const base = id === 44 ? shock : 'Unsummon';
    await setup([mountain, island, t], [bear], [name, base]);
    await main();
    await cast(base);
    await choose(bear);
    await cast(name);
    await mode(0);
    if ((await kind()) === 'choose_targets') {
      await tap('[data-pick-target]:visible');
      if ((await kind()) === 'choose_targets') await pass();
    }
    await shot('counter');
    await resolve();
    check(
      'counter mode saves target',
      [
        (await perm(bear))?.damageMarked,
        (await view()).self.graveyard.map((c) => c.cardName).sort(),
      ],
      [0, [name, base].sort()],
    );
    await shot('countered');
  });
  add([183], async ({ name }) => {
    await setup([plains, plains, mountain], [bear], [name, name, shock]);
    await main();
    await cast(name);
    await mode(0);
    await choose('player');
    await resolve();
    check('gain', await life(), [23, 20]);
    await cast(name);
    await mode(1);
    await choose(bear);
    await resolve();
    await spell(shock, bear);
    check('prevent', (await perm(bear))?.damageMarked, 0);
    await shot('saved');
  });
  add([85, 100, 231, 371, 305, 155], async ({ name, id }) => {
    const color =
      id === 100 ? swamp : id === 231 ? forest : id === 155 ? mountain : island;
    const base = id === 100 ? growth : id === 231 ? 'Dark Ritual' : shock;
    await setup(
      [
        ...lands(4, color),
        mountain,
        swamp,
        forest,
        bear,
        ...([100, 231].includes(id) ? [name] : []),
      ],
      [],
      [100, 231].includes(id) ? [base] : [name, base],
    );
    await main();
    await cast(base);
    if (base !== 'Dark Ritual')
      await choose(base === growth ? bear : 'opponent');
    if ([100, 231].includes(id)) await activate(name);
    else await cast(name);
    await x(1);
    if ((await kind()) === 'choose_targets') {
      await tap('[data-pick-target]:visible');
      if ((await kind()) === 'choose_targets') await pass();
    }
    if ((await kind()) === 'yes_no') await no();
    await shot('stack');
    if (id === 155 || id === 305) {
      await pass();
      if ((await kind()) === 'yes_no') await no();
      if ((await kind()) === 'choose_targets') await choose('opponent');
    }
    await resolve();
    check('resolved stack', await life(), id === 155 ? [20, 14] : [20, 20]);
    check(
      'spell spent',
      (await view()).self.graveyard.some((c) => c.cardName === base),
      true,
    );
    if (id === 100) check('no growth', await stats(bear), [2, 2]);
    if (id === 231) check('no ritual', (await mana()).B, 0);
    await shot('after');
  });
};
