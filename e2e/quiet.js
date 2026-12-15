// Runs in the page before its own scripts in every automated check outside Chromium (which is muted by its own
// switch): the page plays for real, through a gain of 0 in front of the speakers, so nothing is heard. An offline
// render's destination is left alone: it never reaches the speakers.
(() => {
  const speakers = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'destination').get;
  const silent = new WeakMap();
  Object.defineProperty(AudioContext.prototype, 'destination', {
    configurable: true,
    get() {
      let gain = silent.get(this);
      if (!gain) {
        gain = this.createGain();
        gain.gain.value = 0;
        gain.connect(speakers.call(this));
        silent.set(this, gain);
      }
      return gain;
    },
  });
})();
