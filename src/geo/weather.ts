import { SITE } from './site';
import { formatJstParts } from './astronomy';

export type WeatherCondition =
  | 'clear'
  | 'partly-cloudy'
  | 'overcast'
  | 'fog'
  | 'rain'
  | 'snow';

export interface WeatherState {
  condition: WeatherCondition;
  labelJa: string;
  temperatureC: number;
  humidityPct: number;
  cloudCoverPct: number; // 0..100
  windSpeedKmh: number;
  windDirectionDeg: number;
  windCompass: string;
  precipitationMm: number;
  directRadiationWm2: number;
  diffuseRadiationWm2: number;
  source: 'live' | 'fallback' | 'override';
  updatedAtIso: string;
}

export interface WeatherOptics {
  /** Normalized total cloud fraction 0..1 */
  cloudCover: number;
  /** Direct solar beam transmission 0..1 (1.0 clear, ~0.15 overcast, ~0.06 rain/snow) */
  directFactor: number;
  /** Rain intensity 0..1 */
  rainIntensity: number;
  /** Snow intensity 0..1 */
  snowIntensity: number;
  /** Atmospheric haze / fog 0..1 */
  haze: number;
  /** Wind speed in m/s */
  windSpeedMs: number;
  /** Cosine of wind direction relative to window normal (+1 blowing straight into window) */
  windIntoWindow: number;
}

export function computeWeatherOptics(weather: WeatherState): WeatherOptics {
  const cloudCover = Math.max(0, Math.min(1, weather.cloudCoverPct / 100));
  const windSpeedMs = Math.max(0, weather.windSpeedKmh / 3.6);
  const windIntoWindow = Math.cos(
    ((weather.windDirectionDeg - SITE.windowAzimuthDeg) * Math.PI) / 180
  );

  let rainIntensity = 0;
  let snowIntensity = 0;
  let haze = 0.08 + cloudCover * 0.16;
  let directFactor = Math.max(0.1, 1 - Math.pow(cloudCover, 1.35) * 0.85);

  if (weather.condition === 'rain') {
    rainIntensity = Math.max(0.42, Math.min(1, 0.35 + weather.precipitationMm * 0.16));
    directFactor = Math.min(directFactor, 0.08);
    haze = Math.max(haze, 0.55);
  } else if (weather.condition === 'snow') {
    snowIntensity = Math.max(0.45, Math.min(1, 0.4 + weather.precipitationMm * 0.18));
    directFactor = Math.min(directFactor, 0.11);
    haze = Math.max(haze, 0.58);
  } else if (weather.condition === 'fog') {
    directFactor = Math.min(directFactor, 0.09);
    haze = 0.88;
  } else if (weather.condition === 'overcast') {
    directFactor = Math.min(directFactor, 0.18);
    haze = Math.max(haze, 0.36);
  } else if (weather.condition === 'partly-cloudy') {
    directFactor = Math.max(0.45, Math.min(0.82, 1 - cloudCover * 0.55));
  } else {
    directFactor = Math.max(0.88, 1 - cloudCover * 0.25);
  }

  return {
    cloudCover,
    directFactor,
    rainIntensity,
    snowIntensity,
    haze: Math.max(0, Math.min(1, haze)),
    windSpeedMs,
    windIntoWindow
  };
}

const CACHE_KEY = 'nagato_uk_nishinomiya_weather_v1';
const CACHE_TTL_MS = 15 * 60 * 1000;

const COMPASS_16 = [
  'N', 'NNE', 'NE', 'ENE',
  'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW',
  'W', 'WNW', 'NW', 'NNW'
] as const;

export function degreesToCompass(deg: number): string {
  const norm = ((deg % 360) + 360) % 360;
  return COMPASS_16[Math.round(norm / 22.5) % 16];
}

