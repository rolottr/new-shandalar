export {
  AudioManager,
  audioManager,
  MUSIC_INTENDED_DURATION_SEC,
  MUSIC_URLS,
  setAudioUrlResolver,
  VOICE_URLS,
  type AudioCodec,
  type AudioCodecUrls,
  type AudioCueId,
  type AudioManagerOptions,
  type AudioManagerPort,
  type AudioSettings,
  type AudioState,
  type AudioUrlResolver,
  type MusicTrackId,
  type PlayMusicOptions,
  type PlaySfxOptions,
  type PlayVoiceOptions,
  type SfxId,
  type VoiceId,
  type VoiceStingerId,
} from './audio-manager.ts';

import {
  audioManager,
  type MusicTrackId,
  type PlayMusicOptions,
  type PlaySfxOptions,
  type PlayVoiceOptions,
  type SfxId,
  type VoiceId,
} from './audio-manager.ts';

export function unlockAudio(): Promise<void> {
  return audioManager.unlock();
}

export function playMusic(track: MusicTrackId | null, options?: PlayMusicOptions): void {
  audioManager.playMusic(track, options);
}

export function stopMusic(fadeMs?: number): void {
  audioManager.stopMusic(fadeMs);
}

export function playVoice(
  id: VoiceId | `vo-${VoiceId}`,
  options?: PlayVoiceOptions
): Promise<void> {
  return audioManager.playVoice(id, options);
}

export function stopVoice(): void {
  audioManager.stopVoice();
}

export function playSfx(id: SfxId, options?: PlaySfxOptions): void {
  audioManager.playSfx(id, options);
}
