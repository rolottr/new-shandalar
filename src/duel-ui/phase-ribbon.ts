import type { ObservableDuelView, StepId } from '../contracts/duel-port';
import { playWindow } from '../engine/smart-priority';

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
.xx..........xx.
xwwx........xwwx
.xiwx......xwix.
..xiwx....xwix..
...xiwx..xwix...
....xiwxxwix....
.....xiwwix.....
......xwwx......
..x..xwiiwx..x..
.xygxwixxiwxgyx.
..xgygx..xgygx..
...xgyx..xygx...
..xoxxgxxgxxox..
.xox..x..x..xox.
xyx..........xyx
.x............x.`),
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
  ['BLK', 'declare_blockers', 'Blocks', 'Declare blockers'],
  ['FST', 'first_strike_damage', '1st strike', 'First strike damage'],
  ['DMG', 'combat_damage', 'Damage', 'Combat damage'],
  ['CE', 'end_of_combat', 'End combat'],
  ['M2', 'main', 'Main 2'], ['END', 'end', 'End', 'End step'], ['CLN', 'cleanup', 'Cleanup'],
] as const satisfies readonly [keyof typeof icons, StepId, string, string?][];

type Phase = Pick<ObservableDuelView, 'phase' | 'step'>;
function currentStep({ phase, step }: Phase) {
  return track.find(([id, key]) => phase === 'postcombat_main' ? id === 'M2' : key === step)!;
}

export function stopKey(view: ObservableDuelView): string {
  return `${view.activeSeat}:${currentStep(view)[0]}`;
}

export function phaseBadge(view: ObservableDuelView): string {
  const phase = currentStep(view);
  const title = `${view.activeSeat === 'player' ? 'Your turn' : 'Foe’s turn'} · ${phase[3] ?? phase[2]}`;
  return `<span class="sh-phase-badge" role="img" aria-label="${title}" title="${title}"
    data-current-phase="${stopKey(view)}" style="--step:${track.indexOf(phase)}">${icons[phase[0]]}</span>`;
}

// Previously these pauses were hard-coded, even for an empty hand.
// Keep the conditional pre-block pause distinct from a saved unconditional Attack stop.
const beforeBlocks = 'opponent:attacking';
const defaults = ['player:M1', beforeBlocks];
const validKeys = new Set(track.flatMap(([id]) => ['player:' + id, 'opponent:' + id]));
const storeKey = 'shandalar.duel.phaseStops.v2';

export function readStops(): Set<string> {
  try {
    const saved = localStorage.getItem(storeKey);
    const keys: unknown = JSON.parse(saved ?? localStorage.getItem('shandalar.duel.phaseStops.v1') ?? '[]');
    if (Array.isArray(keys)) {
      const stops = new Set<string>(keys.filter(key => typeof key === 'string' &&
        (key === beforeBlocks || validKeys.has(key.replace(/^(auto|play):/, '')))));
      if (stops.has('opponent:ATK')) stops.delete(beforeBlocks);
      if (!saved) restoreDefaultStops(stops);
      return stops;
    }
  } catch { /* Storage may be disabled. */ }
  return new Set(defaults);
}

export function restoreDefaultStops(stops: Set<string>): void {
  for (const key of stops) {
    if (key.startsWith('auto:') || key.startsWith('play:')) stops.delete(key);
  }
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

export function playOverride(key: string, stops: Set<string>): 'auto' | 'play' | null {
  if (stops.has('play:' + key)) return 'play';
  if (stops.has('auto:' + key)) return 'auto';
  return null;
}

function stopMode(key: string, step: StepId, stops: Set<string>): keyof typeof labels {
  if (stops.has(key)) return 'always';
  if (settingFor(key, stops) === beforeBlocks) return 'attacks';
  return playOverride(key, stops) ?? (playWindow(step, key.startsWith('player:')) ? 'play' : 'auto');
}

const labels = { always: 'Always', play: 'If playable', attacks: 'If attacked', auto: 'Auto-pass' };

export function changeStopMode(key: string, mode: string, stops: Set<string>): void {
  if (!validKeys.has(key) || !Object.hasOwn(labels, mode)) return;
  stops.delete(settingFor(key, stops));
  stops.delete('auto:' + key);
  stops.delete('play:' + key);
  if (mode === 'always') stops.add(key);
  else if (mode === 'attacks' && key === 'opponent:ATK') stops.add(beforeBlocks);
  else if (mode === 'auto' || mode === 'play') stops.add(mode + ':' + key);
  saveStops(stops);
}

const combatSteps = track.filter(([, step]) => step.endsWith('combat') || step.endsWith('damage') ||
  step === 'declare_attackers' || step === 'declare_blockers');

export function phaseControl(view: ObservableDuelView, stops: Set<string>, hold: boolean, stopped: boolean): string {
  const seat = view.activeSeat;
  const combat = stopped && view.phase === 'combat';
  const current = stopped ? currentStep(view) : null;
  const who = seat === 'player' ? 'You' : 'Foe';
  const owner = seat === 'player' ? 'Your turn' : 'Foe’s turn';
  const context = combat ? `<span class="sh-phase-owner">${owner}</span><span class="sh-phase-seat">${who}</span>` : who;
  const title = [`T${view.turnNumber} · ${owner}`, current?.[3] ?? current?.[2],
    hold && 'Holding priority', 'Edit phase stops'].filter(Boolean).join(' · ');
  const cells = track.map(phase => {
    const [id, step, label, name = label] = phase;
    const battle = combatSteps.includes(phase);
    if (!combat && battle && id !== 'BEG') return '';
    const active = phase === current;
    const key = seat + ':' + id;
    const modes = !combat && battle
      ? new Set(combatSteps.map(([code, step]) => stopMode(seat + ':' + code, step, stops)))
      : new Set([stopMode(key, step, stops)]);
    const marks = [...modes].filter(mode => mode !== 'auto').map(mode =>
      `<i class="sh-stop-mark" data-mode="${mode}">${mode === 'attacks' ? '?' : mode === 'play' ? '◆' : 'Ⅱ'}</i>`).join('');
    return `<span class="sh-phase-step${battle ? ' is-battle' : ''}${active ? ' is-current' : ''}"
      data-phase-stop="${key}" title="${name} · ${[...modes].map(mode => labels[mode]).join(' / ')}"
      ${active ? 'aria-current="step"' : ''}>
      ${icons[id]}${active ? `<span class="sh-phase-label"><span class="sh-phase-turn">T${view.turnNumber} · ${context}${hold ? ' ✋' : ''}</span>${label}</span>` : ''}
      <span class="sh-stop-marks">${marks}</span>
    </span>`;
  }).join('');
  return `<button type="button" class="sh-turn-step sh-phase-ribbon${combat ? ' is-combat' : ''}"
    data-action="phase-stops" aria-haspopup="dialog" aria-label="${title}" title="${title}">${cells}</button>`;
}

export function phaseSettings(view: ObservableDuelView, stops: Set<string>, hold: boolean): string {
  const current = stopKey(view);
  return `<div class="sh-stop-settings">
    <button type="button" class="sh-bevel-btn" data-action="toggle-fc" aria-pressed="${hold}">Hold Priority · ${hold ? 'On' : 'Off'}</button>
    <p>Ⅱ Always pauses at the step. ◆ If playable waits for a play. ? If attacked pauses before you block.
      Auto-pass skips plays, including lands. Responses and required choices still wait. Hold Priority overrides auto-pass.</p>
    <div class="sh-stop-grid"><span>Step</span><strong>Yours</strong><strong>Foe</strong>
    ${track.map(([id, step, label]) => `<span class="sh-phase-step" data-phase-stop="player:${id}">${icons[id]}${label}</span>${['player', 'opponent'].map(seat => {
      const key = seat + ':' + id;
      const selected = stopMode(key, step, stops);
      const modes = Object.entries(labels).filter(([mode]) =>
        (mode !== 'attacks' || key === 'opponent:ATK') &&
        (mode !== 'play' || (step !== 'untap' && step !== 'cleanup')));
      return `<select data-stop-mode="${key}" ${key === current ? 'aria-current="step"' : ''} aria-label="${label} on ${seat === 'player' ? 'your' : 'opponent’s'} turn">
        ${modes.map(([mode, name]) => `<option value="${mode}" ${mode === selected ? 'selected' : ''}>${name}</option>`).join('')}
      </select>`;
    }).join('')}`).join('')}
    </div>
    <button type="button" class="sh-bevel-btn" data-action="restore-stops">Restore default pauses · Keep extra stops</button>
  </div>`;
}
