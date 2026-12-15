// Runs in the page before its own scripts in every automated check outside Chromium (which is muted by its own
// switch): the page plays for real, through a gain of 0 in front of the speakers, so nothing is heard. An offline
// render's destination is left alone: it never reaches the speakers. `quietSpeakers` holds what each context plays into,
// for a check to listen to.
(() => {
  const all = (globalThis.quietSpeakers = []);
  const speakers = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'destination').get;
  const silent = new WeakMap();
  Object.defineProperty(AudioContext.prototype, 'destination', {
    configurable: true,
    get() {
      let input = silent.get(this);
      if (!input) {
        input = this.createGain();
        const off = new GainNode(this, { gain: 0 });
        input.connect(off).connect(speakers.call(this));
        silent.set(this, input);
        all.push(input);
      }
      return input;
    },
  });
})();
