// Runs beside the page, where nothing can make the sound wait. Takes what the microphone gives,
// converts it to 24,000 samples per second and sends a piece of 16-bit sound every 50 ms.
const RATE = 24_000;
const PIECE = RATE / 20;

class Recorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / RATE;
    this.position = 0;
    this.previous = 0;
    this.piece = new Int16Array(PIECE);
    this.filled = 0;
  }

  process([input]) {
    const samples = input?.[0];
    if (!samples) return true;
    const at = (index) => (index < 0 ? this.previous : samples[index]);
    for (; Math.floor(this.position) + 1 < samples.length; this.position += this.step) {
      const left = Math.floor(this.position);
      const part = this.position - left;
      const value = at(left) * (1 - part) + at(left + 1) * part;
      this.piece[this.filled] = Math.max(-1, Math.min(1, value)) * 32_767;
      this.filled += 1;
      if (this.filled === PIECE) {
        this.port.postMessage(this.piece.buffer, [this.piece.buffer]);
        this.piece = new Int16Array(PIECE);
        this.filled = 0;
      }
    }
    this.previous = samples[samples.length - 1];
    this.position -= samples.length;
    return true;
  }
}
registerProcessor('recorder', Recorder);