export function mapWmoCode(
  code: number,
  cloudCoverPct: number,
  snowfallCm: number
): { condition: WeatherCondition; labelJa: string } {
  if (snowfallCm > 0 || (code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { condition: 'snow', labelJa: '雪' };
  }
  if (
    (code >= 51 && code <= 67) ||
    (code >= 80 && code <= 82) ||
    (code >= 95 && code <= 99)
  ) {
    return { condition: 'rain', labelJa: code >= 95 ? '雷雨' : '雨' };
  }
  if (code === 45 || code === 48) {
    return { condition: 'fog', labelJa: '霧' };
  }
  if (code === 3 || cloudCoverPct >= 78) {
    return { condition: 'overcast', labelJa: '曇' };
  }
  if (code === 1 || code === 2 || cloudCoverPct >= 24) {
    return { condition: 'partly-cloudy', labelJa: '薄曇' };
  }
  return { condition: 'clear', labelJa: cloudCoverPct <= 10 ? '快晴' : '晴' };
}

/**
 * Seasonal Nishinomiya baseline temperature if offline or simulating an override.
 */
export function estimateSeasonalTemperatureC(date: Date): number {
  const jst = formatJstParts(date);
  const seasonalMean: Record<number, number> = {
    1: 5.4,
    2: 6.2,
    3: 9.8,
    4: 15.2,
    5: 20.1,
    6: 23.6,
    7: 27.5,
    8: 28.8,
    9: 24.9,
    10: 18.9,
    11: 13.1,
    12: 7.6
  };
  const base = seasonalMean[jst.month] ?? 16.0;
  // Diurnal swing +/- 3.4°C peaking around 14:30 JST, adjusted for 202m Kurakuen elevation (-1.2°C)
  const hourFrac = jst.minutesOfDay / 60;
  const diurnal = -3.4 * Math.cos(((hourFrac - 2.5) / 24) * Math.PI * 2);
  return Math.round((base - 1.2 + diurnal) * 10) / 10;
}

export function createFallbackWeather(date: Date): WeatherState {
  return {
    condition: 'clear',
    labelJa: '晴',
    temperatureC: estimateSeasonalTemperatureC(date),
    humidityPct: 58,
    cloudCoverPct: 14,
    windSpeedKmh: 7.5,
    windDirectionDeg: 205,
    windCompass: 'SSW',
    precipitationMm: 0,
    directRadiationWm2: 420,
    diffuseRadiationWm2: 95,
    source: 'fallback',
    updatedAtIso: new Date().toISOString()
  };
}

export function createOverrideWeather(
  condition: WeatherCondition,
  date: Date,
  baseLive?: WeatherState | null,
  useLiveTemperature = false
): WeatherState {
  const tempBase =
    useLiveTemperature && baseLive ? baseLive.temperatureC : estimateSeasonalTemperatureC(date);
  const presets: Record<
    WeatherCondition,
    { labelJa: string; cloud: number; wind: number; precip: number; tempAdj: number }
  > = {
    clear: { labelJa: '快晴', cloud: 5, wind: 6.5, precip: 0, tempAdj: 0 },
    'partly-cloudy': { labelJa: '薄曇', cloud: 42, wind: 8.5, precip: 0, tempAdj: -0.4 },
    overcast: { labelJa: '曇', cloud: 88, wind: 9.5, precip: 0, tempAdj: -1.1 },
    fog: { labelJa: '霧', cloud: 92, wind: 4.0, precip: 0, tempAdj: -1.5 },
    rain: { labelJa: '雨', cloud: 95, wind: 13.5, precip: 2.8, tempAdj: -2.2 },
    snow: { labelJa: '雪', cloud: 90, wind: 10.0, precip: 1.4, tempAdj: -6.0 }
  };
  const p = presets[condition];
  const temp =
    condition === 'snow'
      ? Math.min(1.2, Math.round((tempBase + p.tempAdj) * 10) / 10)
      : Math.round((tempBase + p.tempAdj) * 10) / 10;

  return {
    condition,
    labelJa: p.labelJa,
    temperatureC: temp,
    humidityPct: condition === 'rain' ? 88 : condition === 'clear' ? 48 : 68,
    cloudCoverPct: p.cloud,
    windSpeedKmh: p.wind,
    windDirectionDeg: baseLive?.windDirectionDeg ?? 215,
    windCompass: degreesToCompass(baseLive?.windDirectionDeg ?? 215),
    precipitationMm: p.precip,
    directRadiationWm2: p.cloud > 80 ? 35 : 540,
    diffuseRadiationWm2: p.cloud > 80 ? 150 : 90,
    source: 'override',
    updatedAtIso: new Date().toISOString()
  };
}

export async function fetchNishinomiyaWeather(dateForFallback = new Date()): Promise<WeatherState> {
  try {
    if (typeof sessionStorage !== 'undefined') {
      const cachedRaw = sessionStorage.getItem(CACHE_KEY);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw) as { ts: number; state: WeatherState };
        if (Date.now() - parsed.ts < CACHE_TTL_MS && parsed.state) {
          return parsed.state;
        }
      }
    }
  } catch {
    // Ignore storage access errors
  }

  const params = new URLSearchParams({
    latitude: String(SITE.lat),
    longitude: String(SITE.lon),
    current: [
      'temperature_2m',
      'relative_humidity_2m',
      'apparent_temperature',
      'is_day',
      'precipitation',
      'rain',
      'showers',
      'snowfall',
      'weather_code',
      'cloud_cover',
      'wind_speed_10m',
      'wind_direction_10m',
      'shortwave_radiation',
      'direct_radiation',
      'diffuse_radiation'
    ].join(','),
    timezone: SITE.timeZone
  });

  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params.toString()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const cur = data?.current;
    if (!cur) throw new Error('Missing current block');

    const cloud = Number(cur.cloud_cover ?? 15);
    const code = Number(cur.weather_code ?? 0);
    const snowfall = Number(cur.snowfall ?? 0);
    const mapped = mapWmoCode(code, cloud, snowfall);
    const windDir = Number(cur.wind_direction_10m ?? 200);

    const state: WeatherState = {
      condition: mapped.condition,
      labelJa: mapped.labelJa,
      temperatureC: Math.round(Number(cur.temperature_2m ?? 15) * 10) / 10,
      humidityPct: Math.round(Number(cur.relative_humidity_2m ?? 60)),
      cloudCoverPct: Math.max(0, Math.min(100, cloud)),
      windSpeedKmh: Math.round(Number(cur.wind_speed_10m ?? 6) * 10) / 10,
      windDirectionDeg: windDir,
      windCompass: degreesToCompass(windDir),
      precipitationMm: Number(cur.precipitation ?? 0),
      directRadiationWm2: Number(cur.direct_radiation ?? 0),
      diffuseRadiationWm2: Number(cur.diffuse_radiation ?? 0),
      source: 'live',
      updatedAtIso: new Date().toISOString()
    };

    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), state }));
      }
    } catch {
      // Ignore storage quota errors
    }

    return state;
  } catch {
    return createFallbackWeather(dateForFallback);
  }
}
