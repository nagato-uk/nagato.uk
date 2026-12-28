import { TIME_PRESETS } from '../geo/site';
import {
  createDateFromJst,
  formatJstParts,
  JstParts,
  LunarPosition,
  SolarPosition
} from '../geo/astronomy';
import { WeatherCondition, WeatherState } from '../geo/weather';
import { renderHorizonChartSvg } from './horizonChart';

export interface AppControllerCallbacks {
  onSelectLiveTime: () => void;
  onSelectSimulatedDate: (date: Date, presetId?: string) => void;
  onSelectWeatherOverride: (override: 'live' | WeatherCondition) => void;
  onToggleAudio: () => Promise<boolean>;
  onToggleMotionPause: () => boolean;
  onBeforeOpenSurvey?: () => void;
}

export class HudControls {
  private hudEl: HTMLElement;
  private timeTextEl: HTMLElement;
  private sunTextEl: HTMLElement;
  private weatherTextEl: HTMLElement;

  private btnAudio: HTMLButtonElement;
  private btnTime: HTMLButtonElement;
  private btnSurvey: HTMLButtonElement;

  private popoverEl: HTMLElement;
  private modeBadgeEl: HTMLElement;
  private inputDate: HTMLInputElement;
  private inputMinutes: HTMLInputElement;
  private labelTimeReadout: HTMLElement;
  private selectWeather: HTMLSelectElement;
  private btnMotionToggle: HTMLButtonElement;
  private btnResetLive: HTMLButtonElement;
  private presetButtons: HTMLButtonElement[];

  private surveyDialog: HTMLDialogElement;
  private horizonContainer: HTMLElement;
  private horizonCaption: HTMLElement;

  private idleTimer: number | null = null;
  private isScrubbing = false;

  constructor(callbacks: AppControllerCallbacks) {
    this.hudEl = document.getElementById('hud') as HTMLElement;
    this.timeTextEl = document.getElementById('telemetry-time') as HTMLElement;
    this.sunTextEl = document.getElementById('telemetry-sun') as HTMLElement;
    this.weatherTextEl = document.getElementById('telemetry-weather') as HTMLElement;

    this.btnAudio = document.getElementById('btn-audio') as HTMLButtonElement;
    this.btnTime = document.getElementById('btn-time') as HTMLButtonElement;
    this.btnSurvey = document.getElementById('btn-survey') as HTMLButtonElement;

    this.popoverEl = document.getElementById('time-popover') as HTMLElement;
    this.modeBadgeEl = document.getElementById('mode-badge') as HTMLElement;
    this.inputDate = document.getElementById('input-date') as HTMLInputElement;
    this.inputMinutes = document.getElementById('input-minutes') as HTMLInputElement;
    this.labelTimeReadout = document.getElementById('label-time-readout') as HTMLElement;
    this.selectWeather = document.getElementById('select-weather') as HTMLSelectElement;
    this.btnMotionToggle = document.getElementById('btn-motion-toggle') as HTMLButtonElement;
    this.btnResetLive = document.getElementById('btn-reset-live') as HTMLButtonElement;
    this.presetButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('.chip-btn[data-preset]')
    );

    this.surveyDialog = document.getElementById('survey-dialog') as HTMLDialogElement;
    this.horizonContainer = document.getElementById('horizon-chart-container') as HTMLElement;
    this.horizonCaption = document.getElementById('horizon-chart-caption') as HTMLElement;

