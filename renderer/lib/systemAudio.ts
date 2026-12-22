// How system audio is asked for, by the capture window and by Settings' "Test system audio".

/**
 * getDisplayMedia's options for system audio. It must ask for video too; callers stop that track.
 *
 * On Linux the loopback is a PulseAudio monitor, and Chromium's automatic gain control treats it
 * like a microphone: loud audio made it turn the monitor's volume down (to 8% in tests), so the
 * recording was near silent, and the volume stayed down afterwards.
 */
export function systemAudioOptions(platform: string): DisplayMediaStreamOptions {
  return { audio: platform === 'linux' ? { autoGainControl: false } : true, video: true };
}
