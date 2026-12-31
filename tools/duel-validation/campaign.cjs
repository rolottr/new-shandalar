const fs = require('node:fs'),
  { chromium } = require('playwright');
const dist = process.env.DIST || 'dist';
const D = '.validation/campaign';
fs.mkdirSync(D, { recursive: true });
const assets = fs.readdirSync(dist + '/assets');
const modules = assets
  .filter((f) => f.endsWith('.js') && /^campaign-|^index-/.test(f))
  .map((f) => '/assets/' + f);
const base = 'http://127.0.0.1:' + (process.env.PORT || 42193);
const summary = [];
(async () => {
  const browser = await chromium.launch();
  try {
    for (const scenario of process.argv.slice(2).length
      ? process.argv.slice(2)
      : [
          'classic',
          'loss',
          'nemesis',
          'reclaim',
          'freeplay',
          'attorney',
          'attorney-loss',
        ]) {
      const ctx = await browser.newContext({
        hasTouch: true,
        isMobile: true,
        viewport: { width: 755, height: 803 },
        deviceScaleFactor: 2,
      });
      const p = await ctx.newPage();
      const record = { scenario, actions: [], frames: {}, failures: [] };
      const out = D + '/' + scenario;
      p.setDefaultTimeout(7500);
      p.on('pageerror', (e) => record.failures.push(e.message));
      const wait = async () =>
        await p.waitForFunction(
          () =>
            window.ds?.view?.outcome ||
            (window.ds?.decision?.seat === 'player' && !ds.busy),
          null,
          { timeout: 8500 },
        );
      const frame = async (label) => {
        await p
          .waitForFunction(
            () =>
              [...document.images]
                .filter((x) => x.offsetWidth)
                .every(
                  (i) =>
                    i.complete &&
                    i.naturalWidth &&
                    i.dataset.artState !== 'loading',
                ),
            null,
            { timeout: 8000 },
          )
          .catch(() => record.failures.push('Artwork incomplete ' + label));
        record.frames[label] = await p.evaluate(() => ({
          view: window.ds?.view,
          decision: window.ds?.decision,
          dom: document.body.innerText,
          collection: window.store?.getState()?.collection,
          roster: window.store?.getState()?.nemesisCards,
          stats: window.store?.getState()?.stats,
          routeError: window.routeError,
        }));
        await p.screenshot({
          path: out + '-' + label + '.jpg',
          quality: 81,
          scale: 'css',
        });
      };
      const tap = async (sel) => {
        record.actions.push(sel);
        await p.locator(sel).first().tap();
        await p.waitForTimeout(100);
        await wait();
      };
      const advance = async () =>
        tap('[data-action=primary]:visible:not([inert] *)');
      const kind = () => p.evaluate(() => ds.decision?.kind);
      const cast = async (n) =>
        tap('.sh-hand-card[data-card-name="' + n + '"]');
      const verify = (label, actual, expected) => {
        record[label] = { actual, expected };
        if (JSON.stringify(actual) !== JSON.stringify(expected))
          record.failures.push(label);
      };
      try {
        await p.goto(base);
        await p.waitForTimeout(300);
        record.config = await p.evaluate(
          async ({ modules, scenario }) => {
            const exports = (
              await Promise.all(modules.map((s) => import(s)))
            ).flatMap((m) => Object.values(m));
            const Router = exports.find(
              (x) => x?.CampaignRouter,
            )?.CampaignRouter;
            window.store = exports.find(
              (x) => typeof x?.createNewCampaign === 'function',
            );
            const audio = exports.find(
              (x) =>
                typeof x?.playMusic === 'function' &&
                typeof x?.playSfx === 'function',
            );
            if (!Router || !window.store || !audio)
              throw Error('Missing campaign exports');
            const root = document.createElement('div');
            root.className = 'shandalar-root';
            root.id = 'app';
            document.body.replaceChildren(root);
            let nav = 0;
            window.router = new Router({
              root,
              audio,
              nextNavGen: () => ++nav,
              isCurrentNavGen: (g) => nav === g,
              onReturnToTitle: async () => {},
              showRouteError: (m) => (window.routeError = m),
              clearRouteError: () => (window.routeError = null),
            });
            const attorney = scenario.startsWith('attorney');
            const stakes =
              scenario === 'freeplay'
                ? 'freeplay'
                : ['nemesis', 'reclaim'].includes(scenario)
                  ? 'nemesis'
                  : 'classic';
            const deck = [
              { cardName: 'Mountain', count: 20 },
              { cardName: 'Lightning Bolt', count: 20 },
              { cardName: 'Grizzly Bears', count: 1 },
            ];
            const state = store.createNewCampaign({
              wizardName: 'Synthetic Wizard',
              difficulty: 'apprentice',
              wizardColor: 'R',
              stakes,
              manaBurn: false,
              seed: 27,
              starterDeck: deck,
            });
            state.life = 3;
            const reclaim = scenario === 'reclaim';
            const arch = {
              id: 'synthetic',
              life: 3,
              name: 'Rival Mage',
              title: 'Mage',
              aiPreset: 'midrange',
              colors: ['G'],
              deck: [
                { cardName: 'Forest', count: 40 },
                ...(reclaim ? [] : [{ cardName: 'Sol Ring', count: 1 }]),
              ],
              goldReward: 3,
              cardRewardCount: 0,
            };
            if (reclaim)
              state.nemesisCards.push({
                id: 'reclaim-1',
                cardName: 'Sol Ring',
                holderEnemyId: 'holder',
                holderName: 'Rival Mage',
                lostOnDay: 1,
                biome: 'forest',
              });
            const enc = {
              entity: {
                entityId: 'holder',
                nemesisCardIds: reclaim ? ['reclaim-1'] : [],
              },
              archetype: arch,
              isSiege: false,
              nemesisCards: reclaim ? ['Sol Ring'] : [],
              playerAnteCard: stakes === 'freeplay' ? null : 'Grizzly Bears',
              enemyAnteCard: stakes === 'freeplay' ? null : 'Sol Ring',
            };
            if (!attorney) await router.launchOverworldDuel(enc);
            else {
              const stacked = (seat, cardName, anteCard, startingHand) => ({
                seat,
                startingLife: 3,
                startingHand,
                anteCard,
                stackedLibrary: [...Array(20).fill(cardName), anteCard],
                deck: [
                  { cardName, count: 20 },
                  { cardName: anteCard, count: 1 },
                ],
              });
              const config = {
                seed: 1,
                startingSeat: 'player',
                seats: {
                  player: stacked('player', 'Mountain', 'Grizzly Bears', [
                    'Demonic Attorney',
                    'Lightning Bolt',
                  ]),
                  opponent: stacked('opponent', 'Forest', 'Sol Ring', [
                    'Craw Wurm',
                  ]),
                },
                startingPermanents: ['Swamp', 'Swamp', 'Swamp', 'Mountain'].map(
                  (cardName) => ({ cardName, controller: 'player' }),
                ),
                rules: {
                  manaBurn: false,
                  anteEnabled: true,
                  firstPlayerSkipsDraw: true,
                  maxHandSize: 7,
                },
                skipMulligans: true,
              };
              const encounter = {
                duelId: 'synthetic-duel',
                source: 'overworld',
                enemyId: arch.id,
                enemyName: arch.name,
                enemyTitle: arch.title,
                arenaKey: 'arena-green',
                config,
                playerAnteCard: 'Grizzly Bears',
                enemyAnteCard: 'Sol Ring',
                nemesisCardIds: [],
                goldReward: 3,
                cardRewardCount: 0,
                snapshot: null,
              };
              await store.commitMidDuel(encounter);
              await router.mountDuelContext(encounter, arch);
            }
            window.ds = router.activeDuelScreen;
            if (!ds) throw Error('No duel ' + window.routeError);
            ds.fullControl = true;
            return state.activeDuel?.config;
          },
          { modules, scenario },
        );
        await wait();
        if ((await kind()) === 'mulligan') await tap('[data-mulligan=keep]');
        for (
          let i = 0;
          i < 6 && (await p.evaluate(() => ds.view.step !== 'main'));
          i++
        )
          await advance();
        await frame('before');
        let win = !['loss', 'nemesis', 'attorney-loss'].includes(scenario),
          attorney = scenario.startsWith('attorney'),
          free = scenario === 'freeplay';
        const origins = record.frames.before.view;
        verify(
          'initial ante',
          [
            origins.self.ante?.map((c) => c.cardName) || [],
            origins.opponent.ante?.map((c) => c.cardName) || [],
          ],
          free ? [[], []] : [['Grizzly Bears'], ['Sol Ring']],
        );
        if (!attorney) await cast('Mountain');
        else {
          await cast('Demonic Attorney');
          await advance();
          if ((await kind()) === 'yes_no') await tap('[data-yesno=yes]');
          await frame('extra');
          verify(
            'both extra',
            await p.evaluate(() => [
              ds.view.self.ante.length,
              ds.view.opponent.ante.length,
            ]),
            [2, 2],
          );
        }
        await cast('Lightning Bolt');
        await tap(
          '[data-seat-target=' + (win ? 'opponent' : 'player') + ']:visible',
        );
        if ((await kind()) === 'choose_targets') await advance();
        await frame('lethal');
        await advance();
        await p.waitForFunction(
          () =>
            store.getState()?.stats.duelsPlayed === 1 &&
            !store.getState().activeDuel,
        );
        await p.waitForTimeout(850);
        await frame('settled');
        const result = record.frames.settled;
        verify(
          'winner',
          result.view.outcome?.winner,
          win ? 'player' : 'opponent',
        );
        verify(
          'collection',
          ['Grizzly Bears', 'Sol Ring', 'Mountain', 'Forest'].map(
            (c) => result.collection[c] || 0,
          ),
          [
            win || free ? 1 : 0,
            win && !free ? 1 : 0,
            !win && attorney ? 19 : 20,
            win && attorney ? 1 : 0,
          ],
        );
        verify(
          'nemesis',
          result.roster.map((c) => c.cardName),
          scenario === 'nemesis' ? ['Grizzly Bears'] : [],
        );
        verify(
          'once',
          [
            result.stats.duelsPlayed,
            result.stats.duelsWon,
            result.stats.duelsLost,
          ],
          win ? [1, 1, 0] : [1, 0, 1],
        );
      } catch (e) {
        record.failures.push(String(e).slice(0, 400));
        await frame('interrupted').catch(() => {});
      }
      await ctx.close();
      fs.writeFileSync(out + '.json', JSON.stringify(record, null, 1));
      summary.push({ scenario, failures: record.failures });
      console.log(scenario, record.failures);
      fs.writeFileSync(D + '/summary.json', JSON.stringify(summary, null, 2));
    }
  } finally {
    await browser.close();
    if (summary.some((s) => s.failures.length)) process.exitCode = 1;
  }
})();
