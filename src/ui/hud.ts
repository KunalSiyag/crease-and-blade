import type { GameSettings, HudSnapshot, UpgradeDef } from '../core/types';
import { CODEX_ENTRIES, LOADER_SLIDES, STORY_CHAPTERS } from '../game/chapters';

export interface HudCallbacks {
  onEnterTitle: () => void;
  onStartChapter: (chapterNum: number) => void;
  onDismissStory: () => void;
  onChooseUpgrade: (id: string) => void;
  onResume: () => void;
  onReturnTitle: () => void;
  onUpdateSettings: (patch: Partial<GameSettings>) => void;
  onTouchMove: (x: number, z: number) => void;
  onTouchSlash: () => void;
  onTouchJump: () => void;
  onTouchDash: () => void;
  onTouchParry: () => void;
  onTouchSnap: () => void;
  onTouchCrane: () => void;
  onTouchUltimate: () => void;
}

type TitleSubView = 'main' | 'chapters' | 'codex' | 'settings';

const SLASH_SVG = `<svg viewBox="0 0 40 40" fill="none"><path d="M8 31C14 21 22 14 33 8C27 19 20 27 11 33L8 31Z" fill="#d92b24" stroke="#1b1512" stroke-width="2.2" stroke-linejoin="round"/><path d="M13 28L29 12" stroke="#fff6ea" stroke-width="2" stroke-linecap="round"/></svg>`;
const JUMP_SVG = `<svg viewBox="0 0 40 40" fill="none"><path d="M20 8L30 20H24V31H16V20H10L20 8Z" fill="#fff5eb" stroke="#1b1512" stroke-width="2.3" stroke-linejoin="round"/><path d="M11 29C15 26 25 26 29 29" stroke="#d92b24" stroke-width="2.2" stroke-linecap="round"/></svg>`;
const DASH_SVG = `<svg viewBox="0 0 40 40" fill="none"><path d="M6 15H17M4 21H15M8 27H18" stroke="#1b1512" stroke-width="2.4" stroke-linecap="round"/><path d="M22 10L34 20L22 30L25 20L22 10Z" fill="#1b1512" stroke="#d92b24" stroke-width="2" stroke-linejoin="round"/></svg>`;
const PARRY_SVG = `<svg viewBox="0 0 40 40" fill="none"><path d="M11 29L29 11" stroke="#1b1512" stroke-width="3.2" stroke-linecap="round"/><path d="M11 11L29 29" stroke="#d92b24" stroke-width="2.8" stroke-linecap="round"/><circle cx="20" cy="20" r="5" fill="#fff5eb" stroke="#d99b38" stroke-width="2.2"/><path d="M20 6V10M20 30V34M6 20H10M30 20H34" stroke="#d99b38" stroke-width="2" stroke-linecap="round"/></svg>`;
const SNAP_SVG = `<svg viewBox="0 0 40 40" fill="none"><polygon points="20,7 33,28 7,28" fill="#fff5eb" stroke="#1b1512" stroke-width="2.5" stroke-linejoin="round"/><path d="M20 7L20 28M12 18L28 18" stroke="#d92b24" stroke-width="2.2" stroke-linecap="round"/><path d="M14 5L17 9M26 5L23 9" stroke="#d92b24" stroke-width="2.2" stroke-linecap="round"/></svg>`;
const CRANE_SVG = `<svg viewBox="0 0 40 40" fill="none"><polygon points="6,19 20,14 34,11 25,22 31,29 18,24 11,30 14,21" fill="#fff5eb" stroke="#1b1512" stroke-width="2.2" stroke-linejoin="round"/><path d="M14 21L26 16" stroke="#d92b24" stroke-width="2" stroke-linecap="round"/></svg>`;
const FLASH_SVG = `<svg viewBox="0 0 40 40" fill="none"><path d="M20 5L23 16L35 13L25 21L34 29L22 25L20 35L17 25L6 29L15 21L5 13L17 16L20 5Z" fill="#d92b24" stroke="#1b1512" stroke-width="2" stroke-linejoin="round"/><circle cx="20" cy="20" r="4" fill="#fff6d4"/></svg>`;

export class HudController {
  private root: HTMLElement;
  public readonly floatLayer: HTMLDivElement;
  private cb: HudCallbacks;

  private hudLayer: HTMLDivElement;
  private overlayLayer: HTMLDivElement;
  private touchLayer: HTMLDivElement;

  private lastSnap: HudSnapshot | null = null;
  private lastPhase = '';
  private lastOfferKey = '';
  private lastStoryKey = '';

  // Carousel loader state
  private slideIdx = 0;
  private slideTimer: number | null = null;

  // Entry menu subview & codex selection state
  private titleSubView: TitleSubView = 'main';
  private codexIdx = 0;

