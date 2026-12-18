// Siegeworks — all static rules data. Numbers here are the balance knobs;
// tools/sim.mjs plays thousands of bot games against them.

export const SECTOR_COUNT = 6;
export const SECTOR_NAMES = ['North', 'North-east', 'South-east', 'South', 'South-west', 'North-west'];
export const SECTOR_SHORT = ['N', 'NE', 'SE', 'S', 'SW', 'NW'];
// Tower i stands between sector i and sector i+1 (clockwise).
export const TOWER_NAMES = ['Raven Tower', 'Bell Tower', 'Mill Tower', 'Lantern Tower', 'Widow Tower', 'Hawk Tower'];
export const towerLeftOf = (s) => (s + SECTOR_COUNT - 1) % SECTOR_COUNT; // tower on the anticlockwise side
export const towerRightOf = (s) => s; // tower on the clockwise side
export const sectorsOfTower = (t) => [t, (t + 1) % SECTOR_COUNT];
export const ringDist = (a, b) => {
  const d = Math.abs(a - b) % SECTOR_COUNT;
  return Math.min(d, SECTOR_COUNT - d);
};

export const TERRAIN = {
  open: { name: 'Open ground', tunnel: 1, tower: true, ram: true, ladder: 1, mangonel: true, moatWet: false, fillable: true,
    note: 'Flat ground. No special rules.' },
  rock: { name: 'Rocky ground', tunnel: 0.5, tower: true, ram: true, ladder: 1, mangonel: true, moatWet: false, fillable: true,
    note: 'Stony ground. Tunnels are dug at half speed.' },
  marsh: { name: 'Marsh', tunnel: 1, tower: true, towerBog: 0.5, ram: true, ladder: 0.95, mangonel: true, moatWet: true, fillable: true, flood: 0.08,
    note: 'The moat is full of water. Siege towers can get stuck in the mud, and tunnels can flood.' },
  river: { name: 'River', tunnel: 0, tower: false, ram: false, ladder: 0.6, mangonel: false, moatWet: true, fillable: false,
    note: 'The river is the moat here and cannot be filled, so siege towers, rams and tunnels are impossible. Ladders must go up from boats, and mangonels cannot reach across.' },
  cliff: { name: 'Cliff', tunnel: 0, tower: false, ram: false, ladder: 0.4, mangonel: false, moatWet: false, fillable: false,
    note: 'Sheer rock with no moat. Siege towers, rams and tunnels are impossible, and ladder assaults are very hard.' },
};

export const MAPS = {
  greenmoor: {
    name: 'Greenmoor', relief: 15, blurb: 'Open farmland on every side. Every wall can be attacked, which makes it the best map for a first game.',
    terrain: ['open', 'open', 'open', 'open', 'open', 'open'],
    weather: { clear: 4, wind: 2, rain: 2, fog: 1, storm: 0.5 },
    town: ['chapel', 'barracks', 'stables', 'smithy', 'houses', 'houses'],
  },
  riverbend: {
    name: 'Riverbend', relief: 17, blurb: 'A river protects the two eastern walls, so the attack will come from the west.',
    terrain: ['open', 'river', 'river', 'open', 'rock', 'open'],
    weather: { clear: 3, wind: 2, rain: 3, fog: 2, storm: 0.5 },
    town: ['chapel', 'barracks', 'stables', 'smithy', 'houses', 'houses'],
  },
  crag: {
    name: 'Crag Hold', relief: 17, blurb: 'The castle stands on a rocky hill with cliffs to the north. Tunnelling is slow everywhere.',
    terrain: ['cliff', 'rock', 'rock', 'open', 'rock', 'cliff'],
    weather: { clear: 3, wind: 4, rain: 1, fog: 1, storm: 1 },
    town: ['chapel', 'barracks', 'stables', 'smithy', 'houses', 'houses'],
  },
  fenwatch: {
    name: 'Fenwatch', relief: 17, blurb: 'Marshes on four sides bring fog, fever and flooded tunnels.',
    terrain: ['marsh', 'open', 'marsh', 'marsh', 'open', 'marsh'],
    weather: { clear: 2, wind: 1, rain: 3, fog: 4, storm: 0.5 },
    town: ['chapel', 'barracks', 'stables', 'smithy', 'houses', 'houses'],
  },
};

