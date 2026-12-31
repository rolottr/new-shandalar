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
  until,
  target,
  no,
  h,
  page,
  bear,
  fly,
  wall,
  ring,
  island,
  swamp,
  forest,
  mountain,
  plains,
  aura,
  tapper,
  orc,
  shock,
  dis,
  giant,
  life,
  stats,
  yard,
  atk,
  end,
  second,
  x,
  mode,
  yn,
  pickAny,
  tapperOf,
  skip,
}) => {
  const colors = { 37: 'B', 45: 'U', 179: 'G', 325: 'R', 449: 'W' };
  add(Object.keys(colors).map(Number), async ({ name, id }) => {
    await setup([name, forest, forest]);
    await activate(name, 0);
    await resolve();
    await shot('charged');
    check('charge', Object.values((await perm()).counters), [1]);
    await skip();
    await activate(name, 1);
    await x(1);
    await resolve();
    check('spent', Object.values((await perm()).counters), []);
    check('double', (await mana())[colors[id]], 2);
    await shot('mana');
    for (let n of [0, 2]) {
      await setup([
        { cardName: name, counters: { CHARGE: 2 } },
        forest,
        forest,
      ]);
      await activate(name, 1);
      await shot('select');
      check(
        'counter range',
        [(await decision()).minX, (await decision()).maxX],
        [0, 2],
      );
      await x(n);
      await resolve();
      check(
        'selected rate',
        [(await mana())[colors[id]], (await perm()).counters.CHARGE || 0],
        [1 + n, 2 - n],
      );
      await shot('mana');
    }
  });
  add([15], async ({ name }) => {
    await setup([name, bear, ...lands(3)], [fly]);
    await activate();
    await choose(bear);
    if ((await kind()) === 'choose_targets') await choose(fly);
    await shot('before');
    await resolve();
    check(
      'fight',
      [
        (await perm(bear)).damageMarked,
        (await perm(bear)).tapped,
        await yard('opponent'),
      ],
      [1, true, [fly]],
    );
    await shot('after');
    await setup([name, bear, ...lands(4)], [giant], ['Unsummon']);
    await activate();
    await choose(bear);
    await cast('Unsummon');
    await choose(giant);
    await resolve();
    check(
      'fight fizzles but survivor taps',
      [
        (await perm(bear)).damageMarked,
        (await perm(bear)).tapped,
        !!(await perm(giant)),
      ],
      [0, true, false],
    );
    await shot('survivor');
  });
  add([51], async ({ name }) => {
    for (let pay of [true, false]) {
      await setup([bear, plains, ...lands(pay ? 3 : 2)], [], [name]);
      await main();
      await spell(name, bear);
      await until(
        (s) => s[3] === 'declare_attackers' || s[2] === 'end_of_combat',
      );
      if (
        (await kind()) === 'declare_attackers' &&
        (await decision()).legalAttackerIds.length
      ) {
        await target(bear);
        await pass();
        await yn();
        if (!pay && (await kind()) === 'declare_attackers') {
          check(
            'payment rejected',
            await page().evaluate(
              () => globalThis.trace.at(-1).result.error?.code,
            ),
            'INSUFFICIENT_MANA',
          );
          await tap('[data-action=clear-attackers]');
          await pass();
          await tap('[data-action=skip-attack]');
        }
      }
      await end();
      check(
        'tax',
        [await life(), (await bf()).filter((c) => c.tapped).length],
        pay ? [[20, 18], 5] : [[20, 20], 1],
      );
      await shot('after');
    }
  });
  add([62], async ({ name }) => {
    await setup([forest, forest], [], [name, ring]);
    await main();
    await spell();
    await shot('effect');
    const a = (await actions()).find(
      (a) => a.cardName === name || a.description?.includes(name),
    );
    check('mana action', !!a, true);
    if (a) {
      await tap('[data-ability-action]:visible');
      check('pay life', [await life(), (await mana()).C], [[19, 20], 1]);
      await spell(ring);
      check('spent', !!(await perm(ring)), true);
    }
    await shot('after');
  });
  add([71, 72], async ({ name, id }) => {
    const cap = id === 71 ? 4 : 7;
    await setup(lands(7), [], [name]);
    await main();
    await spell();
    check('entry', (await perm()).power, cap);
    await skip();
    await atk(name);
    await end();
    await until((s) => s[0] === 5);
    check('lost counter', (await perm()).power, cap - 1);
    await shot('before');
    await activate();
    await x(2);
    await resolve();
    check('cap', (await perm()).power, cap);
    await shot('after');
  });
  add([95], async ({ name }) => {
    await setup([name, ...lands(3), plains], [forest, swamp], [dis]);
    await activate();
    check(
      'no swamp',
      (await decision()).requirements[0].legalTargetIds.includes(
        (await perm(swamp)).objectId,
      ),
      false,
    );
    await choose(forest);
    await resolve();
    check(
      'mire',
      [
        (await perm(forest)).typeLine.includes(swamp),
        Object.values((await perm(forest)).counters),
      ],
      [true, [1]],
    );
    await spell(dis, name);
    await shot('before');
    await skip();
    await resolve();
    check(
      'cleanup',
      [
        (await perm(forest)).typeLine.includes(forest),
        Object.values((await perm(forest)).counters),
      ],
      [true, []],
    );
    await shot('after');
  });
  add([103], async ({ name }) => {
    for (let pay of [false, true]) {
      await setup([name, ...lands(3, swamp)], [island]);
      await pass();
      await yn(pay);
      await resolve();
      check('tapped or paid', (await perm()).tapped, !pay);
      if (pay) {
        await activate();
        await choose(island);
        await resolve();
        check('destroyed', await yard('opponent'), [island]);
      } else check('sacrificed', await yard(), [swamp]);
      await shot('after');
    }
  });
  add([133], async ({ name }) => {
    for (const payment of ['mana', 'life', 'decline']) {
      await setup([forest, ...lands(3)], [], [name]);
      await main();
      await spell(name, forest);
      await skip();
      await pass();
      await shot('cost');
      const labels = (await decision()).modes.map((m) => m.label);
      check('payment options', labels, ['Pay {1}', 'Pay 1 life']);
      await mode(payment === 'life' ? 1 : 0);
      check('may decline', await kind(), 'yes_no');
      await yn(payment !== 'decline');
      await resolve();
      check(payment + ' upkeep life', await life(), [
        payment === 'life' ? 19 : 20,
        20,
      ]);
      check(
        payment + ' lands tapped',
        (await bf()).filter((c) => c.tapped).length,
        payment === 'mana' ? 1 : 0,
      );
      check(
        payment + ' land and Aura',
        [!!(await perm(forest)), !!(await perm(name))],
        Array(2).fill(payment !== 'decline'),
      );
      check(
        payment + ' graveyard',
        (await yard()).sort(),
        payment === 'decline' ? [forest, name].sort() : [],
      );
      await shot('after');
    }
  });
  add([304], async ({ name }) => {
    for (const paid of [0, 1, 2]) {
      await setup([aura, ...lands(3)], [], [name]);
      await main();
      await spell(name, aura);
      await skip();
      await pass();
      await shot('cost');
      await x(paid);
      await yn(paid > 0);
      await resolve();
      check('damage for unpaid amount', await life(), [18 + paid, 20]);
      check('paid mana', (await bf()).filter((c) => c.tapped).length, paid);
      await shot('after');
    }
  });
  add([223], async ({ name }) => {
    await setup([forest, ...lands(3, forest), island], [], [name]);
    await main();
    await spell(name, island);
    await activate(island);
    await pass();
    await yn();
    await pickAny(1);
    await resolve();
    check('land destroyed', await yard(), [island]);
    check(
      'moved',
      (await bf()).some((c) => c.cardName === forest && c.attachments.length),
      true,
    );
    await shot('after');
  });
  add([244], async ({ name }) => {
    await setup([
      name,
      ...lands(4),
      { cardName: 'Air Elemental', tapped: true },
      { cardName: bear, tapped: true },
    ]);
    check(
      'blue only',
      [(await perm('Air Elemental')).tapped, (await perm(bear)).tapped],
      [true, false],
    );
    await pass();
    await yn();
    await pickAny(1);
    await resolve();
    check(
      'paid',
      [
        (await perm('Air Elemental')).tapped,
        (await bf()).filter((c) => c.tapped).length,
      ],
      [false, 4],
    );
    await shot('after');
  });
  add([261, 379], async ({ id, name }) => {
    await setup([name, island], [forest]);
    await activate(name);
    await shot('activated');
    if (id === 379) {
      await choose(forest);
      await resolve();
      check(
        'sac and destroy',
        [await yard(), await yard('opponent')],
        [[name], [forest]],
      );
    } else {
      await resolve();
      check('animated', await stats(name), [2, 2]);
      await activate(name, 1);
      await choose(name);
      await resolve();
      check('worker', await stats(name), [3, 3]);
    }
    await shot('after');
    await setup([name]);
    await activate(name, 1);
    await resolve();
    check('mana', (await mana()).C, 1);
    await shot('mana');
  });
  add([276], async ({ name }) => {
    await setup(
      [name, bear, fly, orc, ...lands(4, mountain)],
      [],
      lands(4, shock),
    );
    await main();
    for (let n of [name, bear, fly, orc]) await spell(shock, n);
    await shot('before');
    await skip();
    await pass();
    await yn();
    await resolve();
    check(
      'returned',
      [(await perm())?.power, (await yard()).includes(name)],
      [1, false],
    );
    await shot('after');
  });
  add([277], async ({ name }) => {
    await setup([name, tapper, island], [bear, wall], h, { opp: true });
    await activate();
    check(
      'wall excluded',
      (await decision()).requirements[0].legalTargetIds.includes(
        (await perm(wall)).objectId,
      ),
      false,
    );
    await choose(bear);
    await resolve();
    await tapperOf(bear);
    await second();
    check('destroyed', await yard('opponent'), [bear]);
    await shot('after');
  });
  add([288, 345], async ({ name, id }) => {
    await setup(
      [name, bear, fly, ...lands(4, mountain)],
      [],
      [shock, shock, shock],
    );
    await main();
    await spell(shock, bear);
    if (id === 345) await spell(shock, fly);
    await second();
    if (id === 288) {
      await spell(shock, fly);
      await skip();
    }
    check('death counters', Object.values((await perm()).counters), [2]);
    await shot('before');
    await activate();
    await resolve();
    if (id === 288) check('boost', await stats(name), [2, 2]);
    else {
      await spell(shock, name);
      check(
        'regenerated',
        [(await perm())?.tapped, Object.values((await perm()).counters)],
        [true, [1]],
      );
    }
    await shot('after');
  });
  add([329], async ({ name }) => {
    for (const i of [0, 1]) {
      await setup([tapper, ...lands(4)], [ring], [name]);
      await main();
      await spell(name, ring);
      await activate(tapper);
      await choose(ring);
      await pass();
      await shot('modes');
      check(
        'trigger modes',
        (await decision()).modes.map((m) => m.label),
        ['Deal 1 damage', 'Gain 1 life'],
      );
      await mode(i);
      await choose(i === 0 ? 'opponent' : 'player');
      await resolve();
      check('chosen effect', await life(), i === 0 ? [20, 19] : [21, 20]);
      await shot('after');
    }
  });
  add([335], async ({ name }) => {
    await setup(lands(8, mountain), [], [name, shock]);
    await main();
    await cast(name);
    await x(4);
    await resolve();
    check('heads', await stats(name), [4, 4]);
    await activate();
    await resolve();
    await spell(shock, name);
    check('two lost', await stats(name), [2, 2]);
    await shot('after');
    await skip();
    await activate(name, 1);
    await resolve();
    check('regrow', await stats(name), [3, 3]);
  });
};
