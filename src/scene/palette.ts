import { SolarPosition, LunarPosition, JstParts } from '../geo/astronomy';
import { WeatherState } from '../geo/weather';

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface ScenePalette {
  skyZenith: string;
  skyMid: string;
  skyHorizon: string;
  distantRidge: string;
  nearRidge: string;
  bayWater: string;
  foliageMain: string;
  foliageHighlight: string;
  isWinterBareTree: boolean;

  wallFar: string;
  wallRight: string;
  wallWindow: string;
  ceiling: string;
  dadoWood: string;
  floorBase: Rgb;
  woodFurnitureTop: string;
  woodFurnitureSide: string;
  woodFurnitureDark: string;

  sunlightColor: Rgb;
  directSunStrength: number;
  directMoonStrength: number;
  sunbeamBlurPx: number;
  ambientLevel: number;
  roomAtmosphereRgba: string;
  curtainFillRgba: string;
  curtainEdgeRgba: string;
  cityLightsAlpha: number;
  starAlpha: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp01(t);
}

function lerpRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp01(t);
  return {
    r: Math.round(lerp(a.r, b.r, k)),
    g: Math.round(lerp(a.g, b.g, k)),
    b: Math.round(lerp(a.b, b.b, k))
  };
}

export function rgbToCss(c: Rgb, alpha = 1): string {
  if (alpha >= 0.999) return `rgb(${c.r}, ${c.g}, ${c.b})`;
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha.toFixed(3)})`;
}

export function adjustRgb(c: Rgb, factor: number, tint?: Rgb, tintMix = 0): Rgb {
  let out: Rgb = {
    r: Math.max(0, Math.min(255, Math.round(c.r * factor))),
    g: Math.max(0, Math.min(255, Math.round(c.g * factor))),
    b: Math.max(0, Math.min(255, Math.round(c.b * factor)))
  };
  if (tint && tintMix > 0) {
    out = lerpRgb(out, tint, tintMix);
  }
  return out;
}

export function computeScenePalette(
  solar: SolarPosition,
  lunar: LunarPosition,
  weather: WeatherState,
  jst: JstParts
): ScenePalette {
  const alt = solar.altitudeDeg;
  const cloud = clamp01(weather.cloudCoverPct / 100);
  const isPrecip = weather.condition === 'rain' || weather.condition === 'snow';

  const nightToTwilight = clamp01((alt + 15) / 9);
  const twilightToCivil = clamp01((alt + 6) / 6.5);
  const lowToHighSun = clamp01((alt - 0.5) / 28);

  const nightZenith: Rgb = { r: 14, g: 21, b: 36 };
  const nightMid: Rgb = { r: 22, g: 31, b: 51 };
  const nightHoriz: Rgb = { r: 36, g: 45, b: 68 };

  const twilightZenith: Rgb = { r: 39, g: 56, b: 94 };
  const twilightMid: Rgb = { r: 88, g: 92, b: 130 };
  const twilightHoriz: Rgb = { r: 204, g: 130, b: 112 };

  const goldenZenith: Rgb = { r: 72, g: 114, b: 168 };
  const goldenMid: Rgb = { r: 158, g: 168, b: 192 };
  const goldenHoriz: Rgb = { r: 244, g: 184, b: 132 };

  const dayZenith: Rgb =
    jst.month >= 11 || jst.month <= 2
      ? { r: 88, g: 138, b: 194 }
      : { r: 66, g: 132, b: 204 };
  const dayMid: Rgb = { r: 144, g: 188, b: 228 };
  const dayHoriz: Rgb = { r: 216, g: 232, b: 244 };

  let zenith = lerpRgb(nightZenith, twilightZenith, nightToTwilight);
  zenith = lerpRgb(zenith, goldenZenith, twilightToCivil);
  zenith = lerpRgb(zenith, dayZenith, lowToHighSun);

  let mid = lerpRgb(nightMid, twilightMid, nightToTwilight);
  mid = lerpRgb(mid, goldenMid, twilightToCivil);
  mid = lerpRgb(mid, dayMid, lowToHighSun);

  let horiz = lerpRgb(nightHoriz, twilightHoriz, nightToTwilight);
  horiz = lerpRgb(horiz, goldenHoriz, twilightToCivil);
  horiz = lerpRgb(horiz, dayHoriz, lowToHighSun);

  if (solar.isTopographicShadow) {
    mid = lerpRgb(mid, { r: 120, g: 124, b: 162 }, 0.42);
    horiz = lerpRgb(horiz, { r: 222, g: 156, b: 124 }, 0.48);
  }

  const overcastLum = lerp(24, 186, clamp01((alt + 8) / 26));
  const overcastZenith: Rgb = {
    r: Math.round(overcastLum * 0.86),
    g: Math.round(overcastLum * 0.9),
    b: Math.round(overcastLum * 0.97)
  };
  const overcastHoriz: Rgb = {
    r: Math.round(overcastLum * 1.02),
    g: Math.round(overcastLum * 1.04),
    b: Math.round(overcastLum * 1.07)
  };
  const cloudMix = clamp01(cloud * 0.88 + (isPrecip ? 0.25 : 0));
  zenith = lerpRgb(zenith, overcastZenith, cloudMix);
  mid = lerpRgb(mid, lerpRgb(overcastZenith, overcastHoriz, 0.5), cloudMix);
  horiz = lerpRgb(horiz, overcastHoriz, cloudMix);

  const cloudTransmission = Math.pow(1 - clamp01(cloud * 0.96), 1.45) * (isPrecip ? 0.08 : 1);
  const rawSunAltFactor = solar.isAboveTopographicHorizon
    ? clamp01((alt - solar.horizonDeg) / 4.5) * clamp01((alt + 1) / 8)
    : 0;
  const directSunStrength = clamp01(rawSunAltFactor * cloudTransmission);

  const sunColorLow: Rgb = { r: 255, g: 186, b: 122 };
  const sunColorMid: Rgb = { r: 255, g: 230, b: 192 };
  const sunColorHigh: Rgb = { r: 255, g: 247, b: 232 };
  let sunlightColor = lerpRgb(sunColorLow, sunColorMid, clamp01(alt / 18));
  sunlightColor = lerpRgb(sunlightColor, sunColorHigh, clamp01((alt - 18) / 35));

  const nightDarkness = 1 - clamp01((alt + 4) / 6);
  const directMoonStrength =
    lunar.isAboveTopographicHorizon && nightDarkness > 0.2
      ? clamp01(
          nightDarkness *
            (0.18 + 0.82 * lunar.illumination) *
            clamp01(lunar.altitudeDeg / 18) *
            (1 - cloud * 0.9)
        )
      : 0;

  const skyDiffuse =
    0.11 +
    0.16 * nightToTwilight +
    0.27 * twilightToCivil +
    0.34 * lowToHighSun -
    cloud * 0.14 -
    (solar.isTopographicShadow ? 0.09 : 0);
  const ambientLevel = clamp01(skyDiffuse + directSunStrength * 0.14 + directMoonStrength * 0.05);

  let roomTint: Rgb = lerpRgb(
    { r: 34, g: 48, b: 78 },
    { r: 196, g: 208, b: 224 },
    clamp01((alt + 8) / 14)
  );
  if (directSunStrength > 0.05) {
    roomTint = lerpRgb(roomTint, sunlightColor, clamp01(directSunStrength * 0.65));
  } else if (cloud > 0.6 || isPrecip) {
    roomTint = lerpRgb(roomTint, { r: 158, g: 174, b: 192 }, 0.55);
  }

  const basePlaster: Rgb = { r: 228, g: 222, b: 207 };
  const wallFarRgb = adjustRgb(basePlaster, 0.2 + ambientLevel * 0.78, roomTint, 0.26);
  const wallRightRgb = adjustRgb(basePlaster, 0.17 + ambientLevel * 0.72, roomTint, 0.28);
  const wallWindowRgb = adjustRgb(basePlaster, 0.13 + ambientLevel * 0.58, roomTint, 0.32);
  const ceilingRgb = adjustRgb({ r: 218, g: 215, b: 206 }, 0.16 + ambientLevel * 0.68, roomTint, 0.25);

  const rawFloor: Rgb = { r: 162, g: 121, b: 84 };
  const floorBase = adjustRgb(rawFloor, 0.18 + ambientLevel * 0.82, roomTint, 0.2);
  const dadoRgb = adjustRgb({ r: 132, g: 96, b: 68 }, 0.18 + ambientLevel * 0.78, roomTint, 0.2);

  const woodTopRgb = adjustRgb({ r: 178, g: 136, b: 95 }, 0.2 + ambientLevel * 0.82, roomTint, 0.18);
  const woodSideRgb = adjustRgb({ r: 138, g: 100, b: 69 }, 0.18 + ambientLevel * 0.76, roomTint, 0.22);
  const woodDarkRgb = adjustRgb({ r: 96, g: 69, b: 48 }, 0.16 + ambientLevel * 0.72, roomTint, 0.24);

  const ridgeBase = lerpRgb({ r: 18, g: 26, b: 44 }, { r: 92, g: 118, b: 146 }, clamp01((alt + 6) / 22));
  const distantRidgeRgb = lerpRgb(ridgeBase, horiz, 0.44 + cloud * 0.22);
  const nearRidgeRgb = lerpRgb(
    lerpRgb({ r: 15, g: 22, b: 36 }, { r: 64, g: 86, b: 98 }, clamp01((alt + 6) / 22)),
    horiz,
    0.2
  );
  const bayWaterRgb = lerpRgb(horiz, mid, 0.35);

  const md = jst.month * 100 + jst.day;
  let foliageRaw: Rgb;
  let foliageHiRaw: Rgb;
  let isWinterBareTree = false;
  if (md >= 324 && md <= 414) {
    foliageRaw = { r: 196, g: 154, b: 164 };
    foliageHiRaw = { r: 238, g: 204, b: 212 };
  } else if (md >= 415 && md <= 930) {
    foliageRaw = { r: 68, g: 104, b: 74 };
    foliageHiRaw = { r: 112, g: 152, b: 102 };
  } else if (md >= 1001 && md <= 1130) {
    foliageRaw = { r: 138, g: 92, b: 58 };
    foliageHiRaw = { r: 192, g: 132, b: 76 };
  } else {
    foliageRaw = { r: 74, g: 76, b: 82 };
    foliageHiRaw = { r: 104, g: 108, b: 114 };
    isWinterBareTree = true;
  }
  const extLight = 0.16 + clamp01((alt + 7) / 24) * 0.84 * (1 - cloud * 0.3);
  const foliageMain = rgbToCss(adjustRgb(foliageRaw, extLight, horiz, 0.18));
  const foliageHighlight = rgbToCss(adjustRgb(foliageHiRaw, extLight, sunlightColor, directSunStrength * 0.35));

  const curtainLum = Math.round(lerp(56, 250, clamp01(ambientLevel * 0.95 + directSunStrength * 0.25)));
  const curtainRgb = lerpRgb(
    { r: curtainLum, g: curtainLum, b: Math.min(255, curtainLum + 8) },
    sunlightColor,
    directSunStrength * 0.28
  );

  const sunbeamBlurPx = Math.round(2 + cloud * 22 + (1 - clamp01(alt / 15)) * 4);
  const cityLightsAlpha = clamp01((-alt + 2) / 10) * (weather.condition === 'fog' ? 0.35 : 0.85);
  const starAlpha = clamp01((-alt - 5) / 11) * (1 - cloud) * (isPrecip ? 0 : 1);

  return {
    skyZenith: rgbToCss(zenith),
    skyMid: rgbToCss(mid),
    skyHorizon: rgbToCss(horiz),
    distantRidge: rgbToCss(distantRidgeRgb),
    nearRidge: rgbToCss(nearRidgeRgb),
    bayWater: rgbToCss(bayWaterRgb),
    foliageMain,
    foliageHighlight,
    isWinterBareTree,

    wallFar: rgbToCss(wallFarRgb),
    wallRight: rgbToCss(wallRightRgb),
    wallWindow: rgbToCss(wallWindowRgb),
    ceiling: rgbToCss(ceilingRgb),
    dadoWood: rgbToCss(dadoRgb),
    floorBase,
    woodFurnitureTop: rgbToCss(woodTopRgb),
    woodFurnitureSide: rgbToCss(woodSideRgb),
    woodFurnitureDark: rgbToCss(woodDarkRgb),

    sunlightColor,
    directSunStrength,
    directMoonStrength,
    sunbeamBlurPx,
    ambientLevel,
    roomAtmosphereRgba: rgbToCss(roomTint, 0.08 + (1 - ambientLevel) * 0.14),
    curtainFillRgba: rgbToCss(curtainRgb, 0.56 + directSunStrength * 0.14),
    curtainEdgeRgba: rgbToCss(curtainRgb, 0.82),
    cityLightsAlpha,
    starAlpha
  };
}
