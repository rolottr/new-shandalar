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
  const regen = {
    70: [2, island],
    107: [3, island],
    117: [1, swamp],
    163: [3, island],
    237: [1, island],
    349: [1, swamp],
    419: [1, mountain],
    429: [1, swamp],
    430: [1, forest],
    452: [1, swamp],
  };
  add(Object.keys(regen).map(Number), async ({ name, id }) => {
    const [n, color] = regen[id];
    await setup(
      [name, ...lands(6, forest), ...lands(n + 3, color)],
      [],
      ['Desert Twister'],
    );
    await main();
    await cast('Desert Twister');
    await choose(name);
    await activate(name);
    await pass();
    check('shield', (await perm())?.regenerationShields, 1);
    await shot('shield');
    await resolve();
    let c = await perm();
    check(
      'destroy replaced once',
      [c?.tapped, c?.regenerationShields, c?.damageMarked],
      [true, 0, 0],
    );
    if (id === 349) check('swamp bonus', [c?.power, c?.toughness], [3, 3]);
    await shot('survived');
  });
  const wards = {
    39: [swamp, 'Weakness'],
    46: [island, 'Unsummon'],
    180: [forest, growth],
    326: [mountain, shock],
    450: [plains, 'Swords to Plowshares'],
  };
  add(Object.keys(wards).map(Number), async ({ id, name }) => {
    const [color, test] = wards[id];
    await setup([plains, color, bear], [giant], [name, test]);
    await main();
    await spell(name, bear);
    check(
      'ward remains attached',
      (await perm()).attachedToId,
      (await perm(bear)).objectId,
    );
    await cast(test);
    let ids = (await decision()).requirements[0].legalTargetIds;
    check(
      'protected only',
      [
        ids.includes((await perm(bear)).objectId),
        ids.includes((await perm(giant)).objectId),
      ],
      [false, true],
    );
    await shot('legal');
    await choose(giant);
    await resolve();
    check('bear unaffected', await stats(bear), [2, 2]);
  });
  add([7, 77, 281, 340], async ({ name, id }) => {
    const t = id === 77 ? 'player' : bear;
    await setup(
      [name, bear, mountain, ...lands(id === 7 ? 2 : id === 77 ? 3 : 0)],
      [],
      [shock],
    );
    await main();
    await cast(shock);
    await choose(t);
    await activate();
    if (id !== 77) await choose(t);
    await resolve();
    if (id === 77) check('two prevented', await life(), [19, 20]);
    else
      check(
        'one prevented, lethal two',
        [
          (await view()).self.graveyard.some((c) => c.cardName === bear),
          (await events())
            .filter((e) => e.type === 'damage_dealt')
            .map((e) => e.amount),
        ],
        [true, [2]],
      );
    await shot('prevent');
  });
  add([91, 201, 207, 396, 457], async ({ id, name }) => {
    const [color, card, t] = {
      91: [island, 'Jump', bear],
      201: [mountain, shock, 'opponent'],
      207: [plains, 'Holy Strength', bear],
      396: [swamp, 'Weakness', bear],
      457: [forest, growth, bear],
    }[id];
    await setup([name, color, forest, bear], [], [card]);
    await main();
    await cast(card);
    await choose(t);
    check('matching trigger', (await view()).stack.at(-1)?.cardName, name);
    await pass();
    if ((await kind()) === 'yes_no') await yes();
    await resolve();
    check('paid gain', (await view()).self.life, 21);
    check('paid both', (await bf()).filter((c) => c.tapped).length, 2);
    await shot('gain');
  });
  add([34, 36, 61], async ({ name, id }) => {
    await setup([name, ...lands(id === 61 ? 2 : 0)]);
    await activate();
    if ((await kind()) === 'choose_color') {
      check('all choices', (await decision()).legalColors.slice().sort(), [
        'B',
        'G',
        'R',
        'U',
        'W',
      ]);
      await tap('[data-pick-color=R]');
    }
    await resolve();
    check('red mana', (await mana()).R, id === 36 ? 3 : 1);
    if (id === 36)
      check(
        'sacrificed',
        (await view()).self.graveyard.map((c) => c.cardName),
        [name],
      );
    else check('tapped', (await perm()).tapped, true);
    await shot('mana');
  });
  add([41, 145, 186], async ({ name, id }) => {
    const color = id === 145 ? mountain : plains;
    await setup([...lands(4, color), bear], [], [name]);
    await main();
    await spell(name, bear);
    const base = await stats(bear);
    check('passive', base, id === 186 ? [2, 4] : [2, 2]);
    await activate();
    await resolve();
    check(
      'pump',
      await stats(bear),
      id === 186 ? [2, 5] : id === 145 ? [3, 2] : [3, 3],
    );
    await shot('pump');
    await until((s) => s[0] === 2);
    check('expiry', await stats(bear), base);
  });
  add([114, 420], async ({ name, id, p, t }) => {
    const n = id === 114 ? 4 : 2;
    await setup([name, ...lands(n + 1, id === 114 ? mountain : swamp)]);
    for (let i = 0; i < n; i++) {
      await activate();
      await resolve();
      if ((await kind()) === 'choose_x_value')
        await tap('[data-action=end-repeat]');
    }
    check('boost', await stats(name), [Number(p) + n, Number(t)]);
    if (id === 420)
      check(
        'two uses only',
        (await actions()).some((x) => x.cardName === name),
        false,
      );
    await shot('boost');
    await until((s) => s[0] === 2);
    if (id === 114)
      check(
        'four uses sacrifice',
        (await view()).self.graveyard.map((c) => c.cardName),
        [name],
      );
    else check('reset', await stats(name), [Number(p), Number(t)]);
  });
};
