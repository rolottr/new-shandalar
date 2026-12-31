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
    shock = 'Lightning Bolt';
  const alive = async (name) => !!(await perm(name)),
    gy = async () => (await view()).self.graveyard.map((c) => c.cardName);
  const life = async () => {
    const v = await view();
    return [v.self.life, v.opponent.life];
  };
  const dmg = {
    4: [8, 4, 0],
    284: [0, 2, 3],
    311: [0, 1, 0],
    313: [0, 2, 0],
    337: [3, 1, 0],
  };
  add(Object.keys(dmg).map(Number), async ({ name, id }) => {
    const [n, h, s] = dmg[id];
    await setup([name, ...lands(n)], [bear]);
    await activate();
    const ids = (await decision()).requirements[0].legalTargetIds;
    check(
      'players and creature available',
      ['player', 'opponent', (await perm(bear)).objectId].every((i) =>
        ids.includes(i),
      ),
      true,
    );
    await choose('opponent');
    await resolve();
    check('life totals', await life(), [20 - s, 20 - h]);
    if (id === 313) check('lethal backlash', await gy(), [name]);
    else check('activation tapped source', (await perm()).tapped, true);
    await shot('result');
  });
  const act = {
    5: [[mountain], wall, 'tap'],
    119: [[], wall, 'destroy'],
    149: [lands(2), bear, 'tap'],
    176: [[], fly, 'destroy'],
    196: [[island], ring, 'tap'],
    212: [lands(3), orc, 'untap'],
    228: [[], forest, 'untap'],
    280: [[plains, plains], z, 'destroy'],
    308: [[forest, island], bear, 'weaken'],
    317: [[], fly, 'ground'],
    338: [[], orc, 'destroy'],
    150: [lands(2), bear, 'fly'],
  };
  add(Object.keys(act).map(Number), async ({ name, id }) => {
    const [payment, victim, action] = act[id];
    await setup(
      [name, ...payment],
      [bear, wall, fly, ring, forest, z, { cardName: orc, tapped: true }].map(
        (n) => (n === forest ? { cardName: n, tapped: true } : n),
      ),
    );
    await activate();
    const list = (await decision()).requirements[0].legalTargetIds;
    const allowed = (await bf())
      .filter((c) => c.controller === 'opponent' && list.includes(c.objectId))
      .map((c) => c.cardName)
      .sort();
    const creatures = [bear, wall, fly, z, orc];
    const expected = {
      5: [wall],
      119: [wall],
      149: [bear, wall, z, orc],
      176: [fly],
      196: [...creatures, ring, forest],
      212: creatures,
      228: [forest],
      280: [z],
      308: creatures,
      317: creatures,
      338: [orc],
      150: creatures,
    };
    check('eligible opponent permanents', allowed, expected[id].sort());
    await choose(victim);
    await resolve();
    const c = await perm(victim);
    if (action === 'destroy')
      check(
        'graveyard',
        (await view()).opponent.graveyard.map((c) => c.cardName),
        [victim],
      );
    if (action === 'tap' || action === 'untap')
      check(action, c?.tapped, action === 'tap');
    if (action === 'weaken') check('reduced power', c?.power, 0);
    if (action === 'ground' || action === 'fly')
      check('flying', c?.keywords.includes('Flying'), action === 'fly');
    await shot('result');
  });
  const draw = { 178: [[swamp], 18], 213: [lands(4), 20] };
  add([178, 213], async ({ name, id }) => {
    const [a, l] = draw[id];
    await setup([name, ...a]);
    await activate();
    await resolve();
    let v = await view();
    check(
      'draw and cost',
      [v.self.hand.length, v.self.libraryCount, v.self.life],
      [2, 24, l],
    );
    check(
      'cannot repeat',
      (await actions()).some((x) => x.cardName === name),
      false,
    );
    await shot('draw');
  });
  add([14, 238, 365, 142], async ({ name, id }) => {
    await setup(
      [name, ...(id === 14 ? [island] : [])],
      id === 142 ? [forest] : [],
    );
    await activate();
    await resolve();
    check('tapped', (await perm()).tapped, true);
    check(
      'mana',
      Object.entries(await mana()).filter((x) => x[1]),
      [[id === 14 ? 'C' : id === 365 ? 'R' : 'G', id === 14 ? 3 : 1]],
    );
    check(
      'cannot tap twice',
      (await actions()).some((x) => x.cardName === name),
      false,
    );
    await shot('mana');
  });
  add([234, 312], async ({ name, id }) => {
    const amt = id === 234 ? 3 : 4;
    await setup(id === 234 ? [mountain] : lands(3), [angel], [name]);
    await spell(name, angel);
    check('recoil', await life(), [id === 234 ? 20 : 18, 20]);
    if (id === 234)
      check('nonlethal marked', (await perm(angel)).damageMarked, 3);
    else check('lethal', await alive(angel), false);
    await shot('result');
  });
  add([97], async ({ name }) => {
    await setup([swamp], [], [name, 'Black Knight']);
    check(
      'before payment',
      (await actions()).some((a) => a.cardName === 'Black Knight'),
      false,
    );
    await main();
    await spell();
    check('ritual mana', (await mana()).B, 3);
    await spell('Black Knight');
    check(
      'two spent',
      [(await mana()).B, await alive('Black Knight')],
      [1, true],
    );
    await pass();
    check('mana expires', (await mana()).B, 0);
    await shot('spent');
  });
  add([8, 258, 111], async ({ name, id }) => {
    await setup(
      id === 8 ? [island] : [name, ...lands(id === 258 ? 2 : 3)],
      [],
      id === 8 ? [name] : ['Craw Wurm'],
      { oh: [bear, angel] },
    );
    await main();
    if (id === 8) await spell(name, 'opponent');
    else {
      await activate();
      await choose('opponent');
      await resolve();
    }
    const o = (await view()).opponent;
    check(
      'hand library graveyard',
      [o.handCount, o.libraryCount, o.graveyard.length],
      id === 8 ? [5, 22, 0] : id === 258 ? [2, 23, 2] : [1, 25, 1],
    );
    check(
      'controller hand unchanged by target effect',
      (await view()).self.hand.length,
      id === 8 ? 0 : 1,
    );
    await shot('zones');
  });
  add([81, 217, 208, 353], async ({ name, id }) => {
    await setup([name, swamp, 'Badlands'], [swamp], lands(6, 'Craw Wurm'));
    check(
      'upkeep trigger',
      (await view()).stack.map((x) => x.cardName),
      [name],
    );
    await resolve();
    let player = { 81: 19, 217: 18, 208: 22, 353: 19 }[id];
    check('controller upkeep', await life(), [player, 20]);
    await until((s) => s[0] === 2);
    await resolve();
    check('other upkeep', await life(), [
      player,
      [81, 217].includes(id) ? 19 : 20,
    ]);
    await shot('other');
  });
  add([13, 248, 251, 161], async ({ name, id }) => {
    await setup([name, ring], [orc], [mountain, forest]);
    await main();
    await cast(mountain);
    await resolve();
    check('land entry', await life(), [id === 13 ? 18 : 20, 20]);
    await activate(mountain);
    await resolve();
    check('mana produced', (await mana()).R, [248, 161].includes(id) ? 2 : 1);
    check('mana tap life', await life(), [
      id === 251 ? 19 : id === 13 ? 18 : 20,
      20,
    ]);
    if (id === 161) check('red boost', (await perm(orc)).power, 3);
    await activate(ring);
    await resolve();
    check('artifact unaffected', (await mana()).C, 2);
    await shot('land');
  });
};
