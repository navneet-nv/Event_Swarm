/** A sound and a shake, because people at a door look at faces and not at the screen. */
export function createSignal() {
  const context = new AudioContext();
  const beep = (hertz: number, from: number, seconds: number) => {
    const tone = context.createOscillator();
    const volume = context.createGain();
    tone.frequency.value = hertz;
    volume.gain.value = 0.2;
    tone.connect(volume).connect(context.destination);
    tone.start(context.currentTime + from);
    tone.stop(context.currentTime + from + seconds);
  };
  return (isGood: boolean) => {
    if (isGood) beep(880, 0, 0.12);
    else {
      beep(220, 0, 0.18);
      beep(220, 0.25, 0.18);
    }
    navigator.vibrate?.(isGood ? 80 : [200, 80, 200]);
  };
}
