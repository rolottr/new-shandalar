module.exports = ({
  add,
  setup,
  view,
  check,
  cast,
  main,
  until,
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
  pick,
  no,
  h,
  bear,
  fly,
  angel,
  ring,
  island,
  swamp,
  forest,
  mountain,
  plains,
  shock,
  dis,
  giant,
  rock,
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
  many,
  skip,
  hand,
}) => {
  add([18, 426, 455, 458, 316], async ({ name, id }) => {
    const colors = {
      18: swamp,
      426: island,
      455: forest,
      458: swamp,
      316: mountain,
    }[id];
    await setup(
      [...lands(6, colors), ring],
      [bear, angel, giant, mountain, ...(id === 426 ? ['Plateau'] : [])],
      [name],
    );
    await main();
    await cast(name);
    await x(2);
    await shot('options');
    const ids = (await decision()).requirements[0].legalTargetIds;
    if (id === 18)
      check('no artifacts', ids.includes((await perm(ring)).objectId), false);
    await many(...(id === 426 ? [mountain, 'Plateau'] : [bear, angel]));
    if (id === 316 && (await kind()) === 'divide_effect') {
      await shot('divide');
      await tap('[data-action=confirm-damage]');
    }
    await resolve();
    if (id === 18)
      check(
        'exile and self damage',
        [
          (await view()).opponent.exile.map((c) => c.cardName).sort(),
          await life(),
        ],
        [[bear, angel].sort(), [15, 20]],
      );
    if (id === 426)
      check('flyer hit as well', (await perm(angel)).damageMarked, 2);
    if (id === 455 || id === 458)
      check(
        'no ground damage',
        [(await perm(bear)).damageMarked, (await perm(giant)).damageMarked],
        [0, 0],
      );
    if (id === 316)
      check(
        'two damage to each chosen creature',
        [
          (await perm(angel)).damageMarked,
          await yard('opponent'),
          (await perm(giant)).damageMarked,
        ],
        [2, [bear], 0],
      );
    if (id === 426)
      check(
        'mountains and damage',
        [
          await life(),
          (await perm(giant)).damageMarked,
          (await yard('opponent')).sort(),
        ],
        [[18, 18], 2, [bear, mountain, 'Plateau'].sort()],
      );
    if ([455, 458].includes(id))
      check(
        'tapped and flyer damage',
        [
          (await perm(bear)).tapped,
          (await perm(angel)).tapped,
          (await perm(angel)).damageMarked,
          (await perm(giant)).tapped,
        ],
        [true, true, id === 455 ? 2 : 0, false],
      );
    if (id === 316)
      check(
        'divided',
        (await events())
          .filter((e) => e.type === 'damage_dealt')
          .map((e) => e.amount)
          .reduce((a, b) => a + b, 0),
        4,
      );
    await shot('after');
  });
  add([104, 417, 226], async ({ name, id }) => {
    const lib = [bear, forest, island, mountain, ...lands(20, giant)];
    await setup(
      id === 226 ? [name] : lands(3, id === 104 ? swamp : forest),
      id === 226 ? [mountain] : [],
      id === 226 ? h : [name],
      { lib },
    );
    if (id !== 226) {
      await main();
      await cast(name);
    }
    await pass();
    await yn();
    await shot('choice');
    if (id === 226) await pickAny(3);
    else if ((await kind()) === 'choose_cards') await pick(0);
    await resolve();
    check('library', (await view()).self.libraryCount, id === 226 ? 21 : 23);
    if (id === 417)
      check(
        'land',
        (await bf()).filter((c) => c.typeLine.includes('Land')).length,
        4,
      );
    else if (id === 226)
      check(
        'basics',
        (await hand()).filter((c) => [forest, island, mountain].includes(c))
          .length,
        3,
      );
    else check('chosen', (await hand()).length, 1);
    await shot('result');
  });
  add([116], async ({ name }) => {
    await setup(
      lands(2),
      [forest, swamp, { cardName: mountain, tapped: true }, ring],
      [name],
    );
    await main();
    await spell(name, 'opponent');
    let m = await mana();
    check('all available land mana', [m.G, m.B, m.R, m.C], [1, 1, 0, 0]);
    check('taps all lands', (await bf()).filter((c) => c.tapped).length, 5);
    await shot('after');
  });
  add([139], async ({ name }) => {
    await setup([name], [], [forest, mountain, island]);
    await main();
    for (let n of [forest, mountain, island]) await spell(n);
    check('three lands', (await bf()).length, 4);
    check('second and third', await life(), [18, 20]);
    await shot('after');
  });
  add([159], async ({ name }) => {
    await setup([name, forest, forest], [forest, plains]);
    check('own forests', await stats(name), [2, 2]);
    await atk(name);
    check('defending forests', await stats(name), [1, 1]);
    await end();
    await skip();
    await activate();
    await choose(plains);
    await resolve();
    check('forest', (await perm(plains)).typeLine.includes(forest), true);
    await shot('converted');
  });
  add([170], async ({ name }) => {
    await setup(
      [name, plains, island, island, island, bear],
      [],
      ['Holy Strength'],
    );
    await main();
    await spell('Holy Strength', bear);
    check('paid tax', (await bf()).filter((c) => c.tapped).length, 4);
    check('bonus', await stats(bear), [3, 4]);
    await shot('after');
  });
  add([221], async ({ name }) => {
    await setup([name], [], [forest], {
      oh: [mountain, rock, "Mons's Goblin Raiders"],
    });
    await main();
    await spell(forest);
    check('own untapped', (await perm(forest)).tapped, false);
    await skip();
    const lands = (await bf()).filter((c) => c.controller === 'opponent');
    check(
      'opponent tapped',
      lands.length > 0 && lands.every((c) => c.tapped),
      true,
    );
    await shot('after');
  });
  add([83, 339], async ({ name, id }) => {
    await setup(
      [...(id === 83 ? [name] : []), bear, ...lands(3, swamp)],
      [],
      id === 83 ? h : [name],
    );
    await main();
    if (id === 83) {
      await activate();
      await choose(bear);
    } else await cast(name);
    await pickAny(1);
    await resolve();
    if (id === 83)
      check('pump and discard', [await yard(), await stats(bear)], [h, [4, 4]]);
    else
      check(
        'sacrificed and mana',
        [(await yard()).includes(bear), (await mana()).B],
        [true, 2],
      );
    await shot('after');
    if (id === 83) {
      await second();
      check('temporary pump expires', await stats(bear), [2, 2]);
    } else
      check(
        'creature left play and spell resolved',
        [!!(await perm(bear)), await yard()],
        [false, [bear, name]],
      );
  });
  add([362, 211], async ({ name, id }) => {
    for (let top of [forest, bear]) {
      await setup([name, island, island], [], h, {
        lib: [top, giant, ...lands(20, forest)],
        opp: id === 211,
      });
      if (id === 211) {
        check(
          'not legal early',
          (await actions()).some((a) => a.cardName === name),
          false,
        );
        await second();
        await main();
      }
      await activate();
      await pickAny(1);
      await resolve();
      check(
        'discard',
        [await hand(), await yard()],
        id === 211
          ? [[...h, giant], [top]]
          : top === forest
            ? [[...h, forest], []]
            : [h, [bear]],
      );
      await shot('after');
    }
  });
  add([380], async ({ name }) => {
    await setup([plains], [], [shock]);
    await main();
    check(
      'without glasses red spell cannot be paid',
      (await actions()).some((a) => a.cardName === shock),
      false,
    );
    await setup([name, plains], [], [shock]);
    await main();
    await spell(shock, 'opponent');
    check(
      'paid red with white',
      [(await perm(plains)).tapped, await life()],
      [true, [20, 17]],
    );
    await shot('after');
  });
  add([422, 370], async ({ name, id }) => {
    await setup(
      [name, bear, mountain, plains, island],
      [],
      [id === 370 ? shock : 'Holy Strength'],
    );
    await main();
    await cast(id === 370 ? shock : 'Holy Strength');
    await choose(bear);
    if (id === 370) await pass();
    check('trigger', (await view()).stack.at(-1)?.cardName, name);
    await pass();
    await yn();
    await resolve();
    if (id === 370) check('paid gain', await life(), [21, 20]);
    else check('drew', await hand(), [forest]);
    await shot('after');
  });
  add([293, 361, 292], async ({ name, id }) => {
    if (id === 293) {
      await setup([name, fly, swamp]);
      await activate();
      await resolve();
      check('all', [await yard(), await life()], [[fly], [19, 19]]);
      await second();
      check('sacrifice', (await yard()).includes(name), true);
    } else if (id === 292) {
      await setup(
        [name, mountain, plains, swamp, swamp],
        [],
        [shock, 'Terror'],
      );
      await activate();
      await resolve();
      await spell(shock, name);
      check(
        'redirect',
        [(await perm()).damageMarked, await life()],
        [2, [19, 20]],
      );
      await spell('Terror', name);
      check('half rounded', await life(), [9, 20]);
    } else {
      await setup([bear, mountain, swamp, swamp], [], [shock, name]);
      await main();
      await spell(shock, 'player');
      const recipient = (await perm(bear)).objectId;
      await spell(name, bear);
      check(
        'equal damage to the chosen creature',
        (await events())
          .filter((e) => e.type === 'damage_dealt')
          .map((e) => [e.targetId, e.amount]),
        [
          ['player', 3],
          [recipient, 3],
        ],
      );
      check(
        'restored',
        [await life(), (await yard()).includes(bear)],
        [[20, 20], true],
      );
    }
    await shot('after');
  });
  add([309, 357, 418], async ({ name, id }) => {
    for (let i of id === 309 ? [0, 1, 2] : id === 418 ? [0, 1, 2, 3] : [2, 4]) {
      await setup(id === 418 ? [name] : lands(6), [], id === 418 ? h : [name]);
      if (id === 418) await activate(name);
      else {
        await main();
        await cast(name);
      }
      if ((await view()).stack.length) await pass();
      await shot('choice');
      await mode(i);
      if (id === 357) await x(i);
      await resolve();
      if (id === 309)
        check(
          'form',
          await stats(name),
          [
            [3, 3],
            [2, 2],
            [1, 6],
          ][i],
        );
      if (id === 357) {
        check('shape', await stats(name), [i, 7 - i]);
        await until((s) => s[0] === 3);
        await pass();
        await yn(i === 2);
        if (i === 2) await x(5);
        await resolve();
        check(
          'upkeep reshape or decline',
          await stats(name),
          i === 2 ? [5, 2] : [4, 3],
        );
      }
      if (id === 418)
        check(
          'ability',
          [await stats(name), (await perm()).keywords],
          [[3, 3], [['Banding', 'Flying', 'First Strike', 'Trample'][i]]],
        );
      await shot('after');
    }
  });
  add([402], async ({ name }) => {
    await setup([name, ring, rock, plains, plains], [], [dis]);
    await main();
    check('animate', await stats(ring), [1, 1]);
    check('zero dies', await yard(), [rock]);
    await spell(dis, name);
    check('persists', await stats(ring), [1, 1]);
    await second();
    check('expires', (await perm(ring)).power, null);
    await shot('after');
  });
  add([125, 398], async ({ name, id }) => {
    await setup([name, bear, ...lands(4)], [ring], h);
    if (id === 125) {
      await atk(bear);
      await activate();
      await choose(bear);
      await resolve();
      await end();
      check(
        'horse used and no damage dealt',
        [
          (await perm(name)).tapped,
          (await events()).filter((e) => e.type === 'damage_dealt').length,
        ],
        [true, 0],
      );
      check(
        'safe',
        [(await perm(bear)).tapped, await life()],
        [false, [20, 20]],
      );
    } else {
      await activate();
      await choose(ring);
      await resolve();
      check('bounce', (await view()).opponent.handCount, 2);
      await setup([name]);
      await atk(name);
      await end();
      check(
        'sacrifice',
        [(await view()).self.life, await yard()],
        [15, [name]],
      );
    }
    await shot('after');
  });
};
