import type { AudioManagerPort } from '../contracts/content';
import { audioManager } from './audio-manager';

export type MusicVolume = Pick<AudioManagerPort, 'getMusicVolume' | 'setMusicVolume' | 'isMuted'>;

const unmuteKey = 'new-shandalar:unmute-volume';

function unmuteVolume(): number {
  try {
    const saved = Number(localStorage.getItem(unmuteKey));
    if (saved > 0 && saved <= 100) return saved;
  } catch {
    // Use the default when preferences are unavailable.
  }
  return 55;
}

export function createMusicControl(audio: MusicVolume = audioManager): HTMLElement {
  const row = document.createElement('div');
  row.className = 'sh-music-volume';
  row.innerHTML = `<label>Music <input type="range" min="0" max="100" step="1"></label>
    <output></output><button type="button"></button>
    ${audio.isMuted() ? '<small>All audio is muted. Music level saved.</small>' : ''}`;
  const input = row.querySelector('input')!;
  const output = row.querySelector('output')!;
  const toggle = row.querySelector('button')!;
  let lastAudible = unmuteVolume();
  let gestureStart = 0;
  let lastDecrease = -Infinity;
  function refresh(): void {
    const value = Math.round(audio.getMusicVolume() * 100);
    if (value) lastAudible = value;
    input.value = String(value);
    output.value = value + '%';
    toggle.textContent = value ? 'Mute music' : 'Unmute music';
  }
  function setVolume(percent: number, restore = lastAudible): void {
    if (!percent) {
      lastAudible = restore || lastAudible;
      try {
        localStorage.setItem(unmuteKey, String(lastAudible));
      } catch {
        // The control still remembers the level until the menu closes.
      }
    }
    audio.setMusicVolume(percent / 100);
    refresh();
  }
  input.addEventListener('pointerdown', () => {
    gestureStart = input.valueAsNumber || lastAudible;
    lastDecrease = -Infinity;
  });
  input.addEventListener('keydown', ev => {
    const decreasing = ['ArrowLeft', 'ArrowDown', 'PageDown'].includes(ev.key);
    if (!decreasing || ev.timeStamp - lastDecrease > 500) gestureStart = input.valueAsNumber || lastAudible;
    lastDecrease = decreasing ? ev.timeStamp : -Infinity;
  });
  input.addEventListener('input', () => setVolume(input.valueAsNumber, gestureStart));
  toggle.addEventListener('click', () => setVolume(input.valueAsNumber ? 0 : lastAudible));
  refresh();
  return row;
}