  constructor(root: HTMLElement, cb: HudCallbacks) {
    this.root = root;
    this.cb = cb;

    const vignette = document.createElement('div');
    vignette.className = 'vignette';
    this.root.appendChild(vignette);

    this.floatLayer = document.createElement('div');
    this.floatLayer.className = 'float-layer';
    this.root.appendChild(this.floatLayer);

    this.hudLayer = document.createElement('div');
    this.root.appendChild(this.hudLayer);

    this.touchLayer = document.createElement('div');
    this.touchLayer.className = 'touch-controls';
    this.buildTouchControls();
    this.root.appendChild(this.touchLayer);

    this.overlayLayer = document.createElement('div');
    this.root.appendChild(this.overlayLayer);

    // Keyboard shortcuts for carousel navigation & upgrade selection
    window.addEventListener('keydown', (e) => {
      if (this.lastPhase === 'loading') {
        if (e.code === 'ArrowRight') this.stepSlide(1);
        else if (e.code === 'ArrowLeft') this.stepSlide(-1);
        else if ((e.code === 'Enter' || e.code === 'Space') && this.lastSnap?.assetsReady) {
          e.preventDefault();
          this.stopCarouselAutoplay();
          this.cb.onEnterTitle();
        }
        return;
      }
      if (this.lastPhase === 'upgrading') {
        const idx = e.code === 'Digit1' ? 0 : e.code === 'Digit2' ? 1 : e.code === 'Digit3' ? 2 : -1;
        if (idx >= 0) {
          const cards = this.overlayLayer.querySelectorAll<HTMLButtonElement>('.upgrade-card');
          cards[idx]?.click();
        }
      }
    });
  }

  private startCarouselAutoplay(): void {
    this.stopCarouselAutoplay();
    this.slideTimer = window.setInterval(() => {
      if (this.lastPhase === 'loading') {
        this.stepSlide(1);
      } else {
        this.stopCarouselAutoplay();
      }
    }, 5200);
  }

  private stopCarouselAutoplay(): void {
    if (this.slideTimer !== null) {
      clearInterval(this.slideTimer);
      this.slideTimer = null;
    }
  }

  private stepSlide(delta: number): void {
    this.slideIdx = (this.slideIdx + delta + LOADER_SLIDES.length) % LOADER_SLIDES.length;
    this.updateLoaderSlideDom();
  }

  private setSlide(idx: number): void {
    this.slideIdx = idx;
    this.updateLoaderSlideDom();
    this.startCarouselAutoplay();
  }

  public render(snap: HudSnapshot): void {
    this.lastSnap = snap;
    const inRun =
      snap.phase === 'playing' ||
      snap.phase === 'story' ||
      snap.phase === 'paused' ||
      snap.phase === 'upgrading';
    this.touchLayer.classList.toggle('active', snap.phase === 'playing');

    if (inRun) {
      this.renderActiveHud(snap);
    } else {
      this.hudLayer.innerHTML = '';
    }

    // Live-update loader progress bar without resetting carousel images/animations!
    if (snap.phase === 'loading' && this.lastPhase === 'loading') {
      this.updateLoaderProgressDom(snap);
      return;
    }

    const offerKey = snap.offeredUpgrades.map((u) => u.id).join(',');
    const storyKey = snap.activeStory
      ? `${snap.activeStory.chapterIndex}:${snap.activeStory.speaker}`
      : '';

    if (
      snap.phase !== this.lastPhase ||
      offerKey !== this.lastOfferKey ||
      storyKey !== this.lastStoryKey
    ) {
      const prevPhase = this.lastPhase;
      this.lastPhase = snap.phase;
      this.lastOfferKey = offerKey;
      this.lastStoryKey = storyKey;
      if (snap.phase === 'title' && prevPhase !== 'title') {
        this.titleSubView = 'main';
      }
      if (snap.phase !== 'loading') {
        this.stopCarouselAutoplay();
      }
      this.renderOverlay(snap);
    }
  }

