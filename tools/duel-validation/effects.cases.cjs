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
}) => {
  const bear = 'Grizzly Bears',
    ogre = 'Gray Ogre',
    angel = 'Serra Angel',
    ring = 'Sol Ring',
    aura = 'Bad Moon',
    wall = 'Wall of Wood',
    swamp = 'Swamp',
    forest = 'Forest',
    island = 'Island',
    mountain = 'Mountain',
    plains = 'Plains',
    z = 'Scathe Zombies',
    artifact = 'Ornithopter';
  const names = (cards) => cards.map((c) => c.cardName).sort();
  const graves = async () => {
    let v = await view();
    return names([...v.self.graveyard, ...v.opponent.graveyard]);
  };
  const colors = { B: swamp, U: island, R: mountain, W: plains, G: forest };
  function cost(c) {
    return [...c.matchAll(/\{(\w+)\}/g)].flatMap(
      ([, v]) => colors[v] || lands(Number(v)),
    );
  }
  const mass = {
    16: [
      [forest, angel],
      [mountain, bear],
      [forest, mountain],
    ],
    147: [
      [plains, angel],
      [plains, forest, 'Savannah'],
      [plains, plains, 'Savannah'],
    ],
    406: [
      [island, bear],
      [island, 'Tundra', swamp],
      [island, island, 'Tundra'],
    ],
    359: [
      [artifact, bear],
      [ring, angel, aura],
      [artifact, ring],
    ],
    403: [
      [aura, ring],
      ['Crusade', bear],
      [aura, 'Crusade'],
    ],
    459: [
      [artifact, ring, bear],
      [angel, aura],
      [artifact, bear, angel],
    ],
  };
  add(Object.keys(mass).map(Number), async ({ name, cost: c, id }) => {
    const [a, b, gone] = mass[id],
      pay = cost(c).map((n) => (n === island && id === 406 ? island : n));
    await setup([...pay, ...a], b, [name]);
    await main();
    await cast(name);
    await shot('stack');
    await resolve();
    const lost = [
      ...gone,
      ...(id === 16
        ? pay
        : pay.filter((n) =>
            id === 147 ? n === plains : id === 406 ? n === island : false,
          )),
    ];
    check(
      'destroy all matching across seats',
      await graves(),
      [...lost, name].sort(),
    );
    const remaining = [...pay, ...a, ...b];
    for (let n of lost) remaining.splice(remaining.indexOf(n), 1);
    check('unaffected', names(await bf()), remaining.sort());
    await shot('after');
  });
  const single = {
    105: [aura, [ring, angel, swamp], []],
    109: [aura, [ring], [angel, forest]],
    146: [bear, [forest], [ring, aura]],
    358: [ring, [artifact], [bear, aura]],
    363: [forest, [mountain], [bear, ring]],
    377: [forest, [swamp], [bear, ring]],
    195: [mountain, [forest], [ring, bear]],
    389: [bear, [angel], [artifact, z]],
    409: [wall, [], [bear, ring]],
    416: [angel, [artifact], [ring, swamp]],
    375: [ring, [artifact], [bear, swamp]],
  };
  add(Object.keys(single).map(Number), async ({ id, name, cost: c }) => {
    const [victim, allowed, other] = single[id];
    await setup(cost(c), [victim, ...allowed, ...other], [name]);
    await main();
    await cast(name);
    const ids = (await decision()).requirements[0].legalTargetIds;
    const list = (await bf()).filter(
      (c) => c.controller === 'opponent' && ids.includes(c.objectId),
    );
    check('legal opponent targets', names(list), [victim, ...allowed].sort());
    await choose(victim);
    await shot('target');
    await resolve();
    const v = await view();
    if (id === 416) check('return to owner', v.opponent.handCount, 2);
    else if (id === 375) {
      check(
        'controller and owner',
        [(await perm(ring)).controller, (await perm(ring)).owner],
        ['player', 'opponent'],
      );
      check(
        'attachment',
        (await perm()).attachedToId,
        (await perm(ring)).objectId,
      );
    } else check('destroy only target', names(v.opponent.graveyard), [victim]);
    check(
      'survivors',
      names(v.battlefield.filter((x) => x.controller === 'opponent')),
      [...allowed, ...other].sort(),
    );
    await shot('after');
  });
  const buff = {
    112: [3, 3],
    167: [2, 2],
    187: [1, 2],
    197: [2, -2],
    414: [2, 1],
    443: [-2, -1],
    134: [0, 0, 'Vigilance'],
    148: [0, 0, 'Flying'],
    224: [0, 0, 'First strike'],
    444: [0, 2, 'Reach'],
    55: [0, 0, 'Mountainwalk'],
  };
  add(Object.keys(buff).map(Number), async ({ id, name, cost: c }) => {
    const [x, y, keyword] = buff[id],
      host = 'Hill Giant';
    await setup(
      [...cost(c), plains, plains],
      [host, bear],
      [name, 'Disenchant'],
    );
    await main();
    await spell(name, host);
    await shot('attached');
    const body = await perm(host);
    check(
      'enchants opponent creature',
      (await perm())?.attachedToId,
      body.objectId,
    );
    check('continuous effect', [body.power, body.toughness], [3 + x, 3 + y]);
    if (keyword)
      check(
        'granted keyword',
        body.keywords.map((k) => k.toLowerCase()),
        [keyword.toLowerCase()],
      );
    await spell('Disenchant', name);
    const after = await perm(host);
    check(
      'effect ends',
      [after.power, after.toughness, after.attachments, after.keywords],
      [3, 3, [], []],
    );
    await shot('removed');
  });
  const lace = { 63: 'R', 101: 'B', 232: 'G', 315: 'W', 395: 'U' };
  add(Object.keys(lace).map(Number), async ({ id, name, cost: c }) => {
    const target = lace[id] === 'G' ? ogre : bear;
    await setup(cost(c), [target, ring], [name]);
    await main();
    const base = await perm(target);
    await spell(name, target);
    await until((s) => s[0] === 2);
    const result = await perm(target);
    check('permanent color', result.colors, [lace[id]]);
    check('mana unchanged', result.manaCost, base.manaCost);
    check('other unchanged', (await perm(ring)).colors, []);
    await shot('next');
  });
};
