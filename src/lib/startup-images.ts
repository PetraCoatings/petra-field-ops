/**
 * iPhone launch screens for the installed app (public/startup/, made by
 * scripts/generate-startup-images.py). Without these, iPhones show a blank
 * screen — black in dark mode — while the app opens.
 */
const DEVICES: [width: number, height: number, ratio: number][] = [
  [440, 956, 3], [402, 874, 3], [420, 912, 3], [430, 932, 3], [393, 852, 3],
  [428, 926, 3], [390, 844, 3], [375, 812, 3], [414, 896, 3], [414, 896, 2],
  [414, 736, 3], [375, 667, 2], [320, 568, 2],
];

export const startupImages = DEVICES.map(([w, h, r]) => ({
  url: `/startup/iphone-${w * r}x${h * r}.png`,
  media: `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: portrait)`,
}));
