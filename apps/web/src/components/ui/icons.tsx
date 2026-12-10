import type { SVGProps } from 'react';

/**
 * Small line-icon set drawn for this app (24×24 grid, 1.75 stroke). Each entry is one or more
 * path `d` strings, so new icons stay one line each.
 */
const PATHS = {
  dashboard: ['M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-4H4zM14 7h6V4h-6z'],
  folder: [
    'M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2h9A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z',
  ],
  image: ['M4 5h16v14H4z', 'M4 16l5-5 4 4 2-2 5 5', 'M15.5 9.5h.01'],
  send: ['M21 3 10 14', 'M21 3l-6.5 18-4.5-7-7-4.5z'],
  shield: ['M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z', 'M9 12l2 2 4-4'],
  users: [
    'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
    'M2.5 20a6.5 6.5 0 0 1 13 0',
    'M16 4.5a3.5 3.5 0 0 1 0 6.5',
    'M18 14a6.5 6.5 0 0 1 3.5 6',
  ],
  plug: ['M9 3v5M15 3v5', 'M6 8h12v3a6 6 0 0 1-12 0z', 'M12 17v4'],
  pulse: ['M3 12h4l2.5-6 5 12 2.5-6h4'],
  settings: [
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    'M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4.9a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.5a7 7 0 0 0-2 1.2l-2.4-.9-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-.9a7 7 0 0 0 2 1.2L10 21h4l.5-2.5a7 7 0 0 0 2-1.2l2.4.9 2-3.4-2-1.6c.07-.4.1-.8.1-1.2z',
  ],
  bell: ['M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z', 'M10 20.5a2 2 0 0 0 4 0'],
  menu: ['M4 7h16M4 12h16M4 17h16'],
  arrowLeft: ['M19 12H5', 'M11 6l-6 6 6 6'],
  check: ['M5 12.5l4.5 4.5L19 7'],
  plus: ['M12 5v14M5 12h14'],
  sparkles: [
    'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
    'M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
  ],
  clipboard: [
    'M9 4h6v3H9z',
    'M9 5.5H6.5A1.5 1.5 0 0 0 5 7v12.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V7a1.5 1.5 0 0 0-1.5-1.5H15',
    'M8.5 12h7M8.5 16h4.5',
  ],
  photos: ['M7 7h13v12H7z', 'M4 4h12', 'M4 4v12', 'M7 16l4-4 3 3 2-2 4 4'],
  music: [
    'M9 18V5l11-2v13',
    'M6.5 20.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
    'M17.5 18.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  ],
  quote: ['M5 6h14M5 10h14M5 14h9', 'M5 18h6'],
  box: ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M4 7.5l8 4.5 8-4.5', 'M12 12v9'],
  steps: ['M4 18h5v-4h5v-4h6', 'M4 6h3M4 10h1'],
  trophy: [
    'M8 4h8v5a4 4 0 0 1-8 0z',
    'M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4',
    'M12 13v4M8.5 20h7l-1-3h-5z',
  ],
  bulb: [
    'M9 18h6M10 21h4',
    'M12 3a6 6 0 0 0-3.5 10.9c.6.4 1 1.1 1 1.8V16h5v-.3c0-.7.4-1.4 1-1.8A6 6 0 0 0 12 3z',
  ],
  moon: ['M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z'],
  megaphone: ['M3 10v4h3l9 5V5L6 10z', 'M18 9a4 4 0 0 1 0 6', 'M7 14l1.5 6h3L10 15'],
  rocket: [
    'M12 15l-3-3c1.5-5 5-8 11-9-1 6-4 9.5-9 11z',
    'M9 12H5l3-4h4M12 15v4l4-3v-4',
    'M6 16c-1.5 1-2 3-2 4 1 0 3-.5 4-2',
  ],
  camera: ['M4 8h3l2-3h6l2 3h3v11H4z', 'M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z'],
  car: [
    'M5 16h14v-4l-2-5H7l-2 5z',
    'M5 12h14',
    'M7.5 19a1.5 1.5 0 1 0 0-3M16.5 19a1.5 1.5 0 1 1 0-3',
  ],
  leaf: ['M5 19c0-9 5-14 15-15-1 10-6 15-15 15z', 'M5 19l8-8'],
  blocks: ['M4 13h7v7H4zM13 13h7v7h-7zM8.5 4h7v7h-7z'],
  atom: [
    'M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z',
    'M12 21c2.2 0 4-4 4-9s-1.8-9-4-9-4 4-4 9 1.8 9 4 9z',
    'M4.2 16.5c1.1 1.9 5.5 1.4 9.8-1.1s6.9-6.1 5.8-8-5.5-1.4-9.8 1.1-6.9 6.1-5.8 8z',
  ],
  columns: ['M3 21h18M5 18h14M12 3l8 4H4z', 'M6.5 8v10M10 8v10M14 8v10M17.5 8v10'],
  ticket: ['M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z', 'M14 7v10'],
  book: [
    'M4 5.5C6.5 4 9.5 4 12 6c2.5-2 5.5-2 8-.5V19c-2.5-1.5-5.5-1.5-8 .5-2.5-2-5.5-2-8-.5z',
    'M12 6v13.5',
  ],
  dots: ['M6 12h.01M12 12h.01M18 12h.01'],
  globe: [
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
    'M3 12h18',
    'M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9z',
  ],
  palette: [
    'M12 21a9 9 0 1 1 9-9c0 2-1.5 3-3.5 3H16a2 2 0 0 0-1.5 3.3c.4.5.5 1 .3 1.6-.3.7-1.4 1.1-2.8 1.1z',
    'M7.5 11h.01M10 7h.01M14.5 7h.01',
  ],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
  type: ['M5 6V4h14v2', 'M12 4v16M9 20h6'],
  play: ['M8 5v14l11-7z'],
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  className = 'size-5',
  ...props
}: { name: IconName } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
      {...props}
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
