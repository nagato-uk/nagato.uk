import { SITE } from '../geo/site';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface WindowPane3D {
  id: string;
  bayIndex: number;
  isTransom: boolean;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  corners: [Vec3, Vec3, Vec3, Vec3];
}

export interface ProjectedSunbeam {
  paneId: string;
  floorPoly: Vec3[];
  westWallPoly: Vec3[];
  northWallPoly: Vec3[];
  tableTopPoly: Vec3[];
  paneCorners: [Vec3, Vec3, Vec3, Vec3];
  hitPoints: Vec3[];
}

export interface SunlightProjectionResult {
  active: boolean;
  rayDir: Vec3;
  incidenceCos: number;
  panes: ProjectedSunbeam[];
  tableShadowOnFloor: Vec3[];
}

export const ROOM = {
  width: 6.5,
  height: 3.0,
  depth: 5.2,
  table: {
    x0: 1.75,
    x1: 3.95,
    z0: 1.65,
    z1: 2.85,
    yTop: 0.72,
    thickness: 0.045
  },
  bookshelf: {
    x0: 0.02,
    x1: 0.4,
    z0: 1.75,
    z1: 3.65,
    y0: 0,
    y1: 2.16
  },
  windowWall: {
    sillY: 0.86,
    transomY: 2.06,
    topY: 2.54,
    bays: [
      { x0: 0.62, x1: 1.98 },
      { x0: 2.12, x1: 3.48 },
      { x0: 3.62, x1: 4.98 }
    ]
  }
} as const;

export function buildWindowPanes(): WindowPane3D[] {
  const panes: WindowPane3D[] = [];
  const { sillY, transomY, topY, bays } = ROOM.windowWall;
  const z = 0;

  bays.forEach((bay, bayIdx) => {
    const midX = (bay.x0 + bay.x1) / 2;
    const subX: Array<[number, number, string]> = [
      [bay.x0 + 0.03, midX - 0.02, 'a'],
      [midX + 0.02, bay.x1 - 0.03, 'b']
    ];
    for (const [x0, x1, suffix] of subX) {
      panes.push({
        id: `bay${bayIdx}-low-${suffix}`,
        bayIndex: bayIdx,
        isTransom: false,
        x0,
        x1,
        y0: sillY + 0.03,
        y1: transomY - 0.03,
        corners: [
          { x: x0, y: sillY + 0.03, z },
          { x: x1, y: sillY + 0.03, z },
          { x: x1, y: transomY - 0.03, z },
          { x: x0, y: transomY - 0.03, z }
        ]
      });
      panes.push({
        id: `bay${bayIdx}-up-${suffix}`,
        bayIndex: bayIdx,
        isTransom: true,
        x0,
        x1,
        y0: transomY + 0.03,
        y1: topY - 0.03,
        corners: [
          { x: x0, y: transomY + 0.03, z },
          { x: x1, y: transomY + 0.03, z },
          { x: x1, y: topY - 0.03, z },
          { x: x0, y: topY - 0.03, z }
        ]
      });
    }
  });

  return panes;
}

export const WINDOW_PANES: ReadonlyArray<WindowPane3D> = buildWindowPanes();

const DEG2RAD = Math.PI / 180;
const EX_AZ = SITE.buildingAxisAzimuthDeg * DEG2RAD; // 102.3°
const EZ_AZ = ((SITE.windowAzimuthDeg + 180) % 360) * DEG2RAD; // 12.3°

const BASIS_EX = { e: Math.sin(EX_AZ), n: Math.cos(EX_AZ), u: 0 };
const BASIS_EZ = { e: Math.sin(EZ_AZ), n: Math.cos(EZ_AZ), u: 0 };

interface EnuVec {
  e: number;
  n: number;
  u: number;
}

function roomToEnu(p: Vec3): EnuVec {
  return {
    e: p.x * BASIS_EX.e + p.z * BASIS_EZ.e,
    n: p.x * BASIS_EX.n + p.z * BASIS_EZ.n,
    u: p.y
  };
}

function dotEnu(a: EnuVec, b: EnuVec): number {
  return a.e * b.e + a.n * b.n + a.u * b.u;
}