export const WEATHER = {
  clear: { name: 'Clear', acc: 1, fire: 0, archers: 1, ladder: 1, bog: 0, flood: 0, forage: 1, sally: 1, catch: 0, bombard: true },
  wind: { name: 'High wind', acc: 0.85, fire: 1, archers: 0.85, ladder: 1, bog: 0, flood: 0, forage: 1, sally: 1, catch: 0, bombard: true },
  rain: { name: 'Rain', acc: 0.9, fire: -2, archers: 0.85, ladder: 0.85, bog: 0.4, flood: 0.08, forage: 0.6, sally: 1.05, catch: -0.05, bombard: true },
  fog: { name: 'Fog', acc: 0.6, fire: 0, archers: 0.5, ladder: 1.1, bog: 0, flood: 0, forage: 0.9, sally: 1.25, catch: -0.2, bombard: true },
  storm: { name: 'Storm', acc: 0, fire: -4, archers: 0.4, ladder: 0.7, bog: 0.7, flood: 0.15, forage: 0, sally: 1.1, catch: -0.1, bombard: false },
};

export const COMMANDERS = {
  att: {
    engineer: { name: 'Hugh Ashwright', title: 'the Engineer', perk: 'Builds two workshop projects at a time from the start, and engines take one phase less to build.' },
    schemer: { name: 'Lady Isolde Marrow', title: 'the Schemer', perk: 'Bribes cost 6 gold instead of 10 and succeed more often. Starts the siege knowing where one of the castle\u2019s secrets is.' },
    butcher: { name: 'Black Odo', title: 'the Butcher', perk: 'His assaults are 15% stronger and his demands for surrender hurt the garrison more, but his army\u2019s morale falls faster each day.' },
    sapper: { name: 'Garrick Deepdelve', title: 'the Sapper', perk: 'Tunnels are dug 50% faster and are harder for listening posts to hear.' },
  },
  def: {
    stalwart: { name: 'Castellan Wenna', title: 'the Stalwart', perk: 'Rallying the garrison gives 3 extra morale, and morale cannot fall below 15 unless the castle is starving.' },
    quartermaster: { name: 'Brother Anselm', title: 'the Quartermaster', perk: 'The castle eats 25% less food, and sickness spreads 30% more slowly.' },
    firebrand: { name: 'Sir Corin Vale', title: 'the Firebrand', perk: 'Sallies are 30% stronger and lose fewer men, and he gets one extra order every night.' },
    architect: { name: 'Master Hale', title: 'the Architect', perk: 'Repairs restore 60% more, and masons\u2019 works finish one phase sooner.' },
  },
};

export const CP = { att: { day: 4, night: 3 }, def: { day: 3, night: 4 } };

// ---------------------------------------------------------------- engines
export const ENGINES = {
  mangonel: { name: 'Mangonel', hp: 6, dmg: 1.6, acc: 0.72, crew: 6, short: true, moveTime: 1 },
  trebuchet: { name: 'Trebuchet', hp: 10, dmg: 3.2, acc: 0.68, crew: 10, short: false, moveTime: 2 },
  siegetower: { name: 'Siege tower', hp: 14, crew: 12, moveTime: 1 },
  ram: { name: 'Covered ram', hp: 9, crew: 10, dmg: 2.6, moveTime: 1 },
};

export const AMMO = {
  stone: { name: 'Stone', note: 'Damages walls, towers and the gate.' },
  fire: { name: 'Fire pots', note: 'Sets wooden things alight: hoardings, the gate and buildings inside the walls. Uses 1 pitch per engine.' },
  carcass: { name: 'Carcasses', note: 'Spreads sickness inside the castle and can poison the well. Uses 1 carcass per engine, and handling them can make your own camp sick.' },
  scatter: { name: 'Scatter shot', note: 'Showers the top of the wall with rubble, killing defenders standing there and lowering their morale.' },
};

