import './styles.css';
import { GameEngine } from './game/gameEngine';
import { HudController } from './ui/hud';

async function bootstrap() {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const uiRoot = document.getElementById('ui-root') as HTMLElement;

  let engine!: GameEngine;
  const hud = new HudController(uiRoot, {
    onEnterTitle: () => engine.enterTitleMenu(),
    onStartChapter: (chap) => engine.startAdventure(chap),
    onDismissStory: () => engine.dismissStoryBeat(),
    onChooseUpgrade: (id) => engine.chooseUpgrade(id),
    onResume: () => engine.togglePause(),
    onReturnTitle: () => engine.enterTitleMenu(),
    onUpdateSettings: (patch) => engine.updateSettings(patch),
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

  // Expose lightweight debug & visual-showcase handle
  (window as unknown as { __cb: ReturnType<GameEngine['getDebugHandle']> }).__cb =
    engine.getDebugHandle();
}

bootstrap().catch((err) => {
  console.error('Failed to initialize Crease & Blade:', err);
});
