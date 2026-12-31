module.exports = ({
  add,
  setup,
  view,
  check,
  cast,
  main,
  activate,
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
  until,
  pick,
  yes,
  no,
  h,
  bear,
  angel,
  ring,
  swamp,
  forest,
  mountain,
  plains,
  giant,
  life,
  stats,
  yard,
  atk,
  end,
  second,
  x,
  mode,
  yn,
  pickAny,
  skip,
  hand,
  page,
}) => {
  const lib = [mountain, forest, angel, bear, ring, ...lands(20, giant)];
  add([3], async ({ name }) => {
    await setup([name, ...lands(4)], [], h, { lib, opp: true });
    await second();
    await activate();
    await x(3);
    await resolve();
    await until((s) => s[3] === 'choose_cards' || s[2] === 'main');
    await shot('choice');
    check('three options', (await decision()).legalCardIds?.length, 3);
    await pick(2);
    await main();
    check(
      'draw one',
      [await hand(), (await view()).self.libraryCount],
      [[...h, angel], 24],
    );
    await shot('draw');
  });
  add([274, 425], async ({ name, id }) => {
    await setup([forest, plains], [], [name], { lib });
    await main();
    await cast(name);
    await choose('player');
    await pass();
    await shot('look');
    check(
      'visible cards',
      (await view()).choiceCards?.length,
      id === 274 ? 3 : 5,
    );
    if ((await kind()) === 'choose_cards') {
      if (id === 274) {
        for (let i of [2, 0, 1]) await tap('[data-pick-card]:visible', i);
        await tap('[data-action=confirm-cards]');
      } else await pickAny(0);
    }
    await yn(false);
    await resolve();
    await skip();
    await main();
    check('next draw', await hand(), [id === 274 ? angel : mountain]);
    await shot('after');
    if (id === 425) {
      await setup([plains], [], [name], { olib: lib, desktop: true });
      await main();
      await cast(name);
      await choose('opponent');
      await pass();
      await shot('opponent');
      check(
        'ordered top five',
        await page()
          .locator('ol[aria-label="Library, top first"] li')
          .allTextContents(),
        lib.slice(0, 5),
      );
      check(
        'private peek',
        await page().evaluate(
          async () =>
            (await globalThis.port.view('opponent')).choiceCards ?? [],
        ),
        [],
      );
      await yes();
      await resolve();
      check('peek closed', (await view()).choiceCards ?? [], []);
      check('library preserved', (await view()).opponent.libraryCount, 25);
      await shot('shuffled');
    }
  });
  add([384], async ({ name }) => {
    for (let pay of [false, true]) {
      await setup([name], [], h, { lib, opp: true });
      await second();
      await until((s) => s[2] === 'draw');
      await pass();
      await yn();
      await shot('select');
      await pickAny(2);
      await yn(pay);
      await yn(false);
      await resolve();
      check(
        'payment',
        [await life(), (await hand()).length, (await view()).self.libraryCount],
        [[pay ? 16 : 20, 20], pay ? 3 : 2, pay ? 23 : 24],
      );
      await shot('after');
    }
  });
  add([229], async ({ name }) => {
    await setup([name], [], lands(9, bear));
    await second();
    check('no limit', (await hand()).length, 9);
    await shot('hand');
    await setup([name, swamp, swamp, swamp], [], ['Mind Twist', bear]);
    await main();
    await cast('Mind Twist');
    await x(1);
    await choose('player');
    await pass();
    await yn();
    await resolve();
    check(
      'top instead',
      [(await view()).self.libraryCount, await yard()],
      [26, ['Mind Twist']],
    );
    await shot('replaced');
  });
  add([227], async ({ name }) => {
    await setup(lands(9), [], [name]);
    await main();
    await spell();
    check('enters tapped', (await perm()).tapped, true);
    await skip();
    await pass();
    await yn();
    await yn();
    await pickAny(2);
    await resolve();
    check(
      'untap sacrifice',
      [(await perm()).tapped, await yard()],
      [false, lands(2)],
    );
    await atk(name);
    await pickAny(2);
    await end();
    check(
      'attack sacrifice',
      [await life(), await yard()],
      [[20, 10], lands(4)],
    );
    await shot('after');
  });
  add([390], async ({ name }) => {
    await setup(lands(6), [], [name]);
    await main();
    await spell();
    check('entry', await stats(name), [4, 4]);
    await skip();
    await shot('upkeep');
    const upkeep = async (merge) => {
      for (let i = 0; i < 12; i++) {
        const d = await decision();
        if (d.kind === 'choose_mode') {
          check(
            'distinct upkeep triggers',
            d.modes.map((m) => m.label).sort(),
            [
              'Tetravus — Exile Tetravites to add counters',
              'Tetravus — Remove counters to create Tetravites',
            ],
          );
          for (let j = 0; j < d.minModes; j++)
            await tap('[data-mode-index]:visible', j);
          await shot('ordered');
          if (d.maxModes > 1) await tap('[data-action=confirm-modes]');
        } else if (d.kind === 'choose_x_value') await x(merge ? 0 : 2);
        else if (d.kind === 'yes_no') {
          check('identified action', d.prompt.includes('Tetravites'), true);
          await yes();
        } else if (d.kind === 'choose_cards') await pickAny(merge ? 2 : 0);
        else if ((await view()).stack.length) await pass();
        else break;
      }
    };
    await upkeep(false);
    const tokens = (await bf()).filter((c) => c.isToken);
    check('separate', [tokens.length, await stats(name)], [2, [2, 2]]);
    check(
      'flying artifact tokens',
      tokens.length === 2 &&
        tokens.every(
          (c) =>
            c.power === 1 &&
            c.toughness === 1 &&
            c.keywords.includes('Flying') &&
            c.typeLine.includes('Artifact'),
        ),
      true,
    );
    await shot('tokens');
    await until((s) => s[0] === 5, 34);
    await upkeep(true);
    check(
      'rejoined',
      [await stats(name), (await bf()).filter((c) => c.isToken).length],
      [[4, 4], 0],
    );
    await shot('rejoined');
  });
  add([399], async ({ name }) => {
    await setup(lands(2), [], [name]);
    await main();
    await spell();
    check('tapped', (await perm()).tapped, true);
    await second();
    await until((s) => s[3] === 'yes_no' || s[0] === 3);
    await shot('skip');
    await yn();
    await until((s) => s[0] >= 3 && s[3] === 'priority');
    check(
      'skipped',
      [(await view()).activeSeat, (await perm()).tapped],
      ['opponent', false],
    );
    await activate();
    await resolve();
    await until((s) => s[0] >= 4 && s[3] === 'yes_no');
    await no();
    check('extra turn', (await view()).activeSeat, 'player');
    await until((s) => s[0] >= 5 && s[3] === 'yes_no');
    await no();
    check('normal turn follows', (await view()).activeSeat, 'player');
    await shot('after');
  });
};