    this.bindEvents(callbacks);
    this.setupIdleDimming();
  }

  private bindEvents(cb: AppControllerCallbacks): void {
    // Audio toggle
    this.btnAudio.addEventListener('click', async () => {
      const playing = await cb.onToggleAudio();
      this.btnAudio.textContent = playing ? '音: 鳴' : '音: 静';
      this.btnAudio.setAttribute(
        'aria-label',
        playing ? '環境音を停止（現在再生中）' : '環境音を再生（現在ミュート）'
      );
      this.btnAudio.dataset.active = playing ? 'true' : 'false';
    });

    // Fallback toggle if browser does not natively support Popover API
    if (!('showPopover' in HTMLElement.prototype)) {
      this.btnTime.addEventListener('click', () => {
        const hidden = this.popoverEl.dataset.fallbackOpen !== 'true';
        this.popoverEl.dataset.fallbackOpen = hidden ? 'true' : 'false';
      });
    }

    // Survey modal dialog
    this.btnSurvey.addEventListener('click', () => {
      cb.onBeforeOpenSurvey?.();
      if (typeof this.surveyDialog.showModal === 'function') {
        this.surveyDialog.showModal();
      } else {
        this.surveyDialog.setAttribute('open', '');
      }
      cb.onBeforeOpenSurvey?.();
    });

    // Fallback light-dismiss for browsers without native dialog[closedby="any"]
    this.surveyDialog.addEventListener('click', (ev) => {
      if (ev.target === this.surveyDialog) {
        this.surveyDialog.close();
      }
    });

    // Date & Time scrubbing
    const emitManualDate = () => {
      const dateVal = this.inputDate.value || formatJstParts(new Date()).dateInputString;
      const mins = Number(this.inputMinutes.value);
      const pad = (n: number) => String(n).padStart(2, '0');
      this.labelTimeReadout.textContent = `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
      cb.onSelectSimulatedDate(createDateFromJst(dateVal, mins));
    };

    this.inputMinutes.addEventListener('pointerdown', () => {
      this.isScrubbing = true;
    });
    window.addEventListener('pointerup', () => {
      this.isScrubbing = false;
    });

    this.inputMinutes.addEventListener('input', emitManualDate);
    this.inputDate.addEventListener('change', emitManualDate);

    // Preset chips
    for (const btn of this.presetButtons) {
      btn.addEventListener('click', () => {
        const id = btn.dataset.preset;
        const preset = TIME_PRESETS.find((p) => p.id === id);
        if (!preset) return;
        if (preset.isoJst === null) {
          cb.onSelectLiveTime();
        } else {
          cb.onSelectSimulatedDate(new Date(preset.isoJst), preset.id);
        }
      });
    }

    // Weather override select
    this.selectWeather.addEventListener('change', () => {
      const val = this.selectWeather.value as 'live' | WeatherCondition;
      cb.onSelectWeatherOverride(val);
    });

    // Motion pause toggle (WCAG 2.2.2 — label changes directly, so no aria-pressed)
    this.btnMotionToggle.addEventListener('click', () => {
      const paused = cb.onToggleMotionPause();
      this.syncMotionButtonLabel(paused);
    });

    // Reset all to Nishinomiya Live
    this.btnResetLive.addEventListener('click', () => {
      this.selectWeather.value = 'live';
      cb.onSelectWeatherOverride('live');
      cb.onSelectLiveTime();
    });
  }

  public syncMotionButtonLabel(paused: boolean): void {
    this.btnMotionToggle.textContent = paused ? '微動を再開' : '微動を一時停止';
  }

  private setupIdleDimming(): void {
    const wake = () => {
      this.hudEl.dataset.idle = 'false';
      if (this.idleTimer !== null) window.clearTimeout(this.idleTimer);
      this.idleTimer = window.setTimeout(() => {
        const popoverOpen =
          this.popoverEl.matches(':popover-open') ||
          this.popoverEl.dataset.fallbackOpen === 'true';
        if (!popoverOpen && !this.surveyDialog.open) {
          this.hudEl.dataset.idle = 'true';
        }
      }, 6500);
    };

    window.addEventListener('pointermove', wake, { passive: true });
    window.addEventListener('pointerdown', wake, { passive: true });
    window.addEventListener('keydown', wake);
    window.addEventListener('focusin', wake);
    wake();
  }

  public updateTelemetry(
    date: Date,
    jst: JstParts,
    solar: SolarPosition,
    lunar: LunarPosition,
    weather: WeatherState,
    isLiveTime: boolean,
    activePresetId: string | null
  ): void {
    this.timeTextEl.textContent = `${jst.displayDateTime} JST${isLiveTime ? '' : ' (観測)'}`;

    const sign = solar.altitudeDeg >= 0 ? '+' : '';
    if (solar.isTopographicShadow) {
      this.sunTextEl.textContent = `太陽 ${sign}${solar.altitudeDeg.toFixed(1)}° (六甲山陰 · 稜線+${solar.horizonDeg.toFixed(1)}°)`;
    } else if (solar.altitudeDeg < -0.833) {
      this.sunTextEl.textContent = `月:${lunar.phaseNameJa} ${lunar.altitudeDeg >= 0 ? '+' : ''}${lunar.altitudeDeg.toFixed(1)}° (太陽 ${solar.altitudeDeg.toFixed(1)}°)`;
    } else {
      this.sunTextEl.textContent = `太陽 ${sign}${solar.altitudeDeg.toFixed(1)}° 方位${Math.round(solar.azimuthDeg)}°`;
    }

    const tempStr = `${weather.temperatureC.toFixed(1)}°C`;
    this.weatherTextEl.textContent = `${weather.labelJa} ${tempStr} · 風${weather.windCompass} ${Math.round(weather.windSpeedKmh)}km/h`;

    // Mode badge & inputs inside popover
    this.modeBadgeEl.textContent = isLiveTime ? '実時間 (LIVE)' : '時刻指定 (SIM)';
    this.modeBadgeEl.dataset.live = isLiveTime ? 'true' : 'false';

    if (!this.isScrubbing) {
      if (document.activeElement !== this.inputDate) {
        this.inputDate.value = jst.dateInputString;
      }
      this.inputMinutes.value = String(jst.minutesOfDay);
      const pad = (n: number) => String(n).padStart(2, '0');
      this.labelTimeReadout.textContent = `${pad(jst.hour)}:${pad(jst.minute)}`;
    }

    for (const btn of this.presetButtons) {
      const id = btn.dataset.preset;
      const isCurrent = (isLiveTime && id === 'live') || (!isLiveTime && id === activePresetId);
      btn.dataset.selected = isCurrent ? 'true' : 'false';
    }

    // Update SVG horizon chart when dialog is open or initially empty
    if (this.surveyDialog.open || !this.horizonContainer.innerHTML) {
      this.horizonContainer.innerHTML = renderHorizonChartSvg(date, solar);
      const shadowNote = solar.isTopographicShadow
        ? ' — 現在、太陽は天文地平線より上にありますが六甲山系の稜線背後に隠れています'
        : '';
      this.horizonCaption.textContent = `${jst.displayDateTime} JST · 太陽高度 ${sign}${solar.altitudeDeg.toFixed(1)}° / 方位 ${solar.azimuthDeg.toFixed(1)}° / 地形仰角 ${solar.horizonDeg >= 0 ? '+' : ''}${solar.horizonDeg.toFixed(1)}°${shadowNote}`;
    }
  }
}
