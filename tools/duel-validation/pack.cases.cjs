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
  spell,
  decision,
  choose,
  pass,
  until,
  h,
  page,
  bear,
  fly,
  ring,
  swamp,
  forest,
  mountain,
  shock,
  giant,
  life,
  stats,
  yard,
  atk,
  end,
  wurm,
  ice,
  x,
  mode,
  yn,
  pickAny,
  skip,
  hand,
}) => {
  add([464, 466], async ({ name, id }) => {
    await setup([bear, forest, mountain], [ice], [name]);
    await main();
    check(
      'timing',
      (await actions()).some((a) => a.cardName === name),
      false,
    );
    await atk(bear);
    if (id === 464) {
      await spell(name);
      await shot('replacement');
      await until((s) => s[2] === 'declare_blockers');
      check('pile forced block', (await perm(bear)).blockedByIds, [
        (await perm(ice)).objectId,
      ]);
      check(
        'replacement decision',
        await page().evaluate(() =>
          globalThis.trace
            .filter(
              (t) =>
                t.arg.kind === 'choose_cards' ||
                t.arg.kind === 'declare_blockers',
            )
            .map((t) => t.arg.kind),
        ),
        ['choose_cards'],
      );
      await end();
      check('blocked', await life(), [20, 20]);
    } else {
      await until((s) => s[2] === 'declare_blockers');
      check('blocked', (await perm(bear)).blockedByIds, [
        (await perm(ice)).objectId,
      ]);
      await cast(name);
      await choose(ice);
      await pass();
      await pickAny(0);
      await resolve();
      await end();
      check('unblocked', await life(), [20, 18]);
    }
    await shot('after');
  });
  add([465], async ({ name }) => {
    for (let seed of [1, 2, 7]) {
      await setup([name, forest, ring], [ice, bear, mountain], h, { seed });
      await activate();
      await shot('before');
      await pass();
      await mode(0);
      await pickAny(1);
      await resolve();
      check(
        'affected permanents',
        [
          (await yard()).includes(name),
          (await yard('opponent')).sort(),
          !!(await perm(ring)),
        ],
        [true, seed === 1 ? [mountain, ice] : seed === 2 ? [ice] : [], true],
      );
      await shot('after');
    }
  });
  add([467], async ({ name }) => {
    await setup([name, forest, forest, forest], [ice], [fly, wurm]);
    await main();
    await activate();
    await x(1);
    await pass();
    await shot('mask');
    await yn();
    await pickAny(1);
    await yn();
    await resolve();
    const c = (await bf()).find(
      (c) => c.controller === 'player' && c.power !== null,
    );
    check('masked creature', [c?.power, c?.toughness], [2, 2]);
    await shot('masked');
    await skip();
    await atk(c.cardName);
    check('revealed', await stats(fly), [1, 1]);
    await shot('after');
  });
  add([468], async ({ name }) => {
    await setup([swamp, swamp], [mountain], [name], { oh: [shock] });
    await main();
    await cast(name);
    await choose('opponent');
    await pass();
    await shot('hand');
    await pickAny(1);
    await yn();
    await choose('opponent');
    await yn();
    await resolve();
    check(
      'forced spell paid by opponent',
      [
        (await perm(mountain)).tapped,
        (await view()).opponent.handCount,
        await yard(),
      ],
      [true, 0, [name]],
    );
    check(
      'controlled spell',
      [await life(), await yard('opponent')],
      [[20, 17], [shock]],
    );
    await shot('after');
  });
  add([469], async ({ name }) => {
    await setup([name], [], [ring, 'Disrupting Scepter', 'Disintegrate']);
    await main();
    await activate();
    check('three mana', (await mana()).C, 3);
    check(
      'artifact legal',
      (await actions()).some((a) => a.cardName === 'Disrupting Scepter'),
      true,
    );
    await spell('Disrupting Scepter');
    check(
      'spent',
      [!!(await perm('Disrupting Scepter')), (await mana()).C],
      [true, 0],
    );
    await shot('after');
    await setup([name, mountain], [], [giant]);
    await main();
    await activate();
    check(
      'nonartifact illegal',
      (await actions()).some((a) => a.cardName === giant),
      false,
    );
    await shot('illegal');
  });
};
