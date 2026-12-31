module.exports = ({
  add,
  setup,
  check,
  activate,
  perm,
  shot,
  resolve,
  kind,
  tap,
  spell,
  decision,
  choose,
  pass,
  events,
  until,
  target,
  pick,
  yes,
  h,
  bear,
  fly,
  wall,
  island,
  forest,
  mountain,
  plains,
  tapper,
  orc,
  life,
  stats,
  yard,
  end,
  second,
  call,
  wurm,
  ice,
  force,
}) => {
  add(
    [127, 164, 166, 202, 297, 333, 341, 412, 424, 428, 431, 434, 436],
    async ({ name, id }) => {
      const t = [166, 428, 436].includes(id)
        ? fly
        : id === 341
          ? "Mons's Goblin Raiders"
          : id === 412
            ? wurm
            : bear;
      const b = [297, 333, 341].includes(id) ? orc : name;
      await setup(
        [
          b,
          island,
          plains,
          plains,
          plains,
          forest,
          ...(id === 202 ? [wall] : []),
        ],
        [t],
        [call, ...([297, 333, 341].includes(id) ? [name] : [])],
        { opp: true },
      );
      await force();
      const ids = (await decision()).legalBlockersByAttacker[
        (await perm(t)).objectId
      ];
      check('can block', ids.includes((await perm(b)).objectId), id !== 202);
      await shot('before');
      if (![202, 341, 424].includes(id)) await target(b);
      await pass();
      await resolve();
      if (id === 341) await spell(name);
      if ([297, 333].includes(id))
        await spell(name, id === 333 ? b : undefined);
      if (id === 164) check('blocking boost', await stats(b), [4, 4]);
      if ([297, 333].includes(id))
        check('blocking boost', await stats(b), id === 297 ? [2, 5] : [9, 9]);
      if (id === 127)
        check(
          'defender lost',
          (await perm()).keywords.includes('Defender'),
          false,
        );
      await end();
      check('life', await life(), [id === 202 ? 18 : 20, 20]);
      if (id === 424) check('bodyguard', (await perm()).damageMarked, 2);
      else if (![202, 431, 412].includes(id))
        check('attacker died', (await yard('opponent')).includes(t), true);
      if ([434, 412].includes(id))
        check('unharmed', (await perm())?.damageMarked, 0);
      if (id === 431) check('wall survived', (await perm())?.damageMarked, 2);
      await shot('after');
    },
  );
  add([40, 411], async ({ name, id }) => {
    const b = id === 411 ? name : 'Wall of Stone';
    await setup(
      [b, island, plains],
      [bear, orc],
      [call, ...(id === 40 ? [name] : [])],
      { opp: true },
    );
    await spell(call);
    await until((s) => s[2] === 'declare_attackers' && s[3] === 'priority');
    if (id === 40) await spell(name, b);
    await until((s) => s[3] === 'declare_blockers');
    check('two attackers', (await decision()).attackingCreatureIds.length, 2);
    await shot('before');
    await target(b);
    await target(bear);
    await target(b);
    await target(orc);
    await shot('assigned');
    await pass();
    const blocks =
      (await events())
        .filter((e) => e.type === 'combat_blockers_declared')
        .at(-1)?.blockers || [];
    check('two block declarations', blocks.length, 2);
    await shot('after');
    if (blocks.length === 2) {
      await end();
      check('damage', await life(), [20, 20]);
    }
  });
  add([364], async ({ name }) => {
    await setup([tapper, island, forest], [bear, orc, wall], [name], {
      opp: true,
    });
    await activate(tapper);
    await choose(orc);
    await resolve();
    await spell(name);
    await second();
    check('destroyed nonattacker', await yard('opponent'), [orc]);
    check('forced attack', await life(), [18, 20]);
    check('wall exempt', !!(await perm(wall)), true);
    await shot('after');
  });
  add([29, 31, 184, 256, 262, 273, 298, 397], async ({ name, id }) => {
    const t = id === 184 ? orc : name;
    await setup(
      [
        name,
        bear,
        ...(id === 184 ? [orc, island] : []),
        ...(id === 273 ? [mountain] : []),
      ],
      id === 29 ? [ice] : [],
      [h[0]],
    );
    if (id === 262) {
      await pass();
      if ((await kind()) === 'yes_no') await yes();
      if ((await kind()) === 'choose_cards') await pick(0);
      await resolve();
      check('upkeep discard', await yard(), h);
    }
    if (id === 184) {
      await activate();
      await choose(t);
      await resolve();
    }
    if (id === 273) {
      await activate();
      await resolve();
      check('pump', await stats(t), [2, 1]);
    }
    await until((s) => s[3] === 'declare_attackers');
    const member = await perm(t);
    check('has banding', member.keywords.includes('Banding'), true);
    await target(t);
    await target(bear);
    await pass();
    if ((await kind()) === 'choose_cards') {
      const opts = (await decision()).legalCardIds;
      check('available partner', opts, [(await perm(bear)).objectId]);
      await shot('choose');
      await tap('[data-pick-card]:visible', 0);
      await tap('[data-action=confirm-cards]');
    } else check('band choice missing', await kind(), 'choose_cards');
    await shot('band');
    await end();
    if (id === 29) check('wall dies', await yard('opponent'), [ice]);
    else check('band damage', await life(), [20, 18 - member.power]);
    await shot('after');
  });
  add([156], async ({ name }) => {
    await setup([name, wall, bear], [ice]);
    check('own walls', await stats(wall), [1, 3]);
    check('banding', (await perm(wall)).keywords.includes('Banding'), true);
    check('other', await stats(ice), [0, 7]);
    check('not a wall', (await perm(bear)).keywords.includes('Banding'), false);
    await shot('after');
  });
};
