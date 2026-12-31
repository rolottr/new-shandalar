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
}) => {
  const nextAttack = () => until((s) => s[3] === 'declare_attackers', 8);
  const attack = async (name) => {
    await nextAttack();
    await target(name);
    await pass();
  };
  const end = () => until((s) => s[2] === 'end_of_combat', 10);
  const basic = [
    86, 118, 122, 143, 177, 181, 185, 191, 203, 255, 263, 282, 291, 343, 344,
    442,
  ];
  const fliers = [1, 33, 47, 245, 96, 287, 296, 334, 347, 354, 462];
  const walk = { 48: 'Swamp', 241: 'Swamp', 356: 'Forest', 351: 'Island' };
  add(
    [...basic, ...fliers, 454, 461, 126, ...Object.keys(walk).map(Number)],
    async ({ name, id, p, t, rules }) => {
      const fly = fliers.includes(id),
        vigilant = [354, 454, 461, 462].includes(id),
        power = Number(p),
        tough = Number(t);
      const other =
        fly || walk[id] ? ['Wall of Ice', ...(walk[id] ? [walk[id]] : [])] : [];
      await setup([name, 'Forest'], other, ['Giant Growth']);
      const body = await perm();
      check('base stats', [body.power, body.toughness], [power, tough]);
      await attack(name);
      check(
        'attacker tap including vigilance',
        (await perm()).tapped,
        !vigilant,
      );
      if (fly || walk[id]) {
        check(
          'keyword active',
          body.keywords.some((k) =>
            k.toLowerCase().includes(fly ? 'flying' : 'walk'),
          ),
          true,
        );
      }
      await spell('Giant Growth', name);
      check(
        'power and toughness altered',
        [(await perm()).power, (await perm()).toughness],
        [power + 3, tough + 3],
      );
      await end();
      await resolve();
      check(
        'unblocked combat damage',
        (await view()).opponent.life,
        20 - power - 3,
      );
      if (id === 126)
        check('damage gained', (await view()).self.life, 20 + power + 3);
      await shot('combat');
    },
  );
  add([57, 433, 435, 438], async ({ name, p, t }) => {
    await setup([name, 'Grizzly Bears', 'Mountain'], [], ['Lightning Bolt']);
    await nextAttack();
    const c = await perm();
    check('defender excluded', (await decision()).legalAttackerIds, [
      (await perm('Grizzly Bears')).objectId,
    ]);
    check('stats', [c.power, c.toughness], [+p, +t]);
    await target('Grizzly Bears');
    await pass();
    await spell('Lightning Bolt', name);
    if (+t > 3) check('survives damage', (await perm()).damageMarked, 3);
    else
      check(
        'lethal damage',
        (await view()).self.graveyard.some((x) => x.cardName === name),
        true,
      );
    await shot('defender');
  });
  const boosts = {
    58: ['Island', 1, 1],
    113: ['Island', 1, 0, 2],
    157: ['Swamp', 1, 1],
    175: ['Mountain', 0, 1],
    219: ['Forest', 1, 1],
    360: ['Mountain', 1, 0],
    432: ['Mountain', 1, 0],
    437: ['Island', 1, 0],
  };
  add(Object.keys(boosts).map(Number), async ({ name, id, p, t }) => {
    let [color, x, y, n = 1] = boosts[id];
    await setup([name, ...lands(2 * n, color)]);
    for (let i = 1; i <= 2; i++) {
      await activate(name);
      await resolve();
      let c = await perm();
      check(
        'activation ' + i,
        [c.power, c.toughness],
        [+p + i * x, +t + i * y],
      );
    }
    check(
      'out of mana',
      (await actions()).filter((a) => a.cardName === name).length,
      0,
    );
    await shot('pumped');
    await until((s) => s[0] === 2, 18);
    check(
      'cleanup',
      [(await perm()).power, (await perm()).toughness],
      [+p, +t],
    );
  });
};
