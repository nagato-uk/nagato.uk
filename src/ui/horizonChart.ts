import { SITE, getHorizonElevation } from '../geo/site';
import { createDateFromJst, formatJstParts, getSolarPosition, SolarPosition } from '../geo/astronomy';

/**
 * Renders a live 360° (50°..320° daylight sector) topographic horizon & solar trajectory SVG chart
 * inside the Geographical Survey dialog.
 */
export function renderHorizonChartSvg(date: Date, currentSolar: SolarPosition): string {
  const jst = formatJstParts(date);
  const W = 640;
  const H = 230;
  const padL = 42;
  const padR = 18;
  const padT = 18;
  const padB = 32;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const azMin = 50;
  const azMax = 320;
  const altMin = -6;
  const altMax = 84;

  const xOf = (az: number) => padL + ((az - azMin) / (azMax - azMin)) * plotW;
  const yOf = (alt: number) => padT + (1 - (alt - altMin) / (altMax - altMin)) * plotH;

  // Window direct-sunlight acceptance sector: 192.3° +/- 90° => 102.3° .. 282.3°
  const winAz0 = SITE.windowAzimuthDeg - 90; // 102.3°
  const winAz1 = SITE.windowAzimuthDeg + 90; // 282.3°
  const winX0 = xOf(winAz0);
  const winX1 = xOf(winAz1);
  const winNormX = xOf(SITE.windowAzimuthDeg);

  // Topographic DEM ridge path
  const ridgeCoords: string[] = [];
  for (let az = azMin; az <= azMax; az += 3) {
    const elev = getHorizonElevation(az);
    ridgeCoords.push(`${xOf(az).toFixed(1)},${yOf(elev).toFixed(1)}`);
  }
  const ridgePoly = [
    `${xOf(azMin).toFixed(1)},${yOf(altMin).toFixed(1)}`,
    ...ridgeCoords,
    `${xOf(azMax).toFixed(1)},${yOf(altMin).toFixed(1)}`
  ].join(' ');

  // Selected date's solar trajectory sampled every 12 minutes across 04:20..20:00 JST
  const sunSegments: string[][] = [];
  let curSeg: string[] = [];
  for (let mins = 260; mins <= 1200; mins += 12) {
    const sampleDate = createDateFromJst(jst.dateInputString, mins);
    const sp = getSolarPosition(sampleDate);
    if (sp.azimuthDeg >= azMin && sp.azimuthDeg <= azMax && sp.altitudeDeg >= altMin) {
      const pt = `${xOf(sp.azimuthDeg).toFixed(1)},${yOf(sp.altitudeDeg).toFixed(1)}`;
      if (
        curSeg.length > 0 &&
        Math.abs(sp.azimuthDeg - Number(curSeg[curSeg.length - 1].split(',')[0])) > 260
      ) {
        sunSegments.push(curSeg);
        curSeg = [pt];
      } else {
        curSeg.push(pt);
      }
    } else if (curSeg.length > 0) {
      sunSegments.push(curSeg);
      curSeg = [];
    }
  }
  if (curSeg.length > 1) sunSegments.push(curSeg);

  const sunPathsSvg = sunSegments
    .filter((s) => s.length > 1)
    .map(
      (seg) =>
        `<polyline points="${seg.join(' ')}" fill="none" stroke="#e9b96e" stroke-width="1.8" stroke-dasharray="4 3" opacity="0.85" />`
    )
    .join('');

  // Current sun marker if inside chart bounds
  let sunMarkerSvg = '';
  if (
    currentSolar.azimuthDeg >= azMin &&
    currentSolar.azimuthDeg <= azMax &&
    currentSolar.altitudeDeg >= altMin &&
    currentSolar.altitudeDeg <= altMax
  ) {
    const sx = xOf(currentSolar.azimuthDeg).toFixed(1);
    const sy = yOf(currentSolar.altitudeDeg).toFixed(1);
    const fillCol = currentSolar.isAboveTopographicHorizon
      ? '#ffd584'
      : currentSolar.isTopographicShadow
        ? '#d07d6a'
        : '#6b7c9c';
    sunMarkerSvg = `
      <circle cx="${sx}" cy="${sy}" r="8" fill="${fillCol}" opacity="0.24" />
      <circle cx="${sx}" cy="${sy}" r="4.2" fill="${fillCol}" stroke="#141a26" stroke-width="1.2" />
    `;
  }

  const yZero = yOf(0).toFixed(1);
  const altTicks = [0, 20, 40, 60, 80];
  const azTicks: Array<{ az: number; label: string }> = [
    { az: 90, label: '90° 東' },
    { az: 135, label: '135° 南東' },
    { az: 180, label: '180° 南(大阪湾)' },
    { az: 225, label: '225° 南西' },
    { az: 262, label: '262° 西' },
    { az: 300, label: '300° 六甲稜線' }
  ];

  return `
<svg class="horizon-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="西宮北高校360度地形稜線と太陽軌跡グラフ">
  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#111723" rx="4" />

  <!-- Window direct-sunlight acceptance zone (102.3° .. 282.3°) -->
  <rect x="${winX0.toFixed(1)}" y="${padT}" width="${(winX1 - winX0).toFixed(1)}" height="${plotH}" fill="#d7c39c" opacity="0.07" />
  <line x1="${winNormX.toFixed(1)}" y1="${padT}" x2="${winNormX.toFixed(1)}" y2="${padT + plotH}" stroke="#d7c39c" stroke-width="1" stroke-dasharray="2 3" opacity="0.45" />
  <text x="${(winNormX + 4).toFixed(1)}" y="${padT + 13}" fill="#c8ba9e" font-size="10" font-family="monospace">窓法線 192.3°</text>

  <!-- Horizontal altitude grid lines -->
  ${altTicks
    .map((alt) => {
      const y = yOf(alt).toFixed(1);
      return `
        <line x1="${padL}" y1="${y}" x2="${padL + plotW}" y2="${y}" stroke="${alt === 0 ? '#51617d' : '#232d40'}" stroke-width="${alt === 0 ? '1.1' : '0.8'}" />
        <text x="${padL - 6}" y="${Number(y) + 3.5}" fill="#8a96ab" font-size="10" text-anchor="end" font-family="monospace">${alt}°</text>
      `;
    })
    .join('')}

  <!-- Vertical azimuth ticks -->
  ${azTicks
    .map((t) => {
      const x = xOf(t.az).toFixed(1);
      return `
        <line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" stroke="#1e2738" stroke-width="0.8" />
        <text x="${x}" y="${H - 10}" fill="#8e9bb0" font-size="10" text-anchor="middle">${t.label}</text>
      `;
    })
    .join('')}

  <!-- Solar trajectory -->
  ${sunPathsSvg}

  <!-- Real DEM Topographic Horizon Silhouette (drawn over trajectory to visualize Rokko sunset occlusion) -->
  <polygon points="${ridgePoly}" fill="#263349" opacity="0.88" />
  <polyline points="${ridgeCoords.join(' ')}" fill="none" stroke="#7d95b8" stroke-width="1.5" />

  <!-- Zero-degree astronomical horizon reference -->
  <line x1="${padL}" y1="${yZero}" x2="${padL + plotW}" y2="${yZero}" stroke="#6c7f9e" stroke-width="0.8" stroke-dasharray="3 3" opacity="0.6" />

  <!-- Current Sun Marker -->
  ${sunMarkerSvg}
</svg>`.trim();
}
