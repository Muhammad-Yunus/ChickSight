export interface UserProfile {
  id: number;
  email: string;
  name: string;
  role: string;
}

export type LineOrientation = 'horizontal' | 'vertical';

export type LineDirection =
  | 'top_to_bottom'
  | 'bottom_to_top'
  | 'left_to_right'
  | 'right_to_left';

export interface CountingLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface CameraConfig {
  id: number;
  userId: number;
  name: string;
  wsUrl: string;
  mjpegUrl: string;
  modelName: string;
  coordFormat: 'center' | 'topleft';
  confidenceThreshold: number;
  targetBoxCapacity: number;
  lineOrientation?: LineOrientation;
  linePosition?: number;
  lineDirection?: LineDirection;
  updatedAt: string;
}

export interface DetectedBox {
  x: number;
  y: number;
  w: number;
  h: number;
  conf: number;
  label: string;
  trackId?: string | number;
  pastLine?: boolean;
}

export interface LiveDetectionState {
  boxes: DetectedBox[];
  lines?: CountingLine[];
  lineDirection?: LineDirection;
  nodeCounts?: number[];
  totalCount: number;
  inZoneCount?: number;
  crossedDelta?: number;
  avgConfidence: number;
  inferenceMs: number;
  fps: number;
  imageBase64?: string;
  missingImage?: boolean;
  frameWidth?: number;
  frameHeight?: number;
  timestamp: string;
  source: string;
}

export interface DocBatch {
  id: number;
  userId: number;
  batchCode: string;
  hatcherySource: string;
  strain: string;
  targetCount: number;
  countedTotal: number;
  avgConfidence: number;
  status: 'active' | 'completed' | 'flagged';
  notes: string;
  startedAt: string;
  completedAt: string | null;
}

export interface DetectionSnapshot {
  id: number;
  userId: number;
  batchId: number | null;
  totalCount: number;
  avgConfidence: number;
  inferenceMs: number;
  fps: number;
  source: string;
  boxes: DetectedBox[];
  recordedAt: string;
}

export interface DailyTrendItem {
  date: string;
  label: string;
  total: number;
  batches: number;
  samples: number;
}

export interface AlertItem {
  id: number;
  userId: number;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface DashboardPayload {
  cameraConfig: CameraConfig;
  activeBatch: DocBatch | null;
  latestSnapshot: DetectionSnapshot | null;
  batchesCount: number;
  todayTotalCounted: number;
  dailyTrend: DailyTrendItem[];
  recentSnapshots: DetectionSnapshot[];
  alerts: AlertItem[];
  unreadAlertsCount: number;
}

export interface DiscoveredCameraClient {
  deviceId: string;
  ip: string;
  name: string;
  mode: 'ap' | 'lan';
  wsUrl: string;
  mjpegUrl: string;
  openPorts: number[];
  signalNote: string;
}

export type NavSection =
  | 'overview'
  | 'camera'
  | 'batches'
  | 'thresholds'
  | 'logs';