function crossEnu(a: EnuVec, b: EnuVec): EnuVec {
  return {
    e: a.n * b.u - a.u * b.n,
    n: a.u * b.e - a.e * b.u,
    u: a.e * b.n - a.n * b.e
  };
}

function normEnu(v: EnuVec): EnuVec {
  const len = Math.hypot(v.e, v.n, v.u) || 1;
  return { e: v.e / len, n: v.n / len, u: v.u / len };
}

export interface RoomCamera {
  width: number;
  height: number;
  cx: number;
  cy: number;
  focalPx: number;
  eyeRoom: Vec3;
  targetRoom: Vec3;
  projectPoint(p: Vec3): (Vec2 & { depth: number }) | null;
  projectPolygon(poly: ReadonlyArray<Vec3>): Vec2[];
  projectDirection(azimuthDeg: number, altitudeDeg: number): (Vec2 & { depth: number }) | null;
}

export function createRoomCamera(
  viewportWidth: number,
  viewportHeight: number,
  eyeRoom: Vec3 = { x: 5.88, y: 1.44, z: 3.72 },
  targetRoom: Vec3 = { x: 0.45, y: 1.28, z: 1.92 }
): RoomCamera {
  const eyeEnu = roomToEnu(eyeRoom);
  const targetEnu = roomToEnu(targetRoom);

  const forward = normEnu({
    e: targetEnu.e - eyeEnu.e,
    n: targetEnu.n - eyeEnu.n,
    u: targetEnu.u - eyeEnu.u
  });
  const worldUp: EnuVec = { e: 0, n: 0, u: 1 };
  const right = normEnu(crossEnu(forward, worldUp));
  const camUp = normEnu(crossEnu(right, forward));

  const vFovRef = 44 * DEG2RAD;
  const hFovRef = 2 * Math.atan(Math.tan(vFovRef / 2) * 1.62);
  const focalByV = viewportHeight / (2 * Math.tan(vFovRef / 2));
  const focalByH = viewportWidth / (2 * Math.tan(hFovRef / 2));
  const focalPx = Math.min(focalByV, focalByH);

  const cx = viewportWidth * 0.5;
  const cy = viewportHeight * 0.5;
  const nearClip = 0.14;

  function toCameraSpace(p: Vec3): { rx: number; ry: number; rz: number } {
    const pEnu = roomToEnu(p);
    const rel: EnuVec = {
      e: pEnu.e - eyeEnu.e,
      n: pEnu.n - eyeEnu.n,
      u: pEnu.u - eyeEnu.u
    };
    return {
      rx: dotEnu(rel, right),
      ry: dotEnu(rel, camUp),
      rz: dotEnu(rel, forward)
    };
  }

  function projectPoint(p: Vec3): (Vec2 & { depth: number }) | null {
    const c = toCameraSpace(p);
    if (c.rz <= nearClip) return null;
    return {
      x: cx + (c.rx / c.rz) * focalPx,
      y: cy - (c.ry / c.rz) * focalPx,
      depth: c.rz
    };
  }

  function projectPolygon(poly: ReadonlyArray<Vec3>): Vec2[] {
    if (poly.length < 3) return [];
    const camPts = poly.map(toCameraSpace);

    const clipped: Array<{ rx: number; ry: number; rz: number }> = [];
    for (let i = 0; i < camPts.length; i++) {
      const cur = camPts[i];
      const prev = camPts[(i + camPts.length - 1) % camPts.length];
      const curIn = cur.rz >= nearClip;
      const prevIn = prev.rz >= nearClip;

      if (curIn !== prevIn) {
        const t = (nearClip - prev.rz) / (cur.rz - prev.rz);
        clipped.push({
          rx: prev.rx + (cur.rx - prev.rx) * t,
          ry: prev.ry + (cur.ry - prev.ry) * t,
          rz: nearClip
        });
      }
      if (curIn) {
        clipped.push(cur);
      }
    }

    if (clipped.length < 3) return [];
    return clipped.map((c) => ({
      x: cx + (c.rx / c.rz) * focalPx,
      y: cy - (c.ry / c.rz) * focalPx
    }));
  }

  function projectDirection(
    azimuthDeg: number,
    altitudeDeg: number
  ): (Vec2 & { depth: number }) | null {
    const az = azimuthDeg * DEG2RAD;
    const alt = altitudeDeg * DEG2RAD;
    const dir: EnuVec = {
      e: Math.sin(az) * Math.cos(alt),
      n: Math.cos(az) * Math.cos(alt),
      u: Math.sin(alt)
    };
    const rz = dotEnu(dir, forward);
    if (rz <= 0.04) return null;
    const rx = dotEnu(dir, right);
    const ry = dotEnu(dir, camUp);
    return {
      x: cx + (rx / rz) * focalPx,
      y: cy - (ry / rz) * focalPx,
      depth: rz
    };
  }

  return {
    width: viewportWidth,
    height: viewportHeight,
    cx,
    cy,
    focalPx,
    eyeRoom,
    targetRoom,
    projectPoint,
    projectPolygon,
    projectDirection
  };
}

