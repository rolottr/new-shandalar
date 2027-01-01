const fs = require('fs'),
  { chromium } = require(process.cwd() + '/node_modules/playwright'),
  D = process.cwd() + '/.validation/' + (process.env.RUN || 'initial'),
  dist = process.env.DIST || 'dist',
  assets = fs.readdirSync(dist + '/assets');
let browser, p, ctx, id, desktop;
const file = (s) =>
  '/assets/' + assets.find((x) => x.startsWith(s + '-') && x.endsWith('.js'));
const wait = (ms) => p.waitForTimeout(ms);
async function save() {
  if (!p) return;
  fs.writeFileSync(
    D + '/' + id + '.json',
    JSON.stringify(
      await p.evaluate(() => ({
        config,
        trace,
        shots,
        inputs,
        ua: navigator.userAgent,
        dpr: devicePixelRatio,
      })),
      null,
      1,
    ),
  );
}
async function start(name, a = [], b = [], hand = [], opt = {}) {
  if (ctx) {
    await save();
    await ctx.close();
    p = null;
  }
  id = name;
  desktop = !!opt.desktop;
  console.log('START', id);
  ctx = await browser.newContext(
    desktop
      ? { viewport: { width: 1440, height: 900 } }
      : {
          isMobile: true,
          hasTouch: true,
          viewport: opt.viewport || { width: 755, height: 803 },
          deviceScaleFactor: 2,
        },
  );
  p = await ctx.newPage();
  if (opt.mode) await p.addInitScript(mode => localStorage.setItem('new-shandalar:card-view:v1', mode), opt.mode);
  p.setDefaultTimeout(4500);
  p.on('pageerror', (e) => {
    console.log('PAGE ERROR', e.message);
    if (trial) trial.errors.push(e.message);
  });
  p.on('requestfailed', (r) => {
    if (!r.url().startsWith('data:'))
      console.log(
        'requestFailed',
        r.url().slice(0, 100),
        r.failure()?.errorText,
      );
  });
  await p.goto('http://127.0.0.1:' + (process.env.PORT || 42193) + '/', {
    waitUntil: 'load',
  });
  await wait(50);
  const seat = (seat, startingHand, card) => ({
    seat,
    startingLife: (seat === 'player' ? opt.life : opt.olife) ?? 20,
    startingHand,
    anteCard: seat === 'player' ? opt.stake : opt.ostake,
    stackedLibrary: Array.isArray(card) ? card : Array(25).fill(card),
    deck: Array.isArray(card)
      ? card.map((cardName) => ({ cardName, count: 1 }))
      : [{ cardName: card, count: 25 }],
  });
  const perms = (arr, controller) =>
    arr.map((cardName) => ({
      controller,
      ...(typeof cardName === 'string' ? { cardName } : cardName),
    }));
  const config = {
    seed: opt.seed ?? 1,
    startingSeat: opt.opp ? 'opponent' : 'player',
    seats: {
      player: seat('player', hand, opt.lib || 'Forest'),
      opponent: seat('opponent', opt.oh || [], opt.olib || 'Mountain'),
    },
    startingPermanents: [...perms(a, 'player'), ...perms(b, 'opponent')],
    skipMulligans: true,
    rules: {
      manaBurn: false,
      firstPlayerSkipsDraw: true,
      anteEnabled: !!opt.ante,
      maxHandSize: 7,
    },
  };
  await p.evaluate(
    async ([cfg, ui, engine, css, full, snapshot, aiPreset, speed]) => {
      const { DuelScreen } = await import(ui),
        { AsyncWorkerDuelAdapter } = await import(engine);
      for (let href of css) {
        let l = document.createElement('link');
        l.rel = 'stylesheet';
        l.href = href;
        document.head.append(l);
      }
      const root = document.createElement('div');
      root.className = 'shandalar-root';
      root.id = 'app';
      document.body.replaceChildren(root);
      window.port = await AsyncWorkerDuelAdapter.create();
      window.config = cfg;
      window.trace = [];
      window.shots = {};
      window.inputs = [];
      for (let key of ['newGame', 'act', 'restore']) {
        const fn = port[key].bind(port);
        port[key] = async (arg) => {
          let result = await fn(arg);
          trace.push({ ms: performance.now(), arg, result, v: await port.view('player') });
          return result;
        };
      }
      window.ds = new DuelScreen({
        container: root,
        port,
        config,
        initialSpeed: speed,
        initialSnapshot: snapshot,
        aiPreset,
      });
      ds.fullControl = full;
    },
    [
      config,
      file('duel-ui'),
      file('wasm-duel-adapter'),
      assets
        .filter((s) => s.endsWith('.css') && !s.startsWith('overworld'))
        .map((s) => '/assets/' + s),
      opt.full ?? true,
      opt.snapshot,
      opt.aiPreset,
      opt.speed || 'instant',
    ],
  );
  await settle();
}
async function settle() {
  await wait(25);
  await p
    .waitForFunction(
      () =>
        (window.ds?.decision?.seat === 'player' && !ds.busy) ||
        ds?.view?.outcome,
      null,
      { timeout: 2400 },
    )
    .catch(() => {});
  await wait(5);
}
async function stat() {
  return p.evaluate(() => {
    let v = ds.view,
      d = ds.decision;
    return v
      ? [
          v.turnNumber,
          v.activeSeat,
          v.step,
          d?.kind,
          v.stack.map((x) => x.cardName),
          v.battlefield.map(
            (x) =>
              x.controller[0] +
              ':' +
              x.cardName +
              (x.power != null ? ' ' + x.power + '/' + x.toughness : '') +
              (x.tapped ? ' T' : ''),
          ),
          v.self.life,
          v.opponent.life,
          v.self.hand.map((x) => x.cardName),
          trace.length,
        ]
      : document.body.innerText;
  });
}
async function info() {
  console.log(
    await stat(),
    await p.evaluate(() => [
      document.body.innerText.slice(-650),
      [...document.querySelectorAll('button:enabled')]
        .filter((x) => x.offsetWidth)
        .map((x) => [
          x.dataset.action || x.dataset.cardName || x.className,
          x.innerText.slice(0, 33),
        ]),
      [...document.images]
        .slice(0, 10)
        .map((i) => [i.currentSrc.slice(0, 70), i.naturalWidth]),
    ]),
  );
}
async function shot(key) {
  await wait(65);
  await p
    .waitForFunction(
      () =>
        [...document.images]
          .filter((x) => x.offsetWidth)
          .every(
            (x) =>
              x.complete && x.naturalWidth && x.dataset.artState !== 'loading',
          ),
      null,
      { timeout: 6500 },
    )
    .catch(() => {});
  await wait(65);
  await p.evaluate((key) => {
    shots[key] = {
      index: trace.length - 1,
      view: ds.view,
      decision: ds.decision,
      dom: document.body.innerText,
      cards: [...document.querySelectorAll('.sh-tcard')].map((e) => [
        e.dataset,
        e.className,
        e.getBoundingClientRect().toJSON(),
      ]),
      art: [...document.querySelectorAll('img.sh-cface-scan')]
        .filter((i) => i.offsetWidth)
        .map((i) => [i.alt, i.dataset.artState, i.naturalWidth]),
      images: [...document.images]
        .filter((x) => x.offsetWidth)
        .map((i) => [i.currentSrc.slice(0, 180), i.naturalWidth]),
    };
  }, key);
  await p.screenshot({
    path: D + '/' + id + '-' + key + '.jpg',
    quality: 78,
    scale: 'css',
  });
  await save();
}
async function tap(s, n = 0) {
  let l = typeof s === 'string' ? p.locator(s).nth(n) : s;
  await p.evaluate((s) => inputs.push([trace.length, s]), String(s));
  await (desktop ? l.click() : l.tap());
  await settle();
}
const pass = () =>
    tap(
      '[data-action=primary]:visible:not([inert] *), [data-action=confirm-damage]:visible:not([inert] *)',
    ),
  cast = (name) => tap('.sh-hand-card[data-card-name="' + name + '"]'),
  target = (name, n = 0) => tap('.sh-perm[data-card-name="' + name + '"]', n);
