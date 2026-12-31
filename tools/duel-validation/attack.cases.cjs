module.exports = ({
  add,
  setup,
  view,
  check,
  cast,
  main,
  actions,
  activate,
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
  fly,
  wall,
  angel,
  island,
  swamp,
  forest,
  mountain,
  plains,
  giant,
  life,
  stats,
  yard,
  atk,
  end,
  second,
  lure,
  ice,
  mode,
}) => {
  add([6, 128, 214], async ({ name, id, p }) => {
    await setup([name], [id === 214 ? ice : giant]);
    await until((s) => s[3] === 'declare_attackers');
    if (id === 214) {
      await pass();
      if ((await kind()) === 'declare_attackers') await target(name);
      if ((await kind()) === 'declare_attackers') await pass();
    } else {
      await target(name);
      await pass();
    }
    await end();
    check('evades', await life(), [20, 20 - Number(p)]);
    await shot('evades');
  });
  add([27, 32, 151, 264, 286, 355, 440], async ({ name, id }) => {
    const t = [27, 440].includes(id) ? name : bear;
    const spellCard = ![286, 440].includes(id);
    await setup(
      [
        ...(id === 27 ? [] : [t]),
        ...(id === 286 ? [name] : []),
        ...lands(3, mountain),
        ...lands(4, plains),
        ...lands(4, swamp),
        ...lands(4, forest),
        fly,
      ],
      id === 355
        ? [ice]
        : id === 440
          ? [bear]
          : [27, 32].includes(id)
            ? [wall]
            : [],
      [...(spellCard ? [name] : id === 440 ? ['Lure'] : []), h[0]],
    );
    await main();
    if (id === 27) await spell();
    if (id === 440) await spell('Lure', name);
    await atk(t, ...([264, 286].includes(id) ? [fly] : []));
    if (spellCard && id !== 27)
      await spell(name, [32, 355].includes(id) ? t : undefined);
    if (id === 32) check('double', await stats(t), [4, 2]);
    if ([264, 286].includes(id))
      check('attack boost', await stats(t), [3, id === 264 ? 3 : 2]);
    await end();
    check('damage', await life(), [
      20,
      20 - { 27: 3, 32: 1, 151: 0, 264: 5, 286: 5, 355: 2, 440: 1 }[id],
    ]);
    await shot('damage');
    await second();
    if (id === 440)
      check(
        'lethal to blocker before excess tramples',
        await yard('opponent'),
        [bear],
      );
    if (id === 151 || id === 355) {
      await until((s) => s[0] === 3);
      await atk(bear);
      await end();
      check('effect expires next combat', await life(), [20, 18]);
    }
    if ([32, 27].includes(id))
      check('end death', (await yard()).includes(t), true);
    if ([264, 286].includes(id)) check('expires', await stats(t), [2, 2]);
  });
  add([0, 74, 394], async ({ name, id }) => {
    const blocker = id === 74 ? angel : 'Giant Spider';
    await setup([name, forest, forest, forest], [blocker], [lure]);
    await main();
    await spell(lure, name);
    await atk(name);
    await end();
    check('destroyed blocker', await yard('opponent'), [blocker]);
    await shot('after');
  });
  add([35, 129, 225, 408, 448], async ({ id, name, p }) => {
    const t = Number(p) === 1 ? "Mons's Goblin Raiders" : bear;
    const hate =
      id === 35 ? 'Swords to Plowshares' : id === 448 ? 'Weakness' : undefined;
    await setup(
      [name, giant, forest, forest, forest, plains, swamp],
      [t],
      [lure, ...(hate ? [hate] : [])],
    );
    await main();
    if (hate) {
      await cast(hate);
      let ids = (await decision()).requirements[0].legalTargetIds;
      check('protection', ids.includes((await perm()).objectId), false);
      await choose(giant);
      await resolve();
    }
    await spell(lure, name);
    await atk(name);
    await until((s) => s[2] === 'first_strike_damage', 9);
    check('died first', await yard('opponent'), [t]);
    check('survived', (await perm())?.damageMarked, 0);
    await shot('first');
  });
  add([132, 194, 271, 272, 447], async ({ name, id }) => {
    await setup([name, swamp], [], [id === 447 ? 'Weakness' : h[0]], {
      oh: [h[0], giant],
    });
    if (id === 447) {
      await main();
      check(
        'black spell illegal',
        (await actions()).some((a) => a.cardName === 'Weakness'),
        false,
      );
    }
    await atk(name);
    await end();
    if (id === 194) check('discard', (await view()).opponent.handCount, 1);
    check('attack life', await life(), [
      20,
      id === 271 ? 16 : [194, 132].includes(id) ? 18 : 19,
    ]);
    await shot('dealt');
    await second();
    if (id === 447) check('grew', await stats(name), [2, 2]);
    if (id === 272) {
      await until((s) => s[2] === 'draw');
      await resolve();
      check('asp delayed', await life(), [20, 18]);
    }
    if (id === 132) {
      await setup([name]);
      await second();
      check('stays home', await life(), [18, 20]);
      await shot('home');
    }
  });
  add([253, 300], async ({ id, name }) => {
    const n = id === 253 ? 5 : 10;
    await setup(lands(n, name), [], h, { desktop: true });
    await until((s) => s[3] === 'declare_attackers');
    await shot('before');
    for (let i = 0; i < n; i++) await target(name, i);
    await pass();
    await until((s) => s[3] === 'choose_mode', 8);
    for (let i = 0; i < n; i++) await tap('[data-mode-index]:visible', i);
    await tap('[data-action=confirm-modes]');
    for (let i = 0; i < n + 3 && !(await view()).outcome; i++) await pass();
    const v = await view();
    check(
      'poison kill',
      [v.outcome?.winner, v.outcome?.reason, v.opponent.life],
      ['player', 'Opponent received ten poison counters', 20 - n],
    );
    await shot('poison');
  });
  add([174, 299, 348], async ({ id, name, p }) => {
    const land = id === 174 ? mountain : island;
    await setup([name, island, bear]);
    await until((s) => s[3] === 'declare_attackers');
    check('no matching land', (await decision()).legalAttackerIds, [
      (await perm(bear)).objectId,
    ]);
    await shot('illegal');
    await setup([name, island], [land]);
    await atk(name);
    await end();
    check('damage', await life(), [20, 20 - Number(p)]);
    await shot('legal');
    if (id === 174) {
      await until((s) => s[0] === 3);
      check('remains tapped', (await perm()).tapped, true);
    } else {
      await setup([name, island], [], [h[0]]);
      if (id === 299) {
        await activate();
        await choose('opponent');
        await resolve();
        check('ping', await life(), [20, 19]);
      }
      await setup([name]);
      await resolve();
      check('no island dies', await yard(), [name]);
    }
  });
  add([257], async ({ name }) => {
    const outcomes = new Set();
    for (let seed of [1, 2, 3, 7]) {
      await setup([name], [], h, { seed });
      await atk(name);
      await resolve();
      if ((await kind()) === 'choose_mode') await tap('[data-mode-index="0"]');
      await end();
      const v = await view();
      outcomes.add(v.opponent.life);
      check('tapped', (await perm()).tapped, true);
      await shot('flip');
    }
    check('in or out', [...outcomes].sort(), [14, 20]);
  });
  add([352], async ({ name }) => {
    await setup([name, forest, forest, forest], [fly], [lure]);
    await main();
    await spell(lure, name);
    await atk(name);
    await end();
    check('counter', await stats(name), [5, 5]);
    check('dead', await yard('opponent'), [fly]);
    await shot('after');
  });
  add([367], async ({ name }) => {
    await setup([
      name,
      ...[bear, giant, forest].map((cardName) => ({ cardName, tapped: true })),
    ]);
    if ((await kind()) === 'choose_cards') await pick(0);
    check(
      'one creature',
      (await bf()).filter((c) => c.power !== null && c.tapped).length,
      1,
    );
    check('land', (await perm(forest)).tapped, false);
    await shot('after');
  });
};
