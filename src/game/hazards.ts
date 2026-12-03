import * as THREE from 'three';
import { createWoodblockMaterial } from '../render/shaders';
import {
  createBarkPBR,
  createCrackedTilePBR,
  createRoadFlagstonePBR,
  getForgedMetalDetailMaps,
  heightCanvasToNormalMap,
  type PBRTextureSet,
} from '../render/textures';

export interface ChasmGap {
  id: string;
  minX: number;
  maxX: number;
  safeWestX: number;
  safeEastX: number;
  wallZ: number; // North wall plane where player wall-sprints across!
  wallMinX: number;
  wallMaxX: number;
  label: string;
}

/** Real physical ground-break chasms along the Eastern Shrine Road (matched to world25d cutouts!) */
export const ROAD_CHASMS: ChasmGap[] = [
  {
    id: 'chasm-torii-abyss',
    minX: 20.6,
    maxX: 24.4,
    safeWestX: 19.2,
    safeEastX: 25.6,
    wallZ: -4.45,
    wallMinX: 19.4,
    wallMaxX: 25.4,
    label: 'BROKEN ROAD — WALL-SPRINT NORTH WALL [SPACE] OR AIR-DASH [SHIFT]',
  },
  {
    id: 'chasm-broken-bridge',
    minX: 46.8,
    maxX: 50.8,
    safeWestX: 45.4,
    safeEastX: 52.0,
    wallZ: -4.45,
    wallMinX: 45.6,
    wallMaxX: 51.8,
    label: 'COLLAPSED BRIDGE — WALL-SPRINT CRIMSON ARCH [SPACE] →',
  },
  {
    id: 'chasm-lantern-ravine',
    minX: 77.2,
    maxX: 81.0,
    safeWestX: 75.8,
    safeEastX: 82.2,
    wallZ: -4.45,
    wallMinX: 76.0,
    wallMaxX: 82.0,
    label: 'SHATTERED RAVINE — WALL-SPRINT TEMPLE MURAL [SPACE] →',
  },
];

interface SpikeTrap {
  x: number;
  z: number;
  halfW: number;
  halfD: number;
  phase: number;
  cycleLen: number;
  spikesGroup: THREE.Group;
  warnMat: THREE.MeshBasicMaterial;
  active: boolean;
  hitCooldown: number;
}

interface SlidingSaw {
  x: number;
  z: number;
  minZ: number;
  maxZ: number;
  speed: number;
  phase: number;
  radius: number;
  bladeMesh: THREE.Group;
  sparks: THREE.Mesh[];
  hitCooldown: number;
}

interface CrumbleTile {
  x: number;
  z: number;
  halfW: number;
  halfD: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  state: 'solid' | 'shaking' | 'fallen';
  timer: number;
}

