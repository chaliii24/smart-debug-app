const ICONS = {
  grid: ['M3 3h7v7H3z', 'M14 3h7v7h-7z', 'M3 14h7v7H3z', 'M14 14h7v7h-7z'],
  bug: [
    'M8 6a4 4 0 1 1 8 0',
    'M6 9h12v6a6 6 0 0 1-12 0z',
    'M12 9v12',
    'M6 12H3',
    'M21 12h-3',
    'M7 18l-2 2',
    'M17 18l2 2',
    'M7 15H4',
    'M20 15h-3',
  ],
  terminal: ['M4 5h16v14H4z', 'M8 10l3 2-3 2', 'M13 14h4'],
  sparkles: [
    'M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6z',
    'M18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8z',
  ],
  settings: [
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    'M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  ],
  plus: ['M12 5v14', 'M5 12h14'],
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M21 21l-4.3-4.3'],
  play: ['M7 4l13 8-13 8z'],
  pause: ['M8 4h3v16H8z', 'M14 4h3v16h-3z'],
  refresh: ['M21 12a9 9 0 1 1-2.6-6.4', 'M21 3v6h-6'],
  copy: ['M9 9h11v11H9z', 'M5 15H4V4h11v1'],
  check: ['M4 12l5 5L20 6'],
  x: ['M6 6l12 12', 'M18 6L6 18'],
  alertTriangle: ['M12 3l10 18H2z', 'M12 9v5', 'M12 18h.01'],
  alertCircle: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 8v5', 'M12 16h.01'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5', 'M12 8h.01'],
  folder: ['M3 6h7l2 2h9v11H3z'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 13v6H5V6h6'],
  undo: ['M9 14L4 9l5-5', 'M4 9h9a7 7 0 0 1 0 14h-3'],
  wand: ['M15 4l5 5', 'M4 20L17 7', 'M6 4v3', 'M4.5 5.5h3', 'M19 15v3', 'M17.5 16.5h3'],
  file: ['M6 3h8l4 4v14H6z', 'M14 3v5h5'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
  cpu: ['M7 7h10v10H7z', 'M9 3v2', 'M15 3v2', 'M9 19v2', 'M15 19v2', 'M3 9h2', 'M3 15h2', 'M19 9h2', 'M19 15h2'],
  chevronDown: ['M6 9l6 6 6-6'],
  chevronRight: ['M9 6l6 6-6 6'],
  shield: ['M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', 'M9 12l2 2 4-4'],
  zap: ['M13 2L4 14h7l-1 8 9-12h-7z'],
  code: ['M8 7l-5 5 5 5', 'M16 7l5 5-5 5'],
  filter: ['M3 5h18', 'M6 12h12', 'M10 19h4'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 14h10l1-14'],
  arrowRight: ['M4 12h16', 'M14 6l6 6-6 6'],
  eye: ['M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  layers: ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5', 'M3 18l9 5 9-5'],
  diff: ['M6 3v12', 'M3 9h6', 'M15 21V9', 'M12 15h6'],
  dot: ['M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0-2 0'],
  activity: ['M3 12h4l3 8 4-16 3 8h4'],
  arrowLeft: ['M20 12H4', 'M10 6l-6 6 6 6'],
};

export function Icon({ name, size = 16, className = '', strokeWidth = 1.7, ...rest }) {
  const paths = ICONS[name] ?? ICONS.dot;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`icon ${className}`.trim()}
      aria-hidden="true"
      {...rest}
    >
      {paths.map((path, index) => (
        <path key={index} d={path} />
      ))}
    </svg>
  );
}

export default Icon;
