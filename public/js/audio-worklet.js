// Roda na thread de áudio: mede volume e tom a cada ~43 ms sem depender da tela.
// Só números saem daqui; as amostras são descartadas.
class Medidor extends AudioWorkletProcessor {
  constructor() { super(); this.n = 2048; this.b = new Float32Array(this.n); this.i = 0; }
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    for (let k = 0; k < ch.length; k++) {
      this.b[this.i++] = ch[k];
      if (this.i === this.n) { this.medir(); this.i = 0; }
    }
    return true;
  }
  medir() {
    const b = this.b, n = this.n, sr = sampleRate;
    let e0 = 0, zc = 0;
    for (let i = 0; i < n; i++) { e0 += b[i] * b[i]; if (i && (b[i] >= 0) !== (b[i - 1] >= 0)) zc++; }
    const rms = Math.sqrt(e0 / n);
    let f0 = 0, clareza = 0;
    if (e0 > 1e-6) {
      const minL = Math.floor(sr / 1100), maxL = Math.floor(sr / 70);
      for (let l = minL; l <= maxL; l++) {
        let c = 0; for (let i = 0; i < n - l; i++) c += b[i] * b[i + l];
        c /= e0;
        if (c > clareza) { clareza = c; f0 = sr / l; }
      }
    }
    this.port.postMessage({ dbfs: 20 * Math.log10(rms + 1e-9), f0, clareza, zcr: zc * sr / n / 2 });
  }
}
registerProcessor('medidor', Medidor);