async function until(pred, max = 32) {
  for (let i = 0; i < max; i++) {
    let s = await stat();
    if (pred(s)) return;
    await pass();
  }
  throw Error('limit');
}
const run = async (f) => {
  browser = await chromium.launch({ headless: true });
  try {
    await f();
  } catch (e) {
    console.error(e);
    if (p) await info().catch(() => {});
    process.exitCode = 1;
  } finally {
    await save().catch(() => {});
    await browser.close();
  }
};
const h = ['Craw Wurm'],
  lands = (n, x = 'Island') => Array(n).fill(x),
  main = () => until((s) => s[2] === 'main'),
  state = () =>
    p.evaluate(() => [
      ds.decision,
      [...document.querySelectorAll('button:enabled')]
        .filter((x) => x.offsetWidth && x.innerText)
        .map((x) => [x.dataset, x.innerText.slice(0, 48)]),
    ]),
  show = async () => console.log(JSON.stringify(await state())),
  ability = () => tap('[data-ability-action]:visible'),
  resolve = async () => {
    await until((s) => !s[4].length);
  },
  btn = (text) => tap(p.getByRole('button', { name: text }).first());
const yes = () => tap('[data-yesno=yes]'),
  no = () => tap('[data-yesno=no]'),
  pick = async (n) => {
    await tap('[data-pick-card]:visible', n);
    await tap('[data-action=confirm-cards]');
  },
  kind = async () => (await stat())[3],
  play = async (name, t) => {
    await cast(name);
    if (t && (await kind()) === 'choose_targets') {
      await target(t);
      if ((await kind()) === 'choose_targets') await pass();
    }
  },
  copy = async (name, n) => {
    await cast(name);
    await shot('stack');
    await pass();
    if ((await kind()) === 'yes_no') await (n < 0 ? no() : yes());
    if ((await kind()) === 'choose_cards') {
      await shot('choice');
      await pick(n);
    }
    await shot('after');
  };