/** Weathered dark cedar timber mural with carved plank normal/roughness maps & hand-painted crimson guide chevrons */
function createWallRunMuralPBR(): PBRTextureSet {
  const w = 512;
  const h = 256;
  const colC = document.createElement('canvas');
  const hgtC = document.createElement('canvas');
  const rghC = document.createElement('canvas');
  colC.width = hgtC.width = rghC.width = w;
  colC.height = hgtC.height = rghC.height = h;

  const colCtx = colC.getContext('2d')!;
  const hgtCtx = hgtC.getContext('2d', { willReadFrequently: true })!;
  const rghCtx = rghC.getContext('2d')!;

  colCtx.fillStyle = '#33251d';
  colCtx.fillRect(0, 0, w, h);
  hgtCtx.fillStyle = '#9c9c9c';
  hgtCtx.fillRect(0, 0, w, h);
  rghCtx.fillStyle = '#d4d4d4';
  rghCtx.fillRect(0, 0, w, h);

  // Horizontal weathered cedar boards with varied tone & fine wood grain streaks
  const plankH = 36;
  for (let py = 0; py < h; py += plankH) {
    const shade = ((py / plankH) % 3) * 8 - 8;
    colCtx.fillStyle = `rgb(${52 + shade}, ${38 + Math.round(shade * 0.7)}, ${30 + Math.round(shade * 0.5)})`;
    colCtx.fillRect(0, py, w, plankH - 2);

    // Fine horizontal wood fibers
    for (let g = 0; g < 18; g++) {
      const gy = py + 2 + ((g * 11) % (plankH - 4));
      colCtx.fillStyle = g % 2 === 0 ? 'rgba(20,12,8,0.18)' : 'rgba(130,96,70,0.10)';
      colCtx.fillRect(0, gy, w, 1.5);
      hgtCtx.fillStyle = g % 2 === 0 ? 'rgba(70,70,70,0.35)' : 'rgba(175,175,175,0.22)';
      hgtCtx.fillRect(0, gy, w, 1.5);
    }

    // Deep recessed plank seam
    colCtx.fillStyle = '#140e0b';
    colCtx.fillRect(0, py + plankH - 3, w, 3);
    hgtCtx.fillStyle = '#181818';
    hgtCtx.fillRect(0, py + plankH - 3, w, 3);

    // Subtle forged nail heads along vertical battens
    for (const bx of [24, w - 24]) {
      colCtx.fillStyle = '#241e1b';
      colCtx.beginPath();
      colCtx.arc(bx, py + plankH * 0.5, 3.2, 0, Math.PI * 2);
      colCtx.fill();
      hgtCtx.fillStyle = '#e6e6e6';
      hgtCtx.beginPath();
      hgtCtx.arc(bx, py + plankH * 0.5, 3.5, 0, Math.PI * 2);
      hgtCtx.fill();
      rghCtx.fillStyle = '#555555';
      rghCtx.beginPath();
      rghCtx.arc(bx, py + plankH * 0.5, 3.5, 0, Math.PI * 2);
      rghCtx.fill();
    }
  }

  // Hand-painted crimson lacquer guide chevrons (>>>) with parchment brush edge (glossy lacquer roughness!)
  colCtx.fillStyle = 'rgba(210, 42, 32, 0.90)';
  colCtx.strokeStyle = 'rgba(244, 232, 206, 0.92)';
  colCtx.lineWidth = 4;
  rghCtx.fillStyle = '#686868';
  for (let i = 0; i < 4; i++) {
    const cx = 74 + i * 116;
    const cy = h * 0.5;
    const drawChevron = (ctx: CanvasRenderingContext2D) => {
      ctx.beginPath();
      ctx.moveTo(cx - 26, cy - 42);
      ctx.lineTo(cx + 26, cy);
      ctx.lineTo(cx - 26, cy + 42);
      ctx.lineTo(cx - 6, cy + 42);
      ctx.lineTo(cx + 46, cy);
      ctx.lineTo(cx - 6, cy - 42);
      ctx.closePath();
    };
    drawChevron(colCtx);
    colCtx.fill();
    colCtx.stroke();

    drawChevron(rghCtx);
    rghCtx.fill();
  }

  // Crimson lacquer trim top & bottom with aged gold pinstripe
  colCtx.fillStyle = '#a8221a';
  colCtx.fillRect(0, 0, w, 18);
  colCtx.fillRect(0, h - 18, w, 18);
  colCtx.fillStyle = '#d4a34a';
  colCtx.fillRect(0, 18, w, 3);
  colCtx.fillRect(0, h - 21, w, 3);

  rghCtx.fillStyle = '#585858';
  rghCtx.fillRect(0, 0, w, 20);
  rghCtx.fillRect(0, h - 20, w, 20);

  const map = new THREE.CanvasTexture(colC);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(rghC);
  roughnessMap.colorSpace = THREE.NoColorSpace;

  return {
    map,
    normalMap: heightCanvasToNormalMap(hgtC, 2.8, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 1, 1),
    roughnessMap,
  };
}

export class HazardManager {
  private scene: THREE.Scene;
  private spikes: SpikeTrap[] = [];
  private saws: SlidingSaw[] = [];
  private crumbles: CrumbleTile[] = [];
  private muralPBR: PBRTextureSet;
  private elapsed = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.muralPBR = createWallRunMuralPBR();

