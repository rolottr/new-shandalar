module.exports = ({
  add,
  setup,
  view,
  check,
  cast,
  main,
  actions,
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
  lands,
  target,
  pick,
  yes,
  no,
  bear,
  ring,
  swamp,
  forest,
  mountain,
  shock,
  life,
  x,
  hand,
  second,
}) => {
  const opt = {
    ante: true,
    oh: ['Hill Giant'],
    lib: 'Grizzly Bears',
    olib: 'Gray Ogre',
  };
  const withoutAnte = async (name) => {
    const draw = 'Ancestral Recall';
    await setup(['Island'], [], [draw], {
      lib: [name, forest, bear, ring, ...lands(6)],
    });
    await main();
    check(
      'ante-only card removed before play',
      (await view()).self.libraryCount,
      9,
    );
    await spell(draw, 'player');
    check('remaining order', await hand(), [forest, bear, ring]);
    await shot('freeplay');
  };
  add([78, 98, 102, 322], async ({ name, id }) => {
    const pay = lands(id === 322 ? 6 : 3, id === 322 ? forest : swamp);
    await setup([...pay, mountain], [ring], [name, shock], opt);
    await main();
    if (id === 322) await spell(shock, 'player');
    let base = await view();
    await shot('before');
    const castable = (await actions()).some((x) => x.cardName === name);
    if (id === 98 && !base.opponent.ante.length && !base.self.ante.length) {
      check('no legal ante target', castable, false);
    }
    if (castable) {
      await cast(name);
      if ((await kind()) === 'choose_targets') await choose('opponent');
      await shot('stack');
      await pass();
      if ((await kind()) === 'yes_no') await yes();
      await resolve();
    }
    const v = await view();
    if (id === 78) {
      check(
        'discard then draw seven',
        [v.self.hand.length, v.self.graveyard.map((c) => c.cardName)],
        [7, [shock, name]],
      );
      check(
        'ante first card',
        [v.self.libraryCount, v.self.ante.length],
        [base.self.libraryCount - 8, base.self.ante.length + 1],
      );
    }
    if (id === 102) {
      check(
        'both ante',
        [v.self.ante.length, v.opponent.ante.length],
        [base.self.ante.length + 1, base.opponent.ante.length + 1],
      );
      check(
        'both libraries',
        [v.self.libraryCount, v.opponent.libraryCount],
        [base.self.libraryCount - 1, base.opponent.libraryCount - 1],
      );
      check('no life loss', await life(), [20, 20]);
    }
    if (id === 98)
      check(
        'no substitute draw or life payment',
        [v.self.hand.length, v.self.life],
        [base.self.hand.length - Number(castable), 20],
      );
    if (id === 322)
      check(
        'healed by ante',
        [v.self.life, v.self.ante.length, v.self.libraryCount],
        [20, base.self.ante.length + 1, base.self.libraryCount - 1],
      );
    await shot('after');
    if (id === 98 || id === 102) {
      await setup([...pay, mountain], [], [name, shock], {
        ...opt,
        stake: bear,
        ostake: 'Gray Ogre',
        olife: 3,
      });
      await main();
      await shot('stakes');
      await cast(name);
      if (id === 98) {
        const ids = (await decision()).requirements[0].legalTargetIds;
        check('two possible ante cards', ids.length, 2);
        await tap(
          '[data-pick-target]:visible',
          ids.indexOf((await view()).opponent.ante[0].objectId),
        );
        if ((await kind()) === 'choose_targets') await pass();
      }
      await resolve();
      let v = await view();
      check(
        'new stakes',
        [v.self.ante.length, v.opponent.ante.length],
        id === 98 ? [2, 0] : [2, 2],
      );
      await shot('stakes-after');
      await spell(shock, 'opponent');
      check(
        'settled once',
        (await view()).outcome?.cardsGained,
        id === 98 ? ['Gray Ogre'] : ['Gray Ogre', 'Gray Ogre'],
      );
      await shot('ended');
    }
    await withoutAnte(name);
  });
  add([53, 388], async ({ id, name }) => {
    await setup([name, ...lands(4)], [ring, forest], [bear], opt);
    await main();
    await shot('before');
    await activate();
    if (id === 53) {
      const ids = (await decision()).requirements[0].legalTargetIds;
      check(
        'opponent land legal',
        ids.includes((await perm(forest)).objectId),
        true,
      );
      await choose(ring);
    } else await choose('opponent');
    await shot('stack');
    await resolve();
    const v = await view();
    if (id === 53) {
      check(
        'both exiled or payment',
        (v.opponent.exile.some((c) => c.cardName === ring) &&
          v.opponent.life === 10 &&
          v.self.graveyard.some((c) => c.cardName === name)) ||
          (v.self.exile.some(
            (c) => c.cardName === ring && c.owner === 'player',
          ) &&
            v.opponent.exile.some(
              (c) => c.cardName === name && c.owner === 'opponent',
            )),
        true,
      );
      check('does not steal on battlefield', !!(await perm(ring)), false);
    } else {
      check('sacrificed', !!(await perm(name)), false);
      check(
        'payment or exchange',
        v.opponent.life === 10 ||
          (v.self.hand.some((c) => c.cardName === 'Hill Giant') &&
            v.opponent.graveyard.some((c) => c.cardName === name)),
        true,
      );
    }
    await shot('after');
    if (id === 53) {
      let paidAfterRemoval = false;
      for (const count of [-1, 0, 1]) {
        const shatter = 'Shatter',
          angel = 'Serra Angel';
        await setup(
          [name, ...lands(7, mountain)],
          [angel],
          [shatter, ...lands(Math.max(count, 0))],
          {
            ...opt,
            opp: count >= 0,
            aiPreset: 'random',
            olife: count < 0 ? 3 : 20,
            stake: bear,
            ostake: 'Gray Ogre',
          },
        );
        if (count >= 0) await second();
        await main();
        await activate();
        await choose(angel);
        await cast(shatter);
        await choose(name);
        await shot('response');
        await resolve();
        const state = await view();
        const paid = state.opponent.life === 10;
        check(
          'payment or decline after Shatter',
          state.opponent.life,
          count < 0 ? 3 : paid ? 10 : 20,
        );
        check(
          'destroyed Tablet stays in its graveyard',
          state.self.graveyard.map((c) => c.cardName).sort(),
          [shatter, name].sort(),
        );
        check(
          'target owner after Shatter',
          [state.self, state.opponent].map((s) =>
            s.exile.map((c) => [c.cardName, c.owner]),
          ),
          paid ? [[], [[angel, 'opponent']]] : [[[angel, 'player']], []],
        );
        await shot(paid ? 'paid' : 'declined');
        for (const action of ['toggle-menu', 'ask-concede', 'confirm-concede'])
          await tap('[data-action=' + action + ']:visible');
        const outcome = (await view()).outcome;
        check(
          'settled ownership',
          [outcome.cardsLost, outcome.cardsGained],
          [[bear], paid ? [] : [angel]],
        );
        await shot('outcome');
        if (paid) {
          paidAfterRemoval = true;
          break;
        }
      }
      check('payment also available after Shatter', paidAfterRemoval, true);
    }
    let paid = false;
    for (let count = 0; count < 2 && !paid; count++) {
      await setup([name, ...lands(4)], [ring], [bear, ...lands(count)], {
        ...opt,
        opp: true,
        aiPreset: 'random',
      });
      await second();
      await activate();
      await choose(id === 53 ? ring : 'opponent');
      await resolve();
      const state = await view();
      paid = state.opponent.life === 10;
      if (paid) {
        check(
          'payment prevents exchange',
          state.self.graveyard.map((c) => c.cardName),
          [name],
        );
        if (id === 53)
          check(
            'opponent retains exiled card',
            state.opponent.exile.map((c) => c.cardName),
            [ring],
          );
        else check('hand unchanged', state.opponent.handCount, 1);
      }
      await shot(paid ? 'payment' : 'exchange');
    }
    check('opponent paid ten life', paid, true);
    await withoutAnte(name);
  });
};
