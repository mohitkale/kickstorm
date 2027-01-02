// World units are metres. x runs along the pitch (goal to goal), z across it, y is up.

export const PITCH = {
  length: 92,
  width: 58,
  goalWidth: 7.32,
  goalHeight: 2.44,
  goalDepth: 2.2,
  boxDepth: 15,
  boxWidth: 34,
  sixDepth: 5,
  sixWidth: 16,
  centerRadius: 8,
  penaltySpot: 10,
};
PITCH.halfL = PITCH.length / 2;
PITCH.halfW = PITCH.width / 2;

export const BALL = {
  radius: 0.11,
  gravity: 9.81,
  drag: 0.012, // quadratic air drag (per metre)
  magnus: 0.0045, // curl strength
  restitution: 0.58,
  rollFriction: 2.1, // m/s^2 rolling deceleration
  spinDecay: 0.6,
};

export const PLAYER = {
  radius: 0.42,
  jog: 5.4,
  sprint: 8.2,
  accel: 26,
  turnRate: 13,
  controlRange: 0.95,
  dribbleAhead: 0.62,
};

export const SIM_HZ = 60;
export const DT = 1 / SIM_HZ;

export const TEAMS = [
  { id: 'storm', pattern: 1, name: 'Storm City', short: 'STC', kit: '#1f6bff', kit2: '#ffffff', shorts: '#0b1a44', socks: '#1f6bff', gk: '#ffd23f', crowd: ['#1f6bff', '#ffffff', '#7fb2ff'] },
  { id: 'volt', pattern: 0, name: 'Volt United', short: 'VOL', kit: '#f4ff1f', kit2: '#151515', shorts: '#151515', socks: '#f4ff1f', gk: '#ff3d7f', crowd: ['#f4ff1f', '#222222', '#fff9a8'] },
  { id: 'comets', pattern: 3, name: 'Royal Comets', short: 'RCO', kit: '#7a2cff', kit2: '#ffcf33', shorts: '#2a0d63', socks: '#ffcf33', gk: '#34e0a1', crowd: ['#7a2cff', '#ffcf33', '#c4a2ff'] },
  { id: 'sharks', pattern: 2, name: 'Lagoon Sharks', short: 'LAG', kit: '#00c2c7', kit2: '#ff7a1a', shorts: '#ffffff', socks: '#00c2c7', gk: '#ff2f2f', crowd: ['#00c2c7', '#ffffff', '#ff7a1a'] },
  { id: 'falcons', pattern: 4, name: 'Desert Falcons', short: 'DSF', kit: '#e8492f', kit2: '#ffe2b8', shorts: '#ffe2b8', socks: '#e8492f', gk: '#3fa9ff', crowd: ['#e8492f', '#ffe2b8', '#a32414'] },
  { id: 'wolves', pattern: 1, name: 'Neon Wolves', short: 'NWO', kit: '#25e05a', kit2: '#0a0a0a', shorts: '#0a0a0a', socks: '#25e05a', gk: '#ff9f1c', crowd: ['#25e05a', '#0a0a0a', '#b6ffc9'] },
];

// Positions are fractions: x of half length toward own goal (negative = own half for team attacking +x),
// z of half width. The team attacking +x uses them as is; the other team mirrors x.
export const FORMATIONS = {
  7: [
    { role: 'GK', x: -0.95, z: 0 },
    { role: 'DF', x: -0.6, z: -0.42 },
    { role: 'DF', x: -0.62, z: 0.42 },
    { role: 'MF', x: -0.3, z: -0.55 },
    { role: 'MF', x: -0.33, z: 0 },
    { role: 'MF', x: -0.3, z: 0.55 },
    { role: 'FW', x: -0.06, z: 0 },
  ],
  5: [
    { role: 'GK', x: -0.95, z: 0 },
    { role: 'DF', x: -0.55, z: -0.35 },
    { role: 'DF', x: -0.55, z: 0.35 },
    { role: 'MF', x: -0.25, z: 0 },
    { role: 'FW', x: -0.06, z: 0.1 },
  ],
};

export const DIFFICULTY = {
  easy: { speed: 0.86, react: 0.42, accuracy: 0.6, keeper: 0.55, press: 0.7 },
  normal: { speed: 0.95, react: 0.26, accuracy: 0.78, keeper: 0.74, press: 0.9 },
  hard: { speed: 1.02, react: 0.15, accuracy: 0.9, keeper: 0.88, press: 1.05 },
};

// Surnames for the squads (made up for the game's fictional teams; common names from around the world)
export const SURNAMES = [
  'Okafor', 'Silva', 'Novak', 'Haddad', 'Mensah', 'Kovac', 'Ramos', 'Tanaka', 'Osei', 'Moreau', 'Becker', 'Rossi', 'Kaya', 'Dubois', 'Ivanov',
  'Nakamura', 'Fofana', 'Castro', 'Lindqvist', 'Murphy', 'Adeyemi', 'Costa', 'Petrov', 'Jansen', 'Sato', 'Diallo', 'Herrera', 'Nowak', 'Kim',
  'Bakari', 'Lopes', 'Varga', 'Sharma', 'Eriksen', 'Mendes', 'Popescu', 'Achterberg', 'Kamara', 'Torres', 'Yilmaz', 'Park', 'Nkosi', 'Reyes',
  'Horvat', 'Iqbal', 'Laurent', 'Gomez', 'Boateng', 'Ferreira', 'Hansen', 'Castillo', 'Abara', 'Mori', 'Santos', 'Keller', 'Duarte', 'Rahman',
];
