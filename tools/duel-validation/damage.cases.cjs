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
  h,
  bear,
  fly,
  z,
  angel,
  island,
  swamp,
  forest,
  mountain,
  plains,
  shock,
  dis,
  giant,
  life,
  chooseCard,
  atk,
  end,
  second,
  call,
  wurm,
  ice,
  x,
  mode,
  yn,
  pickAny,
  skip,
  hand,
}) => {
  const circles = {
    64: 'Juggernaut',
    65: z,
    66: 'Air Elemental',
    67: wurm,
    68: giant,
    69: angel,
  };
  const source = async (t) => {
    if ((await kind()) === 'choose_mode') {
      const d = await decision();
      const n = d.modes.findIndex((x) => x.label.includes(t));
      check('source choice', n >= 0, true);
      await mode(n);
    } else if ((await kind()) === 'choose_cards') {
      const c = (await view()).choiceCards.find((c) => c.cardName === t);
      check('selected source', c?.cardName, t);
      await chooseCard(c.objectId);
    }
  };
  add([64, 65, 66, 67, 68, 69, 136, 153, 331, 332], async ({ name, id }) => {
    const t = circles[id] || (id === 332 ? 'Juggernaut' : wurm);
    const instant = [136, 331, 332].includes(id);
    await setup(
      [...(instant ? [] : [name]), ...lands(3, plains), island],
      [t],
      instant ? [name, call] : [call],
      { opp: true },
    );
    await spell(call);
    await until((s) => s[2] === 'declare_blockers' && s[3] === 'priority', 10);
    if (id === 332) {
      await end();
      check('dealt', await life(), [15, 20]);
      await spell();
    } else {
      if (instant) await cast(name);
      else await activate();
      await shot('before');
      await pass();
      await source(t);
      await resolve();
      await end();
    }
    if (id === 153)
      check(
        'one mana spent and attacker survives',
        [
          (await bf()).filter((c) => c.cardName === plains && c.tapped).length,
          !!(await perm(t)),
        ],
        [1, true],
      );
    check(
      'life',
      await life(),
      id === 136
        ? [14, 14]
        : id === 331
          ? [26, 20]
          : id === 332
            ? [25, 20]
            : id === 153
              ? [19, 20]
              : [20, 20],
    );
    await shot('after');
  });
  add([182, 209], async ({ id, name }) => {
    await setup(
      [bear, mountain, ...lands(4, plains), ...(id === 209 ? [name] : [])],
      [],
      [shock, ...(id === 182 ? [name] : [])],
    );
    await main();
    await cast(shock);
    await choose(bear);
    if (id === 182) {
      await cast(name);
      await x(2);
    } else await activate();
    await choose(bear);
    await pass();
    await source(shock);
    await resolve();
    check(
      'intercept',
      [(await perm(bear))?.damageMarked, await life()],
      id === 182 ? [1, [20, 20]] : [0, [17, 20]],
    );
    await shot('after');
    if (id === 182) {
      await setup([bear, mountain, ...lands(4, plains)], [], [name, shock]);
      await main();
      await cast(name);
      await x(2);
      await choose(bear);
      await resolve();
      await shot('granted');
      await tap('[data-ability-action]:visible');
      await resolve();
      await spell(shock, bear);
      check(
        'extra shield',
        [
          (await perm(bear))?.damageMarked,
          (await bf()).filter((c) => c.tapped).length,
        ],
        [0, 5],
      );
      await shot('prevented');
    }
  });
  add([206], async ({ name }) => {
    await setup([name], [bear, fly], h, { opp: true });
    await second();
    await until((s) => s[2] === 'draw' || s[3] === 'yes_no');
    await yn();
    check('skip', (await view()).self.libraryCount, 25);
    await until((s) => s[0] === 3 && s[2] === 'end_of_combat');
    check('only flier', await life(), [16, 20]);
    await shot('after');
  });
  add([230], async ({ name }) => {
    await setup(
      [...lands(4, swamp), ...lands(3, plains)],
      [],
      [name, 'Healing Salve', dis],
    );
    await main();
    await spell();
    check(
      'life zero',
      [(await view()).self.life, (await view()).outcome],
      [0, null],
    );
    await cast('Healing Salve');
    await mode(0);
    await choose('player');
    await resolve();
    check(
      'cards',
      [await life(), (await view()).self.libraryCount],
      [[0, 20], 22],
    );
    await shot('before');
    await spell(dis, name);
    check('loses', (await view()).outcome?.winner, 'opponent');
    await shot('after');
  });
  add([259], async ({ name }) => {
    for (let n of [0, 2]) {
      await setup([island], [], [name, forest, mountain]);
      await main();
      await cast(name);
      await pass();
      await x(n);
      await pickAny(n);
      await resolve();
      check(
        'life and discard',
        [(await view()).self.life, (await hand()).length],
        [17 + n, 2 - n],
      );
      await shot('after');
    }
  });
  add([319], async ({ name }) => {
    for (let i of [0, 1]) {
      await setup([name, bear], [ice]);
      await atk(bear);
      await pass();
      await shot('choice');
      await mode(i);
      await yn();
      await end();
      check('pile damage', await life(), [20, i === 0 ? 20 : 18]);
      await shot('after');
    }
  });
  add([243, 366], async ({ name, id }) => {
    const t = id === 243 ? 'Bog Wraith' : 'Black Knight';
    await setup([island, t], [ice, forest], [name]);
    await main();
    await cast(name);
    await choose(t);
    await pass();
    await shot('choice');
    for (let label of id === 243 ? ['Swamp', 'Forest'] : ['White', 'Red']) {
      if ((await kind()) === 'choose_color')
        await tap('[data-pick-color=' + (label === 'White' ? 'W' : 'R') + ']');
      else {
        const d = await decision();
        await mode(
          d.modes.findIndex(
            (m) => m.label.toLowerCase() === label.toLowerCase(),
          ),
        );
      }
    }
    await resolve();
    check(
      'replaced old word, retained other abilities',
      (await perm(t)).keywords,
      id === 243 ? ['Forestwalk'] : ['First Strike', 'Protection from red'],
    );
    if (id === 243) {
      await atk(t);
      await end();
      check('forestwalk', await life(), [20, 17]);
    } else
      check(
        'red protection',
        (await perm(t)).keywords.some((k) => k.toLowerCase().includes('red')),
        true,
      );
    await shot('after');
  });
};
