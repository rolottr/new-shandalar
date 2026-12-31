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
  show,
  tap,
  spell,
  decision,
  choose,
  pass,
  lands,
  events,
  until,
  target,
  pick,
  yes,
  no,
  h,
  page,
}) => {
  const bear = 'Grizzly Bears',
    fly = 'Scryb Sprites',
    wall = 'Wall of Wood',
    z = 'Scathe Zombies',
    angel = 'Serra Angel',
    ring = 'Sol Ring',
    island = 'Island',
    swamp = 'Swamp',
    forest = 'Forest',
    mountain = 'Mountain',
    plains = 'Plains',
    aura = 'Bad Moon',
    tapper = 'Icy Manipulator',
    orc = 'Gray Ogre',
    shock = 'Lightning Bolt',
    dis = 'Disenchant',
    rain = 'Stone Rain',
    sea = 'Underground Sea',
    cm = 'Control Magic',
    growth = 'Giant Growth',
    giant = 'Hill Giant',
    rock = 'Mox Ruby';
  const life = async () => {
    const v = await view();
    return [v.self.life, v.opponent.life];
  };
  const stats = async (name, side) => {
    const c = await perm(name, side);
    return [c?.power, c?.toughness];
  };
  const yard = async (side = 'self') =>
    (await view())[side].graveyard.map((c) => c.cardName);
  const modal = async (n = 0) => {
    await tap('[data-pick-target]:visible', n);
    if ((await kind()) === 'choose_targets') await pass();
  };
  const chooseCard = async (id) => {
    const d = await decision();
    const n = d.legalCardIds.indexOf(id);
    if (n < 0) throw Error('missing choice ' + id);
    await pick(n);
  };

  const pay = {
    80: [2, plains],
    84: [6, swamp],
    130: [2, island],
    152: [4, forest],
    216: [2, swamp],
    294: [1, island],
    374: [1, island],
    381: [2, island],
  };
  const tapped = (cardName) => ({ cardName, tapped: true });
  add(Object.keys(pay).map(Number), async ({ id, name }) => {
    let [n, color] = pay[id];
    for (let paid of [true, false]) {
      const test = id === 130 ? rock : name;
      await setup([
        name,
        ...lands(n, color),
        ...({
          80: [mountain],
          130: [rock],
          374: [tapped(forest)],
          381: ['Air Elemental'],
        }[id] || []),
      ]);
      if (id === 381) check('boost', await stats('Air Elemental'), [5, 5]);
      if (id === 80)
        check(
          'converted',
          (await perm(mountain)).typeLine.includes('Plains'),
          true,
        );
      if (id === 374) check('skipped untap', (await perm(forest)).tapped, true);
      check(
        'upkeep',
        [(await view()).step, (await view()).stack.length],
        ['upkeep', 1],
      );
      await shot('before');
      await pass();
      check('offered', await kind(), 'yes_no');
      if ((await kind()) === 'yes_no') await (paid ? yes() : no());
      await resolve();
      check(
        'paid cost',
        (await bf()).filter((c) => c.cardName === color && c.tapped).length,
        paid ? n : 0,
      );
      check('remains', !!(await perm(test)), paid || id === 152);
      check('consequence', await life(), [
        paid ? 20 : id === 84 ? 13 : id === 152 ? 12 : 20,
        20,
      ]);
      if (!paid && id === 381)
        check('boost gone', await stats('Air Elemental'), [4, 4]);
      if (!paid && id === 80)
        check(
          'Mountain restored',
          (await perm(mountain)).typeLine.includes('Mountain'),
          true,
        );
      await shot('after');
    }
  });
  add([52, 205, 250], async ({ name, id }) => {
    let n = id === 52 ? 1 : id === 205 ? 3 : 4;
    for (let paid of [false, true]) {
      await setup(
        [tapped(name), ...lands(n)],
        id === 205 && paid ? [island] : [],
      );
      check('stays tapped', (await perm()).tapped, true);
      await pass();
      if ((await kind()) === 'yes_no') await (paid ? yes() : no());
      await resolve();
      check('optional untap', (await perm()).tapped, !paid);
      check(
        'cost',
        (await bf()).filter(
          (c) => c.controller === 'player' && c.cardName === island && c.tapped,
        ).length,
        paid ? n : 0,
      );
      if (id === 250 && paid) {
        await activate();
        check('three mana', (await mana()).C, 3);
      }
      if (id === 205 && paid) {
        await until((s) => s[3] === 'declare_attackers');
        await target(name);
        await pass();
        await until((s) => s[2] === 'end_of_combat');
        check('island attack', await life(), [20, 14]);
      }
      await shot('after');
    }
  });
  add([240], async ({ name }) => {
    for (let feed of [false, true]) {
      await setup([name, ...(feed ? [bear] : [])]);
      await pass();
      if ((await kind()) === 'choose_cards') await pick(0);
      await resolve();
      check('sacrifice', await yard(), feed ? [bear] : []);
      check('damage', await life(), [feed ? 20 : 13, 20]);
      await shot('after');
    }
  });
  add([247], async ({ name }) => {
    const results = new Set();
    for (let seed of [1, 2, 3, 7, 10]) {
      await setup([name], [], h, { seed });
      await resolve();
      if ((await kind()) === 'choose_mode') await tap('[data-mode-index="0"]');
      let l = (await view()).self.life;
      check('coin damage', [17, 20].includes(l), true);
      results.add(l);
      await activate();
      check('mana', (await mana()).C, 2);
      await shot('flip');
    }
    check('both outcomes', results.size, 2);
  });
  add([189], async ({ name }) => {
    for (let disable of [false, true]) {
      await setup([name, ...(disable ? [tapper, island] : [])]);
      if (disable) {
        await activate(tapper);
        await choose(name);
        await resolve();
      }
      await until((s) => s[0] === 2 && s[2] === 'draw');
      check('draw trigger', (await view()).stack.length, disable ? 0 : 1);
      await resolve();
      check('draws', (await view()).opponent.libraryCount, disable ? 24 : 23);
      await shot('draw');
    }
  });
  add([393, 93], async ({ id, name }) => {
    for (let n of id === 93 ? [4, 6] : [1, 3]) {
      await setup(lands(4), [], [name], { oh: lands(n, h[0]) });
      await main();
      await cast(name);
      await pass();
      if ((await kind()) === 'choose_targets') await choose('opponent');
      if ((await kind()) === 'choose_player') await show();
      await until((s) => s[0] === 2);
      await resolve();
      if (id === 393)
        check('hand damage', await life(), [20, 20 - Math.max(0, 3 - n)]);
      else {
        await until((s) => s[0] === 3);
        check('discard to four', (await view()).opponent.handCount, 4);
      }
      await shot('after');
    }
  });
  add([307], async ({ name }) => {
    await setup(
      [name, forest, forest, tapped(island)],
      [swamp, tapped(plains)],
    );
    await resolve();
    check('first', await life(), [18, 20]);
    await shot('first');
    await until((s) => s[0] === 2);
    await resolve();
    check('second', await life(), [18, 19]);
    await shot('second');
  });
  add([233], async ({ name }) => {
    await setup([name, tapper, island, forest], []);
    await activate(tapper);
    await choose(forest);
    await resolve();
    check('own forest', await life(), [20, 20]);
    await shot('own');
    await setup([name, tapper, island], [forest]);
    await activate(tapper);
    await choose(forest);
    await resolve();
    check('other forest', await life(), [21, 20]);
    await shot('other');
  });
  add([28, 75], async ({ name, id }) => {
    await setup([tapped(name), ...lands(id === 75 ? 9 : 3)]);
    check('no natural untap', (await perm()).tapped, true);
    await activate();
    await resolve();
    check('untap', (await perm()).tapped, false);
    if (id === 28) {
      await activate(name, 1);
      await resolve();
      check('mana', (await mana()).C, 3);
    } else {
      await main();
      check(
        'outside upkeep',
        (await actions()).some((a) => a.cardName === name),
        false,
      );
    }
    await shot('after');
  });
  add([17], async ({ name }) => {
    await setup([name, ...lands(4)]);
    await resolve();
    check('doom', Object.values((await perm()).counters), [1]);
    await activate();
    await resolve();
    check('remove', Object.values((await perm()).counters), []);
    await until((s) => s[0] === 3 && s[2] === 'draw');
    await resolve();
    check('draw damage', await life(), [19, 19]);
    await shot('draw');
  });
  add([456], async ({ name }) => {
    await setup([
      name,
      tapped(forest),
      tapped(island),
      tapped(swamp),
      tapped(bear),
    ]);
    if ((await kind()) === 'choose_cards') await pick(0);
    check('one land untaps', (await bf()).filter((c) => c.tapped).length, 2);
    check('nonland untaps', (await perm(bear)).tapped, false);
    await shot('after');
  });
};
