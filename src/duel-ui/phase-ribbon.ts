import type { ObservableDuelView, SeatId, StepId } from '../contracts/duel-port';

const palette: Record<string, string> = {
  x: '170f18', k: '3d2630', c: '975133', o: 'e58837', g: 'ffbf49', y: 'ffeb8c', w: 'fffee5',
  d: '153051', b: '3263a1', a: '64b9ea', i: 'b6f3ff', s: '7993ac', l: 'c3d5e0',
  v: '583799', p: 'a47af3', f: 'efb8ff', r: '9c203c', R: 'ef4243', h: 'ff9772',
  t: '11615a', e: '22b582', m: '78f4ab',
};

// Original sixteen-pixel tiles. Group same-colour runs so scaling never interpolates an atlas.
function tile(rows: string): string {
  const paths = new Map<string, string>();
  rows.trim().split('\n').forEach((row, y) => {
    for (const run of row.matchAll(/([^.])\1*/g)) {
      const color = palette[run[1]];
      const n = run[0].length;
      paths.set(color, (paths.get(color) ?? '') + `M${run.index} ${y}h${n}v1h-${n}z`);
    }
  });
  const art = [...paths].map(([color, d]) => `<path fill="#${color}" d="${d}"/>`).join('');
  return `<svg class="sh-phase-icon" aria-hidden="true" viewBox="0 0 16 16" shape-rendering="crispEdges">${art}</svg>`;
}

