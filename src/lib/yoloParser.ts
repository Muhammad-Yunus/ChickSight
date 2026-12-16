import type { CameraConfig, CountingLine, LineDirection, LineOrientation } from '../types';

export interface ParsedBox {
  /** Normalized top-left x in [0, 1] */
  x: number;
  /** Normalized top-left y in [0, 1] */
  y: number;
  /** Normalized width in [0, 1] */
  w: number;
  /** Normalized height in [0, 1] */
  h: number;
  /** Confidence in [0, 1] */
  conf: number;
  label: string;
  trackId?: string | number;
  /** Whether the chick center lies on the counted side of the counting line */
  pastLine: boolean;
}

export interface ParsedDetectionFrame {
  boxes: ParsedBox[];
  lines: CountingLine[];
  nodeCounts?: number[];
  totalCount: number;
  inZoneCount: number;
  avgConfidence: number;
  inferenceMs: number;
  fps: number;
  imageBase64?: string;
  missingImage: boolean;
  frameWidth: number;
  frameHeight: number;
  timestamp: string;
}

export interface ParseOptions {
  confidenceThreshold?: number;
  coordFormat?: 'center' | 'topleft';
  defaultFrameWidth?: number;
  defaultFrameHeight?: number;
}

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

export function normalizeLineDirection(
  dir: unknown,
  orientation?: LineOrientation,
): LineDirection {
  if (
    dir === 'top_to_bottom' ||
    dir === 'bottom_to_top' ||
    dir === 'left_to_right' ||
    dir === 'right_to_left'
  ) {
    return dir;
  }
  return orientation === 'vertical' ? 'left_to_right' : 'top_to_bottom';
}

export function getOrientationForDirection(direction: LineDirection): LineOrientation {
  return direction === 'left_to_right' || direction === 'right_to_left'
    ? 'vertical'
    : 'horizontal';
}

export function configToCountingLine(
  config?: Pick<CameraConfig, 'lineOrientation' | 'linePosition' | 'lineDirection'> | null,
): CountingLine {
  const dir = normalizeLineDirection(config?.lineDirection, config?.lineOrientation);
  const orientation = getOrientationForDirection(dir);
  const rawPos = Number(config?.linePosition ?? 0.55);
  const pos = Number(Math.min(0.9, Math.max(0.1, Number.isFinite(rawPos) ? rawPos : 0.55)).toFixed(4));

  if (orientation === 'vertical') {
    return { x1: pos, y1: 0, x2: pos, y2: 1 };
  }
  return { x1: 0, y1: pos, x2: 1, y2: pos };
}

/**
 * Returns unit normal (nx, ny) pointing toward the configured counting direction.
 */
export function getLineCountingNormal(
  line: CountingLine,
  direction: LineDirection = 'top_to_bottom',
): { nx: number; ny: number } {
  const dx = line.x2 - line.x1;
  const dy = line.y2 - line.y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { nx: 0, ny: 1 };

  let nx = -dy / len;
  let ny = dx / len;

  let tx = 0;
  let ty = 1;
  if (direction === 'bottom_to_top') {
    tx = 0;
    ty = -1;
  } else if (direction === 'left_to_right') {
    tx = 1;
    ty = 0;
  } else if (direction === 'right_to_left') {
    tx = -1;
    ty = 0;
  }

  const dot = nx * tx + ny * ty;
  if (dot < -1e-6 || (Math.abs(dot) <= 1e-6 && (dx < -1e-6 || dy < -1e-6))) {
    nx = -nx;
    ny = -ny;
  }

  return { nx, ny };
}

/**
 * Signed perpendicular Euclidean distance from (px, py) to `line` in normalized [0..1] units.
 * Negative = entry side ("before" line), Positive = counted side ("after" line).
 */
export function signedPerpDistance(
  px: number,
  py: number,
  line: CountingLine,
  direction: LineDirection = 'top_to_bottom',
): number {
  const { nx, ny } = getLineCountingNormal(line, direction);
  return (px - line.x1) * nx + (py - line.y1) * ny;
}

/**
 * Signed 2D cross product relative to directed line (x1,y1) -> (x2,y2),
 * normalized left-to-right so negative = Top side (Area B) and positive = Bottom side (Area A).
 */
