module.exports = ({
  add,
  setup,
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
  h,
  bear,
  angel,
  ring,
  island,
  swamp,
  forest,
  mountain,
  plains,
  aura,
  orc,
  dis,
  cm,
  growth,
  life,
  stats,
  x,
  mode,
  hand,
}) => {
  add([306], async ({ name }) => {
    const ctrl = async (n) => (await perm(n))?.controller;
    await setup([forest], [name, island]);
    for (let i = 1; i <= 2; i++) {
      await until((s) => s[0] === i);
      check(
        'upkeep trigger',
        [(await view()).step, (await view()).stack.map((x) => x.cardName)],
        ['upkeep', [name]],
      );
      await shot('before' + i);
      await resolve();
      await shot('after' + i);
      check(
        'swap pair',
        [await ctrl(forest), await ctrl(island)],
        i === 1 ? ['opponent', 'player'] : ['player', 'opponent'],
      );
      check(
        'owners intact',
        [(await perm(forest)).owner, (await perm(island)).owner],
        ['player', 'opponent'],
      );
    }
    for (let [a, b, valid] of [
      [[bear], orc, true],
      [[ring], 'Mox Pearl', true],
      [[forest], orc, false],
      [[], ring, false],
      [[aura], 'Castle', false],
    ]) {
      await setup(a, [name, b], h, { opp: true });
      await shot('before');
      await resolve();
      await shot('after');
      check(
        'matching and unmatched',
        await ctrl(b),
        valid ? 'player' : 'opponent',
      );
      if (a.length)
        check('reciprocal', await ctrl(a[0]), valid ? 'opponent' : 'player');
    }
    await setup([bear, island], [name, orc], ['Unsummon']);
    if ((await view()).stack.length) {
      await cast('Unsummon');
      await choose(orc);
      await shot('invalidate');
      await resolve();
      check(
        'invalidated pair',
        [await ctrl(bear), await ctrl(orc)],
        ['player', undefined],
      );
    } else check('eligible trigger', false, true);
    let options = new Set();
    for (let seed of [1, 2, 7, 41, 97, 777]) {
      const a = [forest, ring, 'Hill Giant'],
        b = [island, 'Mox Pearl', bear];
      await setup(a, [name, ...b], h, { opp: true, seed });
      await resolve();
      const moved = (await bf()).filter((c) => c.owner !== c.controller);
      check('two sides', moved.length, 2);
      const i = a.indexOf(moved.find((c) => c.owner === 'player')?.cardName);
      check(
        'same kind',
        moved.some((c) => c.cardName === b[i]),
        true,
      );
      options.add(i);
    }
    check('different seeds', options.size > 1, true);
    const animate = 'Animate Artifact';
    await setup(
      [ring, ...lands(4), ...lands(6, plains)],
      [name, bear],
      [animate, dis],
    );
    await main();
    await spell(animate, ring);
    await until((s) => s[0] === 2);
    const stack = (await view()).stack;
    check(
      'artifact creature and creature targeted',
      stack[0]?.targets?.slice().sort(),
      [(await perm(ring)).objectId, (await perm(bear)).objectId].sort(),
    );
    await shot('shared-type');
    await cast(dis);
    await choose(animate);
    await resolve();
    check(
      'losing shared type invalidates both transfers',
      [
        await ctrl(ring),
        await ctrl(bear),
        (await perm(ring)).power,
        !!(await perm(animate)),
      ],
      ['player', 'opponent', null, false],
    );
    await shot('type-lost');
  });
  add([289], async ({ name }) => {
    for (let seed of [1, 2, 3, 8, 13]) {
      await setup([name, ...lands(3)], [], h, {
        seed,
        lib: forest,
        olib: seed === 13 ? island : angel,
      });
      await activate();
      await shot('stack');
      await resolve();
      await shot('after');
      const v = await view(),
        copies = v.battlefield.filter((c) => c.power !== null);
      check(
        'no depletion',
        [v.self.libraryCount, v.opponent.libraryCount],
        [25, 25],
      );
      check(
        'valid copies',
        copies.every(
          (c) =>
            [bear, angel].includes(c.cardName) &&
            c.owner === c.controller &&
            c.summoningSick,
        ),
        true,
      );
      check(
        'independent flips',
        copies.map((c) => c.controller).sort(),
        {
          1: [],
          2: ['opponent', 'player'],
          3: ['player'],
          8: ['opponent'],
          13: [],
        }[seed],
      );
      for (let c of copies)
        check(
          'angel token copy',
          [c.cardName, c.power, c.toughness, c.keywords, c.isToken],
          [angel, 4, 4, ['Flying', 'Vigilance'], true],
        );
    }
    await setup([name, ...lands(3)], [], h, {
      seed: 2,
      lib: [angel, bear, ...lands(23, forest)],
      olib: lands(25, mountain),
    });
    await activate();
    await resolve();
    await shot('ordered');
    for (const [turn, expected] of [
      [3, angel],
      [5, bear],
    ]) {
      await until((s) => s[0] === turn && s[2] === 'main', 40);
      check(
        'draw on turn ' + turn,
        (await view()).self.hand.at(-1).cardName,
        expected,
      );
      await shot('draw' + turn);
    }
    const sources = new Set();
    for (let seed of [2, 3, 8, 7, 9, 21, 31]) {
      await setup([name, ...lands(3)], [], h, { seed, lib: bear, olib: angel });
      await activate();
      await resolve();
      const v = await view();
      const copies = v.battlefield.filter((c) => c.isToken);
      check(
        'same creature for both seats',
        new Set(copies.map((c) => c.cardName)).size <= 1,
        true,
      );
      check(
        'mixed pool stays intact',
        [v.self.libraryCount, v.opponent.libraryCount],
        [25, 25],
      );
      for (let c of copies) sources.add(c.cardName);
      await shot('mixed');
      if (sources.size === 2) break;
    }
    check(
      'both libraries sampled across seeds',
      [...sources].sort(),
      [bear, angel].sort(),
    );
  });
  add([73], async ({ name }) => {
    for (let mode of ['accept', 'decline', 'empty']) {
      await setup(
        lands(4),
        mode === 'empty'
          ? []
          : [{ cardName: angel, tapped: true, counters: { '+1/+1': 2 } }, orc],
        [name],
      );
      await main();
      await cast(name);
      await shot('stack');
      await pass();
      check(
        'optional picker only if legal',
        await kind(),
        mode === 'empty' ? 'priority' : 'choose_cards',
      );
      if ((await kind()) === 'choose_cards') {
        const opts = (await decision()).legalCardIds;
        check(
          'only preexisting creatures',
          opts.length,
          mode === 'empty' ? 0 : 2,
        );
        await shot('choice');
        check('optional', (await decision()).minCards, 0);
        if (mode === 'decline') await tap('[data-action=confirm-cards]');
        else if (opts.length) await pick(0);
      }
      await shot('result');
      if (mode === 'accept') {
        let a = await perm(angel, 'player');
        check(
          'printed characteristics',
          [a?.power, a?.toughness, a?.tapped, a?.counters, a?.keywords],
          [4, 4, false, {}, ['Flying', 'Vigilance']],
        );
      } else
        check(
          'uncopied Clone died',
          (await view()).self.graveyard.map((c) => c.cardName),
          [name],
        );
    }
    await setup(lands(8), [angel], [name, name]);
    await main();
    await cast(name);
    await pass();
    await pick(0);
    const original = (await perm(angel, 'player')).objectId;
    await cast(name);
    await pass();
    const n = (await decision()).legalCardIds.indexOf(original);
    await shot('copy-clone');
    if (n >= 0) await pick(n);
    check(
      'copied previous Clone',
      (await bf())
        .filter((c) => c.controller === 'player' && c.cardName === angel)
        .map((c) => c.power),
      [4, 4],
    );
    await shot('after');
  });
  add([82], async ({ name }) => {
    for (let mode of ['ring', 'zero', 'empty']) {
      await setup(
        lands(2),
        mode === 'empty' ? [] : [{ cardName: ring, tapped: true }, 'Mox Pearl'],
        [name],
      );
      await main();
      await cast(name);
      await pass();
      if ((await kind()) === 'choose_cards') {
        if (mode === 'ring') await pick(0);
        else await tap('[data-action=confirm-cards]');
      }
      if (mode === 'ring') {
        const a = await perm(ring, 'player');
        check(
          'copy types',
          [a.typeLine, a.tapped],
          ['Artifact Enchantment', false],
        );
        await activate(ring);
        check('functional copy', (await mana()).C, 2);
      } else
        check('inert enchantment', (await perm())?.typeLine, 'Enchantment');
      await shot('after');
    }
  });
  add([310], async ({ name }) => {
    await setup([name, 'Crusade', forest, forest], [], h, { seed: 2 });
    check('initial size', await stats(name), [3, 4]);
    await resolve();
    check('blue', [(await perm()).colors, await stats(name)], [['U'], [2, 3]]);
    await until((s) => s[0] === 2);
    check(
      'persists',
      [(await perm()).colors, (await view()).stack.length],
      [['U'], 0],
    );
    await activate();
    await resolve();
    check(
      'activated',
      [(await perm()).colors, await stats(name)],
      [['W'], [3, 4]],
    );
    await shot('after');
  });
  add([79], async ({ name }) => {
    for (let bounce of [false, true]) {
      await setup(
        [...lands(4), plains, plains],
        [angel],
        [name, bounce ? 'Unsummon' : dis],
      );
      await main();
      await cast(name);
      await choose(angel);
      if (!bounce) {
        await resolve();
        const c = await perm(angel);
        check(
          'stolen',
          [c.controller, c.owner, c.summoningSick],
          ['player', 'opponent', true],
        );
        await shot('stolen');
      }
      await spell(bounce ? 'Unsummon' : dis, bounce ? angel : name);
      check(
        'aura in graveyard',
        (await view()).self.graveyard.some((c) => c.cardName === name),
        true,
      );
      if (bounce)
        check(
          'illegal target returns to hand',
          (await view()).opponent.handCount,
          2,
        );
      else
        check('control restored', (await perm(angel)).controller, 'opponent');
      await shot('after');
    }
  });
  add([415], async ({ name }) => {
    for (let own of [false, true]) {
      await setup(
        [island, plains, plains, ...(own ? [bear] : [])],
        own ? [] : [bear],
        [name, dis],
      );
      await main();
      await spell(name, bear);
      check('bonus', await stats(bear), [5, 5]);
      await until((s) => s[0] === 2);
      check('opponent trigger', (await view()).stack.length, own ? 0 : 1);
      if (own) await until((s) => s[0] === 3);
      await resolve();
      check('upkeep', await stats(bear), [4, 4]);
      await spell(dis, name);
      check(
        'counter remains',
        [await stats(bear), (await perm(bear)).counters],
        [[1, 1], { '-1/-1': 1 }],
      );
      await shot('removed');
    }
  });
  add([38], async ({ name }) => {
    await setup([island], [], [name], { oh: lands(7, 'Craw Wurm') });
    await main();
    await spell();
    await until((s) => s[0] === 2);
    await resolve();
    check('seven', await life(), [20, 17]);
    await shot('seven');
    for (let n of [4, 5]) {
      await setup(
        [forest, bear],
        [island],
        [growth, ...lands(n - 1, 'Craw Wurm')],
        { opp: true, oh: [name] },
      );
      await until((s) => s[0] === 2);
      check(
        'trigger',
        (await view()).stack.map((c) => c.cardName),
        [name],
      );
      if (n === 5) await spell(growth, bear);
      else await resolve();
      check('four on resolution', await life(), [20, 20]);
      await shot('four');
    }
  });
  add([26], async ({ name }) => {
    for (let side of ['player', 'opponent', 'equal']) {
      const extra = ['Serra Angel', mountain];
      await setup(
        [island, plains, bear, ...(side === 'player' ? extra : [])],
        [swamp, forest, orc, ...(side === 'opponent' ? extra : [])],
        [name, ...h, ...(side === 'player' ? ['Hill Giant'] : [])],
        { oh: side === 'opponent' ? [...h, 'Hill Giant'] : h },
      );
      await main();
      await spell();
      let choices = [];
      while ((await kind()) === 'choose_cards' && choices.length < 4) {
        choices.push((await decision()).zone);
        await pick(0);
      }
      check(
        'choices',
        choices,
        side === 'player' ? ['battlefield', 'hand', 'battlefield'] : [],
      );
      let v = await view();
      for (let seat of ['player', 'opponent']) {
        const cards = v.battlefield.filter((c) => c.controller === seat);
        check(
          'equalize',
          [
            cards.filter((c) => c.typeLine.includes('Land')).length,
            cards.filter((c) => c.power !== null).length,
            seat === 'player' ? v.self.hand.length : v.opponent.handCount,
          ],
          [2, 1, 1],
        );
      }
      await shot('after');
    }
  });
  add([383], async ({ name }) => {
    for (let mode of ['normal', 'boost', 'stolen', 'gone']) {
      await setup(
        mode === 'stolen'
          ? [...lands(4), plains, plains, plains]
          : [plains, forest, island],
        [bear],
        [
          name,
          ...(mode === 'normal'
            ? []
            : [
                mode === 'stolen' ? cm : mode === 'boost' ? growth : 'Unsummon',
              ]),
        ],
      );
      await main();
      if (mode === 'stolen') await spell(cm, bear);
      await cast(name);
      await choose(bear);
      if (mode === 'boost' || mode === 'gone')
        await spell(mode === 'boost' ? growth : 'Unsummon', bear);
      await resolve();
      check(
        'last known power and controller',
        await life(),
        mode === 'gone'
          ? [20, 20]
          : mode === 'stolen'
            ? [22, 20]
            : mode === 'boost'
              ? [20, 25]
              : [20, 22],
      );
      check(
        'owner exile',
        (await view()).opponent.exile.map((c) => c.cardName),
        mode === 'gone' ? [] : [bear],
      );
      await shot('after');
    }
  });
};