  private renderActiveHud(s: HudSnapshot): void {
    const hpPct = Math.max(0, Math.min(100, (s.hp / Math.max(1, s.maxHp)) * 100));
    const spiritPct = Math.max(0, Math.min(100, (s.spirit / Math.max(1, s.maxSpirit)) * 100));
    const dashPips = Array.from({ length: s.maxDashCharges })
      .map((_, i) => `<span class="pip${i < s.dashCharges ? ' filled' : ''}"></span>`)
      .join('');
    const creasePips = Array.from({ length: s.maxCreases })
      .map((_, i) => `<span class="pip${i < s.activeCreases ? ' filled' : ''}"></span>`)
      .join('');

    const actNodes = STORY_CHAPTERS.map((ch) => {
      const done = ch.index < s.chapterIndex;
      const cur = ch.index === s.chapterIndex;
      return `<div class="act-node${done ? ' done' : ''}${cur ? ' active' : ''}" title="${ch.title}">${ch.kanji}</div>`;
    }).join('<div class="act-link"></div>');

    this.hudLayer.innerHTML = `
      <div class="hud-top-left">
        <div class="hp-row">
          <div class="enso-emblem${s.shieldActive ? ' ward-on' : ''}${s.isParrying ? ' parry-on' : ''}" title="${s.shieldActive ? 'Paper Ward Active' : 'Origami Ronin'}">${s.isParrying ? '弾' : s.shieldActive ? '護' : '刃'}</div>
          <div class="bars-stack">
            <div class="hp-shell">
              <div class="hp-fill" style="width:${hpPct.toFixed(1)}%"></div>
              <div class="hp-text">${s.hp} / ${s.maxHp}</div>
            </div>
            <div class="spirit-shell${s.ultimateReady ? ' full-spirit' : s.craneStormReady ? ' mid-spirit' : ''}">
              <div class="spirit-fill" style="width:${spiritPct.toFixed(1)}%"></div>
              <span class="spirit-notch" title="50 Spirit · Crane Storm"></span>
              <div class="spirit-text">SPIRIT ${Math.floor(s.spirit)} / ${s.maxSpirit}</div>
            </div>
          </div>
        </div>
        <div class="meta-strip">
          <span class="ink-pill">${s.chapterTitle}</span>
          ${s.lockedInArena ? `<span class="ink-pill crimson">FOES ${s.enemiesRemaining}</span>` : `<span class="ink-pill">ROAD OPEN</span>`}
          ${s.isWallRunning ? `<span class="ink-pill gold">WALL-SPRINT</span>` : ''}
          <span class="ink-pill">SCORE ${s.score.toLocaleString()}</span>
        </div>
        ${s.combo >= 2 ? `<div class="combo-badge">×${s.combo} COMBO</div>` : ''}
      </div>

      <div class="hud-top-center">
        <div class="journey-strip">
          ${actNodes}
        </div>
        ${
          s.bossName
            ? `<div class="boss-bar-wrap">
                 <div class="boss-name">${s.bossName}</div>
                 <div class="boss-track"><div class="boss-fill" style="width:${(s.bossHpFrac * 100).toFixed(1)}%"></div></div>
               </div>`
            : ''
        }
        ${s.waveBanner ? `<div class="wave-banner">${s.waveBanner}</div>` : ''}
      </div>

      <div class="hud-top-right">
        <button class="icon-btn" id="btn-mute" title="Mute / Unmute (M)">${s.muted ? '✕' : '♪'}</button>
        <button class="icon-btn" id="btn-pause" title="Pause (Esc)">❚❚</button>
      </div>

      ${
        s.advanceEastPrompt
          ? `<div class="advance-east-badge">
               <span class="east-kanji">東へ</span>
               <span class="east-text">ADVANCE EAST</span>
               <span class="east-arrow">→</span>
             </div>`
          : ''
      }

      ${
        s.phase === 'playing' && s.hazardHint
          ? `<div class="hazard-hint-banner${s.isWallRunning ? ' wall-active' : ''}">
               <span class="hazard-kanji">${s.isWallRunning ? '壁走' : '警戒'}</span>
               <span>${s.hazardHint}</span>
             </div>`
          : ''
      }

      ${
        s.phase === 'playing'
          ? `<div class="skill-bar">
              <div class="skill-slot">
                <div class="skill-circle">${SLASH_SVG}</div>
                <span class="skill-key">LMB · SLASH</span>
              </div>
              <div class="skill-slot">
                <div class="skill-circle${s.isWallRunning ? ' ready-gold' : ''}">${JUMP_SVG}</div>
                <span class="skill-key">SPACE · JUMP</span>
              </div>
              <div class="skill-slot">
                <div class="skill-circle${s.dashCharges === 0 ? ' dimmed' : ''}">
                  <div class="skill-pips">${dashPips}</div>
                  ${DASH_SVG}
                </div>
                <span class="skill-key">SHIFT · DASH</span>
              </div>
              <div class="skill-slot">
                ${s.isParrying ? `<div class="seal-callout gold">PARRY!</div>` : ''}
                <div class="skill-circle${s.isParrying ? ' ready-gold' : s.parryCooldownFrac < 0.99 ? ' dimmed' : ''}">${PARRY_SVG}</div>
                <span class="skill-key">Q · PARRY</span>
              </div>
              <span class="skill-dot"></span>
              <div class="skill-slot">
                ${s.polygonSealed ? `<div class="seal-callout">SEAL READY!</div>` : ''}
                <div class="skill-circle${s.polygonSealed ? ' ready-seal' : s.activeCreases === 0 ? ' dimmed' : ''}">
                  <div class="skill-pips">${creasePips}</div>
                  ${SNAP_SVG}
                </div>
                <span class="skill-key">RMB/E · SNAP</span>
              </div>
              <div class="skill-slot">
                <div class="skill-circle${s.craneStormReady ? ' ready-spirit' : ' dimmed'}">
                  <span class="spirit-cost-tag">50</span>
                  ${CRANE_SVG}
                </div>
                <span class="skill-key">R · CRANES</span>
              </div>
              <div class="skill-slot">
                ${s.ultimateReady ? `<div class="seal-callout gold">FLASH READY!</div>` : ''}
                <div class="skill-circle${s.ultimateReady ? ' ready-ult' : ' dimmed'}">
                  <span class="spirit-cost-tag">100</span>
                  ${FLASH_SVG}
                </div>
                <span class="skill-key">F · FLASH</span>
              </div>
            </div>`
          : ''
      }
    `;

    this.hudLayer
      .querySelector('#btn-mute')
      ?.addEventListener('click', () => this.cb.onUpdateSettings({ muted: !s.muted }));
    this.hudLayer.querySelector('#btn-pause')?.addEventListener('click', () => this.cb.onResume());
  }