export function signedSideOfLine(px: number, py: number, line: CountingLine): number {
  const dx = line.x2 - line.x1;
  const dy = line.y2 - line.y1;
  const raw = dx * (py - line.y1) - dy * (px - line.x1);
  return dx < -1e-6 ? -raw : raw;
}

/**
 * Returns true ONLY if segment (prevX, prevY) -> (currX, currY) crosses `line`
 * strictly in the configured `direction` (default: top_to_bottom).
 */
export function didTrackCrossLine(
  prevX: number,
  prevY: number,
  currX: number,
  currY: number,
  line: CountingLine,
  direction: LineDirection = 'top_to_bottom',
): boolean {
  const dx1 = currX - prevX;
  const dy1 = currY - prevY;
  const dx2 = line.x2 - line.x1;
  const dy2 = line.y2 - line.y1;

  if (Math.abs(dx2) < 1e-6 && Math.abs(dy2) < 1e-6) return false;

  const s1 = signedPerpDistance(prevX, prevY, line, direction);
  const s2 = signedPerpDistance(currX, currY, line, direction);

  if (s1 >= -1e-6 || s2 <= 1e-6) return false;

  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-9) return false;

  const rx = line.x1 - prevX;
  const ry = line.y1 - prevY;
  const t = (rx * dy2 - ry * dx2) / denom;
  const u = (rx * dy1 - ry * dx1) / denom;

  return t >= -0.001 && t <= 1.001 && u >= -0.05 && u <= 1.05;
}

function parseLinesArray(rawLines: unknown): CountingLine[] {
  if (!Array.isArray(rawLines)) return [];
  const result: CountingLine[] = [];

  for (const item of rawLines) {
    if (Array.isArray(item) && item.length >= 4) {
      // SSCMA model node sends percentages [0..100]: line[k] * 0.01 * resolution
      const x1 = clamp01(Number(item[0]) * 0.01);
      const y1 = clamp01(Number(item[1]) * 0.01);
      const x2 = clamp01(Number(item[2]) * 0.01);
      const y2 = clamp01(Number(item[3]) * 0.01);
      if ([x1, y1, x2, y2].every(Number.isFinite)) {
        result.push({
          x1: Number(x1.toFixed(4)),
          y1: Number(y1.toFixed(4)),
          x2: Number(x2.toFixed(4)),
          y2: Number(y2.toFixed(4)),
        });
      }
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const rx1 = Number(obj.x1);
      const ry1 = Number(obj.y1);
      const rx2 = Number(obj.x2);
      const ry2 = Number(obj.y2);
      if ([rx1, ry1, rx2, ry2].every(Number.isFinite)) {
        const isPct = rx1 > 1.05 || ry1 > 1.05 || rx2 > 1.05 || ry2 > 1.05;
        const scale = isPct ? 0.01 : 1;
        result.push({
          x1: Number(clamp01(rx1 * scale).toFixed(4)),
          y1: Number(clamp01(ry1 * scale).toFixed(4)),
          x2: Number(clamp01(rx2 * scale).toFixed(4)),
          y2: Number(clamp01(ry2 * scale).toFixed(4)),
        });
      }
    }
  }

  return result;
}

function parseNodeCounts(data: Record<string, unknown>, root: Record<string, unknown>): number[] | undefined {
  const rawCounts = data.counts ?? data.count ?? root.counts ?? root.count;
  if (typeof rawCounts === 'number' && Number.isFinite(rawCounts)) {
    return [Math.max(0, Math.round(rawCounts))];
  }
  if (Array.isArray(rawCounts)) {
    const flat: number[] = [];
    for (const entry of rawCounts) {
      if (typeof entry === 'number' && Number.isFinite(entry)) {
        flat.push(Math.max(0, Math.round(entry)));
      } else if (Array.isArray(entry)) {
        for (const sub of entry) {
          if (typeof sub === 'number' && Number.isFinite(sub)) {
            flat.push(Math.max(0, Math.round(sub)));
          }
        }
      }
    }
    return flat.length > 0 ? flat : undefined;
  }
  return undefined;
}

/**
 * Parses live JSON payloads from edge camera WebSocket (port 8090) & Node-RED frames,
 * consuming counting lines (data.lines) and tracking IDs (data.tracks) directly from the Node-RED model node.
 */