// ---------------------------------------------------------------- attacker workshop
export const WORKSHOP = {
  ladders: { name: 'Scaling ladders', kind: 'supply', cost: { timber: 3 }, time: 1, note: 'Adds 6 ladders. Each ladder lets 6 men climb the wall in a ladder assault.' },
  mantlets: { name: 'Mantlets', kind: 'supply', cost: { timber: 4 }, time: 1, note: 'Adds 2 wheeled wooden shields. Each one protects a group of sappers from arrows while they fill the moat.' },
  pitch: { name: 'Pitch pots', kind: 'supply', cost: { timber: 2, gold: 2 }, time: 1, note: 'Adds 4 pitch. Engines need 1 pitch each to throw fire pots.' },
  mangonel: { name: 'Mangonel', kind: 'engine', cost: { timber: 6 }, time: 2, note: 'A light catapult. It has to stand within bowshot of the walls, so the defenders\u2019 archers slowly wear it down.' },
  trebuchet: { name: 'Trebuchet', kind: 'engine', cost: { timber: 12, gold: 6 }, time: 4, note: 'A heavy catapult. It hits twice as hard as a mangonel, stands out of bowshot, and can reach the keep.' },
  siegetower: { name: 'Siege tower', kind: 'engine', cost: { timber: 14 }, time: 4, note: 'A tall tower on wheels. Push it up to the wall once the moat is filled, then send up to 30 men straight onto the wall.' },
  ram: { name: 'Covered ram', kind: 'engine', cost: { timber: 8 }, time: 2, note: 'Batters down the gate. The moat in front of the gate must be filled first.' },
  counterweight: { name: 'Counterweights', kind: 'upgrade', cost: { gold: 10, timber: 4 }, time: 3, note: 'Your trebuchets hit harder and miss less often.' },
  wethides: { name: 'Wet hides', kind: 'upgrade', cost: { supplies: 3, timber: 2 }, time: 1, note: 'Covers your engines with wet hides, so fire does half as much damage to them.' },
  ironram: { name: 'Iron-shod ram', kind: 'upgrade', cost: { gold: 6 }, time: 1, note: 'Your rams do 50% more damage to the gate.' },
  naphtha: { name: 'Naphtha', kind: 'upgrade', cost: { gold: 12 }, time: 2, note: 'Fire pots burn hotter and are harder for the defenders to put out.' },
  galleries: { name: 'Timbered galleries', kind: 'upgrade', cost: { timber: 6 }, time: 2, note: 'Tunnels are dug 40% faster, rarely flood, and do more damage when you collapse a wall.' },
  grapnels: { name: 'Grapnels', kind: 'upgrade', cost: { gold: 5 }, time: 1, note: 'Ladder assaults are about a quarter stronger.' },
  limepits: { name: 'Lime pits', kind: 'upgrade', cost: { supplies: 4 }, time: 1, note: 'Halves the sickness that builds up in your camp.' },
  pavises: { name: 'Pavises', kind: 'upgrade', cost: { timber: 5 }, time: 1, note: 'Large shields for your archers. Arrow storms pin down 50% more defenders, and fewer of your archers are hit.' },
  secondshop: { name: 'Second workshop', kind: 'upgrade', cost: { timber: 10, gold: 8 }, time: 3, note: 'Lets you build two projects at the same time.' },
};

