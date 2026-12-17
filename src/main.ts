import { syncForcedLandscape, isForcedLandscape } from './core/viewport';
import './styles.css';
import { GameEngine } from './game/gameEngine';
import { HudController } from './ui/hud';

function installMobileZoomGuard(): void {
  // Block Safari pinch-zoom gestures while preserving simultaneous two-thumb touch gameplay
  const blockGesture = (e: Event) => e.preventDefault();
  document.addEventListener('gesturestart', blockGesture, { passive: false });
  document.addEventListener('gesturechange', blockGesture, { passive: false });
  document.addEventListener('gestureend', blockGesture, { passive: false });

  // Prevent browser double-click zoom everywhere
  document.addEventListener(
    'dblclick',
    (e) => {
      e.preventDefault();
    },
    { passive: false }
  );

  // Block multi-finger pinch zoom outside the multi-touch game pad
  document.addEventListener(
    'touchstart',
    (e: TouchEvent) => {
      if (e.touches.length <= 1) return;
      let allInTouchPad = true;
      for (let i = 0; i < e.touches.length; i++) {
        const target = e.touches[i].target as HTMLElement | null;
        if (!target || !target.closest('.touch-controls')) {
          allInTouchPad = false;
          break;
        }
      }
      if (!allInTouchPad) {
        e.preventDefault();
      }
    },
    { passive: false }
  );

  // Block iOS Safari rapid double-tap zoom without breaking normal menu button clicks
  let lastTouchEnd = 0;
  document.addEventListener(
    'touchend',
    (e: TouchEvent) => {
      const now = performance.now();
      const target = e.target as HTMLElement | null;
      const inTouchPad = Boolean(target?.closest('.touch-controls'));
      const isStandardClickable = Boolean(
        target?.closest('button, a, input, select, textarea, .chapter-row, .upgrade-card, .codex-tab')
      );
      if (now - lastTouchEnd <= 320 && (inTouchPad || !isStandardClickable)) {
        e.preventDefault();
      }
      lastTouchEnd = now;
    },
    { passive: false }
  );
}

async function requestMobileLandscapeFullscreen(): Promise<void> {
  const isTouchDevice =
    window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
  if (!isTouchDevice) return;

  try {
    const docEl = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    if (!document.fullscreenElement) {
      if (docEl.requestFullscreen) {
        await docEl.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
      } else if (docEl.webkitRequestFullscreen) {
        await docEl.webkitRequestFullscreen();
      }
    }
  } catch {
    // Fullscreen may be unsupported (e.g., iOS Safari) or declined; fall back silently
  }

  try {
    const orient = screen.orientation as ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
    };
    if (orient && typeof orient.lock === 'function') {
      await orient.lock('landscape');
    }
  } catch {
    // Orientation lock unsupported on iOS Safari or non-fullscreen contexts
  }
}

async function bootstrap() {
  installMobileZoomGuard();

  // Phones held upright get the whole game rotated into landscape (must run before the engine sizes itself)
  syncForcedLandscape();
  const resync = () => {
    syncForcedLandscape();
  };
  window.addEventListener('resize', resync);
  window.addEventListener('orientationchange', () => setTimeout(() => {
    resync();
    window.dispatchEvent(new Event('resize'));
  }, 120));

  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const uiRoot = document.getElementById('ui-root') as HTMLElement;

  let engine!: GameEngine;
  const hud = new HudController(uiRoot, {
    onEnterTitle: () => {
      void requestMobileLandscapeFullscreen();
      engine.enterTitleMenu();
    },
    onStartChapter: (chap) => {
      void requestMobileLandscapeFullscreen();
      engine.startAdventure(chap);
    },
    onDismissStory: () => engine.dismissStoryBeat(),
    onChooseUpgrade: (id) => engine.chooseUpgrade(id),
    onResume: () => engine.togglePause(),
    onReturnTitle: () => engine.enterTitleMenu(),
    onUpdateSettings: (patch) => engine.updateSettings(patch),
    onRequestLandscape: () => {
      void requestMobileLandscapeFullscreen();
    },
    onTouchMove: (x, z) => engine.input.setTouchMove(x, z),
    onTouchSlash: () => engine.input.triggerAttack(),
    onTouchSlashHold: (held) => engine.input.setTouchAttackHeld(held),
    onTouchJump: () => engine.input.triggerJump(),
    onTouchSlide: () => engine.input.triggerSlide(),
    onTouchKick: () => engine.input.triggerKick(),
    onTouchDash: () => engine.input.triggerDash(),
    onTouchParry: () => engine.input.triggerParry(),
    onTouchSnap: () => engine.input.triggerSnap(),
    onTouchCrane: () => engine.input.triggerCranePower(),
    onTouchUltimate: () => engine.input.triggerUltimate(),
  });

  engine = new GameEngine(canvas, hud.floatLayer, (snap) => hud.render(snap));
  await engine.init();

  // Auto-pause active gameplay whenever a coarse-pointer phone is rotated to portrait
  const portraitMq = window.matchMedia('(pointer: coarse) and (orientation: portrait)');
  const syncOrientationPause = () => {
    engine.setOrientationPaused(portraitMq.matches && !isForcedLandscape());
  };
  syncOrientationPause();
  portraitMq.addEventListener?.('change', syncOrientationPause);
  window.addEventListener('orientationchange', syncOrientationPause);
  window.addEventListener('resize', syncOrientationPause);

  // Expose the debug & visual-showcase handle in dev, or in a production build opened with ?qa
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('qa')) {
    (window as unknown as { __cb: ReturnType<GameEngine['getDebugHandle']> }).__cb =
      engine.getDebugHandle();
  }
}

function hasWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    return !!(probe.getContext('webgl2') || probe.getContext('webgl'));
  } catch {
    return false;
  }
}

function showStartupError(): void {
  const box = document.createElement('div');
  box.className = 'boot-error';
  box.setAttribute('role', 'alert');
  const title = document.createElement('h1');
  title.textContent = 'Crease & Blade could not start';
  const reason = document.createElement('p');
  reason.textContent = hasWebGL()
    ? 'Something went wrong while loading the game. Reload the page to try again.'
    : 'This game needs WebGL, which this browser has turned off or does not support. Turn on hardware acceleration in your browser settings, or open the game in a recent Chrome, Edge, Firefox or Safari.';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = 'Reload';
  retry.addEventListener('click', () => location.reload());
  box.append(title, reason, retry);
  document.body.appendChild(box);
}

bootstrap().catch((err) => {
  console.error('Failed to initialize Crease & Blade:', err);
  showStartupError();
});
