import type { CountingLine, DetectedBox, LineDirection } from '../types';
import { didTrackCrossLine, signedPerpDistance } from './yoloParser';

export interface BrowserTrackerOptions {
  /** Normalized perpendicular half-band around the counting line to reject hover jitter */
  hysteresisBand?: number;
  /** Number of missed frames a track survives via damped velocity coasting */
  maxMissedFrames?: number;
  /** Threshold above which overlapping raw YOLO boxes on the same object are suppressed */
  duplicateNmsIou?: number;
}

interface InternalTrack {
  id: number;
  externalId?: string;
  cx: number;
  cy: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  conf: number;
  label: string;
  hits: number;
  missed: number;
  confirmedSide: 'before' | 'after' | 'unknown';
  initialDist: number;
  anchorX: number;
  anchorY: number;
  counted: boolean;
}

export interface TrackerFrameResult {
  boxes: DetectedBox[];
  newlyCrossed: number;
  inZoneCount: number;
  activeTrackCount: number;
  line: CountingLine;
  direction: LineDirection;
}

function boxIou(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): number {
  const x1 = Math.max(ax, bx);
  const y1 = Math.max(ay, by);
  const x2 = Math.min(ax + aw, bx + bw);
  const y2 = Math.min(ay + ah, by + bh);
  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const inter = interW * interH;
  if (inter <= 0) return 0;
  const areaA = Math.max(1e-6, aw * ah);
  const areaB = Math.max(1e-6, bw * bh);
  return inter / (areaA + areaB - inter);
}

/**
 * Deduplicate raw YOLO detections that heavily overlap on the exact same chick
 * when Node-RED SSCMA IOU threshold is set very low (e.g. 0.01).
 * Uses a conservative threshold (0.72) so adjacent chicks sliding side-by-side are preserved.
 */
function suppressDuplicateBoxes(boxes: DetectedBox[], iouThreshold: number): DetectedBox[] {
  if (boxes.length <= 1) return boxes;
  const sorted = [...boxes].sort((a, b) => b.conf - a.conf);
  const kept: DetectedBox[] = [];

  for (const cand of sorted) {
    let isDuplicate = false;
    for (const prev of kept) {
      if (boxIou(cand.x, cand.y, cand.w, cand.h, prev.x, prev.y, prev.w, prev.h) >= iouThreshold) {
        isDuplicate = true;
        break;
      }
    }
    if (!isDuplicate) kept.push(cand);
  }
  return kept;
}

/**
 * Lightweight browser-side Multi-Object Tracker (velocity-predicted IoU + centroid association
 * with missed-frame coasting and spatial hysteresis) designed for hatchery chutes (prosotan).
 */
export class BrowserObjectTracker {
  private readonly hysteresisBand: number;
  private readonly maxMissedFrames: number;
  private readonly duplicateNmsIou: number;
  private nextId = 1;
  private tracks: InternalTrack[] = [];

  constructor(opts: BrowserTrackerOptions = {}) {
    this.hysteresisBand = opts.hysteresisBand ?? 0.018;
    this.maxMissedFrames = opts.maxMissedFrames ?? 6;
    this.duplicateNmsIou = opts.duplicateNmsIou ?? 0.72;
  }

  reset(): void {
    this.tracks = [];
    this.nextId = 1;
  }

