module.exports = ({
  add,
  check,
  setup,
  view,
  decision,
  bf,
  perm,
  mana,
  activate,
  choose,
  spell,
  lands,
  main,
  pass,
  cast,
  tap,
  until,
  resolve,
  no,
  shot,
  h,
  page,
  bear,
  fly,
  angel,
  island,
  swamp,
  forest,
  mountain,
  plains,
  orc,
  shock,
  giant,
  rock,
  life,
  stats,
  yard,
  atk,
  end,
  lure,
  ice,
  wurm,
  x,
  mode,
  yn,
}) => {
  add([0, 6, 74, 128, 214, 271, 394], async ({ name, id }) => {
    const blocker =
      id === 0
        ? 'Wall of Fire'
        : id === 214
          ? 'Giant Spider'
          : id === 74
            ? 'Wall of Air'
            : id === 6
              ? bear
              : ice;
    await setup([name, forest, forest, forest], [blocker], [lure]);
    await main();
    await spell(lure, name);
    await atk(name);
    await until((s) => s[2] === 'declare_blockers');
    check('legal blocker forced', (await perm(name))?.blockedByIds, [
      (await perm(blocker)).objectId,
    ]);
    if (id === 271) check('no unblocked bonus', await stats(name), [2, 2]);
    await shot('blocked');
    await end();
    check('no player damage', await life(), [20, 20]);
    if ([0, 74, 394].includes(id))
      check('outside destroy condition', !!(await perm(blocker)), true);
    await shot('after');
  });
  add([49, 247, 410], async ({ id, name }) => {
    const coin = id !== 410,
      names = coin ? ['Heads', 'Tails'] : ['Tap', 'Untap'];
    const outcomes = [];
    for (let i = 0; i < 2; i++) {
      await setup(
        id === 247 ? [name] : id === 49 ? [name, island] : [island],
        id === 410 ? [{ cardName: giant, tapped: !!i }] : [],
        id === 410 ? [name] : h,
        { seed: 7 },
      );
      if (id === 247) await resolve();
      else {
        await main();
        if (id === 410) {
          await cast(name);
          await choose(giant);
        } else await activate();
        await pass();
      }
      await shot('options');
      const buttons = page().locator('[data-mode-index]:visible');
      check(
        'explicit options',
        (await buttons.allInnerTexts()).map((s) => s.trim()),
        names,
      );
      await tap(page().getByRole('button', { name: names[i], exact: true }));
      await resolve();
      if (coin) outcomes.push((await life())[0]);
      else check('named option changes state', (await perm(giant)).tapped, !i);
      await shot('result');
    }
    if (coin)
      check(
        'opposite calls with same seed',
        outcomes.sort(),
        id === 49 ? [15, 20] : [17, 20],
      );
  });
  add([50, 110, 115, 260, 378], async ({ name, id }) => {
    let color = {
      50: island,
      110: mountain,
      115: swamp,
      260: swamp,
      378: forest,
    }[id];
    await setup(lands(5, color), [angel], [name], {
      oh: [bear, fly, giant, wurm],
    });
    await main();
    await cast(name);
    await x(2);
    await choose(id === 110 ? angel : 'opponent');
    await resolve();
    const v = await view();
    if (id === 50)
      check(
        'opponent draws two',
        [v.opponent.handCount, v.opponent.libraryCount, v.self.libraryCount],
        [6, 23, 25],
      );
    if (id === 110)
      check(
        'nonlethal remains in play',
        [(await perm(angel))?.damageMarked, v.opponent.exile.length],
        [2, 0],
      );
    if (id === 115) check('drain opponent', await life(), [22, 18]);
    if (id === 260)
      check(
        'discard fewer than hand size',
        [v.opponent.handCount, (await yard('opponent')).length],
        [2, 2],
      );
    if (id === 378) check('gain for opponent', await life(), [20, 22]);
    await shot('after');
  });
  add([89, 123, 131], async ({ name, id }) => {
    const color = id === 89 ? forest : id === 123 ? mountain : island;
    await setup(
      [color, rock, id === 131 ? 'Llanowar Elves' : giant, bear],
      [orc],
      [name],
    );
    await main();
    if (id === 131) {
      await activate('Llanowar Elves');
      check('tapped for mana', (await perm('Llanowar Elves')).tapped, true);
      await cast(name);
      const legal = (await decision()).requirements[0].legalTargetIds;
      check('tapped and opposing creatures excluded', legal, [
        (await perm(bear)).objectId,
      ]);
      await shot('legal');
      await choose(bear);
      await resolve();
      check(
        'only own untapped creature generates mana',
        [(await perm(bear)).tapped, (await mana()).C],
        [true, 2],
      );
    } else if (id === 89) {
      await spell(name, rock);
      check(
        'own zero-value artifact grants no life',
        [!!(await perm(rock)), await life()],
        [false, [20, 20]],
      );
    } else {
      await spell(name, orc);
      check(
        'nonflyer takes no damage',
        [(await perm(orc)).damageMarked, !!(await perm(name))],
        [0, true],
      );
    }
    await shot('after');
  });
  add([138], async ({ name }) => {
    await setup([island, ...lands(4, plains)], [], [name]);
    await main();
    await spell(name, island);
    await until((s) => s[0] === 3);
    await pass();
    await shot('optional');
    await yn(false);
    await resolve();
    check(
      'decline leaves mana and life',
      [(await bf()).filter((c) => c.tapped).length, await life()],
      [0, [20, 20]],
    );
    await shot('after');
  });
  add([253, 300], async ({ name }) => {
    await setup([name, forest], [], ['Fog']);
    await atk(name);
    await spell('Fog');
    await end();
    check(
      'prevented damage gives no poison trigger',
      [
        await life(),
        await page().evaluate(
          (n) =>
            globalThis.trace.some((t) =>
              t.v?.stack.some((c) => c.cardName === n),
            ),
          name,
        ),
      ],
      [[20, 20], false],
    );
    await shot('after');
  });
  add([276], async ({ name }) => {
    await setup([name, bear, fly, ...lands(3, mountain)], [], lands(3, shock));
    await main();
    for (let n of [name, bear, fly]) await spell(shock, n);
    await shot('before');
    await until((s) => s[0] === 3);
    check(
      'two creatures above with three intervening spells',
      [
        (await yard()).includes(name),
        !!(await perm(name)),
        (await view()).stack.length,
      ],
      [true, false, 0],
    );
    await shot('after');
  });
  add([392], async ({ name }) => {
    await setup([name, ...lands(6)], []);
    await activate();
    await resolve();
    const c = await perm('Wasp');
    check(
      'token summoning sickness and tap cost',
      [c?.isToken, c?.summoningSick, (await perm()).tapped],
      [true, true, true],
    );
    await shot('created');
    await until((s) => s[0] === 3);
    await atk('Wasp');
    await end();
    check('Wasp attacks next turn', await life(), [20, 19]);
    await shot('damage');
  });
};
