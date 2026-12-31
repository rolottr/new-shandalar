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
}) => {
  const bear = 'Grizzly Bears',
    ring = 'Sol Ring',
    island = 'Island',
    swamp = 'Swamp',
    forest = 'Forest',
    mountain = 'Mountain',
    plains = 'Plains',
    shock = 'Lightning Bolt';
  const life = async () => {
    const v = await view();
    return [v.self.life, v.opponent.life];
  };
  const opt = {
    ante: true,
    oh: ['Hill Giant'],
    lib: 'Grizzly Bears',
    olib: 'Gray Ogre',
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
  });
};
