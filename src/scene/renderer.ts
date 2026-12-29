import { getHorizonElevation } from '../geo/site';
import { JstParts, LunarPosition, SolarPosition } from '../geo/astronomy';
import { WeatherState } from '../geo/weather';
import {
  ROOM,
  RoomCamera,
  SunlightProjectionResult,
  Vec2,
  Vec3,
  WINDOW_PANES,
  computeWindowLightProjection,
  convexHull2D,
  createRoomCamera
} from './camera';
import { ScenePalette, adjustRgb, computeScenePalette, rgbToCss } from './palette';

/** DEM horizon altitude plus fine natural ridge micro-undulation (degrees). */
function ridgeSilhouetteAlt(az: number): number {
  const baseElev = getHorizonElevation(az);
  const ridgeRelief =
    baseElev > 0
      ? Math.sin(az * 0.42) * 0.38 + Math.cos(az * 1.15) * 0.22
      : Math.sin(az * 0.3) * 0.05;
  return baseElev + ridgeRelief;
}

export interface RenderFrameInput {
  date: Date;
  jst: JstParts;
  solar: SolarPosition;
  lunar: LunarPosition;
  weather: WeatherState;
  elapsedSec: number;
  motionPaused: boolean;
}

interface StarSeed {
  az: number;
  alt: number;
  size: number;
  twinklePhase: number;
}

interface CityLightSeed {
  az: number;
  /** Degrees below the terrain silhouette at this azimuth (lights always sit on land, never in the sky) */
  depthBelowRidge: number;
  warmth: number;
  alpha: number;
}

interface DustSeed {
  u: number;
  v: number;
  speed: number;
  phase: number;
  radius: number;
}

interface PrecipSeed {
  x: number;
  y: number;
  speed: number;
  len: number;
  drift: number;
}

function pseudoRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class ClubroomRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private lightCanvas: HTMLCanvasElement;
  private lightCtx: CanvasRenderingContext2D;
  private grainPattern: CanvasPattern | null = null;

  private stars: StarSeed[] = [];
  private cityLights: CityLightSeed[] = [];
  private dustMotes: DustSeed[] = [];
  private precipDrops: PrecipSeed[] = [];
  private glassDrops: Array<{ paneIdx: number; u: number; v: number; r: number }> = [];

  private width = 0;
  private height = 0;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;

    this.lightCanvas = document.createElement('canvas');
    const lctx = this.lightCanvas.getContext('2d');
    if (!lctx) throw new Error('Offscreen 2D context unavailable');
    this.lightCtx = lctx;

    this.initSeeds();
    this.initPaperGrain();
    this.resize();
  }

  private initSeeds(): void {
    const rand = pseudoRandom(20061218);

    // Stars across the SSW-WNW sky sector visible through the window
    for (let i = 0; i < 85; i++) {
      this.stars.push({
        az: 165 + rand() * 125,
        alt: 1 + rand() * 38,
        size: 0.7 + rand() * 1.3,
        twinklePhase: rand() * Math.PI * 2
      });
    }

    // Night lights: Nishinomiya plain / Osaka Bay (176–222°) and the Kurakuen hillside
    // homes on the Rokko foothills (222–262°) that fill the actual window view.
    // Placed relative to the terrain silhouette so they never float above a ridge.
    for (let i = 0; i < 120; i++) {
      this.cityLights.push({
        az: 176 + rand() * 86,
        depthBelowRidge: 1.35 + Math.pow(rand(), 0.75) * 2.8,
        warmth: rand(),
        alpha: 0.25 + rand() * 0.65
      });
    }

    // Floating dust motes inside volumetric sunbeams
    for (let i = 0; i < 48; i++) {
      this.dustMotes.push({
        u: rand(),
        v: rand(),
        speed: 0.012 + rand() * 0.025,
        phase: rand() * Math.PI * 2,
        radius: 0.8 + rand() * 1.5
      });
    }

    // Rain / snow particles outside window
    for (let i = 0; i < 120; i++) {
      this.precipDrops.push({
        x: rand(),
        y: rand(),
        speed: 0.35 + rand() * 0.65,
        len: 0.025 + rand() * 0.035,
        drift: (rand() - 0.5) * 0.25
      });
    }

    // Subtle rain droplets resting on window glass panes
    for (let i = 0; i < 64; i++) {
      this.glassDrops.push({
        paneIdx: Math.floor(rand() * WINDOW_PANES.length),
        u: 0.06 + rand() * 0.88,
        v: 0.06 + rand() * 0.88,
        r: 1.1 + rand() * 2.1
      });
    }
  }

  private initPaperGrain(): void {
    const tile = document.createElement('canvas');
    tile.width = 160;
    tile.height = 160;
    const tctx = tile.getContext('2d');
    if (!tctx) return;

    const img = tctx.createImageData(tile.width, tile.height);
    const rand = pseudoRandom(15532);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.floor(118 + (rand() - 0.5) * 34);
      img.data[i] = v;
      img.data[i + 1] = v - 1;
      img.data[i + 2] = v - 3;
      img.data[i + 3] = 13;
    }
    tctx.putImageData(img, 0, 0);
    this.grainPattern = this.ctx.createPattern(tile, 'repeat');
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width || window.innerWidth));
    const h = Math.max(240, Math.floor(rect.height || window.innerHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (w === this.width && h === this.height && dpr === this.dpr) return;
    this.width = w;
    this.height = h;
    this.dpr = dpr;

    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);

    // Light buffer at 0.5x CSS resolution for smooth, fast penumbra blur
    this.lightCanvas.width = Math.max(160, Math.floor(w * 0.65));
    this.lightCanvas.height = Math.max(120, Math.floor(h * 0.65));
  }

  public render(input: RenderFrameInput): void {
    this.resize();
    const { ctx, width, height, dpr } = this;
    const { jst, solar, lunar, weather } = input;
    const animTime = input.motionPaused ? 0 : input.elapsedSec;

    const cam = createRoomCamera(width, height);
    const palette = computeScenePalette(solar, lunar, weather, jst);

    const sunProj = computeWindowLightProjection(
      solar.azimuthDeg,
      solar.altitudeDeg,
      solar.isAboveTopographicHorizon && palette.directSunStrength > 0.01
    );
    const moonProj =
      !sunProj.active && palette.directMoonStrength > 0.015
        ? computeWindowLightProjection(
            lunar.azimuthDeg,
            lunar.altitudeDeg,
            lunar.isAboveTopographicHorizon
          )
        : null;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Base clear
    ctx.fillStyle = palette.wallWindow;
    ctx.fillRect(0, 0, width, height);

    // 1. Exterior sky, sun/moon, real 360° DEM horizon ridge, Osaka Bay, seasonal trees & weather
    this.drawExteriorThroughWindows(ctx, cam, palette, solar, lunar, weather, animTime);

    // 2. Architectural interior shell (ceiling, floor planks, walls, dado, blank board, clock, window wall piers)
    this.drawCeiling(ctx, cam, palette);
    this.drawWoodenFloor(ctx, cam, palette);
    this.drawRightCorridorWall(ctx, cam, palette);
    this.drawFarBackWall(ctx, cam, palette, jst);
    this.drawWindowWallShell(ctx, cam, palette);

    // 3. Direct projected sunlight or moonlight across walls & floor (with table floor shadow)
    if (sunProj.active && palette.directSunStrength > 0.01) {
      this.drawProjectedRoomLight(
        ctx,
        cam,
        sunProj,
        palette.sunlightColor,
        palette.directSunStrength * (0.34 + 0.44 * sunProj.incidenceCos),
        palette.sunbeamBlurPx,
        true
      );
    } else if (moonProj && moonProj.active && palette.directMoonStrength > 0.015) {
      this.drawProjectedRoomLight(
        ctx,
        cam,
        moonProj,
        { r: 186, g: 208, b: 242 },
        palette.directMoonStrength * 0.24,
        10,
        true
      );
    }

    // 4. Empty architectural furnishings (empty bookshelf, empty central tables + chairs)
    this.drawEmptyBookshelf(ctx, cam, palette);
    this.drawEmptyTablesAndChairs(ctx, cam, palette, sunProj, moonProj);

    // 5. Subtle volumetric sun shafts & illuminated floating dust motes
    if (sunProj.active && palette.directSunStrength > 0.1) {
      this.drawVolumetricShaftsAndDust(ctx, cam, sunProj, palette, animTime, input.motionPaused);
    }

    // 6. Aluminum window sashes, rain glass droplets & sheer white curtains
    this.drawWindowSashesAndGlass(ctx, cam, palette, weather);
    this.drawSheerCurtains(ctx, cam, palette, weather, animTime, input.motionPaused);

    // 7. Cohesive KyoAni background atmosphere & subtle paper grain
    this.drawAtmosphericFinish(ctx, width, height, palette);

    ctx.restore();
  }

  private tracePoly(targetCtx: CanvasRenderingContext2D, pts: ReadonlyArray<Vec2>): boolean {
    if (pts.length < 3) return false;
    targetCtx.beginPath();
    targetCtx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      targetCtx.lineTo(pts[i].x, pts[i].y);
    }
    targetCtx.closePath();
    return true;
  }

  private fillPoly3D(
    targetCtx: CanvasRenderingContext2D,
    cam: RoomCamera,
    poly3D: ReadonlyArray<Vec3>,
    fillStyle: string | CanvasGradient
  ): Vec2[] {
    const pts = cam.projectPolygon(poly3D);
    if (this.tracePoly(targetCtx, pts)) {
      targetCtx.fillStyle = fillStyle;
      targetCtx.fill();
    }
    return pts;
  }

  private strokeLine3D(
    targetCtx: CanvasRenderingContext2D,
    cam: RoomCamera,
    a: Vec3,
    b: Vec3,
    strokeStyle: string,
    lineWidth = 1
  ): void {
    const pts = cam.projectPolygon([
      a,
      b,
      { x: b.x, y: b.y + 0.0005, z: b.z }
    ]);
    if (pts.length >= 2) {
      targetCtx.beginPath();
      targetCtx.moveTo(pts[0].x, pts[0].y);
      targetCtx.lineTo(pts[1].x, pts[1].y);
      targetCtx.strokeStyle = strokeStyle;
      targetCtx.lineWidth = lineWidth;
      targetCtx.stroke();
    }
  }

  private drawExteriorThroughWindows(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    palette: ScenePalette,
    solar: SolarPosition,
    lunar: LunarPosition,
    weather: WeatherState,
    animTime: number
  ): void {
    const { sillY, topY, bays } = ROOM.windowWall;

    ctx.save();
    // Clip to all 3 window bay openings
    ctx.beginPath();
    let minX = this.width;
    let maxX = 0;
    let minY = this.height;
    let maxY = 0;

    for (const bay of bays) {
      const poly = cam.projectPolygon([
        { x: bay.x0, y: sillY, z: 0 },
        { x: bay.x1, y: sillY, z: 0 },
        { x: bay.x1, y: topY, z: 0 },
        { x: bay.x0, y: topY, z: 0 }
      ]);
      if (poly.length >= 3) {
        ctx.moveTo(poly[0].x, poly[0].y);
        for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
        ctx.closePath();
        for (const p of poly) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
      }
    }
    ctx.clip();

    const horizRef = cam.projectDirection(218, 0);
    const horizonY = horizRef ? horizRef.y : minY + (maxY - minY) * 0.72;
    const skyTopY = Math.min(minY, horizonY - this.height * 0.55);

    // Sky atmospheric gradient
    const skyGrad = ctx.createLinearGradient(0, skyTopY, 0, Math.max(maxY, horizonY + 80));
    skyGrad.addColorStop(0, palette.skyZenith);
    skyGrad.addColorStop(0.56, palette.skyMid);
    skyGrad.addColorStop(1, palette.skyHorizon);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(minX - 10, minY - 10, maxX - minX + 20, maxY - minY + 20);

    // Stars on clear nights
    if (palette.starAlpha > 0.01) {
      for (const st of this.stars) {
        const p = cam.projectDirection(st.az, st.alt);
        if (!p) continue;
        const twinkle = 0.68 + 0.32 * Math.sin(animTime * 0.9 + st.twinklePhase);
        ctx.fillStyle = `rgba(235, 242, 255, ${(palette.starAlpha * twinkle).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, st.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Sun disc & atmospheric aureole (drawn BEFORE topographic ridge so mountains occlude sunset!)
    const sunScreen = cam.projectDirection(solar.azimuthDeg, solar.altitudeDeg);
    if (sunScreen && solar.altitudeDeg > -5) {
      const sunRadius = Math.max(8, cam.focalPx * 0.014);
      const glowR = sunRadius * (6.5 + (weather.cloudCoverPct / 100) * 5);
      const glowAlpha = Math.max(0.08, 0.58 * (1 - (weather.cloudCoverPct / 100) * 0.72));
      const glow = ctx.createRadialGradient(
        sunScreen.x,
        sunScreen.y,
        sunRadius * 0.3,
        sunScreen.x,
        sunScreen.y,
        glowR
      );
      glow.addColorStop(0, rgbToCss({ r: 255, g: 252, b: 242 }, glowAlpha));
      glow.addColorStop(0.32, rgbToCss(palette.sunlightColor, glowAlpha * 0.45));
      glow.addColorStop(1, rgbToCss(palette.sunlightColor, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(sunScreen.x, sunScreen.y, glowR, 0, Math.PI * 2);
      ctx.fill();

      if (weather.cloudCoverPct < 88) {
        ctx.fillStyle = rgbToCss(
          { r: 255, g: 251, b: 240 },
          Math.max(0.15, 0.95 - (weather.cloudCoverPct / 100) * 0.85)
        );
        ctx.beginPath();
        ctx.arc(sunScreen.x, sunScreen.y, sunRadius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Moon disc with accurate crescent/gibbous phase
    const moonScreen = cam.projectDirection(lunar.azimuthDeg, lunar.altitudeDeg);
    if (moonScreen && lunar.altitudeDeg > -2 && solar.altitudeDeg < 4 && weather.cloudCoverPct < 90) {
      const moonVis = Math.min(1, (-solar.altitudeDeg + 4) / 10) * (1 - (weather.cloudCoverPct / 100) * 0.85);
      if (moonVis > 0.04 && lunar.illumination > 0.02) {
        const mr = Math.max(6.5, cam.focalPx * 0.0115);
        const halo = ctx.createRadialGradient(moonScreen.x, moonScreen.y, mr, moonScreen.x, moonScreen.y, mr * 4.2);
        halo.addColorStop(0, `rgba(210, 226, 250, ${(moonVis * 0.28).toFixed(3)})`);
        halo.addColorStop(1, 'rgba(210, 226, 250, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(moonScreen.x, moonScreen.y, mr * 4.2, 0, Math.PI * 2);
        ctx.fill();

        // Draw illuminated lunar fraction
        ctx.save();
        ctx.translate(moonScreen.x, moonScreen.y);
        ctx.beginPath();
        ctx.arc(0, 0, mr, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(32, 42, 62, ${(moonVis * 0.45).toFixed(3)})`;
        ctx.fill();

        ctx.beginPath();
        const sign = lunar.waxingSign >= 0 ? 1 : -1;
        ctx.arc(0, 0, mr, -Math.PI / 2, Math.PI / 2, sign < 0);
        const terminatorScale = 1 - 2 * lunar.illumination; // +1 at new, 0 at quarter, -1 at full
        ctx.ellipse(
          0,
          0,
          Math.abs(terminatorScale) * mr,
          mr,
          0,
          Math.PI / 2,
          -Math.PI / 2,
          terminatorScale * sign > 0
        );
        ctx.closePath();
        ctx.fillStyle = `rgba(242, 246, 255, ${(moonVis * 0.92).toFixed(3)})`;
        ctx.fill();
        ctx.restore();
      }
    }

    // Soft drifting clouds
    if (weather.cloudCoverPct > 6) {
      this.drawClouds(ctx, minX, maxX, minY, horizonY, weather, palette, animTime);
    }

    // Distant Osaka Bay water plane (-1.68° .. -0.35° in south sector 175°..228°)
    const bayTopPts: Vec2[] = [];
    const bayBotPts: Vec2[] = [];
    for (let az = 175; az <= 232; az += 3) {
      const pTop = cam.projectDirection(az, -0.35);
      const pBot = cam.projectDirection(az, -1.75);
      if (pTop && pBot) {
        bayTopPts.push(pTop);
        bayBotPts.unshift(pBot);
      }
    }
    if (bayTopPts.length >= 2) {
      const bayPoly = bayTopPts.concat(bayBotPts);
      if (this.tracePoly(ctx, bayPoly)) {
        ctx.fillStyle = palette.bayWater;
        ctx.fill();
      }
    }

    // Real 360° DEM Topographic Horizon Silhouette (Osaka Bay plain rising to Rokko/Kabuto ridge!)
    const ridgePts: Vec2[] = [];
    for (let az = 165; az <= 285; az += 1.5) {
      const p = cam.projectDirection(az, ridgeSilhouetteAlt(az));
      if (p) ridgePts.push(p);
    }
    if (ridgePts.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(ridgePts[0].x, ridgePts[0].y);
      for (let i = 1; i < ridgePts.length; i++) {
        ctx.lineTo(ridgePts[i].x, ridgePts[i].y);
      }
      ctx.lineTo(ridgePts[ridgePts.length - 1].x, maxY + 30);
      ctx.lineTo(ridgePts[0].x, maxY + 30);
      ctx.closePath();

      const ridgeTopY = Math.min(...ridgePts.map((p) => p.y));
      const distGrad = ctx.createLinearGradient(0, ridgeTopY, 0, maxY);
      distGrad.addColorStop(0, palette.distantRidge);
      distGrad.addColorStop(1, palette.skyHorizon);
      ctx.fillStyle = distGrad;
      ctx.fill();

      // Secondary closer Kurakuen foothill slope with gentler contour
      ctx.beginPath();
      ctx.moveTo(ridgePts[0].x, ridgePts[0].y + 16);
      for (let i = 1; i < ridgePts.length; i++) {
        const wave = Math.sin(i * 0.28 + 1.2) * 5.5 + Math.cos(i * 0.72) * 2.2;
        ctx.lineTo(ridgePts[i].x, ridgePts[i].y + 18 + wave);
      }
      ctx.lineTo(ridgePts[ridgePts.length - 1].x, maxY + 30);
      ctx.lineTo(ridgePts[0].x, maxY + 30);
      ctx.closePath();
      ctx.fillStyle = palette.nearRidge;
      ctx.fill();
    }

    // Distant Nishinomiya plain night city lights twinkling below the horizon
    if (palette.cityLightsAlpha > 0.03) {
      for (const cl of this.cityLights) {
        const p = cam.projectDirection(cl.az, ridgeSilhouetteAlt(cl.az) - cl.depthBelowRidge);
        if (!p) continue;
        const col =
          cl.warmth > 0.45
            ? `rgba(255, 214, 156, ${(palette.cityLightsAlpha * cl.alpha).toFixed(3)})`
            : `rgba(196, 224, 255, ${(palette.cityLightsAlpha * cl.alpha * 0.85).toFixed(3)})`;
        ctx.fillStyle = col;
        ctx.fillRect(p.x, p.y, 1.4, 1.1);
      }
    }

    // Seasonal hillside trees just outside the school building (z = -2.2m)
    this.drawCourtyardTrees(ctx, cam, palette, weather, animTime);

    // Fog veil if foggy
    if (weather.condition === 'fog') {
      ctx.fillStyle = 'rgba(210, 218, 226, 0.46)';
      ctx.fillRect(minX - 10, minY - 10, maxX - minX + 20, maxY - minY + 20);
    }

    // Exterior rain or snow
    if (weather.condition === 'rain' || weather.condition === 'snow') {
      this.drawExteriorPrecipitation(ctx, minX, maxX, minY, maxY, weather, animTime);
    }

    ctx.restore();
  }

  private drawClouds(
    ctx: CanvasRenderingContext2D,
    minX: number,
    maxX: number,
    minY: number,
    horizonY: number,
    weather: WeatherState,
    palette: ScenePalette,
    animTime: number
  ): void {
    const cloudFrac = weather.cloudCoverPct / 100;
    const count = Math.round(3 + cloudFrac * 10);
    const spanW = Math.max(200, maxX - minX + 160);
    const bandH = Math.max(80, horizonY - minY);
    const driftPx = animTime * (1.2 + weather.windSpeedKmh * 0.35);

    ctx.save();
    for (let i = 0; i < count; i++) {
      const seed = (i * 0.6180339887) % 1;
      const baseX = minX - 80 + (((seed * spanW + driftPx * (0.5 + (i % 3) * 0.22)) % spanW) + spanW) % spanW;
      const baseY = minY + bandH * (0.14 + ((i * 0.37) % 0.64));
      const rw = (75 + (i % 4) * 36) * (0.8 + cloudFrac * 0.7);
      const rh = rw * 0.26;

      const grad = ctx.createRadialGradient(baseX, baseY, rh * 0.15, baseX, baseY, rw);
      const alpha = (0.16 + cloudFrac * 0.34) * (0.65 + palette.ambientLevel * 0.5);
      grad.addColorStop(0, `rgba(246, 248, 252, ${alpha.toFixed(3)})`);
      grad.addColorStop(0.6, `rgba(214, 222, 234, ${(alpha * 0.55).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(214, 222, 234, 0)');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(baseX, baseY, rw, rh, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawCourtyardTrees(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    palette: ScenePalette,
    weather: WeatherState,
    animTime: number
  ): void {
    const sway = Math.sin(animTime * (0.7 + weather.windSpeedKmh * 0.04)) * (0.012 + weather.windSpeedKmh * 0.0018);
    const treeClusters = [
      { x: 1.05, y: 0.92, z: -2.3, r: 0.72 },
      { x: 1.65, y: 1.12, z: -2.5, r: 0.64 },
      { x: 3.15, y: 0.85, z: -2.6, r: 0.68 },
      { x: 4.55, y: 0.96, z: -2.2, r: 0.75 }
    ];

    for (const tc of treeClusters) {
      const basePt = cam.projectPoint({ x: tc.x, y: 0.1, z: tc.z });
      const crownPt = cam.projectPoint({ x: tc.x + sway, y: tc.y, z: tc.z });
      if (!basePt || !crownPt) continue;
      const radPx = (tc.r / crownPt.depth) * cam.focalPx;

      // Trunk & delicate upper branches
      ctx.strokeStyle = palette.nearRidge;
      ctx.lineWidth = Math.max(1.5, radPx * 0.07);
      ctx.beginPath();
      ctx.moveTo(basePt.x, basePt.y);
      ctx.lineTo(crownPt.x, crownPt.y);
      ctx.stroke();

      if (palette.isWinterBareTree) {
        // Delicate bare winter branches
        const angles = [-0.65, -0.28, 0.18, 0.55, -0.45, 0.38];
        ctx.lineWidth = Math.max(0.9, radPx * 0.032);
        ctx.strokeStyle = palette.foliageMain;
        angles.forEach((ang, idx) => {
          const len = radPx * (0.55 + (idx % 3) * 0.18);
          ctx.beginPath();
          ctx.moveTo(crownPt.x, crownPt.y + idx * 3);
          ctx.quadraticCurveTo(
            crownPt.x + Math.sin(ang) * len * 0.5,
            crownPt.y - Math.cos(ang) * len * 0.5,
            crownPt.x + Math.sin(ang) * len,
            crownPt.y - Math.cos(ang) * len
          );
          ctx.stroke();
        });
      } else {
        // Soft painterly foliage puffs (lush summer green, spring sakura, or autumn ochre)
        const offsets = [
          [0, 0, 0.62],
          [-0.42, 0.15, 0.48],
          [0.44, 0.18, 0.46],
          [-0.18, -0.26, 0.44],
          [0.24, -0.2, 0.42]
        ];
        for (const [ox, oy, sr] of offsets) {
          ctx.fillStyle = palette.foliageMain;
          ctx.beginPath();
          ctx.arc(crownPt.x + ox * radPx, crownPt.y + oy * radPx, radPx * sr, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = palette.foliageHighlight;
          ctx.beginPath();
          ctx.arc(
            crownPt.x + (ox - 0.08) * radPx,
            crownPt.y + (oy - 0.1) * radPx,
            radPx * sr * 0.72,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
      }
    }
  }

  private drawExteriorPrecipitation(
    ctx: CanvasRenderingContext2D,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    weather: WeatherState,
    animTime: number
  ): void {
    const w = Math.max(100, maxX - minX);
    const h = Math.max(100, maxY - minY);
    const isSnow = weather.condition === 'snow';

    if (isSnow) {
      ctx.fillStyle = 'rgba(246, 250, 255, 0.78)';
      for (const p of this.precipDrops) {
        const y = minY + (((p.y + animTime * p.speed * 0.18) % 1) + 1) % 1 * h;
        const sway = Math.sin(animTime * 1.4 + p.y * 12) * 10;
        const x = minX + (((p.x + animTime * p.drift * 0.06) % 1) + 1) % 1 * w + sway;
        ctx.beginPath();
        ctx.arc(x, y, 1.3 + p.speed * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.strokeStyle = 'rgba(210, 226, 242, 0.42)';
      ctx.lineWidth = 1;
      const windTilt = (weather.windSpeedKmh / 40) * 14;
      ctx.beginPath();
      for (const p of this.precipDrops) {
        const y = minY + (((p.y + animTime * p.speed * 1.65) % 1) + 1) % 1 * h;
        const x = minX + (((p.x + animTime * 0.08) % 1) + 1) % 1 * w;
        const dy = p.len * h * 1.25;
        ctx.moveTo(x, y);
        ctx.lineTo(x + windTilt, y + dy);
      }
      ctx.stroke();
    }
  }

  private drawCeiling(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    palette: ScenePalette
  ): void {
    const { width: W, height: H, depth: D } = ROOM;
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: 0, y: H, z: 0 },
        { x: W, y: H, z: 0 },
        { x: W, y: H, z: D },
        { x: 0, y: H, z: D }
      ],
      palette.ceiling
    );

    // Subtle school acoustic ceiling grid lines
    const gridColor = `rgba(30, 34, 44, ${(0.07 + palette.ambientLevel * 0.05).toFixed(3)})`;
    for (let x = 0.9; x < W; x += 0.9) {
      this.strokeLine3D(ctx, cam, { x, y: H, z: 0 }, { x, y: H, z: D }, gridColor, 0.8);
    }
    for (let z = 0.9; z < D; z += 0.9) {
      this.strokeLine3D(ctx, cam, { x: 0, y: H, z }, { x: W, y: H, z }, gridColor, 0.8);
    }

    // Two switched-off double-tube school fluorescent fixtures (unlit — natural daylight/night room)
    const fixtures = [
      { x0: 1.45, x1: 2.85, z0: 2.32, z1: 2.62 },
      { x0: 3.45, x1: 4.85, z0: 2.32, z1: 2.62 }
    ];
    for (const fx of fixtures) {
      const yHousing = H - 0.05;
      this.fillPoly3D(
        ctx,
        cam,
        [
          { x: fx.x0, y: yHousing, z: fx.z0 },
          { x: fx.x1, y: yHousing, z: fx.z0 },
          { x: fx.x1, y: yHousing, z: fx.z1 },
          { x: fx.x0, y: yHousing, z: fx.z1 }
        ],
        `rgba(168, 174, 182, ${(0.32 + palette.ambientLevel * 0.45).toFixed(3)})`
      );
      // Two unlit glass tubes
      const tubeCol = `rgba(212, 218, 224, ${(0.28 + palette.ambientLevel * 0.5).toFixed(3)})`;
      this.strokeLine3D(
        ctx,
        cam,
        { x: fx.x0 + 0.06, y: yHousing - 0.02, z: fx.z0 + 0.09 },
        { x: fx.x1 - 0.06, y: yHousing - 0.02, z: fx.z0 + 0.09 },
        tubeCol,
        2.4
      );
      this.strokeLine3D(
        ctx,
        cam,
        { x: fx.x0 + 0.06, y: yHousing - 0.02, z: fx.z1 - 0.09 },
        { x: fx.x1 - 0.06, y: yHousing - 0.02, z: fx.z1 - 0.09 },
        tubeCol,
        2.4
      );
    }
  }

  private drawWoodenFloor(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    palette: ScenePalette
  ): void {
    const { width: W, depth: D } = ROOM;
    const plankW = 0.26;
    const numPlanks = Math.ceil(D / plankW);

    for (let i = 0; i < numPlanks; i++) {
      const z0 = i * plankW;
      const z1 = Math.min(D, (i + 1) * plankW);
      // Subtle organic plank-to-plank variation + gentle window-side skylight falloff
      const windowProximity = 1 - (z0 / D) * 0.22;
      const toneJitter = 0.96 + ((i * 7) % 5) * 0.018;
      const col = rgbToCss(adjustRgb(palette.floorBase, windowProximity * toneJitter));

      this.fillPoly3D(
        ctx,
        cam,
        [
          { x: 0, y: 0, z: z0 },
          { x: W, y: 0, z: z0 },
          { x: W, y: 0, z: z1 },
          { x: 0, y: 0, z: z1 }
        ],
        col
      );

      // Plank longitudinal seam
      this.strokeLine3D(
        ctx,
        cam,
        { x: 0, y: 0.001, z: z1 },
        { x: W, y: 0.001, z: z1 },
        'rgba(28, 18, 12, 0.22)',
        0.9
      );

      // Staggered cross-joints along plank
      const offset = ((i * 1.37) % 1.8) + 0.6;
      for (let x = offset; x < W - 0.3; x += 1.85) {
        this.strokeLine3D(
          ctx,
          cam,
          { x, y: 0.001, z: z0 },
          { x, y: 0.001, z: z1 },
          'rgba(28, 18, 12, 0.16)',
          0.8
        );
      }
    }
  }

  private drawRightCorridorWall(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    palette: ScenePalette
  ): void {
    const { width: W, height: H, depth: D } = ROOM;
    const dadoY = 0.9;

    // Upper plaster wall
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: 0, y: dadoY, z: D },
        { x: W, y: dadoY, z: D },
        { x: W, y: H, z: D },
        { x: 0, y: H, z: D }
      ],
      palette.wallRight
    );

    // Lower wooden wainscot / dado
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: 0, y: 0, z: D },
        { x: W, y: 0, z: D },
        { x: W, y: dadoY, z: D },
        { x: 0, y: dadoY, z: D }
      ],
      palette.dadoWood
    );
    this.strokeLine3D(
      ctx,
      cam,
      { x: 0, y: dadoY, z: D - 0.002 },
      { x: W, y: dadoY, z: D - 0.002 },
      palette.woodFurnitureDark,
      2
    );

    // Clean, empty school chalkboard / noticeboard mounted on the right interior wall
    const bx0 = 1.25;
    const bx1 = 3.75;
    const by0 = 1.06;
    const by1 = 2.16;
    const bz = D - 0.015;
    // Wooden frame
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: bx0 - 0.05, y: by0 - 0.05, z: bz },
        { x: bx1 + 0.05, y: by0 - 0.05, z: bz },
        { x: bx1 + 0.05, y: by1 + 0.05, z: bz },
        { x: bx0 - 0.05, y: by1 + 0.05, z: bz }
      ],
      palette.woodFurnitureSide
    );
    // Blank muted dark-slate green board surface (no writing, pure stillness)
    const boardLum = 0.22 + palette.ambientLevel * 0.75;
    const boardCol = rgbToCss({
      r: Math.round(46 * boardLum),
      g: Math.round(68 * boardLum),
      b: Math.round(62 * boardLum)
    });
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: bx0, y: by0, z: bz - 0.004 },
        { x: bx1, y: by0, z: bz - 0.004 },
        { x: bx1, y: by1, z: bz - 0.004 },
        { x: bx0, y: by1, z: bz - 0.004 }
      ],
      boardCol
    );

    // Closed wooden sliding classroom door near the front-right (x: 4.35..5.32)
    const dx0 = 4.35;
    const dx1 = 5.32;
    const dyTop = 2.08;
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: dx0, y: 0, z: bz },
        { x: dx1, y: 0, z: bz },
        { x: dx1, y: dyTop, z: bz },
        { x: dx0, y: dyTop, z: bz }
      ],
      palette.woodFurnitureSide
    );
    // Frosted corridor transom glass pane in upper half of sliding door
    const frostLum = Math.round(52 + palette.ambientLevel * 128);
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: dx0 + 0.1, y: 1.18, z: bz - 0.004 },
        { x: dx1 - 0.1, y: 1.18, z: bz - 0.004 },
        { x: dx1 - 0.1, y: dyTop - 0.12, z: bz - 0.004 },
        { x: dx0 + 0.1, y: dyTop - 0.12, z: bz - 0.004 }
      ],
      `rgba(${frostLum}, ${frostLum + 6}, ${frostLum + 12}, 0.72)`
    );
  }

  private drawFarBackWall(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    palette: ScenePalette,
    jst: JstParts
  ): void {
    const { height: H, depth: D } = ROOM;
    const dadoY = 0.9;

    // Upper plaster wall with subtle horizontal skylight gradient from window (z=0) to corner (z=D)
    const pLeft = cam.projectPoint({ x: 0, y: 1.8, z: 0 });
    const pRight = cam.projectPoint({ x: 0, y: 1.8, z: D });
    let wallFill: string | CanvasGradient = palette.wallFar;
    if (pLeft && pRight) {
      const grad = ctx.createLinearGradient(pLeft.x, pLeft.y, pRight.x, pRight.y);
      grad.addColorStop(0, palette.wallFar);
      grad.addColorStop(1, palette.wallRight);
      wallFill = grad;
    }

    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: 0, y: dadoY, z: 0 },
        { x: 0, y: dadoY, z: D },
        { x: 0, y: H, z: D },
        { x: 0, y: H, z: 0 }
      ],
      wallFill
    );

    // Lower wooden dado
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: D },
        { x: 0, y: dadoY, z: D },
        { x: 0, y: dadoY, z: 0 }
      ],
      palette.dadoWood
    );
    this.strokeLine3D(
      ctx,
      cam,
      { x: 0.004, y: dadoY, z: 0 },
      { x: 0.004, y: dadoY, z: D },
      palette.woodFurnitureDark,
      1.8
    );

    // Corner vertical seam lines
    this.strokeLine3D(
      ctx,
      cam,
      { x: 0.004, y: 0, z: D - 0.004 },
      { x: 0.004, y: H, z: D - 0.004 },
      'rgba(18, 22, 32, 0.25)',
      1.2
    );

    // Round school wall clock above the bookshelf showing exact live Nishinomiya JST
    this.drawWallClock(ctx, cam, palette, jst);
  }

  private drawWallClock(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    palette: ScenePalette,
    jst: JstParts
  ): void {
    const center3D: Vec3 = { x: 0.03, y: 2.52, z: 2.7 };
    const r = 0.17;
    const steps = 24;
    const rimPts: Vec3[] = [];
    const facePts: Vec3[] = [];
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      rimPts.push({
        x: center3D.x,
        y: center3D.y + Math.cos(a) * (r + 0.022),
        z: center3D.z + Math.sin(a) * (r + 0.022)
      });
      facePts.push({
        x: center3D.x + 0.005,
        y: center3D.y + Math.cos(a) * r,
        z: center3D.z + Math.sin(a) * r
      });
    }
    this.fillPoly3D(ctx, cam, rimPts, palette.woodFurnitureDark);
    const dialLum = Math.round(62 + palette.ambientLevel * 182);
    this.fillPoly3D(ctx, cam, facePts, `rgb(${dialLum}, ${dialLum - 1}, ${dialLum - 5})`);

    const c2d = cam.projectPoint({ x: center3D.x + 0.008, y: center3D.y, z: center3D.z });
    if (!c2d) return;

    // 12 hour tick marks
    const handCol = `rgba(28, 32, 42, ${(0.55 + palette.ambientLevel * 0.4).toFixed(3)})`;
    for (let h = 0; h < 12; h++) {
      const ang = (h / 12) * Math.PI * 2;
      // Looking toward x=0 wall: +z is to the RIGHT on screen, +y is UP on screen!
      const p0 = cam.projectPoint({
        x: center3D.x + 0.008,
        y: center3D.y + Math.cos(ang) * (r * 0.8),
        z: center3D.z + Math.sin(ang) * (r * 0.8)
      });
      const p1 = cam.projectPoint({
        x: center3D.x + 0.008,
        y: center3D.y + Math.cos(ang) * (r * 0.94),
        z: center3D.z + Math.sin(ang) * (r * 0.94)
      });
      if (p0 && p1) {
        ctx.strokeStyle = handCol;
        ctx.lineWidth = h % 3 === 0 ? 1.4 : 0.8;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }

    // Exact JST hands (+z is clockwise 3 o'clock, +y is 12 o'clock)
    const secAngle = (jst.second / 60) * Math.PI * 2;
    const minAngle = ((jst.minute + jst.second / 60) / 60) * Math.PI * 2;
    const hourAngle = (((jst.hour % 12) + jst.minute / 60) / 12) * Math.PI * 2;

    const drawHand = (angle: number, lenFrac: number, widthPx: number, col: string) => {
      const tip = cam.projectPoint({
        x: center3D.x + 0.01,
        y: center3D.y + Math.cos(angle) * (r * lenFrac),
        z: center3D.z + Math.sin(angle) * (r * lenFrac)
      });
      if (tip) {
        ctx.strokeStyle = col;
        ctx.lineWidth = widthPx;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(c2d.x, c2d.y);
        ctx.lineTo(tip.x, tip.y);
        ctx.stroke();
      }
    };

    drawHand(hourAngle, 0.54, 1.9, handCol);
    drawHand(minAngle, 0.78, 1.3, handCol);
    drawHand(secAngle, 0.82, 0.75, 'rgba(156, 58, 52, 0.75)');
  }

  private drawWindowWallShell(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    palette: ScenePalette
  ): void {
    const { width: W, height: H, windowWall } = ROOM;
    const { sillY, topY, bays } = windowWall;

    // Below window sill (wooden dado / plaster apron y: 0..sillY)
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: 0, y: 0, z: 0 },
        { x: W, y: 0, z: 0 },
        { x: W, y: sillY, z: 0 },
        { x: 0, y: sillY, z: 0 }
      ],
      palette.dadoWood
    );

    // Above window lintel (y: topY..H)
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: 0, y: topY, z: 0 },
        { x: W, y: topY, z: 0 },
        { x: W, y: H, z: 0 },
        { x: 0, y: H, z: 0 }
      ],
      palette.wallWindow
    );

    // Vertical structural piers between & outside the 3 window bays
    const piers: Array<[number, number]> = [
      [0, bays[0].x0],
      [bays[0].x1, bays[1].x0],
      [bays[1].x1, bays[2].x0],
      [bays[2].x1, W]
    ];
    for (const [px0, px1] of piers) {
      this.fillPoly3D(
        ctx,
        cam,
        [
          { x: px0, y: sillY, z: 0 },
          { x: px1, y: sillY, z: 0 },
          { x: px1, y: topY, z: 0 },
          { x: px0, y: topY, z: 0 }
        ],
        palette.wallWindow
      );
    }

    // Deep window sill ledge (protruding inward z: 0..0.09 at y = sillY) catching sky reflection
    const sillTopCol = palette.woodFurnitureTop;
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: bays[0].x0 - 0.08, y: sillY, z: 0 },
        { x: bays[2].x1 + 0.08, y: sillY, z: 0 },
        { x: bays[2].x1 + 0.08, y: sillY, z: 0.09 },
        { x: bays[0].x0 - 0.08, y: sillY, z: 0.09 }
      ],
      sillTopCol
    );
  }

  private drawProjectedRoomLight(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    proj: SunlightProjectionResult,
    lightRgb: { r: number; g: number; b: number },
    alpha: number,
    blurPx: number,
    cutTableShadow: boolean
  ): void {
    const lctx = this.lightCtx;
    const lw = this.lightCanvas.width;
    const lh = this.lightCanvas.height;
    const sx = lw / this.width;
    const sy = lh / this.height;

    lctx.save();
    lctx.clearRect(0, 0, lw, lh);
    lctx.scale(sx, sy);

    lctx.fillStyle = rgbToCss(lightRgb, Math.min(0.92, alpha));

    for (const pane of proj.panes) {
      for (const poly3D of [pane.floorPoly, pane.westWallPoly, pane.northWallPoly]) {
        if (poly3D.length < 3) continue;
        const pts = cam.projectPolygon(poly3D);
        if (this.tracePoly(lctx, pts)) {
          lctx.fill();
        }
      }
    }

    // Cut out the central table's directional floor shadow from the sunbeam!
    if (cutTableShadow && proj.tableShadowOnFloor.length >= 3) {
      const shadowPts = cam.projectPolygon(proj.tableShadowOnFloor);
      if (this.tracePoly(lctx, shadowPts)) {
        lctx.globalCompositeOperation = 'destination-out';
        lctx.fillStyle = 'rgba(0, 0, 0, 0.86)';
        lctx.fill();
        lctx.globalCompositeOperation = 'source-over';
      }
    }

    lctx.restore();

    // Composite onto main canvas with physically cloud-modulated penumbra blur
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    if ('filter' in ctx) {
      ctx.filter = `blur(${Math.max(1.5, blurPx).toFixed(1)}px)`;
    }
    ctx.drawImage(this.lightCanvas, 0, 0, this.width, this.height);
    if ('filter' in ctx) {
      // Soft secondary bounce halo
      ctx.filter = `blur(${Math.max(14, blurPx * 3.2).toFixed(1)}px)`;
      ctx.globalAlpha = 0.35;
      ctx.drawImage(this.lightCanvas, 0, 0, this.width, this.height);
      ctx.filter = 'none';
    }
    ctx.restore();
  }

  private drawEmptyBookshelf(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    palette: ScenePalette
  ): void {
    const { x0, x1, z0, z1, y0, y1 } = ROOM.bookshelf;

    // Dark recessed interior back panel of the empty bookcase
    const recessLum = Math.round(22 + palette.ambientLevel * 58);
    const recessCol = `rgb(${recessLum + 10}, ${recessLum + 4}, ${recessLum})`;

    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: x0 + 0.03, y: y0 + 0.06, z: z0 + 0.03 },
        { x: x0 + 0.03, y: y0 + 0.06, z: z1 - 0.03 },
        { x: x0 + 0.03, y: y1 - 0.04, z: z1 - 0.03 },
        { x: x0 + 0.03, y: y1 - 0.04, z: z0 + 0.03 }
      ],
      recessCol
    );

    // Far side panel (z = z0, facing inward toward +z)
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: x0, y: y0, z: z0 + 0.03 },
        { x: x1, y: y0, z: z0 + 0.03 },
        { x: x1, y: y1, z: z0 + 0.03 },
        { x: x0, y: y1, z: z0 + 0.03 }
      ],
      palette.woodFurnitureDark
    );

    // Center vertical divider inside bookcase
    const zMid = (z0 + z1) / 2;
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: x0 + 0.03, y: y0 + 0.06, z: zMid },
        { x: x1 - 0.01, y: y0 + 0.06, z: zMid },
        { x: x1 - 0.01, y: y1 - 0.04, z: zMid },
        { x: x0 + 0.03, y: y1 - 0.04, z: zMid }
      ],
      palette.woodFurnitureDark
    );

    // 5 completely empty horizontal shelves (no books — pure empty room)
    const shelfCount = 5;
    for (let s = 0; s <= shelfCount; s++) {
      const sy = y0 + 0.06 + (s / shelfCount) * (y1 - y0 - 0.1);
      // Shelf upper surface
      this.fillPoly3D(
        ctx,
        cam,
        [
          { x: x0 + 0.02, y: sy, z: z0 + 0.02 },
          { x: x1, y: sy, z: z0 + 0.02 },
          { x: x1, y: sy, z: z1 - 0.02 },
          { x: x0 + 0.02, y: sy, z: z1 - 0.02 }
        ],
        palette.woodFurnitureTop
      );
      // Shelf front lip edge (x = x1)
      this.strokeLine3D(
        ctx,
        cam,
        { x: x1, y: sy, z: z0 },
        { x: x1, y: sy, z: z1 },
        palette.woodFurnitureSide,
        2.2
      );
    }

    // Near side panel (z = z1, facing camera)
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: x0, y: y0, z: z1 },
        { x: x1, y: y0, z: z1 },
        { x: x1, y: y1, z: z1 },
        { x: x0, y: y1, z: z1 }
      ],
      palette.woodFurnitureSide
    );

    // Front vertical stiles (x = x1 at z0 and z1)
    this.strokeLine3D(ctx, cam, { x: x1, y: y0, z: z0 }, { x: x1, y: y1, z: z0 }, palette.woodFurnitureSide, 2.5);
    this.strokeLine3D(ctx, cam, { x: x1, y: y0, z: z1 }, { x: x1, y: y1, z: z1 }, palette.woodFurnitureDark, 2.5);
  }

  private drawEmptyChair(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    palette: ScenePalette,
    cx: number,
    cz: number,
    facingPositiveZ: boolean
  ): void {
    const hw = 0.2;
    const hd = 0.19;
    const seatY = 0.43;
    const backY0 = 0.57;
    const backY1 = 0.77;
    const backZ = facingPositiveZ ? cz - hd : cz + hd;
    const legCol = `rgba(28, 30, 36, ${(0.5 + palette.ambientLevel * 0.35).toFixed(3)})`;

    // 4 thin steel school chair legs
    const corners: Array<[number, number]> = [
      [cx - hw + 0.02, cz - hd + 0.02],
      [cx + hw - 0.02, cz - hd + 0.02],
      [cx + hw - 0.02, cz + hd - 0.02],
      [cx - hw + 0.02, cz + hd - 0.02]
    ];
    for (const [lx, lz] of corners) {
      this.strokeLine3D(ctx, cam, { x: lx, y: 0, z: lz }, { x: lx, y: seatY, z: lz }, legCol, 1.8);
    }
    // Backrest uprights
    this.strokeLine3D(
      ctx,
      cam,
      { x: cx - hw + 0.03, y: seatY, z: backZ },
      { x: cx - hw + 0.03, y: backY1, z: backZ },
      legCol,
      1.8
    );
    this.strokeLine3D(
      ctx,
      cam,
      { x: cx + hw - 0.03, y: seatY, z: backZ },
      { x: cx + hw - 0.03, y: backY1, z: backZ },
      legCol,
      1.8
    );

    // Molded plywood seat
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: cx - hw, y: seatY, z: cz - hd },
        { x: cx + hw, y: seatY, z: cz - hd },
        { x: cx + hw, y: seatY, z: cz + hd },
        { x: cx - hw, y: seatY, z: cz + hd }
      ],
      palette.woodFurnitureSide
    );

    // Molded plywood backrest slat
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: cx - hw + 0.01, y: backY0, z: backZ },
        { x: cx + hw - 0.01, y: backY0, z: backZ },
        { x: cx + hw - 0.01, y: backY1, z: backZ },
        { x: cx - hw + 0.01, y: backY1, z: backZ }
      ],
      palette.woodFurnitureTop
    );
  }

  private drawEmptyTablesAndChairs(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    palette: ScenePalette,
    sunProj: SunlightProjectionResult,
    moonProj: SunlightProjectionResult | null
  ): void {
    const { x0, x1, z0, z1, yTop, thickness } = ROOM.table;

    // Soft ambient contact shadow directly beneath table footprint
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: x0 + 0.04, y: 0.002, z: z0 + 0.04 },
        { x: x1 - 0.04, y: 0.002, z: z0 + 0.04 },
        { x: x1 - 0.04, y: 0.002, z: z1 - 0.04 },
        { x: x0 + 0.04, y: 0.002, z: z1 - 0.04 }
      ],
      'rgba(14, 16, 24, 0.24)'
    );

    // Two empty chairs tucked neatly on the window side (z < z0, further from camera in z)
    this.drawEmptyChair(ctx, cam, palette, 2.32, z0 - 0.14, true);
    this.drawEmptyChair(ctx, cam, palette, 3.38, z0 - 0.14, true);

    // Steel tubular legs of the two pushed-together clubroom tables
    const legCol = `rgba(26, 28, 34, ${(0.58 + palette.ambientLevel * 0.32).toFixed(3)})`;
    const midX = (x0 + x1) / 2;
    const tableLegs: Array<[number, number]> = [
      [x0 + 0.07, z0 + 0.07],
      [x0 + 0.07, z1 - 0.07],
      [midX - 0.04, z0 + 0.07],
      [midX - 0.04, z1 - 0.07],
      [midX + 0.04, z0 + 0.07],
      [midX + 0.04, z1 - 0.07],
      [x1 - 0.07, z0 + 0.07],
      [x1 - 0.07, z1 - 0.07]
    ];
    // Sort legs back-to-front relative to camera (x:5.88, z:3.72)
    tableLegs.sort((a, b) => Math.hypot(b[0] - 5.88, b[1] - 3.72) - Math.hypot(a[0] - 5.88, a[1] - 3.72));
    for (const [lx, lz] of tableLegs) {
      this.strokeLine3D(ctx, cam, { x: lx, y: 0, z: lz }, { x: lx, y: yTop - thickness, z: lz }, legCol, 2.6);
    }

    // Tabletop side aprons (front x = x1 and right z = z1 visible from camera)
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: x1, y: yTop - thickness, z: z0 },
        { x: x1, y: yTop - thickness, z: z1 },
        { x: x1, y: yTop, z: z1 },
        { x: x1, y: yTop, z: z0 }
      ],
      palette.woodFurnitureDark
    );
    this.fillPoly3D(
      ctx,
      cam,
      [
        { x: x0, y: yTop - thickness, z: z1 },
        { x: x1, y: yTop - thickness, z: z1 },
        { x: x1, y: yTop, z: z1 },
        { x: x0, y: yTop, z: z1 }
      ],
      palette.woodFurnitureSide
    );

    // Main completely empty wooden tabletop surface
    const tableScreenPoly = this.fillPoly3D(
      ctx,
      cam,
      [
        { x: x0, y: yTop, z: z0 },
        { x: x1, y: yTop, z: z0 },
        { x: x1, y: yTop, z: z1 },
        { x: x0, y: yTop, z: z1 }
      ],
      palette.woodFurnitureTop
    );

    // Subtle seam separating the two pushed-together long tables
    this.strokeLine3D(
      ctx,
      cam,
      { x: midX, y: yTop + 0.001, z: z0 },
      { x: midX, y: yTop + 0.001, z: z1 },
      'rgba(36, 22, 14, 0.28)',
      1
    );
    this.strokeLine3D(
      ctx,
      cam,
      { x: x0, y: yTop + 0.001, z: (z0 + z1) / 2 },
      { x: x1, y: yTop + 0.001, z: (z0 + z1) / 2 },
      'rgba(36, 22, 14, 0.18)',
      0.9
    );

    // Direct ray-projected sunbeams (or moonlight) clipped cleanly onto the tabletop!
    const activeTableLight =
      sunProj.active && palette.directSunStrength > 0.01
        ? {
            proj: sunProj,
            col: palette.sunlightColor,
            alpha: palette.directSunStrength * (0.38 + 0.4 * sunProj.incidenceCos),
            blur: Math.max(1.5, palette.sunbeamBlurPx * 0.6)
          }
        : moonProj && moonProj.active && palette.directMoonStrength > 0.015
          ? {
              proj: moonProj,
              col: { r: 186, g: 208, b: 242 },
              alpha: palette.directMoonStrength * 0.22,
              blur: 6
            }
          : null;

    if (activeTableLight && tableScreenPoly.length >= 3) {
      ctx.save();
      if (this.tracePoly(ctx, tableScreenPoly)) {
        ctx.clip();
        ctx.globalCompositeOperation = 'screen';
        if ('filter' in ctx) {
          ctx.filter = `blur(${activeTableLight.blur.toFixed(1)}px)`;
        }
        ctx.fillStyle = rgbToCss(activeTableLight.col, Math.min(0.88, activeTableLight.alpha));
        for (const pane of activeTableLight.proj.panes) {
          if (pane.tableTopPoly.length >= 3) {
            const pts = cam.projectPolygon(pane.tableTopPoly);
            if (this.tracePoly(ctx, pts)) ctx.fill();
          }
        }
        if ('filter' in ctx) ctx.filter = 'none';
      }
      ctx.restore();
    }

    // Two empty chairs neatly tucked on the corridor/near side (z > z1)
    this.drawEmptyChair(ctx, cam, palette, 2.32, z1 + 0.14, false);
    this.drawEmptyChair(ctx, cam, palette, 3.38, z1 + 0.14, false);
  }

  private drawVolumetricShaftsAndDust(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    sunProj: SunlightProjectionResult,
    palette: ScenePalette,
    animTime: number,
    motionPaused: boolean
  ): void {
    const hulls: Vec2[][] = [];
    let minX = this.width;
    let maxX = 0;
    let minY = this.height;
    let maxY = 0;

    ctx.save();
    ctx.globalCompositeOperation = 'screen';

    const shaftAlpha = palette.directSunStrength * 0.042;
    for (const pane of sunProj.panes) {
      // Project 3D pane corners + hit points and take 2D convex hull
      const pts2d: Vec2[] = [];
      for (const p3 of [...pane.paneCorners, ...pane.hitPoints]) {
        const p2 = cam.projectPoint(p3);
        if (p2) pts2d.push(p2);
      }
      if (pts2d.length < 4) continue;
      const hull = convexHull2D(pts2d);
      if (hull.length < 3) continue;
      hulls.push(hull);

      let pTop = hull[0];
      let pBot = hull[0];
      for (const p of hull) {
        if (p.y < pTop.y) pTop = p;
        if (p.y > pBot.y) pBot = p;
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }

      const grad = ctx.createLinearGradient(pTop.x, pTop.y, pBot.x, pBot.y);
      grad.addColorStop(0, rgbToCss(palette.sunlightColor, shaftAlpha * 1.15));
      grad.addColorStop(1, rgbToCss(palette.sunlightColor, shaftAlpha * 0.15));
      if (this.tracePoly(ctx, hull)) {
        ctx.fillStyle = grad;
        ctx.fill();
      }
    }

    // Floating dust motes clipped strictly inside the volumetric light shafts
    if (hulls.length > 0 && maxX > minX) {
      ctx.beginPath();
      for (const hull of hulls) {
        ctx.moveTo(hull[0].x, hull[0].y);
        for (let i = 1; i < hull.length; i++) ctx.lineTo(hull[i].x, hull[i].y);
        ctx.closePath();
      }
      ctx.clip();

      const spanW = maxX - minX;
      const spanH = Math.max(80, maxY - minY);
      for (const dm of this.dustMotes) {
        const driftU = motionPaused
          ? dm.u
          : (((dm.u + Math.sin(animTime * 0.25 + dm.phase) * 0.04) % 1) + 1) % 1;
        const driftV = motionPaused
          ? dm.v
          : (((dm.v - animTime * dm.speed * 0.22) % 1) + 1) % 1;
        const x = minX + driftU * spanW;
        const y = minY + driftV * spanH;
        const shimmer = motionPaused ? 0.7 : 0.45 + 0.55 * Math.sin(animTime * 1.1 + dm.phase);
        const alpha = palette.directSunStrength * 0.48 * shimmer;

        ctx.fillStyle = rgbToCss(palette.sunlightColor, alpha);
        ctx.beginPath();
        ctx.arc(x, y, dm.radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawWindowSashesAndGlass(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    palette: ScenePalette,
    weather: WeatherState
  ): void {
    const { sillY, transomY, topY, bays } = ROOM.windowWall;
    const metalLum = Math.round(54 + palette.ambientLevel * 128);
    const sashOuterCol = `rgb(${metalLum}, ${metalLum + 4}, ${metalLum + 9})`;
    const sashInnerCol = `rgb(${Math.max(24, metalLum - 22)}, ${Math.max(26, metalLum - 18)}, ${Math.max(32, metalLum - 12)})`;
    const jambCol = palette.wallWindow;

    for (const bay of bays) {
      // 16cm exterior concrete wall reveal / jamb depth (z: -0.14 .. 0)
      this.fillPoly3D(
        ctx,
        cam,
        [
          { x: bay.x0, y: sillY, z: -0.14 },
          { x: bay.x0, y: sillY, z: 0 },
          { x: bay.x0, y: topY, z: 0 },
          { x: bay.x0, y: topY, z: -0.14 }
        ],
        jambCol
      );

      // Outer bay aluminum frame
      const frameBars: Array<[Vec3, Vec3, number, string]> = [
        [{ x: bay.x0, y: sillY, z: 0 }, { x: bay.x1, y: sillY, z: 0 }, 4.2, sashOuterCol],
        [{ x: bay.x0, y: topY, z: 0 }, { x: bay.x1, y: topY, z: 0 }, 4.0, sashInnerCol],
        [{ x: bay.x0, y: transomY, z: 0 }, { x: bay.x1, y: transomY, z: 0 }, 3.8, sashOuterCol],
        [{ x: bay.x0, y: sillY, z: 0 }, { x: bay.x0, y: topY, z: 0 }, 4.2, sashInnerCol],
        [{ x: bay.x1, y: sillY, z: 0 }, { x: bay.x1, y: topY, z: 0 }, 4.2, sashOuterCol]
      ];
      const midX = (bay.x0 + bay.x1) / 2;
      // Center vertical sliding sash interlock stile + lock
      frameBars.push([{ x: midX, y: sillY, z: 0 }, { x: midX, y: topY, z: 0 }, 3.2, sashInnerCol]);

      for (const [a, b, w, col] of frameBars) {
        this.strokeLine3D(ctx, cam, a, b, col, w);
      }

      // Small crescent lock at mid-height of sliding sash
      const lockPt = cam.projectPoint({ x: midX, y: (sillY + transomY) * 0.5, z: 0.01 });
      if (lockPt) {
        ctx.fillStyle = sashInnerCol;
        ctx.fillRect(lockPt.x - 1.5, lockPt.y - 4, 3, 8);
      }
    }

    // Subtle glass specular reflection & rain droplets on glass
    for (let idx = 0; idx < WINDOW_PANES.length; idx++) {
      const pane = WINDOW_PANES[idx];
      const pts = cam.projectPolygon(pane.corners);
      if (pts.length >= 3 && this.tracePoly(ctx, pts)) {
        ctx.fillStyle = `rgba(220, 236, 252, ${(0.025 + palette.ambientLevel * 0.02).toFixed(3)})`;
        ctx.fill();
      }
    }

    if (weather.condition === 'rain') {
      ctx.fillStyle = 'rgba(224, 238, 252, 0.45)';
      for (const gd of this.glassDrops) {
        const pane = WINDOW_PANES[gd.paneIdx];
        if (!pane) continue;
        const gx = pane.x0 + gd.u * (pane.x1 - pane.x0);
        const gy = pane.y0 + gd.v * (pane.y1 - pane.y0);
        const p = cam.projectPoint({ x: gx, y: gy, z: 0.002 });
        if (p) {
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, gd.r * 0.65, gd.r * 1.25, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  private drawSheerCurtains(
    ctx: CanvasRenderingContext2D,
    cam: RoomCamera,
    palette: ScenePalette,
    weather: WeatherState,
    animTime: number,
    motionPaused: boolean
  ): void {
    const { sillY, topY, bays } = ROOM.windowWall;
    // Curtain panels gathered gracefully at key pier stations along the window wall
    const curtainConfigs = [
      { xAnchor: bays[0].x0 + 0.02, dir: 1, widthM: 0.34, phase: 0.2 },
      { xAnchor: bays[0].x1 - 0.02, dir: -1, widthM: 0.28, phase: 1.5 },
      { xAnchor: bays[1].x1 - 0.02, dir: -1, widthM: 0.26, phase: 2.8 },
      { xAnchor: bays[2].x1 - 0.02, dir: -1, widthM: 0.38, phase: 4.1 }
    ];

    const windFactor = Math.min(1.6, weather.windSpeedKmh / 16);
    const yTop = topY - 0.02;
    const yBot = sillY - 0.04;
    const segments = 10;

    // Thin curtain rail above windows
    this.strokeLine3D(
      ctx,
      cam,
      { x: bays[0].x0 - 0.05, y: yTop + 0.03, z: 0.06 },
      { x: bays[2].x1 + 0.05, y: yTop + 0.03, z: 0.06 },
      `rgba(160, 166, 174, ${(0.4 + palette.ambientLevel * 0.4).toFixed(3)})`,
      2.0
    );

    for (const cc of curtainConfigs) {
      const leftEdge: Vec3[] = [];
      const rightEdge: Vec3[] = [];

      for (let i = 0; i <= segments; i++) {
        const v = i / segments; // 0 at top rail, 1 at bottom hem
        const y = yTop - v * (yTop - yBot);
        const billowEnv = Math.pow(Math.sin(v * Math.PI * 0.88), 1.25);
        const breath = motionPaused
          ? 0.035 * billowEnv
          : (0.035 +
              (0.03 + windFactor * 0.075) *
                (0.55 +
                  0.45 * Math.sin(animTime * (0.85 + windFactor * 0.4) + cc.phase - v * 1.8))) *
            billowEnv;

        const swayX = motionPaused
          ? 0
          : Math.sin(animTime * 0.7 + cc.phase + v * 1.5) * (0.015 + windFactor * 0.035) * v;

        const x0 = cc.xAnchor + swayX * 0.3;
        const x1 = cc.xAnchor + cc.dir * cc.widthM * (0.82 + 0.24 * v) + swayX;
        const z0 = 0.05 + breath * 0.45;
        const z1 = 0.07 + breath;

        leftEdge.push({ x: x0, y, z: z0 });
        rightEdge.push({ x: x1, y, z: z1 });
      }

      const poly3D = leftEdge.concat(rightEdge.slice().reverse());
      const pts = cam.projectPolygon(poly3D);
      if (this.tracePoly(ctx, pts)) {
        ctx.fillStyle = palette.curtainFillRgba;
        ctx.fill();
        ctx.strokeStyle = palette.curtainEdgeRgba;
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }

      // Soft vertical fabric pleats
      for (let pleat = 1; pleat <= 3; pleat++) {
        const f = pleat / 4;
        const pleatPts: Vec2[] = [];
        for (let i = 0; i <= segments; i++) {
          const a = leftEdge[i];
          const b = rightEdge[i];
          const p2 = cam.projectPoint({
            x: a.x + (b.x - a.x) * f,
            y: a.y,
            z: a.z + (b.z - a.z) * f + (pleat % 2 === 0 ? 0.012 : -0.008)
          });
          if (p2) pleatPts.push(p2);
        }
        if (pleatPts.length >= 2) {
          ctx.beginPath();
          ctx.moveTo(pleatPts[0].x, pleatPts[0].y);
          for (let i = 1; i < pleatPts.length; i++) ctx.lineTo(pleatPts[i].x, pleatPts[i].y);
          ctx.strokeStyle = palette.curtainEdgeRgba;
          ctx.lineWidth = 0.65;
          ctx.stroke();
        }
      }
    }
  }

  private drawAtmosphericFinish(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    palette: ScenePalette
  ): void {
    // Subtle room atmosphere unify wash
    ctx.fillStyle = palette.roomAtmosphereRgba;
    ctx.fillRect(0, 0, width, height);

    // Gentle optical vignette around frame corners (classic 35mm anime camera lens falloff)
    const vig = ctx.createRadialGradient(
      width * 0.46,
      height * 0.48,
      Math.min(width, height) * 0.36,
      width * 0.5,
      height * 0.5,
      Math.hypot(width, height) * 0.62
    );
    vig.addColorStop(0, 'rgba(10, 14, 22, 0)');
    vig.addColorStop(1, `rgba(10, 14, 22, ${(0.34 - palette.ambientLevel * 0.12).toFixed(3)})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);

    // Subtle watercolor paper / 35mm grain overlay
    if (this.grainPattern) {
      ctx.fillStyle = this.grainPattern;
      ctx.fillRect(0, 0, width, height);
    }
  }
}