  update(
    rawBoxes: DetectedBox[],
    line: CountingLine,
    direction: LineDirection = 'top_to_bottom',
  ): TrackerFrameResult {
    const detections = suppressDuplicateBoxes(rawBoxes, this.duplicateNmsIou);
    const band = this.hysteresisBand;

    // 1. Precompute predicted centroids for existing tracks
    const predictions = this.tracks.map((tr) => {
      const damping = tr.missed > 0 ? 0.65 : 0.85;
      return {
        predCx: Math.max(-0.1, Math.min(1.1, tr.cx + tr.vx * damping)),
        predCy: Math.max(-0.1, Math.min(1.1, tr.cy + tr.vy * damping)),
      };
    });

    // 2. Build gated association candidates (trackIdx, detIdx, cost)
    const candidates: Array<{ trackIdx: number; detIdx: number; cost: number }> = [];
    for (let t = 0; t < this.tracks.length; t++) {
      const tr = this.tracks[t];
      const pred = predictions[t];
      const predTopLeftX = pred.predCx - tr.w / 2;
      const predTopLeftY = pred.predCy - tr.h / 2;
      const lastTopLeftX = tr.cx - tr.w / 2;
      const lastTopLeftY = tr.cy - tr.h / 2;

      for (let d = 0; d < detections.length; d++) {
        const det = detections[d];
        const detCx = det.x + det.w / 2;
        const detCy = det.y + det.h / 2;

        // Fast-path exact match when external trackId is present and matches
        const extMatch =
          det.trackId !== undefined &&
          det.trackId !== null &&
          tr.externalId !== undefined &&
          String(det.trackId) === tr.externalId;

        if (extMatch) {
          candidates.push({ trackIdx: t, detIdx: d, cost: -1 });
          continue;
        }

        const avgDiag = Math.max(0.05, Math.hypot((tr.w + det.w) * 0.5, (tr.h + det.h) * 0.5));
        const maxGate = Math.min(0.28, Math.max(0.11, avgDiag * 1.9) + tr.missed * 0.035);
        const dist = Math.hypot(detCx - pred.predCx, detCy - pred.predCy);
        if (dist > maxGate) continue;

        const predIou = boxIou(
          predTopLeftX,
          predTopLeftY,
          tr.w,
          tr.h,
          det.x,
          det.y,
          det.w,
          det.h,
        );
        const rawIou = boxIou(
          lastTopLeftX,
          lastTopLeftY,
          tr.w,
          tr.h,
          det.x,
          det.y,
          det.w,
          det.h,
        );
        const bestIou = Math.max(predIou, rawIou);

        const normDist = dist / maxGate;
        const cost = normDist * 0.65 + (1 - bestIou) * 0.35;
        if (cost <= 0.95) {
          candidates.push({ trackIdx: t, detIdx: d, cost });
        }
      }
    }

    // 3. Global sorted greedy 1-to-1 assignment (optimal for small/medium chute counts)
    candidates.sort((a, b) => a.cost - b.cost);
    const matchedTrackIndices = new Set<number>();
    const matchedDetIndices = new Set<number>();
    const detToTrack = new Map<number, InternalTrack>();

    let newlyCrossed = 0;

    for (const c of candidates) {
      if (matchedTrackIndices.has(c.trackIdx) || matchedDetIndices.has(c.detIdx)) continue;
      matchedTrackIndices.add(c.trackIdx);
      matchedDetIndices.add(c.detIdx);

      const tr = this.tracks[c.trackIdx];
      const det = detections[c.detIdx];
      const detCx = det.x + det.w / 2;
      const detCy = det.y + det.h / 2;

      const dt = tr.missed + 1;
      const instVx = (detCx - tr.cx) / dt;
      const instVy = (detCy - tr.cy) / dt;

      tr.vx = tr.vx * 0.55 + instVx * 0.45;
      tr.vy = tr.vy * 0.55 + instVy * 0.45;
      tr.cx = detCx;
      tr.cy = detCy;
      tr.w = tr.w * 0.4 + det.w * 0.6;
      tr.h = tr.h * 0.4 + det.h * 0.6;
      tr.conf = det.conf;
      tr.label = det.label;
      tr.missed = 0;
      tr.hits += 1;

      if (det.trackId !== undefined && det.trackId !== null) {
        tr.externalId = String(det.trackId);
      }

      const dist = signedPerpDistance(detCx, detCy, line, direction);

      if (!tr.counted) {
        const crossedFromBefore =
          tr.confirmedSide === 'before' &&
          dist > band &&
          didTrackCrossLine(tr.anchorX, tr.anchorY, detCx, detCy, line, direction);

        const crossedFromDeadbandStart =
          tr.confirmedSide === 'unknown' &&
          tr.initialDist < -0.004 &&
          dist > band &&
          didTrackCrossLine(tr.anchorX, tr.anchorY, detCx, detCy, line, direction);

        if (crossedFromBefore || crossedFromDeadbandStart) {
          tr.counted = true;
          tr.confirmedSide = 'after';
          tr.anchorX = detCx;
          tr.anchorY = detCy;
          newlyCrossed += 1;
        } else if (dist < -band) {
          tr.confirmedSide = 'before';
          tr.anchorX = detCx;
          tr.anchorY = detCy;
        } else if (dist > band && tr.confirmedSide === 'unknown') {
          // Spawned or stabilized already on counted side without an entry before the line
          tr.confirmedSide = 'after';
          tr.anchorX = detCx;
          tr.anchorY = detCy;
        }
      }

      detToTrack.set(c.detIdx, tr);
    }

    // 4. Advance unmatched tracks (coasting across brief YOLO dropouts) & prune expired ones
    const survivingTracks: InternalTrack[] = [];
    for (let t = 0; t < this.tracks.length; t++) {
      const tr = this.tracks[t];
      if (matchedTrackIndices.has(t)) {
        survivingTracks.push(tr);
        continue;
      }
      tr.missed += 1;
      tr.cx += tr.vx * 0.65;
      tr.cy += tr.vy * 0.65;
      tr.vx *= 0.65;
      tr.vy *= 0.65;

      const inBounds = tr.cx >= -0.08 && tr.cx <= 1.08 && tr.cy >= -0.08 && tr.cy <= 1.08;
      if (tr.missed <= this.maxMissedFrames && inBounds) {
        survivingTracks.push(tr);
      }
    }

    // 5. Create new tracks for unmatched detections
    for (let d = 0; d < detections.length; d++) {
      if (matchedDetIndices.has(d)) continue;
      const det = detections[d];
      const detCx = det.x + det.w / 2;
      const detCy = det.y + det.h / 2;
      const dist = signedPerpDistance(detCx, detCy, line, direction);

      const confirmedSide: InternalTrack['confirmedSide'] =
        dist < -band ? 'before' : dist > band ? 'after' : 'unknown';

      const newTrack: InternalTrack = {
        id: this.nextId++,
        externalId:
          det.trackId !== undefined && det.trackId !== null ? String(det.trackId) : undefined,
        cx: detCx,
        cy: detCy,
        w: det.w,
        h: det.h,
        vx: 0,
        vy: 0,
        conf: det.conf,
        label: det.label,
        hits: 1,
        missed: 0,
        confirmedSide,
        initialDist: dist,
        anchorX: detCx,
        anchorY: detCy,
        counted: false,
      };
      survivingTracks.push(newTrack);
      detToTrack.set(d, newTrack);
    }

    this.tracks = survivingTracks;

    // 6. Decorate output boxes with stable IDs and pastLine highlight
    let inZoneCount = 0;
    const boxes: DetectedBox[] = detections.map((det, idx) => {
      const tr = detToTrack.get(idx);
      const detCx = det.x + det.w / 2;
      const detCy = det.y + det.h / 2;
      const dist = signedPerpDistance(detCx, detCy, line, direction);
      const pastLine = Boolean(tr?.counted) || dist >= 0;
      if (pastLine) inZoneCount += 1;

      return {
        ...det,
        trackId: tr ? tr.id : det.trackId,
        pastLine,
      };
    });

    return {
      boxes,
      newlyCrossed,
      inZoneCount,
      activeTrackCount: this.tracks.length,
      line,
      direction,
    };
  }
}