// ---------------------------------------------------------------- defender masons' yard
export const WORKS = {
  machicolations: { name: 'Machicolations', target: 'sector', cost: { stone: 4 }, time: 2, note: 'A stone gallery along the top of the wall. Ladder and tower assaults there are 35% harder, and unlike hoardings it cannot be burned.' },
  retrench: { name: 'Retrenchment', target: 'sector', cost: { timber: 3, stone: 3 }, time: 2, note: 'An earth bank behind the wall. Attackers coming through a breach, the gate or a tunnel there face 50% stronger resistance.' },
  portcullis: { name: 'Portcullis', target: 'gate', cost: { stone: 3 }, time: 2, note: 'An iron grate behind the gate. A ram has to break it as well before the gate is open.' },
  greattower: { name: 'Great tower', target: 'tower', cost: { stone: 5, timber: 3 }, time: 3, note: 'Makes a tower stronger and puts a mangonel on top, which can shoot at enemy engines facing the walls beside it (the Tower mangonel order).' },
  horns: { name: 'Signal horns', target: null, cost: { timber: 1 }, time: 1, note: 'The reserve in the keep can split between the two biggest assaults instead of joining only one.' },
  bowls: { name: 'Deeper listening posts', target: null, cost: {}, time: 1, note: 'Each listening post also hears tunnels under the two neighbouring walls, and you can have one more post.' },
  infirmary: { name: 'Infirmary', target: null, cost: { timber: 3 }, time: 2, note: 'Quarantine removes twice as much sickness, and the sick recover faster.' },
  cistern: { name: 'Sealed cistern', target: null, cost: { stone: 3 }, time: 2, note: 'A sealed water store, so the enemy can no longer poison your water.' },
  fletchers: { name: 'Fletchers\u2019 shop', target: null, cost: { timber: 2 }, time: 1, note: 'Makes 4 more arrows every morning.' },
  kettles: { name: 'Pitch kettles', target: null, cost: { timber: 2 }, time: 1, note: 'Makes 1 more pot of boiling oil every morning.' },
};

// ---------------------------------------------------------------- setup budgets
export const DESIGN_POINTS = 14;
export const DESIGN = {
  thicken: { name: 'Thicken wall', pts: 2, max: 2, per: 'sector', note: 'Adds 5 to the wall\u2019s strength. Walls start at 10.' },
  deepen: { name: 'Deepen moat', pts: 1, max: 2, per: 'sector', note: 'Adds 1 to the moat\u2019s depth, so the attacker needs longer to fill it. Moats start at 2.' },
  hoardings: { name: 'Hoardings', pts: 1, max: 1, per: 'sector', note: 'A wooden gallery along the top of the wall. Ladder and tower assaults there are 25% harder, but fire pots can burn it.' },
  retrench: { name: 'Retrenchment', pts: 2, max: 1, per: 'sector', note: 'An earth bank behind the wall. Assaults through a breach, the gate or a tunnel there are 50% harder.' },
  greattower: { name: 'Great tower', pts: 3, max: 1, per: 'tower', note: 'A stronger tower with a mangonel on top for firing at nearby enemy engines.' },
  soldiers: { name: '+8 soldiers', pts: 2, max: 4, per: 'castle' },
  archers: { name: '+8 archers', pts: 2, max: 4, per: 'castle' },
  militia: { name: '+12 militia', pts: 1, max: 4, per: 'castle' },
  food: { name: '+20 food', pts: 1, max: 4, per: 'castle' },
  oil: { name: '+3 oil', pts: 1, max: 3, per: 'castle' },
  arrows: { name: '+12 arrows', pts: 1, max: 3, per: 'castle' },
  materials: { name: '+5 stone and timber', pts: 1, max: 3, per: 'castle' },
};

export const MUSTER_POINTS = 14;
export const MUSTER = {
  men: { name: '+16 men-at-arms', pts: 2, max: 4 },
  archers: { name: '+10 archers', pts: 2, max: 3 },
  sappers: { name: '+8 sappers', pts: 2, max: 3 },
  gold: { name: '+15 gold', pts: 2, max: 3 },
  timber: { name: '+15 timber', pts: 2, max: 3 },
  supplies: { name: '+12 supplies', pts: 1, max: 3 },
  pitch: { name: '+4 pitch', pts: 1, max: 2 },
  ladders: { name: '+6 ladders', pts: 1, max: 2 },
  trebuchet: { name: 'A trebuchet, already built', pts: 4, max: 2 },
  siegetower: { name: 'A siege tower, already built', pts: 4, max: 1 },
  ram: { name: 'A covered ram, already built', pts: 2, max: 1 },
  mangonel: { name: 'A mangonel, already built', pts: 2, max: 2 },
};

