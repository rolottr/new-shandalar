module.exports = ({
  view,
  cast,
  activate,
  perm,
  resolve,
  kind,
  tap,
  decision,
  choose,
  pass,
  until,
  target,
  pick,
  yes,
  no,
  page,
}) => {
  const bear = 'Grizzly Bears',
    fly = 'Scryb Sprites',
    wall = 'Wall of Wood',
    z = 'Scathe Zombies',
    angel = 'Serra Angel',
    ring = 'Sol Ring',
    island = 'Island',
    swamp = 'Swamp',
    forest = 'Forest',
    mountain = 'Mountain',
    plains = 'Plains',
    aura = 'Bad Moon',
    tapper = 'Icy Manipulator',
    orc = 'Gray Ogre',
    shock = 'Lightning Bolt',
    dis = 'Disenchant',
    rain = 'Stone Rain',
    sea = 'Underground Sea',
    cm = 'Control Magic',
    growth = 'Giant Growth',
    giant = 'Hill Giant',
    rock = 'Mox Ruby';
  const life = async () => {
    const v = await view();
    return [v.self.life, v.opponent.life];
  };
  const stats = async (name, side) => {
    const c = await perm(name, side);
    return [c?.power, c?.toughness];
  };
  const yard = async (side = 'self') =>
    (await view())[side].graveyard.map((c) => c.cardName);
  const modal = async (n = 0) => {
    await tap('[data-pick-target]:visible', n);
    if ((await kind()) === 'choose_targets') await pass();
  };
  const chooseCard = async (id) => {
    const d = await decision();
    const n = d.legalCardIds.indexOf(id);
    if (n < 0) throw Error('missing choice ' + id);
    await pick(n);
  };

  const atk = async (...names) => {
    await until((s) => s[3] === 'declare_attackers', 10);
    for (let n of names) await target(n);
    await pass();
  };
  const end = async () => {
    await until((s) => s[2] === 'end_of_combat', 10);
    await resolve();
  };
  const second = async () => await until((s) => s[0] === 2, 18);
  const lure = 'Lure',
    call = "Siren's Call",
    wurm = 'Craw Wurm',
    ice = 'Wall of Ice',
    bat = 'Vampire Bats';
  const force = async () => {
    await cast(call);
    await resolve();
    await until((s) => s[3] === 'declare_blockers', 10);
  };

  const x = async (n) => {
    let d = await decision();
    if (d.kind === 'choose_x_value') {
      let now = Number(
        await page().locator('.sh-x-display strong').innerText(),
      );
      while (now !== n) {
        await tap('[data-x-delta="' + (n > now ? 1 : -1) + '"]');
        now += n > now ? 1 : -1;
      }
      await tap('[data-action=confirm-x]');
    }
  };
  const mode = async (n) => {
    if ((await kind()) === 'choose_mode')
      await tap('[data-mode-index]:visible', n);
  };
  const yn = async (accept = true) => {
    if ((await kind()) === 'yes_no') await (accept ? yes() : no());
  };
  const pickAny = async (n) => {
    if ((await kind()) === 'choose_cards') {
      for (let i = 0; i < n; i++) await tap('[data-pick-card]:visible', i);
      await tap('[data-action=confirm-cards]');
    }
  };
  const tapperOf = async (n) => {
    await activate(tapper);
    await choose(n);
    await resolve();
  };
  const many = async (...names) => {
    for (let n of names)
      await tap('.is-legal-target[data-card-name="' + n + '"]:visible');
    if ((await kind()) === 'choose_targets') await pass();
  };
  const skip = async () => await until((s) => s[0] === 3, 32);
  const hand = async () => (await view()).self.hand.map((c) => c.cardName);
  return {
    bear,
    fly,
    wall,
    z,
    angel,
    ring,
    island,
    swamp,
    forest,
    mountain,
    plains,
    aura,
    tapper,
    orc,
    shock,
    dis,
    rain,
    sea,
    cm,
    growth,
    giant,
    rock,
    life,
    stats,
    yard,
    modal,
    chooseCard,
    atk,
    end,
    second,
    lure,
    call,
    wurm,
    ice,
    bat,
    force,
    x,
    mode,
    yn,
    pickAny,
    tapperOf,
    many,
    skip,
    hand,
  };
};
