export const SITE = {
  nameJa: '兵庫県立西宮北高等学校（苦楽園）',
  clubroomJa: '県立北高校・文芸部室',
  lat: 34.761472, // 34°45′41.3″N
  lon: 135.312833, // 135°18′46.2″E
  elevationM: 202, // DEM elevation at Kurakuen hillside (m)
  timeZone: 'Asia/Tokyo',
  /** Main building long axis from GSI KIBAN 2500 / OpenStreetMap: 102.3° ESE <-> 282.3° WNW */
  buildingAxisAzimuthDeg: 102.3,
  /** Outward normal azimuth of the south-southwest window wall: 192.3° (S12.3°W) */
  windowAzimuthDeg: 192.3
} as const;

export const TOPOGRAPHIC_HORIZON_PROFILE: ReadonlyArray<readonly [number, number]> = [
  [0, 4.54],
  [10, 3.0],
  [20, 1.67],
  [30, 2.29],
  [40, 1.24],
  [50, -0.53],
  [60, -1.39],
  [70, -1.49],
  [80, -1.56],
  [90, -1.58],
  [100, -1.6],
  [110, -1.6],
  [120, -1.63],
  [130, -1.65],
  [140, -1.67],
  [150, -1.64],
  [160, -1.68],
  [170, -1.68],
  [180, -1.68],
  [190, -1.68],
  [200, -1.68],
  [210, -1.68],
  [220, -0.93],
  [230, 1.52],
  [240, 4.33],
  [250, 7.68],
  [260, 10.11],
  [270, 10.11],
  [280, 13.9],
  [290, 15.37],
  [300, 14.03],
  [310, 12.99],
  [320, 10.24],
  [330, 7.45],
  [340, 5.52],
  [350, 5.11]
] as const;

export function getHorizonElevation(azimuthDeg: number): number {
  const az = ((azimuthDeg % 360) + 360) % 360;
  const step = 10;
  const count = TOPOGRAPHIC_HORIZON_PROFILE.length;
  const idx0 = Math.floor(az / step) % count;
  const idx1 = (idx0 + 1) % count;
  const frac = (az - idx0 * step) / step;
  const h0 = TOPOGRAPHIC_HORIZON_PROFILE[idx0][1];
  const h1 = TOPOGRAPHIC_HORIZON_PROFILE[idx1][1];
  return h0 + (h1 - h0) * frac;
}

export interface TimePreset {
  id: string;
  label: string;
  isoJst: string | null;
  description: string;
}

export const TIME_PRESETS: ReadonlyArray<TimePreset> = [
  {
    id: 'live',
    label: '現在 (実時間)',
    isoJst: null,
    description: '西宮市苦楽園の現在時刻とリアルタイム同期'
  },
  {
    id: 'summer-solstice',
    label: '夏至 6/21 12:00',
    isoJst: '2026-06-21T12:00:00+09:00',
    description: '太陽高度約78.7°。窓際にのみ鋭く短い夏の日差しが落ちる正午'
  },
  {
    id: 'endless-eight',
    label: '八月十七日 16:15',
    isoJst: '2026-08-17T16:15:00+09:00',
    description: '晩夏の放課後。西寄りの傾いた琥珀色の光が長机を横切る時刻'
  },
  {
    id: 'disappearance',
    label: '十二月十八日 07:45',
    isoJst: '2026-12-18T07:45:00+09:00',
    description: '改変の朝。東南東の低い冬の朝日が部屋の奥深くまで差し込む'
  },
  {
    id: 'winter-solstice',
    label: '冬至 12/22 12:30',
    isoJst: '2026-12-22T12:30:00+09:00',
    description: '太陽高度約31.8°。澄んだ冬の陽光が部屋の最奥まで届く正午過ぎ'
  },
  {
    id: 'closure',
    label: '閉校 2027/3/1 15:30',
    isoJst: '2027-03-01T15:30:00+09:00',
    description: '兵庫県立西宮北高等学校 閉校の春。柔らかな午後の斜光'
  }
];