const icons = {
  UNT: tile(`
....xxxxxxxx....
..xxwwwwwwwmxx..
.xwmmmeeeeemmmx.
xwmmetxxxxxtemmx
xmmetx.....xtemx
xmmtx...y...xtex
xmetx..ywy..xtex
xmetx...y....xtx
.xmetx...wx...x.
.xwmmtxxxwmx....
..xwmmmmmwwmx...
...xwmmmemmmex..
....xtteeemmx...
.....xxxxemx....
.........mx.....
.........x......`),
  UPK: tile(`
..xxxxxxxxxxxx..
.xwyyyyyyyyyygx.
.xogggggggggocx.
..xckxxxxxxkcx..
..xgxiwwwwixgx..
..xcxbffffbxcx..
..xoxxbppbxxox..
..xgx.xvvx.xgx..
..xgx.xffx.xgx..
..xoxxdbfdxxox..
..xcxidffdixcx..
..xgxafppfaxgx..
..xkxppvvvpxkx..
.xwyyyyyyyyyygx.
.xogggggggggocx.
..xxxxxxxxxxxx..`),
  DRW: tile(`
....xxxxxxxxxx..
..xxiggggggggox.
.xwyoxxxxxxxxox.
.xgoxwiiiiiiiwx.
xwcoxibbbbbbaix.
xgcoxibddddbaix.
xgcoxibdiydbaix.
xgcoxibiywybaix.
xgcoxibywwwybix.
xgcoxibiywybaix.
xgcoxibdiydbaix.
.xcoxibbbbbbaix.
.xcoxwaaaaaaawx.
..xoxxxxxxxxxxx.
..xggggggggox...
...xxxxxxxxx....`),
  M1: tile(`
.......yy.......
...g..gyyg..g...
..oyg..gg..gyo..
...g..xxxx..g...
....xxwwyyxx....
g..xwyggggyyx..g
ygoxyggooooyxogy
...xyggoooogx...
.xxxooxxxxoooxx.
xwwyxxwiiwxxwwyx
.xwyygxwwxgyywx.
..xogoxwwxogox..
...xxoxwwxoxx...
.....xywwyx.....
....xywwwwyx....
....xxxxxxxx....`),
  BEG: tile(`
..........xx....
......g..xwgx...
.g...yg.xwyox...
..yg...xwygox...
......xwwgxgx...
.....xwwgoxygx..
....xwwggoxyox..
...xwyygooxxgx..
.xxwyggocx.xox..
.xgogocxRrx.xx..
.xyocxRRRrx.....
..xxxRhRhrx.....
....xhRyrx......
....xRRrx.......
....xrrx........
....xxx.........`),
  ATK: tile(`
............xxx.
...........xiwx.
..........xiwax.
.........xiwabx.
........xiwabx..
.......xiwabx...
..xx..xiwabx....
.xygxxiwabx.....
.xoggywabx......
..xxgogbx.xx....
...xrxogxxgx....
..xhrxxggocx....
.xhrx..xccx.....
xygx............
xogx............
.xx.............`),
  BLK: tile(`
.......xx.......
.....xxyyxx.....
..xxxygwwgyxxx..
.xwygbbwwbbbggx.
.xygbaawwabbogx.
.xygaibwwbbdogx.
.xygwwwwwwwwogx.
.xygllliilllogx.
.xygabbwwbbdogx.
..xgbbbwwbddox..
..xygbbwwbdgox..
...xygbwwdgox...
....xygllgox....
.....xyggox.....
......xgox......
.......xx.......`),
  FST: tile(`
........xxyyygx.
.......xgywwgx..
...p..xgywwgx...
..pfpxgywwgx..f.
...pxgywwgx..pfp
..vxgywwgx....p.
..xgywwwyyyggx..
.xgwwwwwwwygx...
.xgggggwwygx....
.....xgwwgx..v..
..f.xgwwgx..pfp.
.pfpxwwgx....p..
..pxwwgx........
..xyggx.........
.xyox...........
.xx.............`),
  DMG: tile(`
..h..........R..
..Rh...x....Rh..
...x..xg....x...
..xxx.xyx.xxxx..
.xwhhRxgxRhRRRx.
xwhRRRxgxhRRrrrx
xhRRRxgxRRRRrrrx
xRRRxgyggxRrrrrx
xrRRxxxgxrrrrrx.
.xrRRxgxRrrrrx..
..xrrxgxrrrrx...
...xxgxrrrrx..R.
.R..xxrrrrx.....
.....xrrrx......
......xrx.......
.......x........`),
  CE: tile(`
..xx............
.xwyx...xxxx....
.xgoxxxxwwwwxxx.
..xgxwiiwwwwllix
..xgxwwwiiwwwlx.
..xgxwwwliwwlx..
..xgxiiillwwilx.
..xgxllxxxlllsx.
..xgxxx...xxxxx.
..xgx...........
..xgx.......e...
..xgx..e...em...
..xgx..me.emt...
..xgx..tmemt....
.xogox..ttt.....
.xxxxx..........`),
  M2: tile(`
.......xxx......
.....xwiix...f..
....xwipx...pfp.
...xwipx.....p..
..xwipx..f......
..xfpvx.pfp.....
.xwfpvx..p...fx.
.xwfpvvxxxxxxpx.
..xwffppppppvx..
...xxvvppvvxx...
.....xxxxxx.....
.xwiiiwxxwiiiwx.
..xwwx....xwwx..
..xwwx....xwwx..
.xwiiiwxxwiiiwx.
.xxxxxx..xxxxxx.`),
  END: tile(`
........x.......
.......xgx......
......xgox..o...
...g..xygxx.....
.....xywyogx....
.....xgwyyox....
......xgcox.....
.....xxkkxxx....
.....xwwwwwx....
.....xywylgx....
.....xywylgx....
.....xylwwwx.xx.
...xxxylllgxxgox
..xwyyyyyyyygox.
...xoggggggocx..
....xxxxxxxx....`),
  CLN: tile(`
.............xx.
...y........xygx
..ywy......xyocx
...y......xyocx.
.........xyocx..
........xyocx...
.......xgocx..i.
.....xxrrcx..iwi
....xwgRRrx...i.
..xxwyggRrx.....
.xwyygogocx.....
.xyggogoox......
xgogoogocx......
.xogogocx.......
..xcoocx........
...xxxx.........`),
};

const track = [
  ['UNT', 'untap', 'Untap'], ['UPK', 'upkeep', 'Upkeep'], ['DRW', 'draw', 'Draw'],
  ['M1', 'main', 'Main 1'], ['BEG', 'beginning_of_combat', 'Combat', 'Begin combat'],
  ['ATK', 'declare_attackers', 'Attack', 'Declare attackers'],
  ['BLK', 'declare_blockers', 'Block', 'Declare blockers'],
  ['FST', 'first_strike_damage', '1st strike', 'First strike damage'],
  ['DMG', 'combat_damage', 'Damage', 'Combat damage'],
  ['CE', 'end_of_combat', 'End combat'],
  ['M2', 'main', 'Main 2'], ['END', 'end', 'End', 'End step'], ['CLN', 'cleanup', 'Cleanup'],
] as const satisfies readonly [keyof typeof icons, StepId, string, string?][];

