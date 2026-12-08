export type QuadrantId = 'Q1' | 'Q2' | 'Q3' | 'Q4';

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
  quadrant: QuadrantId;
}

export interface ParsedDetectionFrame {
  boxes: ParsedBox[];
  totalCount: number;
  q1Count: number;
  q2Count: number;
  q3Count: number;
  q4Count: number;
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
  splitX?: number;
  splitY?: number;
  coordFormat?: 'center' | 'topleft';
  defaultFrameWidth?: number;
  defaultFrameHeight?: number;
}

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

function assignQuadrant(cx: number, cy: number, splitX: number, splitY: number): QuadrantId {
  if (cx < splitX && cy < splitY) return 'Q1';
  if (cx >= splitX && cy < splitY) return 'Q2';
  if (cx < splitX && cy >= splitY) return 'Q3';
  return 'Q4';
}

/**
 * Parses live JSON payloads from Seeed Studio reCamera WebSocket (port 8090) & SSCMA/Node-RED nodes.
 * Supports official template payload:
 * {
 *   data: {
 *     resolution: [width, height],
 *     image: "<base64_jpeg>",
 *     boxes: [[cx, cy, w, h, score_0_to_100, classIdx], ...],
 *     labels: ["doc", ...],
 *     tracks: [id, ...],
 *     segments: [[[cx, cy, w, h, score, classIdx], polygon], ...],
 *     keypoints: [[[cx, cy, w, h, score, classIdx], points], ...],
 *     perf: [pre, infer, post]
 *   }
 * }
 */
export function parseRecameraPayload(raw: unknown, opts: ParseOptions = {}): ParsedDetectionFrame | null {
  if (!raw || typeof raw !== 'object') return null;

  const root = raw as Record<string, unknown>;
  const data =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : root;

  const threshold = clamp01(opts.confidenceThreshold ?? 0.45);
  const splitX = clamp01(opts.splitX ?? 0.5);
  const splitY = clamp01(opts.splitY ?? 0.5);
  const coordFormat = opts.coordFormat ?? 'center';

  // Prefer official reCamera `resolution: [width, height]` array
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

  // Extract performance metrics from SSCMA perf [preprocess, infer, postprocess]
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

  const parsedBoxes: ParsedBox[] = [];
  let q1Count = 0;
  let q2Count = 0;
  let q3Count = 0;
  let q4Count = 0;
  let confSum = 0;

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    let rx = 0;
    let ry = 0;
    let rw = 0;
    let rh = 0;
    let conf = 0;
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
      conf = Number(obj.conf ?? obj.confidence ?? obj.score ?? 1);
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
    // Normalize percentage scores (0..100) to 0..1
    if (conf > 1 && conf <= 100) conf = conf / 100;
    if (conf < threshold) continue;

    // Detect pixel coordinates vs normalized 0..1 coordinates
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

    const quadrant = assignQuadrant(cx, cy, splitX, splitY);
    if (quadrant === 'Q1') q1Count++;
    else if (quadrant === 'Q2') q2Count++;
    else if (quadrant === 'Q3') q3Count++;
    else q4Count++;

    confSum += conf;
    parsedBoxes.push({
      x: Number(topLeftX.toFixed(4)),
      y: Number(topLeftY.toFixed(4)),
      w: Number(nw.toFixed(4)),
      h: Number(nh.toFixed(4)),
      conf: Number(conf.toFixed(4)),
      label: label.slice(0, 32),
      trackId,
      quadrant,
    });
  }

  const totalCount = parsedBoxes.length;
  const avgConfidence = totalCount > 0 ? Number(((confSum / totalCount) * 100).toFixed(1)) : 0;

  return {
    boxes: parsedBoxes,
    totalCount,
    q1Count,
    q2Count,
    q3Count,
    q4Count,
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
