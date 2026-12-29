import type { AudioManagerPort } from '../contracts/content';
import { audioManager } from './audio-manager';

export type MusicVolume = Pick<AudioManagerPort, 'getMusicVolume' | 'setMusicVolume'>;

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
    <output></output><button type="button" aria-label="Mute music">Mute</button>`;
  const input = row.querySelector('input')!;
  const output = row.querySelector('output')!;
  const toggle = row.querySelector('button')!;
  let lastAudible = unmuteVolume();
  function refresh(): void {
    const value = Math.round(audio.getMusicVolume() * 100);
    if (value) lastAudible = value;
    input.value = String(value);
    output.value = value + '%';
    toggle.textContent = value ? 'Mute' : 'Unmute';
    toggle.setAttribute('aria-label', toggle.textContent + ' music');
  }
  function setVolume(percent: number): void {
    if (!percent) {
      try {
        localStorage.setItem(unmuteKey, String(lastAudible));
      } catch {
        // The control still remembers the level until the menu closes.
      }
    }
    audio.setMusicVolume(percent / 100);
    refresh();
  }
  input.addEventListener('input', () => setVolume(input.valueAsNumber));
  toggle.addEventListener('click', () => setVolume(input.valueAsNumber ? 0 : lastAudible));
  refresh();
  return row;
}
