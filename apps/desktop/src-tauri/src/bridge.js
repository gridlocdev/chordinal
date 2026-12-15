// Runs in the page before its own scripts: gives it `chordinalNative` (packages/ui/src/platform/native-bridge.ts), the
// only way it reaches the desktop app. `__HOST__` is replaced by how the window is framed.
(() => {
  const host = __HOST__;
  // A command that fails answers with a string; the page expects an `Error`.
  const call = (name, args) =>
    globalThis.__TAURI_INTERNALS__.invoke(name, args).catch((e) => {
      throw new Error(String(e));
    });
  const tell = (name, args) => void call(name, args).catch((e) => console.error(`${name} failed:`, e));

  // Bytes cross as they are, after a line of JSON with the rest of the call.
  const withBytes = (args, bytes) => {
    const head = new TextEncoder().encode(`${JSON.stringify(args)}\n`);
    const body = new Uint8Array(head.length + bytes.length);
    body.set(head);
    body.set(bytes, head.length);
    return body;
  };
  const bytesOf = (name, args) => call(name, args).then((bytes) => new Uint8Array(bytes));
  /** a file's name and bytes, or null */
  const namedBytes = async (name, args) => {
    const all = await bytesOf(name, args);
    const end = all.indexOf(10);
    if (end < 0) return null;
    return { name: JSON.parse(new TextDecoder().decode(all.subarray(0, end))), bytes: all.slice(end + 1) };
  };
  const byName = (list) => list.sort((a, b) => a.name.localeCompare(b.name));

  const folders = {
    handed: () => call('handed_project'),
    handedMidi: () => namedBytes('handed_midi'),
  };

  // Called by the Rust side as `__chordinalHost.pick(id)`; the page listens with `onPick(fn)`.
  const listeners = {};
  const on = (event) => (fn) => void (listeners[event] ??= []).push(fn);
  const send =
    (event) =>
    (...args) =>
      listeners[event]?.forEach((fn) => fn(...args));
  Object.defineProperty(globalThis, '__chordinalHost', {
    value: Object.freeze({
      pick: send('pick'),
      soundfontProgress: send('soundfontProgress'),
      pluginNotice: (id, type, body) => send('pluginNotice')(id, type, Uint8Array.from(body)),
      midi: (...message) => send('midi')(message),
      midiInputs: send('midiInputs'),
      fullScreen: send('fullScreen'),
      handedOver: async () => {
        const midi = await folders.handedMidi();
        if (midi) send('midiHandedOver')(midi);
        const dir = await folders.handed();
        if (dir) send('handedOver')(dir);
      },
      // The window is closing. The page asks about what isn't saved, then says so; one that never got as far as
      // listening has nothing to ask about.
      closing: (ask) => {
        tell('close_heard', { ask });
        if (listeners.closing) send('closing')();
        else tell('close_window');
      },
    }),
  });

  const frozen = (parts) =>
    Object.freeze(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Object.freeze(v)])));
  const audioIn = (folder) => ({
    list: (dir) => call('project_audio', { dir, folder }),
    read: (dir, file) => bytesOf('read_project_audio', { dir, folder, file }),
    write: (dir, file, bytes) => call('write_project_audio', withBytes([dir, folder, file], bytes)),
  });
  const [takes, samples, audio] = ['takes', 'samples', 'audio'].map(audioIn);

  Object.defineProperty(globalThis, 'chordinalNative', {
    value: frozen({
      storage: {
        load: () => call('load_settings'),
        write: (all) => call('save_settings', { all: JSON.stringify(all) }),
      },
      soundfonts: {
        installed: () => call('installed_soundfonts'),
        download: (id) => call('download_soundfont', { id }),
        onProgress: on('soundfontProgress'),
      },
      menu: {
        setBar: (menus) => tell('set_menu_bar', { menus }),
        popup: (items) => tell('open_menu', { items }),
        typing: (typing) => tell('set_typing', { on: typing }),
        onPick: on('pick'),
        open: (rel) => call('open_doc', { rel }),
        openFile: (title, extensions) => namedBytes('open_file', { title, extensions }),
        saveFile: (name, bytes) => call('save_file', withBytes(name, bytes)),
        chooseFolder: (name) => call('choose_folder', { name }),
        writeInFolder: (name, bytes) => call('write_in_folder', withBytes(name, bytes)),
      },
      projects: {
        recent: () => call('recent_projects'),
        forget: (dir) => call('forget_project', { dir }),
        clear: () => call('clear_recent_projects'),
        exists: (dir) => call('project_exists', { dir }),
        read: (dir) => call('read_project', { dir }),
        write: (dir, text, expected) => call('write_project', { dir, text, expected }),
        used: (dir) => call('project_used', { dir }),
        takes: takes.list,
        readTake: takes.read,
        writeTake: takes.write,
        samples: samples.list,
        readSample: samples.read,
        writeSample: samples.write,
        audio: audio.list,
        readAudio: audio.read,
        writeAudio: audio.write,
        library: () => call('library').then(byName),
        libraryName: () => call('library_name'),
        ...folders,
        onHandedOver: on('handedOver'),
        onMidiHandedOver: on('midiHandedOver'),
        reveal: (dir) => call('reveal_project', { dir }),
        pickOpen: () => call('pick_project'),
        pickSave: (name) => call('pick_new_project', { name }),
      },
      plugins: {
        scan: () => call('scan_plugins').then(byName),
        open: (id, bundle, classId, rate, block) => call('open_plugin', { id, bundle, classId, rate, block }),
        // The reply's type, then its body, which is moved to the front: the page reads numbers off it in place.
        call: async (id, type, body) => {
          const reply = await call('call_plugin', withBytes([id, type], body));
          return { type: new DataView(reply).getUint32(0, true), body: new Uint8Array(reply.slice(4)) };
        },
        close: (id) => call('close_plugin', { id }),
        onNotice: on('pluginNotice'),
      },
      midi: {
        inputs: () => call('midi_inputs'),
        onInputs: on('midiInputs'),
        onMessage: on('midi'),
      },
      unsaved: {
        left: async () => {
          const found = await call('unsaved_work');
          return found && { ...found[0], folder: found[1] ?? '' };
        },
        keep: (project) =>
          call('keep_unsaved', withBytes(null, new TextEncoder().encode(JSON.stringify(project)))),
        drop: () => call('drop_unsaved'),
        keepFile: (folder, name, bytes) => call('keep_unsaved_file', withBytes([folder, name], bytes)),
        readFile: (folder, name) => bytesOf('read_unsaved_file', { folder, name }),
        forgetFiles: (folder) => call('forget_unsaved_files', { folder }),
        startTake: (about) => call('start_take', { about: JSON.stringify(about) }),
        addToTake: (bytes) => call('add_to_take', withBytes(null, bytes)),
        endTake: () => call('end_take'),
        readTake: () => bytesOf('read_unsaved_take'),
      },
      window: {
        dirty: (dirty) => tell('set_dirty', { on: dirty }),
        onClosing: on('closing'),
        close: () => tell('close_window'),
        chrome: host.chrome,
        onFullScreen: on('fullScreen'),
      },
    }),
  });

  // The web view's own right-click menu offers to reload the page. The page opens its menus itself, on the events no one
  // has answered yet, so this is the last to answer: it is added as the event comes.
  const noMenu = (e) => e.preventDefault();
  addEventListener('contextmenu', () => addEventListener('contextmenu', noMenu, { once: true }), {
    capture: true,
  });

  // WebKit checks a link to a new window against the rule that the page never leaves the app, and drops it.
  // `window.open` skips that check and reaches the app, which opens the link in the browser.
  addEventListener('click', (e) => {
    const link = e.target instanceof Element && e.target.closest('a[target="_blank"]');
    if (!link || e.defaultPrevented) return;
    e.preventDefault();
    open(link.href);
  });

  addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'F11') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) tell('toggle_full_screen_key');
    },
    { capture: true },
  );

  // With no title bar, the page's top row drags the window and a double-click on it does what the title bar's does.
  // Styles mark the places that drag (`--app-region: drag`) and the controls in them that don't (`no-drag`).
  if (host.chrome === 'unified')
    addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.defaultPrevented || !(e.target instanceof Element)) return;
      if (getComputedStyle(e.target).getPropertyValue('--app-region').trim() !== 'drag') return;
      e.preventDefault();
      tell(e.detail === 2 ? 'title_bar_double_click' : 'drag_window');
    });
})();
