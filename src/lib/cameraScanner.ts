import dns from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';

export interface DiscoveredCamera {
  deviceId: string;
  ip: string;
  name: string;
  mode: 'ap' | 'lan';
  wsUrl: string;
  mjpegUrl: string;
  openPorts: number[];
  signalNote: string;
}

const CAMERA_PORTS = [8090, 1880, 8080, 80];
const DEFAULT_AP_IP = '192.168.42.1';

function tcpProbe(ip: string, port: number, timeoutMs = 260): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, ip);
  });
}

function httpGetText(ip: string, port: number, path: string, timeoutMs = 650): Promise<{ status: number; contentType: string; body: string } | null> {
  return new Promise((resolve) => {
    const req = http.get(
      {
        host: ip,
        port,
        path,
        timeout: timeoutMs,
        headers: { Accept: 'application/json, text/html, */*' },
      },
      (res) => {
        const contentType = String(res.headers['content-type'] || '');
        // If MJPEG multipart stream responds immediately, close and confirm!
        if (contentType.includes('multipart/x-mixed-replace')) {
          res.destroy();
          resolve({ status: res.statusCode || 200, contentType, body: '' });
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          body += chunk;
          if (body.length > 8192) {
            res.destroy();
            resolve({ status: res.statusCode || 200, contentType, body });
          }
        });
        res.on('end', () => {
          resolve({ status: res.statusCode || 200, contentType, body });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
  });
}

function getLocalScanTargets(): Array<{ ip: string; mode: 'ap' | 'lan' }> {
  const seen = new Set<string>();
  const targets: Array<{ ip: string; mode: 'ap' | 'lan' }> = [];

  // Always check default Camera AP gateway IP first
  seen.add(DEFAULT_AP_IP);
  targets.push({ ip: DEFAULT_AP_IP, mode: 'ap' });

  const interfaces = os.networkInterfaces();
  let subnetCount = 0;

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const iface of entries) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      // Skip non-private cloud/virtual ranges except standard LAN RFC1918
      const parts = iface.address.split('.');
      if (parts.length !== 4) continue;
      const a = Number(parts[0]);
      const b = Number(parts[1]);
      const isPrivateLan =
        a === 192 && b === 168 ||
        a === 10 ||
        (a === 172 && b >= 16 && b <= 31);
      if (!isPrivateLan) continue;

      if (subnetCount >= 2) continue;
      subnetCount++;
      const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
      const isApSubnet = prefix === '192.168.42';

      for (let host = 1; host <= 254; host++) {
        const candidate = `${prefix}.${host}`;
        if (candidate === iface.address || seen.has(candidate)) continue;
        seen.add(candidate);
        targets.push({ ip: candidate, mode: isApSubnet ? 'ap' : 'lan' });
      }
    }
  }

  return targets;
}

