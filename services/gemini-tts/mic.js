// A 48 kHz context supplies three samples per 16 kHz output sample.
class Mic extends AudioWorkletProcessor {
  frame = new Int16Array(640);
  index = 0;
  sum = 0;
  count = 0;
  process(inputs) {
    for (const sample of inputs[0][0] || []) {
      this.sum += sample;
      if (++this.count < 3) continue;
      this.frame[this.index++] = Math.max(
        -32768,
        Math.min(32767, Math.round((this.sum * 32767) / 3)),
      );
      this.count = this.sum = 0;
      if (this.index === this.frame.length) {
        this.port.postMessage(this.frame.buffer);
        this.index = 0;
      }
    }
    return true;
  }
}
registerProcessor('mic', Mic);
