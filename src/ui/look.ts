/**
 * The look in one place, shared with the phone apps' design: navy highway signs, a blue road, gold for
 * charging and Overpass lettering. Colors for the page itself are CSS variables in style.css.
 */
export const ROUTE = { light: '#2E7BFF', dark: '#4C92FF' };

/** Hills on the map: a stripe down the middle of the road. */
export const HILL = {
  light: { climb: '#FF8A5C', 'steep-climb': '#A81C10', drop: '#5FE0B0', 'steep-drop': '#0A7F5C' },
  dark: { climb: '#FFA98A', 'steep-climb': '#FF5A3D', drop: '#8DF0CB', 'steep-drop': '#22B889' },
};

const P: Record<string, string> = {
  bolt: '<path d="M13 2 5 14h6l-1 8 9-13h-6z" fill="currentColor" stroke-width="1"/>',
  flag: '<path d="M5 22V3m0 1h13l-3 4.500 3 4.500H5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  undo: '<path d="M9 7H15a5 5 0 0 1 0 10H8M9 7l4-4M9 7l4 4"/>', redo: '<path d="M15 7H9a5 5 0 0 0 0 10h7M15 7l-4-4M15 7l-4 4"/>',
  tune: '<path d="M3 7h9M18 7h3M3 17h3M12 17h9"/><circle cx="15" cy="7" r="2.800"/><circle cx="9" cy="17" r="2.800"/>',
  phone: '<rect x="7" y="2.500" width="10" height="19" rx="2.500"/><path d="M11 18.500h2"/>', grip: '<path d="M9 6v.01M15 6v.01M9 12v.01M15 12v.01M9 18v.01M15 18v.01" stroke-width="3"/>',
  swap: '<path d="M7 4v15M7 19l-3-3M7 19l3-3M17 20V5M17 5l-3 3M17 5l3 3"/>', pin: '<path d="M12 21s7-6.500 7-12a7 7 0 0 0-14 0c0 5.500 7 12 7 12z"/><circle cx="12" cy="9" r="2.400"/>',
  car: '<path d="M3 15l2-5q1-3 4-3h5q2 0 4 3l3 2v5H3z"/><circle cx="7.500" cy="17" r="2"/><circle cx="17" cy="17" r="2"/>', warn: '<path d="M12 4 2.500 20.500h19zM12 10v5M12 17.800v.1"/>',
  down: '<path d="m6 9 6 6 6-6"/>', lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', here: '<path d="m12 3 7 17-7-4-7 4z"/>', clock: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7.500V12l3 2"/>',
};
export const icon = (n: string) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${P[n] ?? ''}</svg>`;