const clarity = process.argv[2] === 'clarity';
const catalog = clarity ? [] : require('../../.validation/catalog.json'),
  { execFileSync } = require('node:child_process'),
  crypto = require('node:crypto');
const commit = execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();
const hash = (file) =>
  crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const builtFile = (name) => {
  const paths = fs
    .readdirSync(dist, { recursive: true })
    .filter((x) => x.endsWith('/' + name));
  if (paths.length !== 1) throw Error('Missing or stale asset ' + name);
  return dist + '/' + paths[0];
};
const wasm = hash(builtFile('shandalar_engine.wasm')),
  packHash = hash(builtFile('pack0_cards.txt')),
  duelUI = hash(dist + file('duel-ui'));
fs.mkdirSync(D, { recursive: true });
const path = D + '/ledger.json',
  ledger = fs.existsSync(path)
    ? JSON.parse(fs.readFileSync(path))
    : catalog.map((card) => ({
        ...card,
        status: 'pending',
        history: [],
      }));
if (
  catalog.length !== ledger.length ||
  catalog.some((c, i) => ledger[i].oracleId !== c.oracleId)
)
  throw Error('Inventory has changed. Use a new RUN name.');
const flush = () => {
  fs.writeFileSync(path + '.tmp', JSON.stringify(ledger, null, 1));
  fs.renameSync(path + '.tmp', path);
};
const cases = new Map(),
  add = (ids, fn) => {
    for (let i of ids) {
      if (cases.has(i)) throw Error('duplicate ' + i);
      cases.set(i, fn);
    }
  };
let entry, trial, card;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  trial.checks.push({ label, expected, actual, ok });
  if (!ok) console.log(label, actual, 'expected', expected);
}
async function setup(a = [], b = [], hand = h, opt = {}) {
  if (p) await verifyVisibleState();
  const name = entry.id + '-' + entry.history.length + '-' + trial.files.length;
  trial.files.push(name);
  await start(name, a, b, hand, { oh: h, ...opt });
}
async function verifyVisibleState() {
  const idx = trial.files.length - 1;
  if (!(await p.evaluate(() => Object.keys(shots).length)))
    await shot('result');
  const observed = await p.evaluate(async () => {
    const live = await port.view('player');
    const fields = [
      'turnNumber',
      'activeSeat',
      'step',
      'battlefield',
      'self',
      'opponent',
      'stack',
      'outcome',
    ];
    const mismatches = fields.filter(
      (k) => JSON.stringify(live[k]) !== JSON.stringify(ds.view[k]),
    );
    const artwork = Object.entries(shots).flatMap(([key, s]) =>
      s.art.map(([name, state, width]) => ({ name, state, width, key })),
    );
    return {
      seed: config.seed,
      actions: inputs.length,
      frames: Object.keys(shots),
      mismatches,
      loading: artwork.filter((x) => !x.width || x.state === 'loading'),
      fallback: artwork
        .filter((x) => x.state === 'fallback')
        .map((x) => x.name),
    };
  });
  trial.scenarios.push({ file: trial.files[idx], ...observed });
  check(
    'UI view matches WASM after scenario ' + (idx + 1),
    observed.mismatches,
    [],
  );
  check('visible art ready ' + (idx + 1), observed.loading, []);
}
const view = () => p.evaluate(() => ds.view),
  decision = () => p.evaluate(() => ds.decision),
  bf = async () => (await view()).battlefield,
  perm = async (name = card.name, controller) =>
    (await bf()).find(
      (c) =>
        c.cardName === name && (!controller || c.controller === controller),
    ),
  actions = async () => (await decision()).legalActions || [],
  events = () => p.evaluate(() => trace.flatMap((t) => t.result.events)),
  mana = async () => (await view()).self.manaPool;
