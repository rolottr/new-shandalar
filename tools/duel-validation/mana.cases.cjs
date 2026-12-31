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
  shot,
  resolve,
  kind,
  show,
  tap,
}) => {
  const sources = {
    154: 'G',
    204: 'U',
    265: 'R',
    302: 'W',
    382: 'B',
    266: 'G',
    267: 'B',
    268: 'W',
    269: 'R',
    270: 'U',
    368: 'CC',
    25: 'BR',
    30: 'BG',
    303: 'RW',
    342: 'GW',
    346: 'WB',
    385: 'RG',
    405: 'GU',
    407: 'WU',
    413: 'UB',
    427: 'UR',
  };
  add(Object.keys(sources).map(Number), async ({ name, id, type }) => {
    const colors = sources[id],
      land = type.includes('Land');
    await setup(land ? [] : ['Island'], [], [name, 'Forest']);
    await main();
    await cast(name);
    await resolve();
    const c = await perm(name);
    check('untapped on entry', c?.tapped, false);
    if (land)
      check(
        'one land per turn',
        (await actions()).some((x) => x.kind === 'play_land'),
        false,
      );
    if (land && colors.length === 2) {
      const opts = (await actions()).filter((x) => x.isManaAbility);
      check('both choices', opts.length, 2);
      check(
        'basic subtypes',
        c.typeLine.split(' ').slice(-2).sort(),
        type.split(' ').slice(-2).sort(),
      );
      for (let i = 0; i < 2; i++) {
        const color = colors
          .split('')
          .find((s) => opts[i].description.includes('{' + s + '}'));
        await activate(name, i);
        check('selected ' + color, (await mana())[color], 1);
        check(
          'single mana',
          Object.values(await mana()).reduce((a, b) => a + b),
          1,
        );
        if (i === 0) {
          await tap('[data-action=undo-mana]');
          check('reversible', (await perm()).tapped, false);
        }
      }
      await shot('dual');
      return;
    }
    await activate(name);
    if ((await kind()) !== 'priority') await show();
    check('tapped for mana', (await perm(name))?.tapped, true);
    check(
      'mana',
      Object.entries(await mana()).flatMap(([k, n]) => Array(n).fill(k)),
      colors.split(''),
    );
    await shot('mana');
  });
};