async function inspectCandidate(
  ip: string,
  mode: 'ap' | 'lan',
  openPorts: number[],
): Promise<DiscoveredCamera | null> {
  if (openPorts.length === 0) return null;

  let deviceName = mode === 'ap' ? 'Kamera Kandang (Mode AP)' : `Kamera Kandang (${ip})`;
  const hasPort8090 = openPorts.includes(8090);
  let wsPort = hasPort8090 ? 8090 : openPorts.includes(1880) ? 1880 : openPorts.includes(8080) ? 8080 : openPorts[0];
  let wsPath = hasPort8090 ? '' : '/ws/detect';
  let mjpegUrl = '';
  let looksLikeCamera = hasPort8090 || (mode === 'ap' && openPorts.length > 0);

  // Probe camera device info endpoint on port 80 if available
  if (openPorts.includes(80)) {
    const info = await httpGetText(ip, 80, '/api/v1/deviceInfo');
    if (info && info.status === 200 && info.body) {
      try {
        const json = JSON.parse(info.body) as Record<string, unknown>;
        const rawName = json.deviceName || json.name || json.hostname;
        if (typeof rawName === 'string' && rawName.trim()) {
          deviceName = rawName.trim().slice(0, 60);
        }
        looksLikeCamera = true;
      } catch {
        // ignore non-json
      }
    }
  }

  // Check Node-RED flows on 1880 to confirm camera presence and fallback WS path if 8090 isn't open
  if (openPorts.includes(1880)) {
    looksLikeCamera = true;
    if (!hasPort8090) {
      const flowsRes = await httpGetText(ip, 1880, '/flows');
      if (flowsRes && flowsRes.status === 200 && flowsRes.body) {
        try {
          const nodes = JSON.parse(flowsRes.body) as Array<Record<string, unknown>>;
          if (Array.isArray(nodes)) {
            const wsNode = nodes.find(
              (n) => (n.type === 'websocket-listener' || n.type === 'websocket out') && typeof n.path === 'string',
            );
            if (wsNode && typeof wsNode.path === 'string') {
              wsPort = 1880;
              wsPath = wsNode.path.startsWith('/') ? wsNode.path : `/${wsNode.path}`;
            }
          }
        } catch {
          // keep default
        }
      }
    }
  }

  // Only probe genuine HTTP MJPEG streams on 8080/80 (port 8090 is binary WebSocket preview + boxes)
  const streamCandidates: Array<{ port: number; path: string }> = [];
  if (openPorts.includes(8080)) {
    streamCandidates.push({ port: 8080, path: '/?action=stream' }, { port: 8080, path: '/stream' });
  }
  if (openPorts.includes(80)) {
    streamCandidates.push({ port: 80, path: '/cgi-bin/mjpeg' }, { port: 80, path: '/stream' });
  }

  for (const cand of streamCandidates) {
    const res = await httpGetText(ip, cand.port, cand.path, 500);
    if (res && res.contentType.includes('multipart/x-mixed-replace')) {
      mjpegUrl = `http://${ip}:${cand.port}${cand.path}`;
      looksLikeCamera = true;
      break;
    }
  }

  if (!looksLikeCamera) return null;

  return {
    deviceId: `cam_${ip.replace(/\./g, '_')}`,
    ip,
    name: deviceName,
    mode,
    wsUrl: `ws://${ip}:${wsPort}${wsPath}`,
    mjpegUrl,
    openPorts,
    signalNote: mode === 'ap' ? 'Terhubung langsung ke Hotspot Kamera (AP)' : `Jaringan Wi-Fi Lokal · ${ip}`,
  };
}

export async function scanLocalCameras(): Promise<DiscoveredCamera[]> {
  const targets = getLocalScanTargets();

  // Also attempt mDNS lookup for recamera.local if OS supports it
  try {
    const mdns = await dns.lookup('recamera.local', { family: 4 });
    if (mdns?.address && !targets.some((t) => t.ip === mdns.address)) {
      targets.unshift({ ip: mdns.address, mode: 'lan' });
    }
  } catch {
    // mDNS unavailable or not present
  }

  const foundWithPorts: Array<{ ip: string; mode: 'ap' | 'lan'; openPorts: number[] }> = [];
  const batchSize = 40;

  for (let i = 0; i < targets.length; i += batchSize) {
    const batch = targets.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (target) => {
        const portChecks = await Promise.all(
          CAMERA_PORTS.map(async (port) => ((await tcpProbe(target.ip, port)) ? port : null)),
        );
        const openPorts = portChecks.filter((p): p is number => p !== null);
        return { ...target, openPorts };
      }),
    );
    for (const r of results) {
      if (r.openPorts.length > 0) {
        foundWithPorts.push(r);
      }
    }
  }

  const inspected = await Promise.all(
    foundWithPorts.map((item) => inspectCandidate(item.ip, item.mode, item.openPorts)),
  );

  return inspected.filter((c): c is DiscoveredCamera => c !== null);
}
