import { SITE, getHorizonElevation } from './site';

export type SkyPhase =
  | 'night'
  | 'astronomical-twilight'
  | 'nautical-twilight'
  | 'civil-twilight'
  | 'mountain-shadow'
  | 'golden-hour'
  | 'day';

export interface SolarPosition {
  altitudeDeg: number;
  azimuthDeg: number;
  declinationDeg: number;
  hourAngleDeg: number;
  horizonDeg: number;
  isAboveAstronomicalHorizon: boolean;
  isAboveTopographicHorizon: boolean;
  isTopographicShadow: boolean;
  phase: SkyPhase;
}

export interface LunarPosition {
  altitudeDeg: number;
  azimuthDeg: number;
  illumination: number;
  waxingSign: number;
  phaseNameJa: string;
  isAboveTopographicHorizon: boolean;
}

export interface JstParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dateInputString: string;
  displayDateTime: string;
  minutesOfDay: number;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function wrap360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function wrap180(deg: number): number {
  const d = wrap360(deg);
  return d > 180 ? d - 360 : d;
}

function toJulianDate(date: Date): number {
  return date.getTime() / 86400000 + 2440587.5;
}

function atmosphericRefractionDeg(trueAltDeg: number): number {
  if (trueAltDeg > 85) return 0;
  const te = Math.tan(trueAltDeg * DEG2RAD);
  let refractionArcsec = 0;
  if (trueAltDeg > 5) {
    refractionArcsec = 58.1 / te - 0.07 / (te * te * te) + 0.000086 / Math.pow(te, 5);
  } else if (trueAltDeg > -0.575) {
    refractionArcsec =
      1735.0 +
      trueAltDeg * (-518.2 + trueAltDeg * (103.4 + trueAltDeg * (-12.79 + trueAltDeg * 0.711)));
  } else {
    refractionArcsec = -20.774 / te;
  }
  return refractionArcsec / 3600;
}

export function getSolarPosition(
  date: Date,
  latDeg: number = SITE.lat,
  lonDeg: number = SITE.lon
): SolarPosition {
  const jd = toJulianDate(date);
  const T = (jd - 2451545.0) / 36525.0;

  const L0 = wrap360(280.46646 + T * (36000.76983 + 0.0003032 * T));
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const Mrad = M * DEG2RAD;

  const C =
    Math.sin(Mrad) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mrad) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mrad) * 0.000289;

  const sunTrueLon = L0 + C;
  const omega = 125.04 - 1934.136 * T;
  const lambda = (sunTrueLon - 0.00569 - 0.00478 * Math.sin(omega * DEG2RAD)) * DEG2RAD;

  const eps0 =
    23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = (eps0 + 0.00256 * Math.cos(omega * DEG2RAD)) * DEG2RAD;

  const alpha = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const delta = Math.asin(Math.sin(eps) * Math.sin(lambda));

  const gmst = wrap360(
    280.46061837 +
      360.98564736629 * (jd - 2451545.0) +
      0.000387933 * T * T -
      (T * T * T) / 38710000.0
  );
  const lst = gmst + lonDeg;
  const hourAngleDeg = wrap180(lst - alpha * RAD2DEG);
  const H = hourAngleDeg * DEG2RAD;
  const phi = latDeg * DEG2RAD;

  const east = -Math.cos(delta) * Math.sin(H);
  const north = Math.sin(delta) * Math.cos(phi) - Math.cos(delta) * Math.sin(phi) * Math.cos(H);
  const up = Math.sin(delta) * Math.sin(phi) + Math.cos(delta) * Math.cos(phi) * Math.cos(H);

  const trueAltDeg = Math.asin(Math.max(-1, Math.min(1, up))) * RAD2DEG;
  const altitudeDeg = trueAltDeg + atmosphericRefractionDeg(trueAltDeg);
  const azimuthDeg = wrap360(Math.atan2(east, north) * RAD2DEG);

  const horizonDeg = getHorizonElevation(azimuthDeg);
  const isAboveAstronomicalHorizon = altitudeDeg > -0.833;
  const isAboveTopographicHorizon = altitudeDeg > horizonDeg;
  const isTopographicShadow = isAboveAstronomicalHorizon && !isAboveTopographicHorizon;

  let phase: SkyPhase;
  if (altitudeDeg <= -18) {
    phase = 'night';
  } else if (altitudeDeg <= -12) {
    phase = 'astronomical-twilight';
  } else if (altitudeDeg <= -6) {
    phase = 'nautical-twilight';
  } else if (!isAboveAstronomicalHorizon) {
    phase = 'civil-twilight';
  } else if (isTopographicShadow) {
    phase = 'mountain-shadow';
  } else if (altitudeDeg - Math.max(0, horizonDeg) < 9.5 || altitudeDeg < 11) {
    phase = 'golden-hour';
  } else {
    phase = 'day';
  }

  return {
    altitudeDeg,
    azimuthDeg,
    declinationDeg: delta * RAD2DEG,
    hourAngleDeg,
    horizonDeg,
    isAboveAstronomicalHorizon,
    isAboveTopographicHorizon,
    isTopographicShadow,
    phase
  };
}

