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
  events,
  until,
  target,
  yes,
  bear,
  wall,
  ring,
  island,
  swamp,
  forest,
  mountain,
  plains,
  aura,
  shock,
  dis,
  rain,
  giant,
  rock,
  life,
  stats,
  yard,
  modal,
  x,
  mode,
  hand,
}) => {
  add([10], async ({ name }) => {
    for (let item of [ring, rock]) {
      await setup(lands(4), [item], [name]);
      await main();
      await spell(name, item);
      if (item === ring) check('creature', await stats(item), [1, 1]);
      else
        check(
          'zero dies',
          [await yard('opponent'), await yard()],
          [[rock], [name]],
        );
      await shot('after');
    }
  });
  add([11, 321, 323, 328], async ({ name, id }) => {
    const t = id === 323 ? ring : bear;
    const removal = id === 323 ? dis : shock;
    await setup(
      [
        ...lands(3, swamp),
        island,
        island,
        mountain,
        forest,
        forest,
        ...lands(4, plains),
        ...(id === 11 ? [] : [t]),
      ],
      id === 11 ? [t] : [],
      [name, removal, dis],
    );
    await main();
    await spell(removal, t);
    check(
      'graveyard',
      await yard(id === 11 ? 'opponent' : 'self'),
      id === 11 ? [bear] : id === 323 ? [t, removal] : [removal, t],
    );
    await cast(name);
    await shot('options');
    if ((await kind()) === 'choose_targets') await modal(id === 328 ? 1 : 0);
    await resolve();
    if (id === 11) {
      const c = await perm(t);
      check(
        'attached',
        [(await perm())?.attachedToId, c?.controller, c?.owner, c?.power],
        [c?.objectId, 'player', 'opponent', 1],
      );
      await shot('animated');
      await spell(dis, name);
      check('sacrificed', await yard('opponent'), [bear]);
    } else
      check(
        'returned to hand',
        (await view()).self.hand.some((c) => c.cardName === t),
        true,
      );
    await shot('after');
  });
  add(
    [12, 23, 140, 160, 199, 200, 242, 350, 372, 373, 421],
    async ({ name, id }) => {
      const t =
        id === 12
          ? 'Wall of Swords'
          : id === 373
            ? giant
            : id === 421
              ? 'Grizzly Bears'
              : bear;
      const other =
        {
          140: [wall],
          200: [giant],
          242: [wall, 'Wall of Ice'],
          350: [wall],
          421: ['Giant Spider'],
        }[id] || [];
      const board = [
        ...lands(4, plains),
        ...lands(3, forest),
        island,
        island,
        island,
        swamp,
        swamp,
      ];
      if (id === 23) {
        await setup(board, ['Craw Wurm'], [name]);
        await main();
        await spell(name, 'Craw Wurm');
        await until((s) => s[0] === 2 && s[2] === 'end_of_combat');
        await resolve();
        check(
          'only the Aura reflects the hit',
          (await events())
            .filter((e) => e.type === 'damage_dealt')
            .map((e) => [e.sourceId, e.targetId, e.amount]),
          [
            [(await perm('Craw Wurm')).objectId, 'player', 6],
            [(await perm(name)).objectId, 'opponent', 6],
          ],
        );
        check('return damage', await life(), [14, 14]);
        await shot('damage');
        return;
      }
      await setup([...board, ...(id === 199 ? [] : [t])], other, [
        name,
        ...(id === 199 ? [t] : []),
      ]);
      await main();
      if (id === 199) await spell(t);
      await spell(name, t);
      check(
        'attached',
        (await perm())?.attachedToId,
        (await perm(t))?.objectId,
      );
      await until((s) => s[3] === 'declare_attackers');
      await target(t);
      await pass();
      await resolve();
      if (id === 199) {
        check('attacked despite sickness', (await perm(t)).tapped, true);
        await activate();
        await resolve();
        check(
          'untap and once',
          [
            (await perm(t)).tapped,
            (await actions()).some((a) => a.cardName === name),
          ],
          [false, false],
        );
      }
      if (id === 373) check('shackle', await stats(t), [3, 1]);
      await until((s) => s[2] === 'end_of_combat');
      await resolve();
      check('combat', await life(), [
        id === 372 ? 22 : 20,
        [160, 242, 421].includes(id) ? 20 : [12, 373].includes(id) ? 17 : 18,
      ]);
      if (id === 421)
        check('killed blocker', await yard('opponent'), ['Giant Spider']);
      if (id === 242)
        check(
          'both walls blocked',
          (await events()).filter(
            (e) =>
              e.type === 'combat_blockers_declared' && e.blockers.length === 2,
          ).length > 0,
          true,
        );
      await shot('combat');
    },
  );
  add([76], async ({ name }) => {
    await setup(
      [forest, plains, ...lands(3, mountain), island, island],
      [],
      [name, rain, 'Phantasmal Terrain'],
    );
    await main();
    await spell(name, forest);
    await spell(rain, forest);
    check('survives', !!(await perm(forest)), true);
    await cast('Phantasmal Terrain');
    await shot('options');
    if (
      (await decision()).requirements[0].legalTargetIds.includes(
        (await perm(forest)).objectId,
      )
    ) {
      await choose(forest);
      await pass();
      if ((await kind()) === 'choose_mode')
        await tap('[data-mode-index]:visible');
      await resolve();
      check(
        'other aura sent to graveyard',
        (await yard()).includes('Phantasmal Terrain'),
        true,
      );
    }
    check('land remains protected', (await perm(forest)).attachments, [
      (await perm()).objectId,
    ]);
    await shot('after');
  });
  add([99, 327, 391], async ({ name, id }) => {
    await setup(
      [bear, plains, ...lands(4, forest), ...lands(6, mountain)],
      [],
      [name, shock],
    );
    await main();
    if (id !== 99) await spell(name, bear);
    check('before', await stats(bear), id === 391 ? [3, 2] : [2, 2]);
    await cast(shock);
    await choose(bear);
    if (id === 99) {
      await cast(name);
      await choose(bear);
    } else await activate();
    await pass();
    check('shield', (await perm(bear)).regenerationShields, 1);
    await resolve();
    check(
      'regenerated',
      [(await perm(bear))?.tapped, (await perm(bear))?.damageMarked],
      [true, 0],
    );
    await shot('after');
  });
  add([138, 235, 290], async ({ name, id }) => {
    const t = id === 138 ? island : id === 290 ? bear : ring;
    await setup(
      [t, ...lands(4, plains), swamp, forest, mountain],
      [],
      [name, shock],
    );
    await main();
    await spell(name, t);
    if (id === 290) check('tap', (await perm(t)).tapped, true);
    if (id === 235) {
      await spell(shock, 'player');
      check('vitality', Object.values((await perm()).counters), [3]);
    }
    await shot('before');
    await until((s) => s[0] === 3);
    await pass();
    if ((await kind()) === 'yes_no') await yes();
    await resolve();
    if (id === 235) check('spent', Object.values((await perm()).counters), [2]);
    if (id === 290)
      check(
        'paid untap',
        [(await perm(t)).tapped, (await bf()).filter((c) => c.tapped).length],
        [false, 4],
      );
    else check('gain', await life(), [id === 138 ? 21 : 18, 20]);
    await shot('after');
  });
  add([295], async ({ name }) => {
    await setup([forest, island, island], [], [name]);
    await main();
    await cast(name);
    await choose(forest);
    await pass();
    await shot('choice');
    const modes = (await decision()).modes;
    check('five land types', modes.length, 5);
    const n = modes.findIndex((x) => x.label === mountain);
    await tap('[data-mode-index]:visible', n);
    await resolve();
    check('converted', (await perm(forest)).typeLine.includes(mountain), true);
    await activate(forest);
    check('red', (await mana()).R, 1);
    await shot('after');
  });
};