export function celestialToRoomRay(azimuthDeg: number, altitudeDeg: number): Vec3 {
  const az = azimuthDeg * DEG2RAD;
  const alt = altitudeDeg * DEG2RAD;
  const photonEnu: EnuVec = {
    e: -Math.sin(az) * Math.cos(alt),
    n: -Math.cos(az) * Math.cos(alt),
    u: -Math.sin(alt)
  };
  return {
    x: dotEnu(photonEnu, BASIS_EX),
    y: photonEnu.u,
    z: dotEnu(photonEnu, BASIS_EZ)
  };
}

function clipPoly2DRect(
  pts: ReadonlyArray<[number, number]>,
  minU: number,
  maxU: number,
  minV: number,
  maxV: number
): Array<[number, number]> {
  let poly = pts.slice();

  const clipEdge = (
    inside: (p: [number, number]) => boolean,
    intersect: (a: [number, number], b: [number, number]) => [number, number]
  ) => {
    const out: Array<[number, number]> = [];
    if (poly.length === 0) return;
    for (let i = 0; i < poly.length; i++) {
      const cur = poly[i];
      const prev = poly[(i + poly.length - 1) % poly.length];
      const curIn = inside(cur);
      const prevIn = inside(prev);
      if (curIn !== prevIn) {
        out.push(intersect(prev, cur));
      }
      if (curIn) {
        out.push(cur);
      }
    }
    poly = out;
  };

  clipEdge(
    (p) => p[0] >= minU,
    (a, b) => {
      const t = (minU - a[0]) / (b[0] - a[0]);
      return [minU, a[1] + (b[1] - a[1]) * t];
    }
  );
  clipEdge(
    (p) => p[0] <= maxU,
    (a, b) => {
      const t = (maxU - a[0]) / (b[0] - a[0]);
      return [maxU, a[1] + (b[1] - a[1]) * t];
    }
  );
  clipEdge(
    (p) => p[1] >= minV,
    (a, b) => {
      const t = (minV - a[1]) / (b[1] - a[1]);
      return [a[0] + (b[0] - a[0]) * t, minV];
    }
  );
  clipEdge(
    (p) => p[1] <= maxV,
    (a, b) => {
      const t = (maxV - a[1]) / (b[1] - a[1]);
      return [a[0] + (b[0] - a[0]) * t, maxV];
    }
  );

  return poly.length >= 3 ? poly : [];
}