export function getLunarPosition(
  date: Date,
  latDeg: number = SITE.lat,
  lonDeg: number = SITE.lon
): LunarPosition {
  const jd = toJulianDate(date);
  const T = (jd - 2451545.0) / 36525.0;

  const Lp = wrap360(218.3164477 + 481267.88123421 * T);
  const D = wrap360(297.8501921 + 445267.1114034 * T);
  const M = wrap360(357.5291092 + 35999.0502909 * T);
  const Mp = wrap360(134.9633964 + 477198.8675055 * T);
  const F = wrap360(93.272095 + 483202.0175233 * T);

  const lonEclDeg =
    Lp +
    6.288774 * Math.sin(Mp * DEG2RAD) +
    1.274027 * Math.sin((2 * D - Mp) * DEG2RAD) +
    0.658314 * Math.sin(2 * D * DEG2RAD) +
    0.213618 * Math.sin(2 * Mp * DEG2RAD) -
    0.185116 * Math.sin(M * DEG2RAD) -
    0.114332 * Math.sin(2 * F * DEG2RAD);

  const latEclDeg =
    5.128122 * Math.sin(F * DEG2RAD) +
    0.280602 * Math.sin((Mp + F) * DEG2RAD) +
    0.277693 * Math.sin((Mp - F) * DEG2RAD) +
    0.173237 * Math.sin((2 * D - F) * DEG2RAD);

  const eps = 23.439291 * DEG2RAD;
  const lam = lonEclDeg * DEG2RAD;
  const bet = latEclDeg * DEG2RAD;

  const sinDec = Math.sin(bet) * Math.cos(eps) + Math.cos(bet) * Math.sin(eps) * Math.sin(lam);
  const delta = Math.asin(Math.max(-1, Math.min(1, sinDec)));
  const alpha = Math.atan2(
    Math.sin(lam) * Math.cos(eps) - Math.tan(bet) * Math.sin(eps),
    Math.cos(lam)
  );

  const gmst = wrap360(
    280.46061837 + 360.98564736629 * (jd - 2451545.0) + 0.000387933 * T * T
  );
  const lst = gmst + lonDeg;
  const H = wrap180(lst - alpha * RAD2DEG) * DEG2RAD;
  const phi = latDeg * DEG2RAD;

  const east = -Math.cos(delta) * Math.sin(H);
  const north = Math.sin(delta) * Math.cos(phi) - Math.cos(delta) * Math.sin(phi) * Math.cos(H);
  const up = Math.sin(delta) * Math.sin(phi) + Math.cos(delta) * Math.cos(phi) * Math.cos(H);

  const altitudeDeg = Math.asin(Math.max(-1, Math.min(1, up))) * RAD2DEG;
  const azimuthDeg = wrap360(Math.atan2(east, north) * RAD2DEG);
  const horizonDeg = getHorizonElevation(azimuthDeg);

  const phaseAngle = wrap360(D);
  const illumination = (1 - Math.cos(phaseAngle * DEG2RAD)) / 2;
  const waxingSign = phaseAngle < 180 ? 1 : -1;

  let phaseNameJa = '月';
  if (illumination < 0.04) phaseNameJa = '新月';
  else if (illumination > 0.96) phaseNameJa = '満月';
  else if (waxingSign > 0) {
    phaseNameJa = illumination < 0.42 ? '三日月' : illumination < 0.58 ? '上弦' : '十三夜';
  } else {
    phaseNameJa = illumination > 0.58 ? '寝待月' : illumination > 0.42 ? '下弦' : '有明月';
  }

  return {
    altitudeDeg,
    azimuthDeg,
    illumination,
    waxingSign,
    phaseNameJa,
    isAboveTopographicHorizon: altitudeDeg > horizonDeg
  };
}

const jstFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: SITE.timeZone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

export function formatJstParts(date: Date): JstParts {
  const parts = jstFormatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = Number(map.hour);
  const minute = Number(map.minute);
  const second = Number(map.second);
  const pad = (n: number) => String(n).padStart(2, '0');

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateInputString: `${year}-${pad(month)}-${pad(day)}`,
    displayDateTime: `${year}.${pad(month)}.${pad(day)} ${pad(hour)}:${pad(minute)}`,
    minutesOfDay: hour * 60 + minute
  };
}

export function createDateFromJst(dateStr: string, minutesOfDay: number, seconds = 0): Date {
  const clamped = Math.max(0, Math.min(1439, Math.floor(minutesOfDay)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  const ss = String(Math.floor(seconds)).padStart(2, '0');
  return new Date(`${dateStr}T${hh}:${mm}:${ss}+09:00`);
}