  private renderOverlay(s: HudSnapshot): void {
    if (s.phase === 'playing') {
      this.overlayLayer.innerHTML = '';
      return;
    }

    if (s.phase === 'loading') {
      this.renderCarouselLoader(s);
      return;
    }

    if (s.phase === 'title') {
      this.renderEntryMenu(s);
      return;
    }

    if (s.phase === 'story' && s.activeStory) {
      const b = s.activeStory;
      this.overlayLayer.innerHTML = `
        <div class="story-overlay" id="story-backdrop">
          <div class="story-scroll-box accent-${b.accent ?? 'spirit'}">
            <div class="story-stamp">${b.kanji}</div>
            <div class="story-body">
              <div class="story-header">
                <span class="story-speaker">${b.speaker}</span>
                <span class="story-role">${b.speakerRole}</span>
                <span class="story-act-tag">${b.chapterTitle}</span>
              </div>
              <div class="story-lines">
                ${b.lines.map((line) => `<p>${line}</p>`).join('')}
              </div>
              <div class="story-footer">
                <span class="story-hint">Press SPACE / ENTER or click to continue</span>
                <button class="wood-btn compact-btn" id="btn-story-next">Draw Blade →</button>
              </div>
            </div>
          </div>
        </div>
      `;
      this.overlayLayer
        .querySelector('#btn-story-next')
        ?.addEventListener('click', () => this.cb.onDismissStory());
      this.overlayLayer.querySelector('#story-backdrop')?.addEventListener('click', (e) => {
        if (e.target === e.currentTarget) this.cb.onDismissStory();
      });
      return;
    }

    if (s.phase === 'upgrading') {
      const cards = s.offeredUpgrades
        .map(
          (u: UpgradeDef, idx: number) => `
          <button class="upgrade-card" data-id="${u.id}">
            <div class="upgrade-head">
              <div class="upgrade-kanji">${u.kanji}</div>
              <span class="upgrade-tag">${u.tag}</span>
            </div>
            <div class="upgrade-name">${u.name}</div>
            <div class="upgrade-desc">${u.description}</div>
            <div class="upgrade-hotkey">PRESS [${idx + 1}] OR CLICK</div>
          </button>`
        )
        .join('');

      this.overlayLayer.innerHTML = `
        <div class="overlay">
          <div class="scroll-panel">
            <div class="hanko-stamp">秘伝</div>
            <h2 class="game-title" style="font-size:30px">SEAL SHATTERED · ACT ${s.chapterIndex}</h2>
            <p class="subtitle">Inscribe one Origami Scroll technique before striding East</p>
            <div class="upgrade-grid">${cards}</div>
          </div>
        </div>
      `;

      this.overlayLayer.querySelectorAll<HTMLButtonElement>('.upgrade-card').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.id;
          if (id) this.cb.onChooseUpgrade(id);
        });
      });
      return;
    }

    if (s.phase === 'paused') {
      this.overlayLayer.innerHTML = `
        <div class="overlay">
          <div class="scroll-panel compact">
            <div class="hanko-stamp">休</div>
            <h2 class="game-title" style="font-size:32px">PAUSED</h2>
            <p class="subtitle">${s.chapterTitle} · Score ${s.score.toLocaleString()}</p>
            <div class="btn-row" style="margin-top:24px">
              <button class="wood-btn" id="btn-resume">Resume</button>
              <button class="wood-btn secondary" id="btn-restart">Restart Act</button>
              <button class="wood-btn secondary" id="btn-menu">Title Menu</button>
            </div>
          </div>
        </div>
      `;
      this.overlayLayer.querySelector('#btn-resume')?.addEventListener('click', () => this.cb.onResume());
      this.overlayLayer
        .querySelector('#btn-restart')
        ?.addEventListener('click', () => this.cb.onStartChapter(s.chapterIndex));
      this.overlayLayer
        .querySelector('#btn-menu')
        ?.addEventListener('click', () => this.cb.onReturnTitle());
      return;
    }

    if (s.phase === 'victory' || s.phase === 'gameover') {
      const won = s.phase === 'victory';
      const mins = Math.floor(s.elapsedSec / 60);
      const secs = Math.floor(s.elapsedSec % 60);
      const timeStr = `${mins}:${secs.toString().padStart(2, '0')}`;

      this.overlayLayer.innerHTML = `
        <div class="overlay">
          <div class="scroll-panel compact">
            <div class="hanko-stamp">${won ? '勝' : '破'}</div>
            <h2 class="game-title" style="font-size:34px">${won ? 'GRAND FOLIO RESTORED' : 'PAPER TORN'}</h2>
            <p class="subtitle">${
              won
                ? 'Kuro-Oru fell beneath the Pagoda eaves. The Eastern Shrine Road breathes again.'
                : `Fallen during ${s.chapterTitle}. Refold and strike sharper.`
            }</p>
            <div class="stats-grid">
              <div class="stat-cell"><div class="stat-val">${s.score.toLocaleString()}</div><div class="stat-lbl">Score</div></div>
              <div class="stat-cell"><div class="stat-val">${s.kills}</div><div class="stat-lbl">Foes Sliced</div></div>
              <div class="stat-cell"><div class="stat-val">${s.snapsLanded}</div><div class="stat-lbl">Snaps</div></div>
              <div class="stat-cell"><div class="stat-val">${s.maxPolygonKills}</div><div class="stat-lbl">Best Fold Kill</div></div>
              <div class="stat-cell"><div class="stat-val">ACT ${s.chapterIndex}</div><div class="stat-lbl">Chapter</div></div>
              <div class="stat-cell"><div class="stat-val">${timeStr}</div><div class="stat-lbl">Time</div></div>
            </div>
            <div class="btn-row">
              <button class="wood-btn" id="btn-retry">${won ? 'Play Journey Again' : `Retry Act ${s.chapterIndex}`}</button>
              <button class="wood-btn secondary" id="btn-title">Entry Menu</button>
            </div>
          </div>
        </div>
      `;
      this.overlayLayer
        .querySelector('#btn-retry')
        ?.addEventListener('click', () => this.cb.onStartChapter(won ? 1 : s.chapterIndex));
      this.overlayLayer
        .querySelector('#btn-title')
        ?.addEventListener('click', () => this.cb.onReturnTitle());
    }
  }

  /** Pre-Game Illustrated Woodblock Story Carousel Loader */
  private renderCarouselLoader(s: HudSnapshot): void {
    const slide = LOADER_SLIDES[this.slideIdx];
    const dots = LOADER_SLIDES.map(
      (_, i) =>
        `<button class="carousel-dot${i === this.slideIdx ? ' active' : ''}" data-slide="${i}" aria-label="Slide ${i + 1}"></button>`
    ).join('');

    this.overlayLayer.innerHTML = `
      <div class="loader-screen">
        <div class="loader-shell">
          <div class="loader-topbar">
            <div class="loader-brand">
              <span class="mini-hanko">折刃</span>
              <span class="loader-brand-name">CREASE <span>&amp;</span> BLADE</span>
              <span class="loader-edition">2.5D WOODBLOCK ADVENTURE</span>
            </div>
            <div class="loader-counter" id="loader-counter">0${this.slideIdx + 1} / 0${LOADER_SLIDES.length}</div>
          </div>

          <div class="carousel-stage">
            <img class="carousel-img" id="carousel-img" src="${slide.image}" alt="${slide.title}" />
            <div class="carousel-shade"></div>
            <button class="carousel-nav prev" id="c-prev" aria-label="Previous slide">‹</button>
            <button class="carousel-nav next" id="c-next" aria-label="Next slide">›</button>
            <div class="carousel-caption">
              <div class="carousel-tag" id="c-tag">${slide.chapterTag}</div>
              <h2 class="carousel-title" id="c-title">${slide.title}</h2>
              <p class="carousel-lore" id="c-lore">${slide.lore}</p>
            </div>
          </div>

          <div class="loader-footer">
            <div class="loader-tip-block">
              <span class="tip-badge">SCROLL TIP</span>
              <span class="tip-text" id="c-tip">${slide.tip}</span>
              <div class="carousel-dots" id="c-dots">${dots}</div>
            </div>

            <div class="loader-action-block" id="loader-action-block">
              ${this.buildLoaderProgressHtml(s)}
            </div>
          </div>
        </div>
      </div>
    `;

    this.overlayLayer.querySelector('#c-prev')?.addEventListener('click', () => {
      this.stepSlide(-1);
      this.startCarouselAutoplay();
    });
    this.overlayLayer.querySelector('#c-next')?.addEventListener('click', () => {
      this.stepSlide(1);
      this.startCarouselAutoplay();
    });
    this.overlayLayer.querySelectorAll<HTMLButtonElement>('.carousel-dot').forEach((d) => {
      d.addEventListener('click', () => {
        const idx = Number(d.dataset.slide ?? 0);
        this.setSlide(idx);
      });
    });
    this.bindEnterShrineBtn();
    this.startCarouselAutoplay();
  }

  private buildLoaderProgressHtml(s: HudSnapshot): string {
    const pct = Math.round((s.loadLoaded / Math.max(1, s.loadTotal)) * 100);
    if (s.assetsReady) {
      return `
        <div class="ready-status">ALL 3D ORIGAMI WARRIORS LOADED</div>
        <button class="wood-btn pulse-enter" id="btn-enter-shrine">Enter Shrine →</button>
      `;
    }
    return `
      <div class="loader-progress-head">
        <span>${s.loadLabel}</span>
        <span>${pct}%</span>
      </div>
      <div class="loader-progress-track"><div class="loader-progress-fill" style="width:${pct}%"></div></div>
    `;
  }

  private updateLoaderProgressDom(s: HudSnapshot): void {
    const box = this.overlayLayer.querySelector('#loader-action-block');
    if (!box) return;
    box.innerHTML = this.buildLoaderProgressHtml(s);
    this.bindEnterShrineBtn();
  }

  private bindEnterShrineBtn(): void {
    this.overlayLayer.querySelector('#btn-enter-shrine')?.addEventListener('click', () => {
      this.stopCarouselAutoplay();
      this.cb.onEnterTitle();
    });
  }

  private updateLoaderSlideDom(): void {
    const slide = LOADER_SLIDES[this.slideIdx];
    const img = this.overlayLayer.querySelector<HTMLImageElement>('#carousel-img');
    const tag = this.overlayLayer.querySelector('#c-tag');
    const title = this.overlayLayer.querySelector('#c-title');
    const lore = this.overlayLayer.querySelector('#c-lore');
    const tip = this.overlayLayer.querySelector('#c-tip');
    const counter = this.overlayLayer.querySelector('#loader-counter');

    if (img) {
      img.classList.add('fading');
      window.setTimeout(() => {
        img.src = slide.image;
        img.alt = slide.title;
        img.classList.remove('fading');
      }, 110);
    }
    if (tag) tag.textContent = slide.chapterTag;
    if (title) title.textContent = slide.title;
    if (lore) lore.textContent = slide.lore;
    if (tip) tip.textContent = slide.tip;
    if (counter) counter.textContent = `0${this.slideIdx + 1} / 0${LOADER_SLIDES.length}`;

    this.overlayLayer.querySelectorAll<HTMLButtonElement>('.carousel-dot').forEach((d, i) => {
      d.classList.toggle('active', i === this.slideIdx);
    });
  }

  /** Live-Diorama Entry Menu (Left Woodblock Scroll + Right Live 3D Torii Vista!) */
  private renderEntryMenu(s: HudSnapshot): void {
    let subModal = '';

    if (this.titleSubView === 'chapters') {
      const rows = STORY_CHAPTERS.map(
        (ch) => `
          <button class="chapter-row" data-chap="${ch.index}">
            <div class="chapter-kanji">${ch.kanji}</div>
            <div class="chapter-info">
              <div class="chapter-row-title">${ch.title}</div>
              <div class="chapter-row-sub">${ch.subtitle}</div>
            </div>
            <span class="chapter-go">PLAY →</span>
          </button>`
      ).join('');

      subModal = `
        <div class="menu-subpanel">
          <div class="subpanel-head">
            <h3>CHAPTER SELECT</h3>
            <button class="close-sub" id="btn-close-sub">✕</button>
          </div>
          <p class="subpanel-note">Jump directly to any Act along the Eastern Shrine Road.</p>
          <div class="chapter-list">${rows}</div>
        </div>
      `;
    } else if (this.titleSubView === 'codex') {
      const entry = CODEX_ENTRIES[this.codexIdx];
      const tabs = CODEX_ENTRIES.map(
        (c, idx) =>
          `<button class="codex-tab${idx === this.codexIdx ? ' active' : ''}" data-cidx="${idx}">
             <span>${c.kanji}</span> ${c.name.split(' ')[0]}
           </button>`
      ).join('');

      subModal = `
        <div class="menu-subpanel codex-panel">
          <div class="subpanel-head">
            <h3>ORIGAMI CODEX</h3>
            <button class="close-sub" id="btn-close-sub">✕</button>
          </div>
          <div class="codex-tabs">${tabs}</div>
          <div class="codex-card">
            <img class="codex-art" src="${entry.image}" alt="${entry.name}" />
            <div class="codex-meta">
              <span class="codex-badge">${entry.category}</span>
              <h4>${entry.name}</h4>
              <div class="codex-sub">${entry.subtitle}</div>
              <p class="codex-lore">${entry.lore}</p>
              <div class="codex-tactic"><strong>TACTICS:</strong> ${entry.tactics}</div>
            </div>
          </div>
        </div>
      `;
    } else if (this.titleSubView === 'settings') {
      const st = s.settings;
      subModal = `
        <div class="menu-subpanel">
          <div class="subpanel-head">
            <h3>SHRINE SETTINGS</h3>
            <button class="close-sub" id="btn-close-sub">✕</button>
          </div>
          <div class="settings-list">
            <label class="setting-row">
              <div>
                <div class="setting-name">Sound &amp; Koto Audio</div>
                <div class="setting-desc">Procedural woodblock slashes, paper folds, and taiko impacts</div>
              </div>
              <button class="toggle-pill${!st.muted ? ' on' : ''}" id="set-audio">${!st.muted ? 'ON' : 'MUTED'}</button>
            </label>
            <label class="setting-row">
              <div>
                <div class="setting-name">Camera Screen Shake</div>
                <div class="setting-desc">Dynamic recoil on heavy katana finishers and Sealed Snaps</div>
              </div>
              <button class="toggle-pill${st.screenShake ? ' on' : ''}" id="set-shake">${st.screenShake ? 'ON' : 'OFF'}</button>
            </label>
            <label class="setting-row">
              <div>
                <div class="setting-name">Combat Hit-Stop</div>
                <div class="setting-desc">Crisp micro-freeze frames on decisive blade impacts</div>
              </div>
              <button class="toggle-pill${st.hitStop ? ' on' : ''}" id="set-hitstop">${st.hitStop ? 'ON' : 'OFF'}</button>
            </label>
            <label class="setting-row">
              <div>
                <div class="setting-name">Render Quality</div>
                <div class="setting-desc">Shadow map resolution and high-DPI crisp ink outlines</div>
              </div>
              <button class="toggle-pill${st.quality === 'high' ? ' on' : ''}" id="set-quality">${st.quality.toUpperCase()}</button>
            </label>
          </div>
        </div>
      `;
    }

    this.overlayLayer.innerHTML = `
      <div class="entry-layout">
        <aside class="entry-sidebar">
          <div class="entry-crest">
            <div class="hanko-stamp small">折刃</div>
            <div>
              <div class="entry-kicker">2.5D WOODBLOCK ACTION ADVENTURE</div>
              <h1 class="entry-title">CREASE <span>&amp;</span> BLADE</h1>
            </div>
          </div>

          <p class="entry-tagline">
            Stride the Eastern Shrine Road across broken chasms, spike traps, and Kuro-Oru’s Pagoda.
            Wall-Sprint chasms, Parry ink orbs, etch crimson creases, and unleash Spirit Arts.
          </p>

          <nav class="entry-nav">
            <button class="menu-item primary" id="m-begin">
              <span class="menu-kanji">始</span>
              <span>Begin Journey</span>
              <span class="menu-arrow">→</span>
            </button>
            <button class="menu-item${this.titleSubView === 'chapters' ? ' active' : ''}" id="m-chapters">
              <span class="menu-kanji">章</span>
              <span>Chapter Select</span>
              <span class="menu-meta">5 Acts</span>
            </button>
            <button class="menu-item${this.titleSubView === 'codex' ? ' active' : ''}" id="m-codex">
              <span class="menu-kanji">録</span>
              <span>Origami Codex</span>
              <span class="menu-meta">Lore &amp; Foes</span>
            </button>
            <button class="menu-item${this.titleSubView === 'settings' ? ' active' : ''}" id="m-settings">
              <span class="menu-kanji">調</span>
              <span>Settings</span>
              <span class="menu-meta">${s.muted ? 'Muted' : 'Audio On'}</span>
            </button>
          </nav>

          <div class="entry-controls-mini">
            <div><strong>WASD / Arrows</strong> Move 2.5D</div>
            <div><strong>SPACE</strong> Jump · Wall-Sprint</div>
            <div><strong>LMB / J</strong> Slash · S+LMB Plunge</div>
            <div><strong>SHIFT / K</strong> Fold-Dash</div>
            <div><strong>Q</strong> Ink Parry &amp; Deflect</div>
            <div><strong>RMB / E</strong> Snap Polygon Seal</div>
            <div><strong>R</strong> Crane Storm (50)</div>
            <div><strong>F</strong> Thousand-Fold (100)</div>
          </div>
        </aside>

        <div class="entry-stage-area">
          ${subModal}
          <div class="diorama-plaque">
            <span class="diorama-dot"></span>
            LIVE SHRINE DIORAMA · ACT I — WHISPERING TORII
          </div>
        </div>
      </div>
    `;

    this.overlayLayer
      .querySelector('#m-begin')
      ?.addEventListener('click', () => this.cb.onStartChapter(1));
    this.overlayLayer.querySelector('#m-chapters')?.addEventListener('click', () => {
      this.titleSubView = this.titleSubView === 'chapters' ? 'main' : 'chapters';
      this.renderEntryMenu(s);
    });
    this.overlayLayer.querySelector('#m-codex')?.addEventListener('click', () => {
      this.titleSubView = this.titleSubView === 'codex' ? 'main' : 'codex';
      this.renderEntryMenu(s);
    });
    this.overlayLayer.querySelector('#m-settings')?.addEventListener('click', () => {
      this.titleSubView = this.titleSubView === 'settings' ? 'main' : 'settings';
      this.renderEntryMenu(s);
    });
    this.overlayLayer.querySelector('#btn-close-sub')?.addEventListener('click', () => {
      this.titleSubView = 'main';
      this.renderEntryMenu(s);
    });

    this.overlayLayer.querySelectorAll<HTMLButtonElement>('.chapter-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chap = Number(btn.dataset.chap ?? 1);
        this.cb.onStartChapter(chap);
      });
    });

    this.overlayLayer.querySelectorAll<HTMLButtonElement>('.codex-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        this.codexIdx = Number(tab.dataset.cidx ?? 0);
        this.renderEntryMenu(s);
      });
    });

    this.overlayLayer.querySelector('#set-audio')?.addEventListener('click', () => {
      const next = !s.settings.muted;
      this.cb.onUpdateSettings({ muted: next });
      if (this.lastSnap) this.renderEntryMenu(this.lastSnap);
    });
    this.overlayLayer.querySelector('#set-shake')?.addEventListener('click', () => {
      this.cb.onUpdateSettings({ screenShake: !s.settings.screenShake });
      if (this.lastSnap) this.renderEntryMenu(this.lastSnap);
    });
    this.overlayLayer.querySelector('#set-hitstop')?.addEventListener('click', () => {
      this.cb.onUpdateSettings({ hitStop: !s.settings.hitStop });
      if (this.lastSnap) this.renderEntryMenu(this.lastSnap);
    });
    this.overlayLayer.querySelector('#set-quality')?.addEventListener('click', () => {
      this.cb.onUpdateSettings({ quality: s.settings.quality === 'high' ? 'medium' : 'high' });
      if (this.lastSnap) this.renderEntryMenu(this.lastSnap);
    });
  }

  private buildTouchControls(): void {
    this.touchLayer.innerHTML = `
      <div class="touch-stick" id="touch-stick"><div class="touch-knob" id="touch-knob"></div></div>
      <div class="touch-btns">
        <button class="touch-action mini" id="t-crane">CRANE</button>
        <button class="touch-action mini" id="t-ult">FLASH</button>
        <button class="touch-action" id="t-parry">PARRY</button>
        <button class="touch-action" id="t-snap">SNAP</button>
        <button class="touch-action" id="t-jump">JUMP</button>
        <button class="touch-action" id="t-dash">DASH</button>
        <button class="touch-action primary" id="t-slash">SLASH</button>
      </div>
    `;

    const stick = this.touchLayer.querySelector<HTMLDivElement>('#touch-stick')!;
    const knob = this.touchLayer.querySelector<HTMLDivElement>('#touch-knob')!;
    let activeId: number | null = null;

    const updateStick = (clientX: number, clientY: number) => {
      const rect = stick.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const maxR = rect.width * 0.36;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const len = Math.hypot(dx, dy);
      const clamped = Math.min(maxR, len);
      const nx = len > 0.01 ? dx / len : 0;
      const ny = len > 0.01 ? dy / len : 0;
      knob.style.transform = `translate(${(nx * clamped).toFixed(1)}px, ${(ny * clamped).toFixed(1)}px)`;
      this.cb.onTouchMove((nx * clamped) / maxR, (ny * clamped) / maxR);
    };

    stick.addEventListener('pointerdown', (e) => {
      activeId = e.pointerId;
      stick.setPointerCapture(e.pointerId);
      updateStick(e.clientX, e.clientY);
    });
    stick.addEventListener('pointermove', (e) => {
      if (e.pointerId === activeId) updateStick(e.clientX, e.clientY);
    });
    const endStick = (e: PointerEvent) => {
      if (e.pointerId === activeId) {
        activeId = null;
        knob.style.transform = 'translate(0, 0)';
        this.cb.onTouchMove(0, 0);
      }
    };
    stick.addEventListener('pointerup', endStick);
    stick.addEventListener('pointercancel', endStick);

    this.touchLayer.querySelector('#t-slash')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.cb.onTouchSlash();
    });
    this.touchLayer.querySelector('#t-jump')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.cb.onTouchJump();
    });
    this.touchLayer.querySelector('#t-dash')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.cb.onTouchDash();
    });
    this.touchLayer.querySelector('#t-parry')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.cb.onTouchParry();
    });
    this.touchLayer.querySelector('#t-snap')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.cb.onTouchSnap();
    });
    this.touchLayer.querySelector('#t-crane')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.cb.onTouchCrane();
    });
    this.touchLayer.querySelector('#t-ult')?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.cb.onTouchUltimate();
    });
  }
}
