/**
 * Material catalogue.
 *
 * Every number here feeds the physics solver, so they are expressed in
 * loosely real units (kg/m^3 for density, MPa-ish for strength) and then
 * normalised by the solver. Tweaking a value changes how the block behaves
 * in game, not just how it looks.
 *
 *  density      : mass of one 1m^3 voxel, in kg. Drives weight + toppling torque.
 *  strength     : how much mass this block can carry before it is crushed (kg).
 *                 Tuned as a multiple of the block's own mass, so the number
 *                 reads as "roughly N blocks of myself can stand on me".
 *  friction     : resistance to sliding on top of this block (0 = ice, 1 = glue).
 *  restitution  : bounciness when a falling block lands on it.
 *  cohesion     : how strongly it clings sideways to neighbours. Low cohesion
 *                 (sand) means it slumps toward its angle of repose.
 *  repose       : max stable slope in voxels of run per voxel of rise.
 *                 Infinity = keeps a vertical wall.
 *  brittle      : shatters instead of tumbling when it fails.
 */
export const MATERIALS = {
  wood: {
    id: 'wood',
    name: 'Gỗ',
    color: 0xb5793a,
    emissive: 0x2a1508,
    density: 620,
    strength: 36000,
    friction: 0.62,
    restitution: 0.18,
    cohesion: 0.75,
    repose: Infinity,
    brittle: false,
    roughness: 0.85,
    metalness: 0.0
  },
  stone: {
    id: 'stone',
    name: 'Đá',
    color: 0x8d8f96,
    emissive: 0x17181c,
    density: 2600,
    strength: 120000,
    friction: 0.7,
    restitution: 0.08,
    cohesion: 0.85,
    repose: Infinity,
    brittle: false,
    roughness: 0.95,
    metalness: 0.02
  },
  metal: {
    id: 'metal',
    name: 'Kim loại',
    color: 0x9fb4c7,
    emissive: 0x101820,
    density: 7850,
    strength: 700000,
    friction: 0.45,
    restitution: 0.32,
    cohesion: 0.98,
    repose: Infinity,
    brittle: false,
    roughness: 0.28,
    metalness: 0.92
  },
  glass: {
    id: 'glass',
    name: 'Kính',
    color: 0x7fd9e8,
    emissive: 0x0d3540,
    density: 2500,
    strength: 24000,
    friction: 0.35,
    restitution: 0.05,
    cohesion: 0.6,
    repose: Infinity,
    brittle: true,
    roughness: 0.06,
    metalness: 0.1,
    opacity: 0.5
  },
  ice: {
    id: 'ice',
    name: 'Băng',
    color: 0xa9e6ff,
    emissive: 0x12333f,
    density: 917,
    strength: 13000,
    friction: 0.05,
    restitution: 0.12,
    cohesion: 0.4,
    repose: 2.5,
    brittle: true,
    roughness: 0.12,
    metalness: 0.0,
    opacity: 0.72
  },
  sand: {
    id: 'sand',
    name: 'Cát',
    color: 0xe3c882,
    emissive: 0x33280f,
    density: 1600,
    strength: 7500,
    friction: 0.8,
    restitution: 0.0,
    cohesion: 0.05,
    repose: 1.0,
    brittle: false,
    roughness: 1.0,
    metalness: 0.0
  },
  foam: {
    id: 'foam',
    name: 'Xốp',
    color: 0xf07a8d,
    emissive: 0x3a0f18,
    density: 90,
    strength: 2600,
    friction: 0.9,
    restitution: 0.55,
    cohesion: 0.7,
    repose: Infinity,
    brittle: false,
    roughness: 0.98,
    metalness: 0.0
  },
  neon: {
    id: 'neon',
    name: 'Neon',
    color: 0x8b6cff,
    emissive: 0x6a45ff,
    density: 400,
    strength: 20000,
    friction: 0.5,
    restitution: 0.4,
    cohesion: 0.8,
    repose: Infinity,
    brittle: false,
    roughness: 0.4,
    metalness: 0.15,
    glow: 1.6
  },
  anchor: {
    id: 'anchor',
    name: 'Neo cố định',
    color: 0x4e5a6b,
    emissive: 0x0a0f16,
    density: 4000,
    strength: Infinity,
    friction: 1.0,
    restitution: 0.0,
    cohesion: 1.0,
    repose: Infinity,
    brittle: false,
    roughness: 0.6,
    metalness: 0.4,
    /** Anchors never fall: they behave like part of the ground. */
    static: true
  }
};

export const MATERIAL_IDS = Object.keys(MATERIALS);

export function material(id) {
  return MATERIALS[id] || MATERIALS.wood;
}

/** Voxel edge length in metres — the single constant that ties game units to physics units. */
export const VOXEL_SIZE = 1.0;

/** Standard gravity, m/s^2. */
export const GRAVITY = 9.81;

/** Mass in kg of one voxel of the given material. */
export function voxelMass(id) {
  return material(id).density * VOXEL_SIZE ** 3;
}
