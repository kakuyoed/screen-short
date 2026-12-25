const paths = {
  select: '<path d="M5 3l12 7-5.2 1.4L9 17z"/>',
  crop: '<path d="M6 2v12h12M2 6h12v12"/>',
  arrow: '<path d="M4 16L16 4M8.5 4H16v7.5"/>',
  line: '<path d="M4 16L16 4"/>',
  rect: '<rect x="3" y="4.5" width="14" height="11" rx="1.5"/>',
  ellipse: '<ellipse cx="10" cy="10" rx="7.5" ry="6"/>',
  pen: '<path d="M3 14c2-6 4-9 5.5-8S6 13 8 13.500s3-5 4.500-4.500 0 4 4.500 3"/>',
  highlight: '<path d="M7 12l6.500-8.500 3.500 2.700L10.500 14.500 6.500 15z"/><path d="M3 18h9" stroke-width="2.600"/>',
  text: '<path d="M4 6V4h12v2M10 4v12M7.500 16h5"/>',
  step: '<circle cx="10" cy="10" r="7.500"/><path d="M8.500 8l2-1.500V13.500"/>',
  blur: '<path d="M3 3h4.600v4.600H3zM12.400 3H17v4.600h-4.600zM7.700 7.700h4.600v4.600H7.700zM3 12.400h4.600V17H3zM12.400 12.400H17V17h-4.600z" fill="currentColor" stroke="none"/>',
  spotlight: '<circle cx="10" cy="10" r="3.500"/><path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.300 4.300l1.400 1.400M14.300 14.300l1.400 1.400M4.300 15.700l1.400-1.400M14.300 5.700l1.400-1.400"/>',
  undo: '<path d="M7 4L3 8l4 4M3 8h8.500a5 5 0 010 10H8"/>',
  redo: '<path d="M13 4l4 4-4 4M17 8H8.500a5 5 0 000 10H12"/>',
  ocr: '<path d="M3 7V4.500A1.500 1.500 0 014.500 3H7M13 3h2.500A1.500 1.500 0 0117 4.500V7M17 13v2.500a1.500 1.500 0 01-1.500 1.500H13M7 17H4.500A1.500 1.500 0 013 15.500V13M7 8V7h6v1M10 7v6"/>',
  expand: '<path d="M12 3h5v5M17 3l-6 6M8 17H3v-5M3 17l6-6"/>',
  save: '<path d="M10 3v9M6 8.500l4 4 4-4M3.500 16.500h13"/>',
  copy: '<rect x="7" y="7" width="10" height="10" rx="1.500"/><path d="M13 4.500V4a1 1 0 00-1-1H4a1 1 0 00-1 1v8a1 1 0 001 1h.500"/>',
  close: '<path d="M5 5l10 10M15 5L5 15"/>',
  drag: '<path d="M7 9.500V5a1.300 1.300 0 012.600 0v4M9.600 8.500V4a1.300 1.300 0 012.600 0v5M12.200 9V5.500a1.300 1.300 0 012.600 0V12c0 3-2 5.500-5 5.500-2.500 0-3.700-1.200-5-3.500l-1.500-2.700c-.5-1 1-2 1.900-1L7 12"/>',
  trash: '<path d="M4 5.500h12M8 5.500V4a1 1 0 011-1h2a1 1 0 011 1v1.500M5.500 5.500l.7 10.600a1 1 0 001 .9h5.600a1 1 0 001-.9l.7-10.600"/>',
  edit: '<path d="M12.500 4.500l3 3L7 16l-4 1 1-4z"/>',
};

export const icon = (name) =>
  `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.600" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
