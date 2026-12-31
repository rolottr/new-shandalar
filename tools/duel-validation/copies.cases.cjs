module.exports = ({
  add,
  setup,
  view,
  check,
  cast,
  main,
  perm,
  shot,
  resolve,
  kind,
  tap,
  spell,
  choose,
  pass,
  lands,
  until,
  target,
  pick,
  yes,
  bear,
  angel,
  mountain,
  plains,
  shock,
  yard,
  modal,
  chooseCard,
}) => {
  add([330], async ({ name }) => {
    for (let base of ['Clone', bear]) {
      await setup(
        [
          ...lands(5),
          ...lands(4, plains),
          mountain,
          ...(base === bear ? [bear] : []),
        ],
        [angel],
        [name, base === bear ? shock : base],
      );
      await main();
      if (base === bear) await spell(shock, bear);
      else {
        await cast(base);
        await pass();
        await tap('[data-action=confirm-cards]');
      }
      check('target in graveyard', (await yard()).includes(base), true);
      await shot('before');
      await cast(name);
      await modal();
      await pass();
      if (base === 'Clone') {
        check('choice on return', await kind(), 'choose_cards');
        if ((await kind()) === 'choose_cards') await pick(0);
      }
      const c = await perm(base === bear ? bear : angel, 'player');
      check(
        'new object restored',
        [c?.power, c?.summoningSick, (await yard()).includes(base)],
        [base === bear ? 2 : 4, true, false],
      );
      await shot('after');
    }
  });
  add([423], async ({ name }) => {
    await setup(lands(5), [angel, bear], [name]);
    await main();
    await cast(name);
    await pass();
    await shot('entry');
    await chooseCard((await perm(angel)).objectId);
    const char = async (n) => {
      let c = await perm(n, 'player');
      return [c?.power, c?.colors, c?.keywords];
    };
    check('blue copy', await char(angel), [4, ['U'], ['Flying', 'Vigilance']]);
    await until((s) => s[0] === 3);
    await shot('upkeep');
    if ((await kind()) === 'yes_no') await yes();
    await choose(bear);
    if ((await view()).stack.length) await pass();
    if ((await kind()) === 'yes_no') await yes();
    await resolve();
    check('blue changed', await char(bear), [2, ['U'], []]);
    await shot('after');
  });
};