const activate = async (name = card.name, i = 0) => {
  await tap('.sh-tcard.is-activatable[data-card-name="' + name + '"]:visible');
  if (await p.locator('[data-ability-action]:visible').count())
    await tap('[data-ability-action]:visible', i);
};
const choose = async (t) => {
  if ((await kind()) === 'choose_targets') {
    if (t === 'opponent' || t === 'player')
      await tap('button[data-seat-target="' + t + '"]:visible');
    else await tap('.is-legal-target[data-card-name="' + t + '"]:visible');
    if ((await kind()) === 'choose_targets') await pass();
  }
};
const spell = async (name = card.name, t) => {
  await cast(name);
  if (t) await choose(t);
  await resolve();
};
const api = {
  add,
  check,
  setup,
  view,
  decision,
  bf,
  perm,
  actions,
  events,
  mana,
  activate,
  choose,
  spell,
  lands,
  main,
  play,
  pass,
  target,
  cast,
  tap,
  kind,
  pick,
  until,
  resolve,
  yes,
  no,
  shot,
  btn,
  stat,
  show,
  wait,
  h,
  ability,
  page: () => p,
};
Object.assign(api, require('./helpers.cjs')(api));
for (const f of fs
  .readdirSync(__dirname)
  .filter((s) => s.endsWith('.cases.cjs')))
  require('./' + f)(api);
require('./edges.cjs')({
  ...api,
  add(ids, extra) {
    for (const id of ids) {
      const first = cases.get(id);
      if (!first) throw Error('missing base scenario ' + id);
      cases.set(id, async (card) => {
        await first(card);
        await extra(card);
      });
    }
  },
});
run(async () => {
  if (clarity) {
    trial = { errors: [] };
    await require('./clarity.cjs')({ ...api, start, settle });
    if (trial.errors.length) throw Error(trial.errors.join(', '));
    return;
  }
  if (process.env.SAVE_MODE)
    return require('./saves.cjs')({
      ...api,
      start,
      D,
      wasm,
      duelUI,
      packHash,
      commit,
    });
  flush();
  const selected = process.argv.slice(2).length
    ? process.argv.slice(2).map(Number)
    : catalog.map((c) => c.id);
  for (let i of selected) {
    entry = ledger[i];
    card = catalog[i];
    if (!cases.has(i)) throw Error('missing scenario ' + i);
    if (
      !process.argv.slice(2).length &&
      entry.status === 'pass' &&
      entry.history.at(-1)?.wasm === wasm &&
      entry.history.at(-1)?.duelUI === duelUI &&
      entry.history.at(-1)?.packHash === packHash
    )
      continue;
    entry.status = 'running';
    trial = {
      commit,
      wasm,
      packHash,
      duelUI,
      started: new Date(),
      rules: card.rules,
      files: [],
      errors: [],
      scenarios: [],
      checks: [],
    };
    entry.history.push(trial);
    flush();
    try {
      await cases.get(i)(card);
      await verifyVisibleState();
      if (trial.errors.length)
        throw Error('Page error: ' + trial.errors.join(', '));
      if (
        !trial.checks.some(
          (c) =>
            !c.label.startsWith('UI view') &&
            !c.label.startsWith('visible art'),
        )
      )
        throw Error('no checks');
      entry.status = trial.checks.every((c) => c.ok) ? 'pass' : 'review';
    } catch (e) {
      entry.status = 'blocked';
      trial.error = String(e);
      console.log(String(e).slice(0, 200));
      await shot('interrupted').catch(() => {});
    } finally {
      await save().catch(() => {});
      if (ctx) await ctx.close();
      ctx = null;
      p = null;
      trial.status = entry.status;
      flush();
      console.log(i, entry.name, entry.status);
    }
  }
});