type Phase = Pick<ObservableDuelView, 'phase' | 'step'>;
export function phaseId({ phase, step }: Phase): string {
  if (phase === 'postcombat_main') return 'M2';
  return track.find(([, key]) => key === step)![0];
}
export function stopKey(view: ObservableDuelView): string {
  return `${view.activeSeat}:${phaseId(view)}`;
}

// Previously these pauses were hard-coded, even for an empty hand.
// Keep the conditional pre-block pause distinct from a saved unconditional Attack stop.
const beforeBlocks = 'opponent:attacking';
const defaults = ['player:M1', beforeBlocks];
const storeKey = 'shandalar.duel.phaseStops.v2';

export function readStops(): Set<string> {
  try {
    const saved = localStorage.getItem(storeKey);
    const keys: unknown = JSON.parse(saved ?? localStorage.getItem('shandalar.duel.phaseStops.v1') ?? '[]');
    if (Array.isArray(keys)) {
      const stops = new Set<string>(keys.filter(key => key === beforeBlocks || track.some(([id]) =>
        key === 'player:' + id || key === 'opponent:' + id)));
      if (!saved) restoreDefaultStops(stops);
      return stops;
    }
  } catch { /* Storage may be disabled. */ }
  return new Set(defaults);
}

export function restoreDefaultStops(stops: Set<string>): void {
  stops.add('player:M1');
  if (!stops.has('opponent:ATK')) stops.add(beforeBlocks);
}

export function saveStops(stops: Set<string>): void {
  try { localStorage.setItem(storeKey, JSON.stringify([...stops])); } catch { /* Session only. */ }
}

export function hasPriorityStop(view: ObservableDuelView, stops: Set<string>): boolean {
  const key = stopKey(view);
  if (stops.has(key)) return true;
  return key === 'opponent:ATK' && stops.has(beforeBlocks) && view.battlefield.some(p => p.attackingSeat);
}

function settingFor(key: string, stops: Set<string>): string {
  return key === 'opponent:ATK' && stops.has(beforeBlocks) ? beforeBlocks : key;
}

export function toggleStop(key: string, stops: Set<string>): void {
  if (!stops.delete(settingFor(key, stops))) stops.add(key);
  saveStops(stops);
}

export function phaseRibbon(view: ObservableDuelView, seat: SeatId, stops: Set<string>): string {
  const active = phaseId(view);
  const own = seat === 'player';
  const whose = own ? 'your turn' : 'opponent’s turn';
  const editing = seat !== view.activeSeat;
  return `<nav class="sh-phase-ribbon${editing ? ' is-editing' : ''}" aria-label="Phase stops">
    <button class="sh-stop-seat" type="button" data-stop-seat="${seat}" aria-label="Editing stops on ${whose}. Switch to ${own ? 'opponent' : 'your'} turn" title="Switch turns to edit stops">
      <span class="sh-touch-tip">Tap phase</span><strong>${own ? 'Your' : 'Foe'} stops ⇄</strong>
    </button>
    <button class="sh-phase-scroll" type="button" aria-label="Earlier steps" data-phase-scroll="-1" tabindex="-1" hidden>‹</button>
    <div class="sh-phase-track" role="toolbar" aria-label="Toggle stops on ${whose}" data-live-phase="${active}">
      ${track.map(([id,, label, name = label]) => {
        const key = `${seat}:${id}`;
        const current = !editing && id === active;
        const setting = settingFor(key, stops);
        const stopped = stops.has(setting);
        const qualifier = setting === beforeBlocks ? ' if attacking' : '';
        const title = `${name} · ${whose} · ${stopped ? 'Remove stop' : 'Set stop'}${qualifier}`;
        return `<button type="button" class="sh-phase-step${current ? ' is-current' : ''}${stopped ? ' has-stop' : ''}"
          data-phase-stop="${key}" aria-label="${name} stop on ${whose}${qualifier}" aria-pressed="${stopped}" title="${title}"
          tabindex="${id === active ? 0 : -1}" ${current ? 'aria-current="step"' : ''}>${icons[id]}<span>${label}</span>
          ${stopped ? '<i class="sh-stop-mark" aria-hidden="true"></i>' : ''}</button>`;
      }).join('')}
    </div>
    <button class="sh-phase-scroll" type="button" aria-label="Later steps" data-phase-scroll="1" tabindex="-1" hidden>›</button>
  </nav>`;
}
