// core/input.js — action-mapped keyboard/mouse with pointer lock (spine)
// Register as the FIRST engine system (alwaysTick) so edge flags are fresh each frame.

const DEFAULT_BINDS = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  dodge: ['Space'],
  attack: ['Mouse0'],
  block: ['Mouse2'],
  ability1: ['Digit1'],
  ability2: ['Digit2'],
  ability3: ['Digit3'],
  ability4: ['Digit4'],
  interact: ['KeyE'],
  lockon: ['KeyQ'],
  inventory: ['KeyI'],
  map: ['KeyM'],
  journal: ['KeyJ'],
  skills: ['KeyK'],
  pause: ['Escape'],
  quickheal: ['KeyR'],
};

const LABELS = {
  Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB',
  ShiftLeft: 'Shift', ShiftRight: 'Shift', Space: 'Space', Escape: 'Esc',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
};

export function createInput(Game) {
  const canvas = Game.canvas;
  const codeToActions = new Map();
  for (const [action, codes] of Object.entries(DEFAULT_BINDS))
    for (const code of codes) {
      if (!codeToActions.has(code)) codeToActions.set(code, []);
      codeToActions.get(code).push(action);
    }

  const down = new Set();          // actions currently held
  const pendPressed = new Set();   // edges since last frame
  const pendReleased = new Set();
  let curPressed = new Set();
  let curReleased = new Set();
  let accDX = 0, accDY = 0, accWheel = 0;
  let lockDesired = false;

  const input = {
    name: 'input',
    alwaysTick: true,
    mouse: { dx: 0, dy: 0, wheel: 0 },
    pointerLocked: false,
    bindings: DEFAULT_BINDS,

    isDown: (a) => down.has(a),
    pressed: (a) => curPressed.has(a),
    released: (a) => curReleased.has(a),

    actionLabel(action) {
      const code = DEFAULT_BINDS[action]?.[0] ?? '?';
      if (LABELS[code]) return LABELS[code];
      return code.replace(/^(Key|Digit)/, '');
    },

    setPointerLockDesired(want) {
      lockDesired = want;
      if (want && !input.pointerLocked) {
        requestLock();
      } else if (!want && input.pointerLocked) {
        document.exitPointerLock?.();
      }
    },

    update() {
      // swap edge buffers so this frame's systems all see consistent edges
      curPressed = new Set(pendPressed); pendPressed.clear();
      curReleased = new Set(pendReleased); pendReleased.clear();
      input.mouse.dx = accDX; input.mouse.dy = accDY; input.mouse.wheel = accWheel;
      accDX = 0; accDY = 0; accWheel = 0;
    },
  };

  const typingTarget = () => {
    const el = document.activeElement;
    return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
  };

  const press = (code) => {
    const actions = codeToActions.get(code);
    if (!actions) return;
    for (const a of actions) {
      if (!down.has(a)) pendPressed.add(a);
      down.add(a);
    }
  };
  const release = (code) => {
    const actions = codeToActions.get(code);
    if (!actions) return;
    for (const a of actions) {
      if (down.has(a)) pendReleased.add(a);
      down.delete(a);
    }
  };

  // requestPointerLock returns a promise in modern browsers; it rejects when the
  // document can't hold the lock (e.g. inside a preview iframe). Swallow it — the
  // game is fully playable; only the mouse-look capture is unavailable there.
  function requestLock() {
    try {
      const p = canvas.requestPointerLock?.();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch { /* benign */ }
  }

  window.addEventListener('keydown', (e) => {
    if (typingTarget()) return;
    if (e.repeat) return;
    press(e.code);
    // prevent page scroll/find shortcuts during play
    if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => { if (!typingTarget()) release(e.code); });
  window.addEventListener('blur', () => { down.clear(); });

  canvas.addEventListener('mousedown', (e) => {
    press('Mouse' + e.button);
    // gameplay wants pointer lock; browsers need the gesture
    if (lockDesired && !input.pointerLocked) requestLock();
  });
  window.addEventListener('mouseup', (e) => release('Mouse' + e.button));
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('mousemove', (e) => {
    if (input.pointerLocked) { accDX += e.movementX; accDY += e.movementY; }
  });
  window.addEventListener('wheel', (e) => { accWheel += Math.sign(e.deltaY); }, { passive: true });

  document.addEventListener('pointerlockchange', () => {
    input.pointerLocked = document.pointerLockElement === canvas;
    // Esc during gameplay releases the lock — surface it as a pause press
    if (!input.pointerLocked && lockDesired && Game.state?.mode === 'playing') {
      pendPressed.add('pause');
    }
  });
  document.addEventListener('pointerlockerror', () => { input.pointerLocked = false; });

  return input;
}
