import { formatJstParts, getLunarPosition, getSolarPosition } from './geo/astronomy';
import {
  createFallbackWeather,
  createOverrideWeather,
  estimateSeasonalTemperatureC,
  fetchNishinomiyaWeather,
  WeatherCondition,
  WeatherState
} from './geo/weather';
import { ClubroomRenderer } from './scene/renderer';
import { ClubroomSoundscape } from './audio/soundscape';
import { HudControls } from './ui/controls';

const WEATHER_POLL_INTERVAL_MS = 15 * 60 * 1000;
const ACTIVE_FRAME_INTERVAL_MS = 1000 / 30;

function bootstrap(): void {
  const canvas = document.getElementById('room-canvas') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('#room-canvas element missing');

  const renderer = new ClubroomRenderer(canvas);
  const soundscape = new ClubroomSoundscape();

  // Respect OS reduced-motion preference on startup
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let motionPaused = reducedMotionQuery.matches;

  let isLiveTime = true;
  let simulatedDate: Date = new Date();
  let activePresetId: string | null = 'live';

  let liveWeather: WeatherState = createFallbackWeather(new Date());
  let weatherOverride: 'live' | WeatherCondition = 'live';

  const getActiveDate = (): Date => (isLiveTime ? new Date() : simulatedDate);
  const getActiveWeather = (date: Date): WeatherState => {
    if (weatherOverride !== 'live') {
      return createOverrideWeather(weatherOverride, date, liveWeather, isLiveTime);
    }
    if (isLiveTime) return liveWeather;
    // When inspecting another date/season with live weather mode, adapt temperature seasonally
    const sameDay =
      formatJstParts(date).dateInputString === formatJstParts(new Date()).dateInputString;
    return sameDay
      ? liveWeather
      : { ...liveWeather, temperatureC: estimateSeasonalTemperatureC(date) };
  };

  const hud = new HudControls({
    onSelectLiveTime: () => {
      isLiveTime = true;
      activePresetId = 'live';
      tickFrame(performance.now(), true);
    },
    onSelectSimulatedDate: (date: Date, presetId?: string) => {
      isLiveTime = false;
      simulatedDate = date;
      activePresetId = presetId ?? null;
      tickFrame(performance.now(), true);
    },
    onSelectWeatherOverride: (override) => {
      weatherOverride = override;
      tickFrame(performance.now(), true);
    },
    onToggleAudio: async () => {
      return soundscape.toggle();
    },
    onToggleMotionPause: () => {
      motionPaused = !motionPaused;
      tickFrame(performance.now(), true);
      return motionPaused;
    },
    onBeforeOpenSurvey: () => {
      tickFrame(performance.now(), true);
    }
  });

  hud.syncMotionButtonLabel(motionPaused);
  reducedMotionQuery.addEventListener('change', (e) => {
    motionPaused = e.matches;
    hud.syncMotionButtonLabel(motionPaused);
    tickFrame(performance.now(), true);
  });

  // Fetch live Nishinomiya weather immediately and every 15 minutes
  const refreshLiveWeather = async () => {
    liveWeather = await fetchNishinomiyaWeather(new Date());
    tickFrame(performance.now(), true);
  };
  void refreshLiveWeather();
  window.setInterval(() => {
    void refreshLiveWeather();
  }, WEATHER_POLL_INTERVAL_MS);

  window.addEventListener('resize', () => {
    renderer.resize();
    tickFrame(performance.now(), true);
  });

  const startPerf = performance.now();
  let lastHudSyncMs = -9999;

  function tickFrame(nowPerf: number, forceHud = false): void {
    const date = getActiveDate();
    const jst = formatJstParts(date);
    const solar = getSolarPosition(date);
    const lunar = getLunarPosition(date);
    const weather = getActiveWeather(date);

    renderer.render({
      date,
      jst,
      solar,
      lunar,
      weather,
      elapsedSec: (nowPerf - startPerf) / 1000,
      motionPaused
    });

    soundscape.update(weather, solar, jst);

    if (forceHud || nowPerf - lastHudSyncMs > 500) {
      lastHudSyncMs = nowPerf;
      hud.updateTelemetry(date, jst, solar, lunar, weather, isLiveTime, activePresetId);
    }
  }

  // Frame pacing: the room is an ambient scene, so cap motion at ~30 fps, and when
  // motion is paused only repaint once per wall-clock second (for the clock hand).
  let lastFrameMs = -Infinity;
  let lastPaintedSecond = -1;

  function animationLoop(nowPerf: number): void {
    if (!document.hidden) {
      if (motionPaused) {
        const second = Math.floor(Date.now() / 1000);
        if (second !== lastPaintedSecond) {
          lastPaintedSecond = second;
          lastFrameMs = nowPerf;
          tickFrame(nowPerf, false);
        }
      } else if (nowPerf - lastFrameMs >= ACTIVE_FRAME_INTERVAL_MS - 2) {
        lastFrameMs = nowPerf;
        tickFrame(nowPerf, false);
      }
    }
    window.requestAnimationFrame(animationLoop);
  }

  tickFrame(performance.now(), true);
  window.requestAnimationFrame(animationLoop);
}

bootstrap();
