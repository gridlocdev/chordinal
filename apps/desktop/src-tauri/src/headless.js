// Runs in the page of a headless run, after e2e/quiet.js. A window that is never shown draws no frames, so the page gets
// them from a timer. It can't open the system's file picker, which would show on the screen. What goes wrong on the
// page is kept for the check to read.
//
// It never asks WebKit for a microphone: even the one WebKit makes up for tests opens the real one's audio unit, asks
// macOS for permission and turns other programs down. A check that records gets a beep made here, four times a second.
(() => {
  const beeps = __BEEPS__;
  const microphone = async () => {
    const context = new AudioContext();
    await context.resume();
    const tone = new OscillatorNode(context, { frequency: 440 });
    const pulse = new OscillatorNode(context, { type: 'square', frequency: 4 });
    const level = new GainNode(context, { gain: 0.25 });
    const out = context.createMediaStreamDestination();
    out.channelCount = 1;
    pulse.connect(new GainNode(context, { gain: 0.25 })).connect(level.gain);
    tone.connect(level).connect(out);
    tone.start();
    pulse.start();
    return out.stream;
  };
  const refuse = () => Promise.reject(new DOMException('A headless run has no camera or screen.', 'NotAllowedError'));
  Object.defineProperty(Navigator.prototype, 'mediaDevices', {
    configurable: true,
    value: Object.assign(new EventTarget(), {
      getUserMedia: ({ audio, video } = {}) => (beeps && audio && !video ? microphone() : refuse()),
      getDisplayMedia: refuse,
      enumerateDevices: async () => [],
    }),
  });

  globalThis.requestAnimationFrame = (fn) => setTimeout(() => fn(performance.now()), 16);
  globalThis.cancelAnimationFrame = clearTimeout;

  globalThis.filePickers = 0;
  for (const name of ['click', 'showPicker']) {
    const open = HTMLInputElement.prototype[name];
    HTMLInputElement.prototype[name] = function () {
      if (this.type !== 'file') return open.call(this);
      globalThis.filePickers += 1;
    };
  }

  const errors = (globalThis.pageErrors = []);
  const { error } = console;
  console.error = (...all) => {
    errors.push(all.map(String).join(' '));
    error(...all);
  };
  addEventListener('error', (e) => errors.push(String(e.message)));
  addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
  addEventListener('securitypolicyviolation', (e) => errors.push(`${e.violatedDirective}: ${e.blockedURI}`));
})();