    this.buildWallSprintPanelsAndChasmEdges();
    this.buildSpikeTraps();
    this.buildSlidingSaws();
    this.buildCrumbleTiles();
  }

  private buildWallSprintPanelsAndChasmEdges(): void {
    const metal = getForgedMetalDetailMaps();
    const bark = createBarkPBR();
    const stone = createRoadFlagstonePBR(2, 1);

    const wallMat = createWoodblockMaterial({
      color: 0xffffff,
      map: this.muralPBR.map,
      normalMap: this.muralPBR.normalMap,
      normalScale: 1.25,
      roughnessMap: this.muralPBR.roughnessMap,
      roughness: 1.0,
      metalness: 0.08,
      envMapIntensity: 0.95,
      emissive: 0x450d08,
      emissiveIntensity: 0.22,
    });
    const lacquerPostMat = createWoodblockMaterial({
      color: 0xb8261d,
      normalMap: bark.normalMap,
      normalScale: 0.25,
      roughness: 0.30,
      metalness: 0.08,
      envMapIntensity: 1.28,
    });
    const bronzeMat = createWoodblockMaterial({
      color: 0xc99c46,
      normalMap: metal.normalMap,
      normalScale: 0.38,
      roughnessMap: metal.roughnessMap,
      roughness: 0.28,
      metalness: 0.88,
      envMapIntensity: 1.55,
    });
    const darkCedarMat = createWoodblockMaterial({
      color: 0x2c2019,
      normalMap: bark.normalMap,
      normalScale: 0.85,
      roughness: 0.84,
      metalness: 0.04,
    });
    const lipStoneMat = createWoodblockMaterial({
      color: 0x7d7061,
      map: stone.map,
      normalMap: stone.normalMap,
      normalScale: 1.35,
      roughnessMap: stone.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
    });

    for (const ch of ROAD_CHASMS) {
      const span = ch.wallMaxX - ch.wallMinX;
      const cx = (ch.wallMinX + ch.wallMaxX) * 0.5;

      // Towering Weathered Timber Wall-Sprint Mural Panel along the North edge of the chasm
      const wall = new THREE.Mesh(new THREE.BoxGeometry(span, 3.8, 0.56), wallMat);
      wall.position.set(cx, 2.05, ch.wallZ - 0.52);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.scene.add(wall);

      // Overhanging dark cedar shrine roof cornice protecting the mural
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(span + 0.85, 0.24, 1.05), darkCedarMat);
      cornice.position.set(cx, 4.08, ch.wallZ - 0.45);
      cornice.castShadow = true;
      this.scene.add(cornice);

      const bronzeStrip = new THREE.Mesh(new THREE.BoxGeometry(span + 0.9, 0.07, 1.08), bronzeMat);
      bronzeStrip.position.set(cx, 4.22, ch.wallZ - 0.45);
      this.scene.add(bronzeStrip);

      // Vermilion torii-style flanking pillars with aged bronze collar caps & stone plinths
      for (const px of [ch.wallMinX, ch.wallMaxX]) {
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.52, 0.84), lipStoneMat);
        plinth.position.set(px, 0.26, ch.wallZ - 0.45);
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.40, 4.35, 0.68), lacquerPostMat);
        post.position.set(px, 2.2, ch.wallZ - 0.45);
        post.castShadow = true;
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.24, 0.76), bronzeMat);
        cap.position.set(px, 4.42, ch.wallZ - 0.45);
        this.scene.add(plinth, post, cap);
      }

      // Fractured granite edge lip slabs marking the chasm drop cleanly on West & East edges
      for (const ex of [ch.minX, ch.maxX]) {
        const dir = ex === ch.minX ? 1 : -1;
        for (let z = -3.8; z <= 3.8; z += 1.48) {
          const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.30, 1.18), lipStoneMat);
          tooth.position.set(ex - dir * 0.14, -0.05, z + Math.sin(z * 3) * 0.18);
          tooth.rotation.y = Math.sin(z * 5) * 0.20;
          tooth.receiveShadow = true;
          this.scene.add(tooth);
        }
      }
    }
  }

  private buildSpikeTraps(): void {
    const configs = [
      { x: 11.2, z: 0.4, w: 2.2, d: 2.4, phase: 0.0 },
      { x: 17.4, z: -1.3, w: 2.0, d: 2.2, phase: 1.6 },
      { x: 34.2, z: 0.9, w: 2.2, d: 2.4, phase: 0.8 },
      { x: 61.5, z: -0.6, w: 2.2, d: 2.5, phase: 0.3 },
      { x: 72.5, z: 1.1, w: 2.1, d: 2.3, phase: 1.9 },
      { x: 87.2, z: -0.4, w: 2.3, d: 2.6, phase: 1.1 },
    ];

    const metal = getForgedMetalDetailMaps();
    const ironFrameMat = createWoodblockMaterial({
      color: 0x353230,
      normalMap: metal.normalMap,
      normalScale: 0.55,
      roughnessMap: metal.roughnessMap,
      roughness: 0.44,
      metalness: 0.82,
      envMapIntensity: 1.35,
    });
    const pitMat = new THREE.MeshBasicMaterial({ color: 0x0f0c0a });
    const steelSpikeMat = createWoodblockMaterial({
      color: 0xd9e0e8,
      normalMap: metal.normalMap,
      normalScale: 0.32,
      roughnessMap: metal.roughnessMap,
      roughness: 0.20,
      metalness: 0.92,
      envMapIntensity: 1.72,
    });
    const crimsonTipMat = createWoodblockMaterial({
      color: 0xc9241c,
      roughness: 0.30,
      metalness: 0.48,
      emissive: 0x6b0e0a,
      emissiveIntensity: 0.38,
      envMapIntensity: 1.35,
    });

    for (const cfg of configs) {
      const holder = new THREE.Group();
      holder.position.set(cfg.x, 0.02, cfg.z);

      // Dark recessed pit interior
      const pit = new THREE.Mesh(new THREE.BoxGeometry(cfg.w - 0.14, 0.03, cfg.d - 0.14), pitMat);
      pit.position.y = -0.01;
      holder.add(pit);

      // Forged iron outer grate bezel frame
      const frameT = 0.14;
      const frameH = 0.075;
      const fNorth = new THREE.Mesh(new THREE.BoxGeometry(cfg.w, frameH, frameT), ironFrameMat);
      fNorth.position.set(0, 0.02, -cfg.d * 0.5 + frameT * 0.5);
      const fSouth = new THREE.Mesh(new THREE.BoxGeometry(cfg.w, frameH, frameT), ironFrameMat);
      fSouth.position.set(0, 0.02, cfg.d * 0.5 - frameT * 0.5);
      const fWest = new THREE.Mesh(new THREE.BoxGeometry(frameT, frameH, cfg.d), ironFrameMat);
      fWest.position.set(-cfg.w * 0.5 + frameT * 0.5, 0.02, 0);
      const fEast = new THREE.Mesh(new THREE.BoxGeometry(frameT, frameH, cfg.d), ironFrameMat);
      fEast.position.set(cfg.w * 0.5 - frameT * 0.5, 0.02, 0);
      holder.add(fNorth, fSouth, fWest, fEast);

      // Interior slatted cast-iron grate bars separating the 3x3 spike holes
      for (const offset of [-0.16, 0.16]) {
        const barX = new THREE.Mesh(new THREE.BoxGeometry(cfg.w - 0.16, 0.045, 0.065), ironFrameMat);
        barX.position.set(0, 0.02, offset * cfg.d);
        const barZ = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.045, cfg.d - 0.16), ironFrameMat);
        barZ.position.set(offset * cfg.w, 0.02, 0);
        holder.add(barX, barZ);
      }

      // Crimson warning glow border strip when spikes are about to erupt
      const warnMat = new THREE.MeshBasicMaterial({
        color: 0xff3b2d,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      });
      const warn = new THREE.Mesh(new THREE.PlaneGeometry(cfg.w + 0.18, cfg.d + 0.18), warnMat);
      warn.rotation.x = -Math.PI / 2;
      warn.position.y = 0.038;
      holder.add(warn);

      // 3x3 cluster of gleaming forged steel pyramidal spear spikes with crimson-dipped tips
      const spikesGroup = new THREE.Group();
      for (let ix = -1; ix <= 1; ix++) {
        for (let iz = -1; iz <= 1; iz++) {
          const sx = ix * (cfg.w * 0.31);
          const sz = iz * (cfg.d * 0.31);
          const cone = new THREE.Mesh(new THREE.ConeGeometry(0.125, 0.88, 4), steelSpikeMat);
          cone.position.set(sx, 0.44, sz);
          cone.castShadow = true;
          const tip = new THREE.Mesh(new THREE.ConeGeometry(0.072, 0.30, 4), crimsonTipMat);
          tip.position.set(sx, 0.77, sz);
          spikesGroup.add(cone, tip);
        }
      }
      spikesGroup.position.y = -0.82;
      holder.add(spikesGroup);
      this.scene.add(holder);

      this.spikes.push({
        x: cfg.x,
        z: cfg.z,
        halfW: cfg.w * 0.5,
        halfD: cfg.d * 0.5,
        phase: cfg.phase,
        cycleLen: 3.4,
        spikesGroup,
        warnMat,
        active: false,
        hitCooldown: 0,
      });
    }
  }

  private buildSlidingSaws(): void {
    const configs = [
      { x: 40.5, minZ: -3.2, maxZ: 3.2, speed: 1.5, phase: 0.0 },
      { x: 67.2, minZ: -3.3, maxZ: 3.3, speed: 1.85, phase: 1.4 },
      { x: 93.2, minZ: -3.3, maxZ: 3.3, speed: 2.0, phase: 2.6 },
    ];

    const metal = getForgedMetalDetailMaps();
    const grooveMat = new THREE.MeshBasicMaterial({ color: 0x120e0c });
    const railMat = createWoodblockMaterial({
      color: 0x3b3836,
      normalMap: metal.normalMap,
      normalScale: 0.55,
      roughnessMap: metal.roughnessMap,
      roughness: 0.42,
      metalness: 0.82,
      envMapIntensity: 1.4,
    });
    const steelDiscMat = createWoodblockMaterial({
      color: 0xdde3eb,
      normalMap: metal.normalMap,
      normalScale: 0.35,
      roughnessMap: metal.roughnessMap,
      roughness: 0.16,
      metalness: 0.95,
      envMapIntensity: 1.85,
    });
    const hubIronMat = createWoodblockMaterial({
      color: 0x2a2624,
      normalMap: metal.normalMap,
      normalScale: 0.5,
      roughness: 0.38,
      metalness: 0.85,
      envMapIntensity: 1.35,
    });
    const brassAxleMat = createWoodblockMaterial({
      color: 0xd9a642,
      roughness: 0.24,
      metalness: 0.9,
      envMapIntensity: 1.6,
    });
    const crimsonEdgeMat = createWoodblockMaterial({
      color: 0xc9221a,
      roughness: 0.28,
      metalness: 0.55,
      emissive: 0x5c0c08,
      emissiveIntensity: 0.35,
      envMapIntensity: 1.4,
    });
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffc65c,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    for (const cfg of configs) {
      const trackLen = cfg.maxZ - cfg.minZ + 0.9;
      const midZ = (cfg.minZ + cfg.maxZ) * 0.5;

      // Recessed dark steel slot + twin cast-iron guide rails + bolted end bumpers
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, trackLen), grooveMat);
      slot.position.set(cfg.x, 0.02, midZ);
      this.scene.add(slot);

      for (const side of [-0.15, 0.15]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.065, trackLen), railMat);
        rail.position.set(cfg.x + side, 0.032, midZ);
        rail.receiveShadow = true;
        this.scene.add(rail);
      }
      for (const endZ of [cfg.minZ - 0.45, cfg.maxZ + 0.45]) {
        const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.22), railMat);
        bumper.position.set(cfg.x, 0.07, endZ);
        this.scene.add(bumper);
      }

      // Multi-part Forged Steel Buzzsaw Blade
      const bladeGroup = new THREE.Group();
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.055, 20), steelDiscMat);
      disc.rotation.z = Math.PI / 2;
      disc.castShadow = true;
      bladeGroup.add(disc);

      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.12, 10), hubIronMat);
      hub.rotation.z = Math.PI / 2;
      bladeGroup.add(hub);

      const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.18, 8), brassAxleMat);
      axle.rotation.z = Math.PI / 2;
      bladeGroup.add(axle);

      // 10 angled razor steel teeth with crimson hazard tips
      const toothCount = 10;
      for (let i = 0; i < toothCount; i++) {
        const a = (i / toothCount) * Math.PI * 2;
        const tooth = new THREE.Mesh(
          new THREE.ConeGeometry(0.14, 0.42, 3),
          i % 2 === 0 ? steelDiscMat : crimsonEdgeMat
        );
        tooth.scale.set(0.35, 1.0, 1.0);
        tooth.position.set(0, Math.cos(a) * 0.80, Math.sin(a) * 0.80);
        tooth.rotation.x = a + 0.24;
        bladeGroup.add(tooth);
      }

      bladeGroup.position.set(cfg.x, 0.52, 0);
      this.scene.add(bladeGroup);

      // Small metallic friction sparks flickering where the saw cuts through the iron slot
      const sparks: THREE.Mesh[] = [];
      for (let s = 0; s < 3; s++) {
        const sp = new THREE.Mesh(new THREE.OctahedronGeometry(0.06, 0), sparkMat);
        sp.position.set(cfg.x, 0.1, 0);
        this.scene.add(sp);
        sparks.push(sp);
      }

      this.saws.push({
        x: cfg.x,
        z: 0,
        minZ: cfg.minZ,
        maxZ: cfg.maxZ,
        speed: cfg.speed,
        phase: cfg.phase,
        radius: 0.92,
        bladeMesh: bladeGroup,
        sparks,
        hitCooldown: 0,
      });
    }
  }

  private buildCrumbleTiles(): void {
    const configs = [
      { x: 14.6, z: -1.6 },
      { x: 37.2, z: -1.4 },
      { x: 90.2, z: 1.2 },
    ];

    const crackedPBR = createCrackedTilePBR();

    for (const cfg of configs) {
      const mat = createWoodblockMaterial({
        color: 0xf2e4cc,
        map: crackedPBR.map,
        normalMap: crackedPBR.normalMap,
        normalScale: 1.48,
        roughnessMap: crackedPBR.roughnessMap,
        roughness: 1.0,
        metalness: 0.06,
        envMapIntensity: 0.9,
      });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.24, 2.4), mat);
      mesh.position.set(cfg.x, -0.06, cfg.z);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      this.scene.add(mesh);

      this.crumbles.push({
        x: cfg.x,
        z: cfg.z,
        halfW: 1.2,
        halfD: 1.2,
        mesh,
        mat,
        state: 'solid',
        timer: 0,
      });
    }
  }

  /** Check if a given world (x, z) is over a broken-ground Chasm or fallen Crumble Tile */
  public getChasmAt(x: number, _z: number): ChasmGap | null {
    for (const ch of ROAD_CHASMS) {
      if (x > ch.minX && x < ch.maxX) return ch;
    }
    return null;
  }

  /** Returns the Wall-Sprint Chasm zone if the player is near a painted North Wall-Run panel */
  public getWallSprintZone(x: number, z: number): ChasmGap | null {
    for (const ch of ROAD_CHASMS) {
      if (x >= ch.wallMinX && x <= ch.wallMaxX && z <= -1.65) {
        return ch;
      }
    }
    return null;
  }

  /** Contextual hint shown when approaching a broken chasm */
  public getNearbyHazardHint(playerX: number): string | null {
    for (const ch of ROAD_CHASMS) {
      if (playerX >= ch.minX - 5.2 && playerX <= ch.maxX + 0.6) {
        return ch.label;
      }
    }
    return null;
  }

  public isOverFallenCrumble(x: number, z: number): boolean {
    for (const c of this.crumbles) {
      if (
        c.state === 'fallen' &&
        Math.abs(x - c.x) < c.halfW - 0.18 &&
        Math.abs(z - c.z) < c.halfD - 0.18
      ) {
        return true;
      }
    }
    return false;
  }

  public update(
    dt: number,
    player: {
      x: number;
      y: number;
      z: number;
      radius: number;
      isDashing: boolean;
      isParrying: boolean;
      isWallRunning: boolean;
      isSliding?: boolean;
    },
    callbacks: {
      onSpikeHitPlayer: (damage: number, hx: number, hz: number) => void;
      onSawHitPlayer: (damage: number, hx: number, hz: number) => void;
      onSawParried: (hx: number, hz: number) => void;
      onCheckEnemiesOnSpikes: (sx: number, sz: number, hw: number, hd: number) => void;
    }
  ): void {
    this.elapsed += dt;

    // 1. Update rhythmic cast-iron floor spike traps
    for (const s of this.spikes) {
      if (s.hitCooldown > 0) s.hitCooldown = Math.max(0, s.hitCooldown - dt);
      const t = (this.elapsed + s.phase) % s.cycleLen;
      let targetY = -0.82;
      let warnOpacity = 0.07;
      s.active = false;

      if (t >= 1.55 && t < 2.15) {
        const wFrac = (t - 1.55) / 0.6;
        targetY = -0.58 + Math.sin(this.elapsed * 45) * 0.05;
        warnOpacity = 0.24 + wFrac * 0.52;
      } else if (t >= 2.15) {
        targetY = 0.02;
        warnOpacity = 0.40;
        s.active = true;
      }

      s.spikesGroup.position.y += (targetY - s.spikesGroup.position.y) * Math.min(1, dt * 18);
      s.warnMat.opacity = warnOpacity;

      if (s.active) {
        if (
          s.hitCooldown <= 0 &&
          player.y < 0.52 &&
          !player.isDashing &&
          !player.isWallRunning &&
          Math.abs(player.x - s.x) < s.halfW + player.radius * 0.5 &&
          Math.abs(player.z - s.z) < s.halfD + player.radius * 0.5
        ) {
          s.hitCooldown = 0.75;
          callbacks.onSpikeHitPlayer(14, s.x, s.z);
        }

        if (Math.random() < dt * 4) {
          callbacks.onCheckEnemiesOnSpikes(s.x, s.z, s.halfW, s.halfD);
        }
      }
    }

    // 2. Update sliding forged-steel spinning saw blades & rail sparks
    for (const saw of this.saws) {
      if (saw.hitCooldown > 0) saw.hitCooldown = Math.max(0, saw.hitCooldown - dt);
      const midZ = (saw.minZ + saw.maxZ) * 0.5;
      const ampZ = (saw.maxZ - saw.minZ) * 0.5;
      saw.z = midZ + Math.sin(this.elapsed * saw.speed + saw.phase) * ampZ;
      saw.bladeMesh.position.set(saw.x, 0.52, saw.z);
      saw.bladeMesh.rotation.x += dt * 11.2;

      for (let si = 0; si < saw.sparks.length; si++) {
        const sp = saw.sparks[si];
        const phase = (this.elapsed * 9.5 + saw.phase + si * 2.1) % 1.0;
        sp.position.set(
          saw.x + Math.sin(this.elapsed * 32 + si * 5) * 0.22 * phase,
          0.08 + phase * 0.42 * (1 - phase * 0.5),
          saw.z + Math.cos(this.elapsed * 26 + si * 7) * 0.34 * phase
        );
        const sc = Math.max(0.01, (1 - phase) * 1.15);
        sp.scale.setScalar(sc);
      }

      const d = Math.hypot(player.x - saw.x, player.z - saw.z);
      if (
        saw.hitCooldown <= 0 &&
        player.y < 0.85 &&
        !player.isDashing &&
        !player.isSliding &&
        !player.isWallRunning &&
        d < saw.radius + player.radius * 0.75
      ) {
        saw.hitCooldown = 0.65;
        if (player.isParrying) {
          callbacks.onSawParried(saw.x, saw.z);
        } else {
          callbacks.onSawHitPlayer(16, saw.x, saw.z);
        }
      }
    }

    // 3. Update Crumbling Cracked Flagstone Floor Tiles
    for (const c of this.crumbles) {
      if (c.state === 'solid') {
        const onTile =
          player.y <= 0.12 &&
          Math.abs(player.x - c.x) < c.halfW &&
          Math.abs(player.z - c.z) < c.halfD;
        if (onTile) {
          c.state = 'shaking';
          c.timer = 0.72;
        }
      } else if (c.state === 'shaking') {
        c.timer -= dt;
        c.mesh.position.x = c.x + (Math.random() - 0.5) * 0.1;
        c.mat.emissive.setHex(0xd92b24);
        c.mat.emissiveIntensity = 0.52;
        if (c.timer <= 0) {
          c.state = 'fallen';
          c.timer = 2.4;
          c.mesh.position.x = c.x;
        }
      } else if (c.state === 'fallen') {
        c.timer -= dt;
        c.mesh.position.y = Math.max(-3.0, c.mesh.position.y - dt * 9.0);
        c.mat.emissiveIntensity = 0;
        if (c.timer <= 0) {
          c.state = 'solid';
          c.mesh.position.set(c.x, -0.06, c.z);
        }
      }
    }
  }
}