export function parseRecameraPayload(raw: unknown, opts: ParseOptions = {}): ParsedDetectionFrame | null {
  if (!raw || typeof raw !== 'object') return null;

  const root = raw as Record<string, unknown>;
  const data =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const threshold = clamp01(opts.confidenceThreshold ?? 0.45);
  const coordFormat = opts.coordFormat ?? 'center';

  const resArr = Array.isArray(data.resolution)
    ? data.resolution
    : Array.isArray(root.resolution)
      ? root.resolution
      : null;

  let frameWidth = Number(
    (resArr && resArr.length >= 2 ? resArr[0] : undefined) ??
      data.width ??
      root.width ??
      opts.defaultFrameWidth ??
      640,
  );
  let frameHeight = Number(
    (resArr && resArr.length >= 2 ? resArr[1] : undefined) ??
      data.height ??
      root.height ??
      opts.defaultFrameHeight ??
      480,
  );
  if (!Number.isFinite(frameWidth) || frameWidth <= 0) frameWidth = 640;
  if (!Number.isFinite(frameHeight) || frameHeight <= 0) frameHeight = 480;

  const parsedLines = parseLinesArray(data.lines ?? root.lines);
  const nodeCounts = parseNodeCounts(data, root);
  const primaryLine = parsedLines.length > 0 ? parsedLines[0] : null;

  let rawList: unknown[] = [];
  if (Array.isArray(data.boxes) && data.boxes.length > 0) {
    rawList = data.boxes;
  } else if (Array.isArray(data.detections) && data.detections.length > 0) {
    rawList = data.detections;
  } else if (Array.isArray(data.objects) && data.objects.length > 0) {
    rawList = data.objects;
  } else if (Array.isArray(data.segments) && data.segments.length > 0) {
    rawList = data.segments
      .map((seg) => (Array.isArray(seg) ? seg[0] : null))
      .filter((b) => b !== null);
  } else if (Array.isArray(data.keypoints) && data.keypoints.length > 0) {
    rawList = data.keypoints
      .map((kp) => (Array.isArray(kp) ? kp[0] : null))
      .filter((b) => b !== null);
  } else if (Array.isArray(root.boxes)) {
    rawList = root.boxes;
  } else if (Array.isArray(root.detections)) {
    rawList = root.detections;
  }

  const labelsArr = Array.isArray(data.labels)
    ? data.labels
    : Array.isArray(root.labels)
      ? root.labels
      : null;

  const tracksArr = Array.isArray(data.tracks)
    ? data.tracks
    : Array.isArray(root.tracks)
      ? root.tracks
      : null;

  let inferenceMs = 0;
  const perf = data.perf ?? root.perf;
  if (Array.isArray(perf) && perf.length >= 2) {
    const sum = perf.reduce((acc: number, v) => acc + (typeof v === 'number' && Number.isFinite(v) ? v : 0), 0);
    inferenceMs = Math.round(sum * 10) / 10;
  } else if (typeof (data.inferenceMs ?? data.inference_ms ?? root.inferenceMs ?? root.inference_ms) === 'number') {
    inferenceMs = Number(data.inferenceMs ?? data.inference_ms ?? root.inferenceMs ?? root.inference_ms);
  }

  let fps = Number(data.fps ?? root.fps ?? 0);
  if ((!Number.isFinite(fps) || fps <= 0) && inferenceMs > 0) {
    fps = Math.round((1000 / Math.max(1, inferenceMs)) * 10) / 10;
  }

  let imageBase64: string | undefined;
  const rawImage = data.image ?? data.frame ?? root.image ?? root.frame;
  if (typeof rawImage === 'string' && rawImage.length > 32) {
    imageBase64 = rawImage.startsWith('data:image/')
      ? rawImage
      : `data:image/jpeg;base64,${rawImage}`;
  }

  const missingImage = !imageBase64 && Boolean(resArr);

  const rawScores: number[] = [];
  for (const item of rawList) {
    if (Array.isArray(item) && item.length >= 5) {
      const s = Number(item[4]);
      if (Number.isFinite(s)) rawScores.push(s);
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const rawS = obj.conf ?? obj.confidence ?? obj.score;
      if (rawS !== undefined) {
        const s = Number(rawS);
        if (Number.isFinite(s)) rawScores.push(s);
      }
    }
  }
  const hasFractionIn01 = rawScores.some((s) => s > 0 && s < 1);
  const hasScoreOver1 = rawScores.some((s) => s > 1);
  const isPercentScale = !hasFractionIn01 && (hasScoreOver1 || Boolean(resArr));

  const parsedBoxes: ParsedBox[] = [];
  let inZoneCount = 0;
  let confSum = 0;

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    let rx = 0;
    let ry = 0;
    let rw = 0;
    let rh = 0;
    let conf = 0;
    let hasExplicitConf = true;
    let label = 'DOC';
    let trackId: string | number | undefined;

    if (Array.isArray(item) && item.length >= 5) {
      rx = Number(item[0]);
      ry = Number(item[1]);
      rw = Number(item[2]);
      rh = Number(item[3]);
      conf = Number(item[4]);

      const labelFromArray = labelsArr && typeof labelsArr[i] === 'string' ? labelsArr[i].trim() : '';
      if (labelFromArray) {
        label = labelFromArray;
      } else if (item[5] !== undefined) {
        label = typeof item[5] === 'string' ? item[5] : `DOC-${String(item[5])}`;
      }

      if (tracksArr && tracksArr[i] !== undefined && tracksArr[i] !== null) {
        trackId = tracksArr[i] as string | number;
      }
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      rx = Number(obj.x ?? obj.cx ?? obj.left ?? 0);
      ry = Number(obj.y ?? obj.cy ?? obj.top ?? 0);
      rw = Number(obj.w ?? obj.width ?? 0);
      rh = Number(obj.h ?? obj.height ?? 0);
      const rawScore = obj.conf ?? obj.confidence ?? obj.score;
      hasExplicitConf = rawScore !== undefined;
      conf = hasExplicitConf ? Number(rawScore) : 1;
      if (typeof obj.label === 'string' && obj.label.trim()) {
        label = obj.label.trim();
      } else if (typeof obj.class === 'string' && obj.class.trim()) {
        label = obj.class.trim();
      } else if (labelsArr && typeof labelsArr[i] === 'string' && labelsArr[i].trim()) {
        label = labelsArr[i].trim();
      }
      if (typeof obj.trackId === 'string' || typeof obj.trackId === 'number') {
        trackId = obj.trackId;
      } else if (tracksArr && tracksArr[i] !== undefined && tracksArr[i] !== null) {
        trackId = tracksArr[i] as string | number;
      }
    } else {
      continue;
    }

    if (![rx, ry, rw, rh, conf].every(Number.isFinite)) continue;
    if (hasExplicitConf && ((conf > 1 && conf <= 100) || (isPercentScale && conf >= 0 && conf <= 100))) {
      conf = conf / 100;
    }
    if (conf < threshold) continue;

    const isPixel = rx > 1.5 || ry > 1.5 || rw > 1.5 || rh > 1.5;
    const nx = isPixel ? rx / frameWidth : rx;
    const ny = isPixel ? ry / frameHeight : ry;
    const nw = clamp01(isPixel ? rw / frameWidth : rw);
    const nh = clamp01(isPixel ? rh / frameHeight : rh);

    let cx: number;
    let cy: number;
    let topLeftX: number;
    let topLeftY: number;

    if (coordFormat === 'center') {
      cx = clamp01(nx);
      cy = clamp01(ny);
      topLeftX = clamp01(cx - nw / 2);
      topLeftY = clamp01(cy - nh / 2);
    } else {
      topLeftX = clamp01(nx);
      topLeftY = clamp01(ny);
      cx = clamp01(topLeftX + nw / 2);
      cy = clamp01(topLeftY + nh / 2);
    }

    const pastLine = primaryLine ? signedSideOfLine(cx, cy, primaryLine) >= 0 : false;
    if (pastLine) inZoneCount++;

    confSum += conf;
    parsedBoxes.push({
      x: Number(topLeftX.toFixed(4)),
      y: Number(topLeftY.toFixed(4)),
      w: Number(nw.toFixed(4)),
      h: Number(nh.toFixed(4)),
      conf: Number(conf.toFixed(4)),
      label: label.slice(0, 32),
      trackId,
      pastLine,
    });
  }

  const totalCount = parsedBoxes.length;
  const avgConfidence = totalCount > 0 ? Number(((confSum / totalCount) * 100).toFixed(1)) : 0;

  return {
    boxes: parsedBoxes,
    lines: parsedLines,
    nodeCounts,
    totalCount,
    inZoneCount,
    avgConfidence,
    inferenceMs,
    fps,
    imageBase64,
    missingImage,
    frameWidth,
    frameHeight,
    timestamp: new Date().toISOString(),
  };
}
