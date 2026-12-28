import { describe, expect, it } from 'vitest';
import { SITE, getHorizonElevation } from '../src/geo/site';
import { formatJstParts, getLunarPosition, getSolarPosition } from '../src/geo/astronomy';
import {
  ROOM,
  computeWindowLightProjection,
  createRoomCamera
} from '../src/scene/camera';

describe('Nishinomiya Kita High School geographical & astronomical models', () => {
  it('computes accurate Summer Solstice noon solar altitude (~78.7°)', () => {
    const summerNoon = new Date('2026-06-21T12:00:00+09:00');
    const pos = getSolarPosition(summerNoon, SITE.lat, SITE.lon);
    expect(pos.altitudeDeg).toBeGreaterThan(78.3);
    expect(pos.altitudeDeg).toBeLessThan(79.1);
    expect(pos.isAboveTopographicHorizon).toBe(true);
    expect(pos.isTopographicShadow).toBe(false);
    expect(pos.phase).toBe('day');
  });

  it('computes accurate Winter Solstice noon solar altitude (~31.8°)', () => {
    const winterNoon = new Date('2026-12-22T12:00:00+09:00');
    const pos = getSolarPosition(winterNoon, SITE.lat, SITE.lon);
    expect(pos.altitudeDeg).toBeGreaterThan(31.5);
    expect(pos.altitudeDeg).toBeLessThan(32.2);
    expect(pos.isAboveTopographicHorizon).toBe(true);
  });

  it('models Osaka Bay negative horizon (-1.68°) and Rokko WNW mountain ridge (+15.37°)', () => {
    expect(getHorizonElevation(180)).toBeCloseTo(-1.68, 2);
    expect(getHorizonElevation(290)).toBeCloseTo(15.37, 2);

    // Late summer afternoon (~18:20 JST on June 21): sun is astronomically up (> 5°),
    // yet drops behind the WNW Rokko ridge (~14–15°), triggering topographic shadow!
    const summerEvening = new Date('2026-06-21T18:20:00+09:00');
    const pos = getSolarPosition(summerEvening, SITE.lat, SITE.lon);
    expect(pos.isAboveAstronomicalHorizon).toBe(true);
    expect(pos.altitudeDeg).toBeGreaterThan(3);
    expect(pos.altitudeDeg).toBeLessThan(pos.horizonDeg);
    expect(pos.isTopographicShadow).toBe(true);
    expect(pos.phase).toBe('mountain-shadow');
  });

  it('formats JST wall-clock parts accurately regardless of host timezone', () => {
    const d = new Date('2026-12-18T07:45:30+09:00');
    const jst = formatJstParts(d);
    expect(jst.year).toBe(2026);
    expect(jst.month).toBe(12);
    expect(jst.day).toBe(18);
    expect(jst.hour).toBe(7);
    expect(jst.minute).toBe(45);
    expect(jst.second).toBe(30);
    expect(jst.dateInputString).toBe('2026-12-18');
  });

  it('computes bounded lunar illumination and position', () => {
    const night = new Date('2026-12-27T22:00:00+09:00');
    const moon = getLunarPosition(night);
    expect(moon.illumination).toBeGreaterThanOrEqual(0);
    expect(moon.illumination).toBeLessThanOrEqual(1);
    expect(moon.azimuthDeg).toBeGreaterThanOrEqual(0);
    expect(moon.azimuthDeg).toBeLessThan(360);
  });
});

describe('3D-to-2D room camera chirality and ray-projected sunbeams', () => {
  it('preserves left-right and up-down chirality (SSW window on left, NNE wall on right)', () => {
    const cam = createRoomCamera(1280, 720);
    const leftWindowPt = cam.projectPoint({ x: 2.5, y: 1.5, z: 0 });
    const rightWallPt = cam.projectPoint({ x: 2.5, y: 1.5, z: ROOM.depth });
    const ceilingPt = cam.projectPoint({ x: 0.2, y: ROOM.height, z: 2.5 });
    const floorPt = cam.projectPoint({ x: 0.2, y: 0, z: 2.5 });

    expect(leftWindowPt).not.toBeNull();
    expect(rightWallPt).not.toBeNull();
    expect(ceilingPt).not.toBeNull();
    expect(floorPt).not.toBeNull();

    expect(leftWindowPt!.x).toBeLessThan(cam.cx);
    expect(rightWallPt!.x).toBeGreaterThan(cam.cx);
    expect(ceilingPt!.y).toBeLessThan(floorPt!.y);
  });

  it('casts deep winter sunbeams across floor/table and steep shallow sunbeams in summer', () => {
    const winterPos = getSolarPosition(new Date('2026-12-22T12:30:00+09:00'));
    const winterProj = computeWindowLightProjection(
      winterPos.azimuthDeg,
      winterPos.altitudeDeg,
      winterPos.isAboveTopographicHorizon
    );
    expect(winterProj.active).toBe(true);
    expect(winterProj.panes.length).toBeGreaterThan(0);

    const winterMaxZ = Math.max(
      ...winterProj.panes.flatMap((p) => p.floorPoly.map((v) => v.z))
    );
    expect(winterMaxZ).toBeGreaterThan(3.4);

    // Tabletop should also receive direct winter midday sunlight
    const winterTableHits = winterProj.panes.filter((p) => p.tableTopPoly.length >= 3);
    expect(winterTableHits.length).toBeGreaterThan(0);

    // Summer Solstice noon (~78.7°): steep beam stays close to window wall
    const summerPos = getSolarPosition(new Date('2026-06-21T12:00:00+09:00'));
    const summerProj = computeWindowLightProjection(
      summerPos.azimuthDeg,
      summerPos.altitudeDeg,
      summerPos.isAboveTopographicHorizon
    );
    expect(summerProj.active).toBe(true);
    const summerMaxZ = Math.max(
      ...summerProj.panes.flatMap((p) => p.floorPoly.map((v) => v.z))
    );
    expect(summerMaxZ).toBeLessThan(0.9);
  });

  it('produces zero sunbeams when sun is behind building wall or occluded by mountains', () => {
    // Early summer morning (05:30 JST): sun is in ENE (~66°), behind the 192.3° SSW window plane
    const dawnPos = getSolarPosition(new Date('2026-06-21T05:30:00+09:00'));
    const dawnProj = computeWindowLightProjection(
      dawnPos.azimuthDeg,
      dawnPos.altitudeDeg,
      dawnPos.isAboveTopographicHorizon
    );
    expect(dawnProj.active).toBe(false);
    expect(dawnProj.panes.length).toBe(0);

    // Night time
    const nightPos = getSolarPosition(new Date('2026-12-27T23:00:00+09:00'));
    const nightProj = computeWindowLightProjection(
      nightPos.azimuthDeg,
      nightPos.altitudeDeg,
      nightPos.isAboveTopographicHorizon
    );
    expect(nightProj.active).toBe(false);
  });
});