export function computeWindowLightProjection(
  azimuthDeg: number,
  altitudeDeg: number,
  isUnobstructed: boolean
): SunlightProjectionResult {
  const rayDir = celestialToRoomRay(azimuthDeg, altitudeDeg);
  const incidenceCos = rayDir.z;

  if (!isUnobstructed || altitudeDeg <= 0.05 || incidenceCos <= 0.03 || rayDir.y >= -0.01) {
    return {
      active: false,
      rayDir,
      incidenceCos: Math.max(0, incidenceCos),
      panes: [],
      tableShadowOnFloor: []
    };
  }

  const panes: ProjectedSunbeam[] = [];

  for (const pane of WINDOW_PANES) {
    const floorUV: Array<[number, number]> = pane.corners.map((c) => {
      const t = (0 - c.y) / rayDir.y;
      return [c.x + rayDir.x * t, c.z + rayDir.z * t];
    });
    const floorClipped = clipPoly2DRect(floorUV, 0, ROOM.width, 0, ROOM.depth);
    const floorPoly: Vec3[] = floorClipped.map(([x, z]) => ({ x, y: 0.002, z }));

    const tableUV: Array<[number, number]> = pane.corners.map((c) => {
      const t = (ROOM.table.yTop - c.y) / rayDir.y;
      return [c.x + rayDir.x * t, c.z + rayDir.z * t];
    });
    const tableClipped = clipPoly2DRect(
      tableUV,
      ROOM.table.x0,
      ROOM.table.x1,
      ROOM.table.z0,
      ROOM.table.z1
    );
    const tableTopPoly: Vec3[] = tableClipped.map(([x, z]) => ({
      x,
      y: ROOM.table.yTop + 0.003,
      z
    }));

    let westWallPoly: Vec3[] = [];
    if (rayDir.x < -0.02) {
      const westUV: Array<[number, number]> = pane.corners.map((c) => {
        const t = (0 - c.x) / rayDir.x;
        return [c.z + rayDir.z * t, c.y + rayDir.y * t];
      });
      const westClipped = clipPoly2DRect(westUV, 0, ROOM.depth, 0, ROOM.height);
      westWallPoly = westClipped.map(([z, y]) => ({ x: 0.003, y, z }));
    }

    let northWallPoly: Vec3[] = [];
    if (rayDir.z > 0.02) {
      const northUV: Array<[number, number]> = pane.corners.map((c) => {
        const t = (ROOM.depth - c.z) / rayDir.z;
        return [c.x + rayDir.x * t, c.y + rayDir.y * t];
      });
      const northClipped = clipPoly2DRect(northUV, 0, ROOM.width, 0, ROOM.height);
      northWallPoly = northClipped.map(([x, y]) => ({ x, y, z: ROOM.depth - 0.003 }));
    }

    const hitPoints: Vec3[] = pane.corners.map((c) => {
      let bestT = (0 - c.y) / rayDir.y;
      if (rayDir.x < -0.001) {
        const tx = (0 - c.x) / rayDir.x;
        if (tx > 0 && tx < bestT) bestT = tx;
      }
      if (rayDir.z > 0.001) {
        const tz = (ROOM.depth - c.z) / rayDir.z;
        if (tz > 0 && tz < bestT) bestT = tz;
      }
      return {
        x: c.x + rayDir.x * bestT,
        y: Math.max(0, c.y + rayDir.y * bestT),
        z: c.z + rayDir.z * bestT
      };
    });

    if (
      floorPoly.length > 0 ||
      tableTopPoly.length > 0 ||
      westWallPoly.length > 0 ||
      northWallPoly.length > 0
    ) {
      panes.push({
        paneId: pane.id,
        floorPoly,
        westWallPoly,
        northWallPoly,
        tableTopPoly,
        paneCorners: pane.corners,
        hitPoints
      });
    }
  }

  const { x0, x1, z0, z1, yTop } = ROOM.table;
  const tableCorners: Vec3[] = [
    { x: x0, y: yTop, z: z0 },
    { x: x1, y: yTop, z: z0 },
    { x: x1, y: yTop, z: z1 },
    { x: x0, y: yTop, z: z1 }
  ];
  const shadowUV: Array<[number, number]> = tableCorners.map((c) => {
    const t = (0 - c.y) / rayDir.y;
    return [c.x + rayDir.x * t, c.z + rayDir.z * t];
  });
  const shadowClipped = clipPoly2DRect(shadowUV, 0, ROOM.width, 0, ROOM.depth);
  const tableShadowOnFloor: Vec3[] = shadowClipped.map(([x, z]) => ({ x, y: 0.0025, z }));

  return {
    active: panes.length > 0,
    rayDir,
    incidenceCos,
    panes,
    tableShadowOnFloor
  };
}

export function convexHull2D(points: ReadonlyArray<Vec2>): Vec2[] {
  if (points.length <= 3) return points.slice();
  const pts = points
    .slice()
    .sort((a, b) => (Math.abs(a.x - b.x) > 1e-6 ? a.x - b.x : a.y - b.y));

  const cross = (o: Vec2, a: Vec2, b: Vec2) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Vec2[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Vec2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}
