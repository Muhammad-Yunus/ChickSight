export interface UserProfile {
  id: number;
  email: string;
  name: string;
  role: string;
}

export interface QuadrantLabels {
  q1: string;
  q2: string;
  q3: string;
  q4: string;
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
  splitX: number;
  splitY: number;
  quadrantLabels: QuadrantLabels;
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
  quadrant: 'Q1' | 'Q2' | 'Q3' | 'Q4';
}

export interface LiveDetectionState {
  boxes: DetectedBox[];
  totalCount: number;
  q1Count: number;
  q2Count: number;
  q3Count: number;
  q4Count: number;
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
  q1Count: number;
  q2Count: number;
  q3Count: number;
  q4Count: number;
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
  q1Count: number;
  q2Count: number;
  q3Count: number;
  q4Count: number;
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
  q1: number;
  q2: number;
  q3: number;
  q4: number;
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

export interface IngestKeyItem {
  id: number;
  label: string;
  keyPrefix: string;
  lastUsedAt: string | null;
  createdAt: string;
  rawKey?: string;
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
