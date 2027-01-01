const assert = require('node:assert/strict');

module.exports = async ({
  start, page, shot, wait, main, lands, pass, tap, cast, target, resolve, kind, until, view, settle,
}) => {
  const bear = 'Grizzly Bears', bolt = 'Lightning Bolt', sorcerer = 'Prodigal Sorcerer';
  const seven = lands(7, 'Forest');
  const cover = { width: 360, height: 800 };
  const rect = async selector => page().locator(selector).first().boundingBox();
  const hand = name => `.sh-hand-card[data-card-name="${name}"]`;
  const perm = name => `.sh-perm[data-card-name="${name}"]`;
  const center = async selector => {
    const { x, y, width, height } = await rect(selector);
    return { x: x + width / 2, y: y + height / 2 };
  };
  const capture = async key => {
    await page().waitForFunction(() => [...document.querySelectorAll('.sh-cface-root')]
      .filter(el => el.offsetWidth && !el.querySelector('.sh-cface-back'))
      .every(el => el.querySelector('[data-art-state="loaded"]') && el.querySelector('img')?.naturalWidth));
    await shot(key);
    const errors = await page().evaluate(() => {
      const box = el => el.getBoundingClientRect();
      const visible = sel => [...document.querySelectorAll(sel)].filter(el => el.offsetWidth);
      const overlaps = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 &&
        a.top < b.bottom - 1 && a.bottom > b.top + 1;
      const errors = [];
      const badge = box(document.querySelector('.sh-phase-badge'));
      if (badge.left > 5 || Math.abs(badge.y + badge.height / 2 - innerHeight / 2) > 2) errors.push('phase position');
      const preview = document.querySelector('.sh-spell-preview');
      if (preview) {
        const caption = preview.querySelector('.sh-preview-caption');
        if (caption.scrollHeight > caption.clientHeight + 1 || preview.scrollHeight > preview.clientHeight + 1)
          errors.push('clipped preview');
        const arrows = visible('.sh-preview-target').map(box);
        for (const path of document.querySelectorAll('path.is-preview')) {
          const end = path.getPointAtLength(path.getTotalLength());
          if (!arrows.some(r => end.x >= r.left - 2 && end.x <= r.right + 2 && end.y >= r.top - 2 && end.y <= r.bottom + 2))
            errors.push('arrow missed');
        }
      }
      for (const el of visible('.sh-zoom-dock, .sh-phase-ribbon, .sh-lane > *, .sh-hand-card, .sh-duel-tools button, [data-action=primary]')) {
        const r = box(el);
        const rail = el.closest('.sh-seat-board');
        if (rail && (r.right > box(rail).right + 1 || r.left < box(rail).left - 1)) continue;
        if (overlaps(r, badge) || (preview && overlaps(r, box(preview)))) errors.push(el.className);
      }
      for (const strip of visible('.sh-aura-tuck, .sh-aura-more')) {
        const name = strip.querySelector('.sh-aura-title');
        if (strip.querySelector('.sh-cface-root, img, svg') || name.scrollHeight > name.clientHeight + 1 ||
            (strip.dataset.cardName && name.innerText !== strip.dataset.cardName) || strip.scrollHeight > strip.clientHeight + 1)
          errors.push('Aura strip ' + name.innerText);
      }
      const cards = visible('.sh-lane > *').map(box);
      if (cards.some((r, i) => cards.slice(i + 1).some(other => overlaps(r, other)))) errors.push('overlap');
      const cardsInHand = visible('.sh-hand-card').map(box);
      if (cardsInHand.length === 7 && cardsInHand.some(r => r.left < -1 || r.right > innerWidth + 1)) errors.push('hand');
      return errors;
    });
    assert.deepEqual(errors, [], key);
  };
  const rotate = async (width, height) => {
    await page().setViewportSize({ width, height });
    await wait(140);
    await capture(width + 'x' + height);
  };

  await start('gesture', [bear, ...lands(6), 'Mountain', ...lands(3, 'Forest')], [],
    [sorcerer, 'Rod of Ruin', 'Control Magic', bolt, 'Island', 'Aswan Jaguar', 'Forest'],
    { viewport: cover, oh: [bear], olib: bear });
  await main();
  const cdp = await page().context().newCDPSession(page());
  const finger = (type, point) => cdp.send('Input.dispatchTouchEvent', {
    type: 'touch' + type, touchPoints: point ? [point] : [],
  });
  const drag = async (name, targeted, drop) => {
    await finger('Start', await center(hand(name)));
    await finger('Move', await center(perm(bear)));
    assert.equal(await page().locator('.sh-cast-guide').count(), Number(targeted), name);
    assert.equal(await page().locator('.sh-play-ghost').count(), Number(!targeted), name);
    if (name === sorcerer || name === 'Control Magic') await capture(name);
    await finger(drop ? 'End' : 'Cancel');
    await wait(450);
    await settle();
  };
  await drag('Rod of Ruin', false, false);
  await drag('Control Magic', true, true);
  assert.equal(await kind(), 'choose_targets');
  await tap('[data-action=cancel-cast]:visible');
  await drag(bolt, true, false);
  await drag(sorcerer, false, true);
  assert.deepEqual((await view()).stack.at(-1).targets, []);
  await resolve();
  await drag('Aswan Jaguar', false, true);
  assert.deepEqual((await view()).stack.at(-1).targets, []);
  await pass();
  assert.deepEqual((await view()).stack.at(-1).targets, ['opponent']);
  await resolve();
  await cast('Island');
  assert.equal((await view()).battlefield.filter(card => card.cardName === 'Island').length, 7);

  const ai = { speed: '1x', full: false, opp: true, viewport: cover, oh: [bolt] };
  const preview = async (name, count) => {
    await page().locator('.sh-spell-preview').waitFor();
    await wait(430);
    const item = (await view()).stack.at(-1);
    assert.equal(item.cardName, name);
    assert.equal(item.controller, 'opponent');
    assert.equal(item.targets.length, count);
    assert.equal(await page().locator('.sh-spell-preview').getAttribute('data-card-name'), name);
    assert.equal(await page().locator('path.is-preview').count(), count);
    assert.equal(await page().locator('.sh-preview-target:visible').count(), count);
    for (const id of item.targets) {
      const el = page().locator(`.sh-preview-target:is([data-object-id="${id}"],[data-seat-target="${id}"]):visible`);
      if (!await el.count()) {
        const entry = (await view()).stack.find(s => s.objectId === id);
        assert.ok(entry && (await page().locator('.sh-preview-ref').innerText()).includes(entry.cardName));
      }
    }
  };
  for (const mode of ['classic', 'vector']) {
    await start('split-' + mode, ['Scryb Sprites', bear], lands(5, 'Mountain'), seven,
      { ...ai, mode, oh: ['Pyrotechnics'] });
    await preview('Pyrotechnics', 2);
    await capture('360x800');
    await rotate(844, 390);
    assert.equal(await page().locator('path.is-preview').count(), 2);
    await rotate(390, 844);
    await page().locator('.sh-spell-preview').waitFor({ state: 'detached' });
    await page().waitForFunction(() => !ds.view.stack.length);
    assert.equal(await page().locator('.sh-preview-target, path.is-preview').count(), 0);
    assert.equal((await view()).self.graveyard.length, 2);
  }
  await start('portrait', [], ['Mountain'], seven, ai);
  await preview(bolt, 1);
  assert.deepEqual((await view()).stack.at(-1).targets, ['player']);
  await capture('360x800');
  await page().locator('.sh-spell-preview').tap();
  await page().locator('.sh-zoom-modal:visible').waitFor();
  await wait(3500);
  assert.equal((await view()).self.life, 20);
  await tap('[data-close-zoom]:visible');
  await pass();
  assert.equal((await view()).self.life, 17);

  await start('untargeted', [], lands(2, 'Forest'), seven, { ...ai, oh: [bear], mode: 'vector' });
  await preview(bear, 0);
  await capture('360x800');
  await rotate(699, 744);
  await rotate(927, 516);

  for (const speed of ['instant', '1x']) {
    await start('quick-' + speed, [], lands(4, 'Forest'), seven,
      { ...ai, speed, oh: [bear, bear] });
    let lastSpell;
    for (let i = 0; i < 2; i++) {
      await page().waitForFunction(previous => ds.view.stack.at(-1)?.cardName === 'Grizzly Bears' &&
        ds.view.stack.at(-1).objectId !== previous, lastSpell);
      await preview(bear, 0);
      lastSpell = (await view()).stack.at(-1).objectId;
    }
    await page().waitForFunction(() => ds.view.battlefield.filter(p => p.cardName === 'Grizzly Bears').length === 2);
    assert.equal(await page().locator('.sh-spell-preview').count(), 0);
    const timings = await page().evaluate(() => trace
      .filter(({ result }) => result.events.some(e => e.type === 'spell_cast' || e.type === 'stack_resolved'))
      .map(({ ms }) => Math.round(ms - trace[0].ms)));
    console.log(speed, 'cast and resolve times (ms)', timings);
    assert.equal(timings.length, 4);
    assert.ok(timings[3] < (speed === 'instant' ? 2800 : 6900));
    if (speed === '1x') assert.ok(timings[1] - timings[0] >= 2500);
  }

  await start('counter', lands(2, 'Forest'), lands(2), [bear], { ...ai, opp: false, oh: ['Counterspell'] });
  await page().waitForFunction(() => ds.view.step === 'main');
  await cast(bear);
  await preview('Counterspell', 1);
  await capture('360x800');
  await rotate(755, 803);
  assert.equal(await page().locator('.sh-stack-cascade .sh-preview-target').count(), 1);
  await rotate(475, 604);

  await start('response', [bear, 'Forest'], ['Mountain'], ['Giant Growth'], { ...ai, desktop: true });
  await preview(bolt, 1);
  await capture('1440x900');
  await cast('Giant Growth');
  assert.equal(await kind(), 'choose_targets');
  assert.equal(await page().locator('.sh-spell-preview, path.is-preview').count(), 0);

  const aura = { cardName: 'Holy Strength', attachedToCardName: bear };
  const crowded = ['Bog Wraith', 'Craw Wurm', 'Gray Ogre', bear, 'Hill Giant', 'Scryb Sprites',
    'Serra Angel', 'Wall of Wood', aura, 'Forest', 'Forest', 'Plains', 'Rod of Ruin'];
  const y = async name => (await center(perm(name))).y;
  for (const mode of ['classic', 'vector']) {
    await start('crowd-' + mode, crowded,
      ['Hill Giant', 'Craw Wurm', 'Sengir Vampire', 'Serra Angel', ...lands(3, 'Swamp'), ...lands(2, 'Mountain')],
      ['Giant Growth'], { ...ai, mode, oh: ['Terror'] });
    await preview('Terror', 1);
    for (const [width, height] of [[360, 800], [390, 844], [475, 604], [800, 360]]) {
      await rotate(width, height);
      assert.equal(await page().locator('.sh-seat-board.has-overflow').count(), 0, 'crowd at ' + width);
      assert.equal(await page().locator('.sh-perm.sh-preview-target[data-card-name="Craw Wurm"]').count(), 1);
    }
    await page().locator('.sh-spell-preview').waitFor({ state: 'detached' });
    assert.equal(await page().locator('.sh-preview-target, path.is-preview').count(), 0);
    assert.equal((await view()).stack.at(-1).cardName, 'Terror');
    await cast('Giant Growth');
    assert.equal(await kind(), 'choose_targets');

    await start('dense-' + mode, crowded,
      ['Hill Giant', 'Craw Wurm', 'Sengir Vampire', 'Serra Angel', 'Scryb Sprites', 'Gray Ogre', 'Wall of Wood',
        'Bog Wraith', ...lands(3, 'Swamp'), ...lands(2, 'Mountain')], ['Giant Growth'], { ...ai, mode, oh: ['Terror'] });
    await preview('Terror', 1);
    await rotate(475, 604);
    assert.equal(await page().locator('.sh-seat-board.has-overflow').count(), 0);

    await start('aura-spell-' + mode, [bear], ['Swamp'], ['Holy Strength'], { ...ai, mode, oh: ['Weakness'] });
    await preview('Weakness', 1);
    await capture('cast');
    await page().waitForFunction(() => ds.view.battlefield.some(p => p.cardName === 'Weakness' && p.attachedToId));
    await capture('attached');

    const buffs = host => ['Holy Strength', 'Unholy Strength'].map(cardName => ({ cardName, attachedToCardName: host }));
    const flight = host => ({ cardName: 'Flight', attachedToCardName: host });
    await start('auras-' + mode, [bear, ...buffs(bear), 'Serra Angel', flight('Serra Angel')],
      [{ cardName: 'Gray Ogre', tapped: true }, ...buffs('Gray Ogre'), 'Hill Giant', flight('Hill Giant')],
      ['Weakness'], { viewport: cover, mode, oh: ['Forest'] });
    await until(s => s[3] === 'declare_attackers');
    await capture('rest');
    const strips = page().locator('.sh-aura-tuck:visible');
    assert.equal(await strips.count(), 6);
    for (const [index, strip] of (await strips.all()).entries()) {
      const name = await strip.getAttribute('data-card-name');
      await tap(strip);
      assert.equal(await page().locator('.sh-zoom-modal-backdrop:visible').getAttribute('aria-label'), name);
      await page().locator('.sh-zoom-modal-face [data-art-state=loaded]').waitFor();
      if (index === 1) await capture('detail');
      await tap('[data-close-zoom]:visible');
    }
    await tap('[data-action=attack-all]');
    await capture('selected');
    await pass();
    assert.equal(await page().locator('.sh-enchanted > .sh-card-slot.is-tapped').count(), 2);
    for (const [width, height] of [[360, 800], [390, 844], [800, 360], [755, 803], [1440, 900]]) {
      await rotate(width, height);
      assert.equal(await strips.count(), 6, 'visible names at ' + width);
    }
  }

  await start('attack', [bear, aura, 'Gray Ogre', 'Serra Angel', 'Hill Giant', 'Wall of Wood',
    'Craw Wurm', 'Bog Wraith', 'Forest'], ['Craw Wurm', 'Sengir Vampire', 'Serra Angel'], seven,
    { viewport: cover, oh: ['Forest'] });
  await until(s => s[3] === 'declare_attackers');
  assert.equal(await page().locator('.sh-phase-badge').getAttribute('data-current-phase'), 'player:ATK');
  const rest = await y(bear), tucked = await y('Holy Strength');
  await target(bear);
  const step = rest - await y(bear);
  assert.ok(step > 2 && step < 16);
  assert.equal(tucked - await y('Holy Strength'), step);
  await target(bear);
  assert.equal(await y(bear), rest);
  await tap('[data-action=attack-all]');
  await capture('selected');
  await pass();
  assert.ok(await page().locator('.is-attacking.is-tapped').count());
  await capture('declared');
  await rotate(375, 667);
  await rotate(844, 390);
  await rotate(755, 803);
  await pass();
  await capture('defenders');
  assert.ok(await page().locator('.is-blocking').count());

  await start('blocks', ['Wall of Wood', bear], ['Craw Wurm', 'Hill Giant'], seven,
    { opp: true, viewport: cover, oh: ['Forest'], mode: 'vector' });
  await page().emulateMedia({ reducedMotion: 'reduce' });
  await until(s => s[3] === 'declare_blockers');
  assert.equal(await page().locator('.sh-phase-badge').getAttribute('data-current-phase'), 'opponent:BLK');
  const waiting = await y(bear);
  await target(bear);
  const forward = await y(bear);
  assert.ok(forward < waiting);
  await tap('[data-action=deselect-blocker]:visible');
  assert.equal(await y(bear), waiting);
  await target(bear);
  await target('Hill Giant');
  assert.equal(await y(bear), forward);
  await capture('assigned');
  await pass();
  assert.equal(await y(bear), forward);
  await capture('declared');
  await until(s => s[2] === 'main');
  assert.equal(await page().locator('.is-blocking, .is-attacking').count(), 0);
  await capture('reset');
  console.log('Duel clarity checks passed');
};
