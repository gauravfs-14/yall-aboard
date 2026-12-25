/** Small stroked icons on a 20-unit grid. Drawn here because there are only a dozen. */
const paths = {
  search: 'M9 3.5a5.500 5.500 0 1 0 0 11a5.500 5.500 0 0 0 0-11M13.200 13.200L17 17',
  close: 'M5 5l10 10M15 5L5 15',
  plus: 'M10 4v12M4 10h12',
  minus: 'M4 10h12',
  play: 'M7 4.500v11l8.500-5.500z',
  pause: 'M7 4.500v11M13 4.500v11',
  back: 'M12 4.500L6.500 10l5.500 5.500',
  next: 'M8 4.500l5.500 5.500L8 15.500',
  state: 'M7.500 3h3v4.500l5 1.500l1 3l-3 2l-2 3.500l-2.500-3l-2 .5l-3.500-4h4z',
  locate: 'M10 2.500v3M10 14.500v3M2.500 10h3M14.500 10h3M10 6a4 4 0 1 0 0 8a4 4 0 0 0 0-8',
  sun: 'M10 6.500a3.500 3.500 0 1 0 0 7a3.500 3.500 0 0 0 0-7M10 2v1.500M10 16.500V18M2 10h1.500M16.500 10H18M4.300 4.300l1.100 1.100M14.600 14.600l1.100 1.100M4.300 15.700l1.100-1.100M14.600 5.400l1.100-1.100',
  eye: 'M2 10s3-5 8-5s8 5 8 5s-3 5-8 5s-8-5-8-5M10 7.800a2.200 2.200 0 1 0 0 4.400a2.200 2.200 0 0 0 0-4.400',
  layers: 'M10 3l7 4l-7 4l-7-4zM3.500 11L10 14.700L16.500 11',
  link: 'M8.500 11.500l3-3M7 9L4.800 11.200a2.800 2.800 0 0 0 4 4L11 13M9 7l2.200-2.200a2.800 2.800 0 0 1 4 4L13 11',
  up: 'M10 16V4.500M5 9.500l5-5l5 5',
  info: 'M10 9v5M10 6.200v.1M10 2.500a7.500 7.500 0 1 0 0 15a7.500 7.500 0 0 0 0-15',
} as const;
export type IconName = keyof typeof paths;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill={name === 'play' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
