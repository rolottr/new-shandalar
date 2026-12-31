const fs = require('node:fs'),
  { chromium } = require('playwright');
const dist = process.env.DIST || 'dist';
const D = '.validation/' + (process.env.CAMPAIGN_RUN || 'campaign');
fs.mkdirSync(D, { recursive: true });
const assets = fs.readdirSync(dist + '/assets');
const modules = assets
  .filter((f) => f.endsWith('.js') && /^campaign-|^index-/.test(f))
  .map((f) => '/assets/' + f);
const base = 'http://127.0.0.1:' + (process.env.PORT || 42193);
const summary = [];
const commit = require('node:child_process')
  .execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' })
  .trim();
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
          'concede-classic',
          'concede-nemesis',
          'concede-freeplay',
          'concede-empty',
          'attorney-concede',
          'pending-concede',
          'darkpact-concede',
          'attorney-restore-concede',
          'tablet-concede',
          'tablet-shatter-concede',
          'lair',
          'arzakon',
          ...(process.env.LOAD_FROM ? ['legacy-concede'] : []),
        ]) {
      const ctx = await browser.newContext({
        hasTouch: true,
        isMobile: true,
        viewport: { width: 755, height: 803 },
        deviceScaleFactor: 2,
      });
      const p = await ctx.newPage();
      const record = {
        scenario,
        commit,
        modules,
        actions: [],
        frames: {},
        failures: [],
      };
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
          deck: window.store?.getState()?.decks[0].cards,
          prizes: [...document.querySelectorAll('.sh-prize-card')].map((e) => [
            e.querySelector('small')?.textContent,
            e.dataset.inspectCard,
          ]),
          screen: window.store?.getState()?.screen,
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
          async ({ modules, scenario, oldSnapshot }) => {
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
            const tablet = scenario.startsWith('tablet');
            const lair = scenario === 'lair',
              boss = scenario === 'arzakon';
            const stakes = scenario.endsWith('freeplay')
              ? 'freeplay'
              : [
                    'nemesis',
                    'reclaim',
                    'lair',
                    'concede-nemesis',
                    'attorney-restore-concede',
                  ].includes(scenario)
                ? 'nemesis'
                : 'classic';
            const deck = [
              { cardName: 'Mountain', count: 20 },
              { cardName: 'Lightning Bolt', count: 20 },
              { cardName: 'Grizzly Bears', count: 1 },
            ];
            if (boss)
              deck.splice(
                0,
                deck.length,
                { cardName: 'Island', count: 20 },
                { cardName: 'Ancestral Recall', count: 20 },
              );
            if (tablet) deck.push({ cardName: 'Bronze Tablet', count: 1 });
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
            const reclaim = scenario === 'reclaim' || lair;
            const arch = {
              id: 'synthetic',
              life: 3,
              name: 'Rival Mage',
              title: 'Mage',
              aiPreset: 'midrange',
              colors: ['G'],
              deck: [
                { cardName: 'Forest', count: 40 },
                ...(reclaim && !lair
                  ? []
                  : [{ cardName: 'Sol Ring', count: 1 }]),
              ],
              goldReward: 3,
              cardRewardCount: 0,
            };
            if (boss) arch.deck = [{ cardName: 'Forest', count: 7 }];
            window.arch = arch;
            const holder = lair ? 'lair-guard-site1' : 'holder';
            if (reclaim)
              state.nemesisCards.push({
                id: 'reclaim-1',
                cardName: 'Sol Ring',
                holderEnemyId: holder,
                holderName: 'Rival Mage',
                lostOnDay: 1,
                biome: 'forest',
              });
            const enc = {
              entity: {
                entityId: holder,
                nemesisCardIds: reclaim ? ['reclaim-1'] : [],
              },
              archetype: arch,
              isSiege: false,
              isArzakon: boss,
              lairSite: lair ? { id: 'site1' } : undefined,
              nemesisCards: reclaim ? ['Sol Ring'] : [],
              playerAnteCard:
                boss || scenario === 'concede-empty' || stakes === 'freeplay'
                  ? null
                  : 'Grizzly Bears',
              enemyAnteCard: boss || stakes === 'freeplay' ? null : 'Sol Ring',
            };
            if (
              !attorney &&
              !tablet &&
              !oldSnapshot &&
              !['pending-concede', 'darkpact-concede'].includes(scenario)
            )
              await router.launchOverworldDuel(enc);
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
                    scenario === 'darkpact-concede'
                      ? 'Darkpact'
                      : 'Demonic Attorney',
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
              if (tablet) {
                config.seats.player.startingHand = ['Shatter'];
                config.startingPermanents = [
                  'Bronze Tablet',
                  ...Array(7).fill('Mountain'),
                ].map((cardName) => ({ cardName, controller: 'player' }));
                config.startingPermanents.push({
                  cardName: 'Serra Angel',
                  controller: 'opponent',
                });
              }
              const encounter = {
                duelId: 'synthetic-duel',
                source: 'overworld',
                enemyId: arch.id,
                enemyName: arch.name,
                enemyTitle: arch.title,
                arenaKey: 'arena-green',
                config: oldSnapshot ? JSON.parse(oldSnapshot).config : config,
                playerAnteCard: 'Grizzly Bears',
                enemyAnteCard: 'Sol Ring',
                nemesisCardIds: [],
                goldReward: 3,
                cardRewardCount: 0,
                snapshot: oldSnapshot,
              };
              await store.commitMidDuel(encounter);
              await router.mountDuelContext(encounter, arch);
            }
            window.ds = router.activeDuelScreen;
            if (!ds) throw Error('No duel ' + window.routeError);
            ds.fullControl = true;
            return state.activeDuel?.config;
          },
          {
            modules,
            scenario,
            oldSnapshot:
              scenario === 'legacy-concede'
                ? JSON.parse(
                    fs.readFileSync(process.env.LOAD_FROM + '/ante.save'),
                  ).snapshot
                : null,
          },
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
        if (scenario === 'lair')
          verify(
            'one opposing card taken out of normal deck',
            record.frames.before.view.opponent.handCount +
              record.frames.before.view.opponent.libraryCount,
            40,
          );
        let win = !['loss', 'nemesis', 'attorney-loss'].includes(scenario),
          attorney = scenario.startsWith('attorney'),
          free = scenario.endsWith('freeplay');
        const concede = scenario.includes('concede'),
          legacy = scenario === 'legacy-concede',
          empty = scenario === 'concede-empty',
          boss = scenario === 'arzakon',
          lair = scenario === 'lair',
          tablet = scenario.startsWith('tablet'),
          shatter = scenario.includes('shatter');
        win = win && !concede;
        const origins = record.frames.before.view;
        const ante = (v) =>
          [v.self, v.opponent].map(
            (side) => side.ante?.map((c) => c.cardName) || [],
          );
        verify(
          'initial ante',
          ante(origins),
          free || legacy || boss
            ? [[], []]
            : [empty ? [] : ['Grizzly Bears'], ['Sol Ring']],
        );
        if (scenario === 'pending-concede') {
          await cast('Demonic Attorney');
          await frame('pending');
          verify(
            'on stack',
            record.frames.pending.view.stack.map((x) => x.cardName),
            ['Demonic Attorney'],
          );
        } else if (scenario === 'darkpact-concede') {
          await cast('Darkpact');
          const index = await p.evaluate(() =>
            ds.decision.requirements[0].legalTargetIds.indexOf(
              ds.view.self.ante[0].objectId,
            ),
          );
          await tap('[data-pick-target]:visible >> nth=' + index);
          if ((await kind()) === 'choose_targets') await advance();
          await advance();
          await frame('replaced');
          verify('original stake replaced', ante(record.frames.replaced.view), [
            ['Mountain'],
            ['Sol Ring'],
          ]);
        } else if (attorney) {
          await cast('Demonic Attorney');
          await advance();
          if ((await kind()) === 'yes_no') await tap('[data-yesno=yes]');
          await frame('extra');
          verify('additional stakes', ante(record.frames.extra.view), [
            ['Grizzly Bears', 'Mountain'],
            ['Sol Ring', 'Forest'],
          ]);
        } else if (tablet) {
          const choose = async (n) => {
            await tap('.is-legal-target[data-card-name="' + n + '"]');
            if ((await kind()) === 'choose_targets') await advance();
          };
          await tap('.sh-tcard.is-activatable[data-card-name="Bronze Tablet"]');
          if (await p.locator('[data-ability-action]:visible').count())
            await tap('[data-ability-action]:visible');
          await choose('Serra Angel');
          if (shatter) {
            await cast('Shatter');
            await choose('Bronze Tablet');
          }
          await frame('stack');
          for (
            let i = 0;
            i < 5 && (await p.evaluate(() => ds.view.stack.length));
            i++
          )
            await advance();
          await frame('exchange');
          verify(
            'new owner',
            record.frames.exchange.view.self.exile.map((c) => [
              c.cardName,
              c.owner,
            ]),
            [['Serra Angel', 'player']],
          );
        }
        if (scenario.includes('restore')) {
          await p.evaluate(async () => {
            const active = store.getState().activeDuel;
            active.snapshot = await ds.port.serialize();
            await store.commitMidDuel(active);
            await router.mountDuelContext(active, arch);
            window.ds = router.activeDuelScreen;
            ds.fullControl = true;
          });
          await wait();
          await frame('restored');
          verify(
            'restored stakes',
            ante(record.frames.restored.view),
            ante(record.frames.extra.view),
          );
        }
        if (concede) {
          for (let action of ['toggle-menu', 'ask-concede', 'confirm-concede'])
            await tap('[data-action=' + action + ']:visible');
        } else if (boss) {
          await cast('Island');
          await cast('Ancestral Recall');
          await tap('[data-seat-target=opponent]:visible');
          if ((await kind()) === 'choose_targets') await advance();
          for (
            let i = 0;
            i < 45 && !(await p.evaluate(() => ds.view.outcome));
            i++
          ) {
            if ((await kind()) === 'choose_cards') {
              await tap('[data-pick-card]:visible');
              await tap('[data-action=confirm-cards]');
            } else await advance();
          }
        } else {
          if (!attorney) await cast('Mountain');
          await cast('Lightning Bolt');
          await tap(
            '[data-seat-target=' + (win ? 'opponent' : 'player') + ']:visible',
          );
          if ((await kind()) === 'choose_targets') await advance();
          await frame('lethal');
          await advance();
        }
        await p.waitForFunction(
          () =>
            store.getState()?.stats.duelsPlayed === 1 &&
            !store.getState().activeDuel &&
            document.querySelector('[data-action=complete-duel]:enabled'),
        );
        await p.waitForTimeout(500);
        await frame('settled');
        const result = record.frames.settled;
        const lost =
          !win && !free && !empty
            ? [
                scenario === 'darkpact-concede' ? 'Mountain' : 'Grizzly Bears',
                ...(attorney ? ['Mountain'] : []),
                ...(tablet && !shatter ? ['Bronze Tablet'] : []),
              ]
            : [];
        const won = tablet
          ? ['Serra Angel']
          : win && !free && !boss
            ? [
                'Sol Ring',
                ...(attorney ? ['Forest'] : []),
                ...(lair ? ['Sol Ring'] : []),
              ]
            : [];
        const roster = [
          'nemesis',
          'concede-nemesis',
          'attorney-restore-concede',
        ].includes(scenario)
          ? lost
          : [];
        verify(
          'winner',
          result.view.outcome?.winner,
          win ? 'player' : 'opponent',
        );
        if (concede)
          verify('cause', result.dom.includes('You conceded the duel.'), true);
        if (boss) verify('victory', result.screen, 'victory');
        if (!legacy) {
          verify(
            'engine losses',
            result.view.outcome?.cardsLost?.slice().sort(),
            lost.slice().sort(),
          );
          verify(
            'engine gains',
            result.view.outcome?.cardsGained?.slice().sort(),
            (lair ? ['Sol Ring'] : won).slice().sort(),
          );
        }
        verify(
          'loss UI',
          result.prizes
            .filter(([label]) => label === 'Ante lost')
            .map((x) => x[1])
            .sort(),
          lost.slice().sort(),
        );
        verify(
          'gain UI',
          result.prizes
            .filter(([label]) => label !== 'Ante lost')
            .map((x) => x[1])
            .sort(),
          won.slice().sort(),
        );
        const expected = { ...record.frames.before.collection };
        for (let card of lost) if (!--expected[card]) delete expected[card];
        for (let card of won) expected[card] = (expected[card] || 0) + 1;
        const deck = record.frames.before.deck
          .map((c) => ({
            ...c,
            count: Math.min(c.count, expected[c.cardName] || 0),
          }))
          .filter((c) => c.count);
        const confirm = (key, state) => {
          verify(
            key + ' collection',
            Object.entries(state.collection).sort(),
            Object.entries(expected).sort(),
          );
          verify(key + ' deck', state.deck, deck);
          verify(
            key + ' nemesis',
            state.roster.map((c) => c.cardName).sort(),
            roster.slice().sort(),
          );
          verify(
            key + ' once',
            [
              state.stats.duelsPlayed,
              state.stats.duelsWon,
              state.stats.duelsLost,
              state.stats.nemesisReclaimed,
            ],
            [1, +win, +!win, +(lair || scenario === 'reclaim')],
          );
        };
        confirm('outcome', result);
        if (lair)
          verify('two distinct prizes', result.prizes.map((x) => x[0]).sort(), [
            'Ante won',
            'Reclaimed',
          ]);
        verify(
          'Continue Campaign visible',
          result.dom.includes('Continue Campaign'),
          true,
        );
        record.actions.push('Continue Campaign');
        await p.getByRole('button', { name: 'Continue Campaign' }).tap();
        await p.waitForFunction(
          () => !document.querySelector('[data-action=complete-duel]'),
        );
        await p.waitForTimeout(700);
        await frame('continued');
        confirm('continued', record.frames.continued);
        if (boss)
          verify(
            'banishment acknowledges a deck-out win',
            record.frames.continued.dom.includes('ARZAKON VANQUISHED'),
            true,
          );
        const persisted = await p.evaluate(async () => {
          const id = store.getState().id;
          const state = await new Promise((resolve, reject) => {
            const req = indexedDB.open('new-shandalar-db');
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
              const db = req.result;
              const read = db
                .transaction('campaigns')
                .objectStore('campaigns')
                .get(id);
              read.onsuccess = () => {
                resolve(read.result);
                db.close();
              };
              read.onerror = () => reject(read.error);
            };
          });
          return {
            deck: state.decks[0].cards,
            collection: state.collection,
            roster: state.nemesisCards,
            stats: state.stats,
            active: !!state.activeDuel,
          };
        });
        record.persisted = persisted;
        confirm('persisted', persisted);
        verify('no pending duel', persisted.active, false);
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
