import {
  convexHull,
  dist,
  pointInPolygon,
  pointToSegmentDistance,
  polygonArea,
  polygonCentroid,
  segmentIntersection,
} from '../core/math';
import type { CreaseSegment, PlayerStats, SealedPolygon, Vec2 } from '../core/types';

export interface EchoFoldPending {
  segments: CreaseSegment[];
  sealed: SealedPolygon | null;
  delay: number;
  ratio: number;
}

export class CreaseSystem {
  public segments: CreaseSegment[] = [];
  public sealed: SealedPolygon | null = null;
  public previewClosing: { ax: number; az: number; bx: number; bz: number } | null = null;
  public echoQueue: EchoFoldPending[] = [];

  private nextId = 1;
  private readonly VERTEX_SNAP_DIST = 2.6;
  private readonly MAX_CLOSE_GAP = 14.5;
  private readonly CREASE_LIFETIME = 11.5;

  public clear(): void {
    this.segments = [];
    this.sealed = null;
    this.previewClosing = null;
    this.echoQueue = [];
  }

  /** Add a new floor crease from Fold-Dash or Ink Rend combo finisher */
  public addCrease(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    maxCreases: number
  ): CreaseSegment | null {
    if (dist(ax, az, bx, bz) < 0.75) return null;

    // Smart vertex snapping: if starting near the end of the previous crease, join cleanly!
    let startX = ax;
    let startZ = az;
    if (this.segments.length > 0) {
      const prev = this.segments[this.segments.length - 1];
      if (dist(ax, az, prev.bx, prev.bz) <= this.VERTEX_SNAP_DIST) {
        startX = prev.bx;
        startZ = prev.bz;
      }
    }

    // If ending near the very first vertex of a 2+ chain, snap closed into a crisp polygon!
    let endX = bx;
    let endZ = bz;
    if (this.segments.length >= 2) {
      const first = this.segments[0];
      if (dist(bx, bz, first.ax, first.az) <= this.VERTEX_SNAP_DIST * 1.15) {
        endX = first.ax;
        endZ = first.az;
      }
    }

    const seg: CreaseSegment = {
      id: this.nextId++,
      ax: startX,
      az: startZ,
      bx: endX,
      bz: endZ,
      age: 0,
      maxAge: this.CREASE_LIFETIME,
      crossingCooldown: 0.35, // avoid instant trigger on creation
    };

    this.segments.push(seg);
    while (this.segments.length > maxCreases) {
      this.segments.shift();
    }

    this.recomputeSeal();
    return seg;
  }

  public update(dt: number): boolean {
    let changed = false;
    for (let i = this.segments.length - 1; i >= 0; i--) {
      const s = this.segments[i];
      s.age += dt;
      if (s.crossingCooldown > 0) s.crossingCooldown = Math.max(0, s.crossingCooldown - dt);
      if (s.age >= s.maxAge) {
        this.segments.splice(i, 1);
        changed = true;
      }
    }
    if (changed) {
      this.recomputeSeal();
    }
    return changed;
  }

  /** Detect if the player stepped/dashed across an existing older crease (Razor Crossing upgrade) */
  public checkPlayerCrossing(
    prevX: number,
    prevZ: number,
    curX: number,
    curZ: number
  ): CreaseSegment | null {
    if (dist(prevX, prevZ, curX, curZ) < 0.05) return null;
    for (const seg of this.segments) {
      if (seg.crossingCooldown > 0) continue;
      if (segmentIntersection(prevX, prevZ, curX, curZ, seg.ax, seg.az, seg.bx, seg.bz)) {
        seg.crossingCooldown = 0.7;
        return seg;
      }
    }
    return null;
  }