export const BASE = {
  def: { soldiers: 28, archers: 14, militia: 16, food: 50, arrows: 30, oil: 4, stone: 8, timber: 6, morale: 70 },
  att: { men: 84, archers: 30, sappers: 20, gold: 25, timber: 30, supplies: 32, pitch: 4, carcasses: 2, ladders: 6, mantlets: 2, morale: 72 },
  wall: 10, wallStep: 5, tower: 8, greatTower: 12, gate: 8, portcullis: 6, keep: 20, moat: 2,
};

export const BUILDINGS = {
  granary: { name: 'Granary', burn: true, hp: 6, note: 'Where the castle\u2019s food is kept. If it burns down or its wall falls, most of the food is lost.' },
  well: { name: 'Well', burn: false, hp: 99, note: 'The castle\u2019s water. If it is poisoned, the garrison falls sick.' },
  chapel: { name: 'Chapel', burn: true, hp: 5, note: 'While it stands, rallying the garrison gives 2 extra morale. Quarantine needs the chapel or an infirmary.' },
  barracks: { name: 'Barracks', burn: true, hp: 6, note: 'If the barracks is lost, sickness spreads faster.' },
  stables: { name: 'Stables', burn: true, hp: 4, note: 'Has no special use, so it is the safest building to tear down for materials.' },
  smithy: { name: 'Smithy', burn: true, hp: 5, note: 'Makes 2 arrows every morning.' },
  houses: { name: 'Townhouses', burn: true, hp: 5, note: 'The townsfolk\u2019s homes. Losing them to fire costs extra morale.' },
  store: { name: 'Storehouse', burn: true, hp: 4, note: 'Every courtyard has a storehouse. One of them is secretly the granary.' },
};

export const EVENTS = [
  { id: 'deserters', w: 3, text: 'Five men desert the siege camp during the night.', fx: { att: { men: -5 } }, vis: 'all' },
  { id: 'smugglers', w: 2, text: 'Smugglers get a boat of grain into the castle. +8 food.', fx: { def: { food: 8 } }, vis: 'def' },
  { id: 'fever', w: 2, text: 'Fever breaks out in the siege camp.', fx: { att: { sick: 0.04 } }, vis: 'att' },
  { id: 'rats', w: 2, text: 'Rats get into the castle stores and spoil 6 food.', fx: { def: { food: -6 } }, vis: 'def' },
  { id: 'sellswords', w: 1.5, text: 'A band of 8 mercenaries joins the siege camp. From tomorrow they expect to be paid.', fx: { att: { mercs: 8 } }, vis: 'all' },
  { id: 'rumour', w: 2, text: 'A rumour that relief is on its way lifts the garrison\u2019s spirits. +5 morale.', fx: { def: { morale: 5 } }, vis: 'all' },
  { id: 'comet', w: 1, text: 'A comet appears over the castle. Both sides take it as a bad omen and lose 3 morale.', fx: { att: { morale: -3 }, def: { morale: -3 } }, vis: 'all' },
  { id: 'mud', w: 2, text: 'A supply wagon breaks down in the mud. 5 supplies are lost.', fx: { att: { supplies: -5 } }, vis: 'att' },
  { id: 'timbercart', w: 2, text: 'Foragers bring 6 timber in from the woods.', fx: { att: { timber: 6 } }, vis: 'att' },
  { id: 'frost', w: 1, text: 'A hard frost spreads a little sickness in both camps.', fx: { att: { sick: 0.02 }, def: { sick: 0.02 } }, vis: 'all' },
  { id: 'turncoat', w: 1.5, text: 'A deserter from the siege camp swims the moat and tells you what he knows.', fx: { def: { intel: 1 } }, vis: 'def' },
  { id: 'hoard', w: 1.5, text: 'A forgotten cellar of salted fish is found. +10 food.', fx: { def: { food: 10 } }, vis: 'def' },
  { id: 'payday', w: 1, text: 'A chest of gold arrives from the king\u2019s treasury. +10 gold.', fx: { att: { gold: 10 } }, vis: 'att' },
];

export const DEFAULT_SETTINGS = { reliefDay: null, timer: 0, map: 'greenmoor' };
