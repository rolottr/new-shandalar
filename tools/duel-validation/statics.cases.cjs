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
    shock = 'Lightning Bolt',
    dis = 'Disenchant',
    rain = 'Stone Rain',
    sea = 'Underground Sea';
  const life = async () => {
    const v = await view();
    return [v.self.life, v.opponent.life];
  };
  const stats = async (name, side) => {
    const c = await perm(name, side);
    return [c?.power, c?.toughness];
  };
  add([24, 90], async ({ name, id }) => {
    const a = id === 24 ? z : 'Pearled Unicorn';
    await setup([a, name, plains, plains], [a, bear], [dis]);
    check(
      'buff both',
      [await stats(a, 'player'), await stats(a, 'opponent'), await stats(bear)],
      [
        [3, 3],
        [3, 3],
        [2, 2],
      ],
    );
    await spell(dis, name);
    check(
      'ends when removed',
      [await stats(a, 'player'), await stats(a, 'opponent')],
      [
        [2, 2],
        [2, 2],
      ],
    );
    await shot('removed');
  });
  add([222, 236], async ({ name, id }) => {
    const a = id === 222 ? swamp : forest,
      dual = id === 222 ? sea : 'Tropical Island';
    await setup([name, a, plains, plains], [dual, mountain], [dis]);
    check(
      'both basic and dual animate',
      [await stats(a), await stats(dual), await stats(mountain)],
      [
        [1, 1],
        [1, 1],
        [null, null],
      ],
    );
    const land = await perm(a);
    check('still land', land.typeLine.includes('Land'), true);
    check('animation color', land.colors, id === 222 ? ['B'] : []);
    await activate(a);
    check('mana', (await mana())[id === 222 ? 'B' : 'G'], 1);
    await spell(dis, name);
    check(
      'no longer creatures',
      [await stats(a), await stats(dual)],
      [
        [null, null],
        [null, null],
      ],
    );
    await shot('lands');
  });
  add([59, 168], async ({ id, name }) => {
    const v = id === 59 ? bear : name;
    await setup([name, ...(id === 59 ? [bear] : []), tapper, island], [orc]);
    check('untapped bonus', await stats(v), id === 59 ? [2, 4] : [1, 4]);
    check('opponent unaffected', await stats(orc), [2, 2]);
    await activate(tapper);
    await choose(v);
    await resolve();
    check('tapped', (await perm(v)).tapped, true);
    check('loses bonus', await stats(v), id === 59 ? [2, 2] : [1, 1]);
    await shot('tapped');
  });
  add([9, 279, 220], async ({ id, name }) => {
    const a = id === 220 ? forest : swamp;
    await setup([name, ...(id === 279 ? [swamp, sea] : [])], [swamp, sea], [a]);
    check(
      'initial size',
      await stats(name),
      id === 9 ? [4, 4] : id === 220 ? [1, 1] : [2, 2],
    );
    await main();
    await cast(a);
    check(
      'land count',
      await stats(name),
      id === 9 ? [4, 4] : id === 220 ? [2, 3] : [3, 3],
    );
    if (id === 9) {
      await until((s) => s[0] === 2);
      check('other turn', await stats(name), [2, 2]);
    }
    await shot('change');
  });
  add([218, 301], async ({ name, id }) => {
    const a = id === 218 ? bear : name;
    await setup([name, a, wall, mountain], [a], [shock]);
    check(
      'count includes self, excludes irrelevant',
      await stats(name),
      id === 218 ? [2, 2] : [3, 3],
    );
    await cast(shock);
    await tap(
      '.is-legal-target[data-object-id=' +
        (await perm(a, 'player')).objectId +
        ']',
    );
    if ((await kind()) === 'choose_targets') await pass();
    await resolve();
    check('size after death', await stats(name), id === 218 ? [1, 1] : [2, 2]);
    await shot('death');
  });
  add([172, 239, 463], async ({ name, id }) => {
    const a =
      id === 172
        ? "Mons's Goblin Raiders"
        : id === 239
          ? 'Merfolk of the Pearl Trident'
          : z;
    await setup([name, a, swamp, mountain], [a, bear], [shock]);
    const word =
      id === 172 ? 'mountainwalk' : id === 239 ? 'islandwalk' : 'swampwalk';
    for (let side of ['player', 'opponent']) {
      check(side + ' stats', await stats(a, side), [2, 2]);
      check(
        side + ' ability',
        (await perm(a, side)).keywords
          .map((k) => k.toLowerCase())
          .includes(word),
        true,
      );
    }
    check(
      'does not boost self',
      (await perm()).keywords.map((k) => k.toLowerCase()).includes(word),
      false,
    );
    if (id === 463) {
      await activate(a);
      await resolve();
      check(
        'regeneration shield',
        (await perm(a, 'player')).regenerationShields,
        1,
      );
    }
    await spell(shock, name);
    check(
      'walk gone',
      (await perm(a)).keywords.map((k) => k.toLowerCase()).includes(word),
      false,
    );
    check('buff gone', await stats(a), id === 463 ? [2, 2] : [1, 1]);
    await shot('after');
  });
  add([20], async ({ name }) => {
    await setup([forest, forest, 'Savannah', bear], [forest], [name, forest]);
    await main();
    await spell(name, bear);
    check('three forests, round split', await stats(bear), [3, 4]);
    await cast(forest);
    check('four forests', await stats(bear), [4, 4]);
    await shot('boost');
  });
  add([94, 283, 158], async ({ name, id }) => {
    await setup([name, mountain, 'Prodigal Sorcerer'], [], [shock]);
    if (id === 158) {
      await activate('Prodigal Sorcerer');
      await choose(name);
      await resolve();
      check('nonlethal counter', await stats(name), [3, 3]);
    }
    await spell(shock, name);
    const v = await view();
    check('death', (await perm()) == null, true);
    check(
      'destination',
      v.self[id === 94 ? 'exile' : 'graveyard'].some(
        (c) => c.cardName === name,
      ),
      true,
    );
    check('life gain', v.self.life, id === 283 ? 22 : 20);
    await shot('death');
  });
  add([42, 314, 451, 135], async ({ name, id }) => {
    const cost =
      id === 42
        ? [swamp, swamp]
        : id === 314
          ? [island, island]
          : id === 451
            ? [forest]
            : [swamp];
    await setup([...cost, mountain], [], [name]);
    await main();
    await spell(name, mountain);
    check(
      'attached',
      (await perm()).attachedToId,
      (await perm(mountain)).objectId,
    );
    await activate(mountain);
    await resolve();
    let pool = await mana();
    check(
      'land mana',
      [pool.R, pool.G, pool.B],
      id === 135 ? [0, 0, 1] : id === 451 ? [1, 1, 0] : [1, 0, 0],
    );
    check('life', await life(), [id === 314 ? 18 : 20, 20]);
    check('land destroyed', !(await perm(mountain)), id === 42);
    await shot('land');
  });
  add([92, 141, 439, 441], async ({ name, id }) => {
    const t = { 92: forest, 141: aura, 439: bear, 441: ring }[id];
    await setup(
      [...lands(5, id === 141 ? island : id === 439 ? forest : swamp)],
      [t],
      [name],
    );
    await main();
    await spell(name, t);
    check('no immediate damage', await life(), [20, 20]);
    await until((s) => s[0] === 2);
    check(
      'upkeep trigger',
      (await view()).stack.map((x) => x.cardName),
      [name],
    );
    await resolve();
    check('damage to controller', await life(), [20, 19]);
    await shot('upkeep');
  });
  add([87, 108], async ({ name, id }) => {
    const t = id === 87 ? bear : forest;
    await setup(
      [...(id === 108 ? [name] : []), ...lands(3), ...lands(3, mountain)],
      [t],
      id === 87 ? [name, shock] : [rain],
    );
    await main();
    if (id === 87) await spell(name, t);
    await spell(id === 87 ? shock : rain, t);
    check('damage on death', await life(), [20, 18]);
    check('victim gone', !!(await perm(t)), false);
    await shot('grave');
  });
  add([254], async ({ name }) => {
    await setup([
      name,
      { cardName: bear, tapped: true },
      { cardName: angel, tapped: true },
    ]);
    await main();
    check(
      'only small untaps',
      [(await perm(bear)).tapped, (await perm(angel)).tapped],
      [false, true],
    );
    await shot('untap');
  });
};