  /** Recompute whether active creases enclose a Sealed Fold Polygon (triangle / quad / loop) */
  private recomputeSeal(): void {
    this.sealed = null;
    this.previewClosing = null;

    if (this.segments.length < 2) return;

    // 2 segments -> show helpful dashed closing line previewing the triangle!
    if (this.segments.length === 2) {
      const s0 = this.segments[0];
      const s1 = this.segments[1];
      const gap = dist(s0.ax, s0.az, s1.bx, s1.bz);
      if (gap <= this.MAX_CLOSE_GAP && gap > 0.8) {
        this.previewClosing = { ax: s1.bx, az: s1.bz, bx: s0.ax, bz: s0.az };
      }
      return;
    }

    // Check explicit self-intersection loop first (e.g., player dashed in a figure-loop!)
    for (let i = 0; i < this.segments.length - 2; i++) {
      for (let j = i + 2; j < this.segments.length; j++) {
        const a = this.segments[i];
        const b = this.segments[j];
        const hit = segmentIntersection(a.ax, a.az, a.bx, a.bz, b.ax, b.az, b.bx, b.bz);
        if (hit) {
          const pts: Vec2[] = [hit];
          for (let k = i; k < j; k++) {
            pts.push({ x: this.segments[k].bx, z: this.segments[k].bz });
          }
          const area = polygonArea(pts);
          if (area >= 2.2) {
            this.sealed = {
              points: pts,
              area,
              centroid: polygonCentroid(pts),
              closedByGap: false,
            };
            return;
          }
        }
      }
    }

    // Collect ordered polyline vertices and build convex-safe fold polygon
    const rawPts: Vec2[] = [];
    for (const s of this.segments) {
      if (
        rawPts.length === 0 ||
        dist(rawPts[rawPts.length - 1].x, rawPts[rawPts.length - 1].z, s.ax, s.az) > 0.35
      ) {
        rawPts.push({ x: s.ax, z: s.az });
      }
      rawPts.push({ x: s.bx, z: s.bz });
    }

    const first = this.segments[0];
    const last = this.segments[this.segments.length - 1];
    const closingGap = dist(first.ax, first.az, last.bx, last.bz);

    if (closingGap <= this.MAX_CLOSE_GAP) {
      const hull = convexHull(rawPts);
      const area = polygonArea(hull);
      if (hull.length >= 3 && area >= 2.8) {
        this.sealed = {
          points: hull,
          area,
          centroid: polygonCentroid(hull),
          closedByGap: closingGap > 0.6,
        };
        if (closingGap > 0.6) {
          this.previewClosing = { ax: last.bx, az: last.bz, bx: first.ax, bz: first.az };
        }
      }
    }
  }

  /** Evaluate whether a world position is caught inside the sealed polygon or along any crease */
  public evaluatePoint(
    x: number,
    z: number,
    radius: number,
    stats: PlayerStats,
    customSegments?: CreaseSegment[],
    customSealed?: SealedPolygon | null
  ): { hit: boolean; insidePolygon: boolean } {
    const segs = customSegments ?? this.segments;
    const poly = customSealed !== undefined ? customSealed : this.sealed;

    if (poly && poly.points.length >= 3) {
      if (pointInPolygon(x, z, poly.points)) {
        return { hit: true, insidePolygon: true };
      }
      // Forgiving margin right along polygon perimeter
      for (let i = 0; i < poly.points.length; i++) {
        const a = poly.points[i];
        const b = poly.points[(i + 1) % poly.points.length];
        if (pointToSegmentDistance(x, z, a.x, a.z, b.x, b.z) <= radius + stats.snapLineWidth * 0.65) {
          return { hit: true, insidePolygon: true };
        }
      }
    }

    for (const s of segs) {
      if (pointToSegmentDistance(x, z, s.ax, s.az, s.bx, s.bz) <= radius + stats.snapLineWidth) {
        return { hit: true, insidePolygon: false };
      }
    }

    return { hit: false, insidePolygon: false };
  }

  /** Consume active creases for Snap detonation, optionally queuing an Echo Fold */
  public consumeForSnap(echoRatio: number): {
    segments: CreaseSegment[];
    sealed: SealedPolygon | null;
  } {
    const snapshotSegs = this.segments.map((s) => ({ ...s }));
    const snapshotSeal = this.sealed
      ? {
          points: this.sealed.points.map((p) => ({ ...p })),
          area: this.sealed.area,
          centroid: { ...this.sealed.centroid },
          closedByGap: this.sealed.closedByGap,
        }
      : null;

    if (echoRatio > 0 && snapshotSegs.length > 0) {
      this.echoQueue.push({
        segments: snapshotSegs,
        sealed: snapshotSeal,
        delay: 0.45,
        ratio: echoRatio,
      });
    }

    this.segments = [];
    this.sealed = null;
    this.previewClosing = null;

    return { segments: snapshotSegs, sealed: snapshotSeal };
  }
}
