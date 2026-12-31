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

  add([19, 387], async ({ name, id }) => {
    await setup([name, giant, ...lands(3)], [], ['Twiddle']);
    await activate();
    await choose(giant);
    await resolve();
    check('bonus', await stats(giant), id === 19 ? [5, 1] : [4, 4]);
    await shot('bonus');
    await cast('Twiddle');
    await choose(name);
    await pass();
    if ((await kind()) === 'choose_mode') await tap('[data-mode-index="1"]');
    await resolve();
    check(
      'bonus expires on untap',
      [(await perm()).tapped, await stats(giant)],
      [false, [3, 3]],
    );
    await shot('end');
  });
  add([22, 121], async ({ name, id }) => {
    await setup([name, ring, bear]);
    await activate();
    if (id === 121) await choose(bear);
    if ((await kind()) === 'choose_cards') await pick(0);
    await resolve();
    check('sacrifice', await yard(), [ring]);
    check(
      'buff',
      await stats(id === 22 ? name : bear),
      id === 22 ? [3, 4] : [3, 3],
    );
    await shot('buff');
    await until((s) => s[0] === 2);
    check(
      'duration',
      await stats(id === 22 ? name : bear),
      id === 22 ? [1, 2] : [3, 3],
    );
  });
  add([54, 336], async ({ id, name }) => {
    await setup([name, ...lands(3, mountain)]);
    await activate();
    await choose('opponent');
    await resolve();
    check('damage', await life(), [id === 54 ? 19 : 20, 19]);
    await shot('damage');
    if (id === 336) {
      await until((s) => s[0] === 2);
      check('destroyed', await yard(), [name]);
    }
  });
  add([171, 120, 386, 60], async ({ id, name }) => {
    const t = id === 171 ? name : bear;
    await setup([name, bear, giant, ...lands(3, mountain)], [wall, mountain]);
    await main();
    await activate();
    if (id !== 171) {
      if ([120, 386].includes(id))
        check(
          'larger creature excluded',
          (await decision()).requirements[0].legalTargetIds.includes(
            (await perm(giant)).objectId,
          ),
          false,
        );
      await choose(t);
    }
    await resolve();
    await until((s) => s[3] === 'declare_attackers');
    await target(t);
    await pass();
    await until((s) => s[2] === 'end_of_combat');
    check('evades wall', await life(), [20, id === 171 ? 19 : 18]);
    await shot('combat');
    if (id === 60) {
      await setup([name]);
      await until((s) => s[3] === 'declare_attackers');
      await target(name);
      await pass();
      await resolve();
      check('attack', await stats(name), [2, 2]);
      await shot('alone');
    }
  });
  add([88], async ({ name }) => {
    await setup([name, mountain, bear]);
    await main();
    check(
      'no target',
      (await actions()).some((a) => a.cardName === name),
      false,
    );
    await until((s) => s[3] === 'declare_attackers');
    await target(bear);
    await pass();
    await activate();
    await choose(bear);
    await resolve();
    check(
      'attacking only',
      [(await perm(bear)).damageMarked, (await perm()).tapped],
      [1, true],
    );
    await shot('damage');
  });
  add([169, 318], async ({ name, id }) => {
    await setup([name, ...lands(3, swamp)], [], h, { oh: [bear, forest, dis] });
    await main();
    await activate();
    await choose('opponent');
    await resolve();
    let v = await view();
    if (id === 169)
      check(
        'seen',
        v.opponent.revealedHandCards.map((c) => c.cardName).sort(),
        [bear, forest, dis].sort(),
      );
    else
      check(
        'creature only',
        [v.opponent.handCount, await yard('opponent')],
        [2, [bear]],
      );
    check('cost', (await perm()).tapped, true);
    await shot('hand');
  });
  add([192], async ({ name }) => {
    const t = 'Drudge Skeletons';
    await setup([name, t, swamp, mountain], [], [shock]);
    await main();
    await activate(t);
    await resolve();
    check('shield', (await perm(t)).regenerationShields, 1);
    await activate();
    await choose(t);
    await resolve();
    await spell(shock, t);
    check('no regen', (await yard()).includes(t), true);
    await shot('after');
  });
  add([210], async ({ name }) => {
    await setup([name, island, island, bear]);
    await main();
    check(
      'before combat',
      (await actions()).some((a) => a.cardName === name),
      false,
    );
    await until((s) => s[2] === 'beginning_of_combat');
    await activate();
    await resolve();
    check('creature', await stats(name), [3, 6]);
    await shot('active');
    await until((s) => s[3] === 'declare_attackers');
    await target(name);
    await pass();
    await until((s) => s[2] === 'main' || s[2] === 'end');
    check('dealt', await life(), [20, 17]);
    check('expires', (await perm()).power, null);
  });
  add([275], async ({ name }) => {
    for (let seed of [1, 2, 7]) {
      await setup(
        [name, bear, z, mountain, mountain, ...lands(5)],
        [],
        [shock, shock],
        { seed },
      );
      await main();
      await spell(shock, z);
      check('black ignored', Object.values((await perm()).counters), []);
      await spell(shock, bear);
      check('husk', Object.values((await perm()).counters), [1]);
      await activate();
      await resolve();
      let t = (await bf()).find((c) => c.isToken);
      check(
        'black spawn',
        [
          t?.colors,
          t?.keywords,
          t?.power >= 1 && t?.power <= 3,
          t?.toughness >= 1 && t?.toughness <= 3,
        ],
        [['B'], ['Swampwalk'], true, true],
      );
      check('consumed', Object.values((await perm()).counters), []);
      await shot('spawn');
    }
  });
  add([278], async ({ name }) => {
    await setup([...lands(5), bear, aura], [ring, angel, forest], [name]);
    await main();
    await spell();
    check('enters tapped', (await perm()).tapped, true);
    await until((s) => s[0] === 3);
    await activate();
    await resolve();
    check(
      'only lands',
      (await bf()).map((c) => c.cardName).sort(),
      [...lands(5), forest, mountain].sort(),
    );
    await shot('after');
  });
  add([369, 376], async ({ id, name }) => {
    await setup([name, bear, giant], [], [h[0]]);
    await activate();
    let ids = (await decision()).requirements[0].legalTargetIds;
    check(
      'excluded',
      ids.includes((await perm(id === 369 ? name : giant)).objectId),
      false,
    );
    await choose(bear);
    await resolve();
    if (id === 369) check('base', await stats(bear), [0, 2]);
    else check('flying', (await perm(bear)).keywords.includes('Flying'), true);
    await shot('effect');
    await until((s) => s[0] === 2);
    if (id === 369) check('expiry', await stats(bear), [2, 2]);
    else check('destroyed', await yard(), [bear]);
  });
  add([392], async ({ name }) => {
    await setup([name, ...lands(5)]);
    await activate();
    await resolve();
    let c = (await bf()).find((c) => c.isToken);
    check(
      'wasp',
      [
        c?.cardName,
        c?.power,
        c?.toughness,
        c?.colors,
        c?.keywords,
        c?.summoningSick,
      ],
      ['Wasp', 1, 1, [], ['Flying'], true],
    );
    await shot('wasp');
  });
  add([404], async ({ name }) => {
    await setup(lands(6), [fly], [name]);
    await main();
    await spell();
    check('entry', await stats(name), [4, 4]);
    await activate();
    await choose(fly);
    check('cost', await stats(name), [3, 3]);
    await resolve();
    check('damage', await yard('opponent'), [fly]);
    await shot('after');
  });
  add([410], async ({ name }) => {
    for (let tapped of [true, false]) {
      await setup([island], [{ cardName: giant, tapped }], [name]);
      await main();
      await cast(name);
      await choose(giant);
      await pass();
      if ((await kind()) === 'choose_mode')
        await tap(tapped ? '[data-mode-index="1"]' : '[data-mode-index="0"]');
      await resolve();
      check('toggle', (await perm(giant)).tapped, !tapped);
      await shot('after');
    }
  });
  add([460], async ({ name }) => {
    await setup([name], [ring, rock]);
    await activate();
    await choose(ring);
    await resolve();
    check('animate', await stats(ring), [1, 1]);
    await shot('creature');
    await until((s) => s[0] === 3);
    check('expires', (await perm(ring)).power, null);
    await activate();
    await choose(rock);
    await resolve();
    check('zero dies', await yard('opponent'), [rock]);
  });
};
