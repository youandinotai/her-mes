export type PetMood = 'idle' | 'working' | 'happy' | 'sad' | 'talking';

export type PetAccessory =
  | 'headset'
  | 'cat'
  | 'horns'
  | 'bunny'
  | 'halo'
  | 'visor'
  | 'goggles'
  | 'cap'
  | 'shades'
  | 'none';

export type PetHair = 'long' | 'bob' | 'twin' | 'short' | 'pony';

export interface Pet {
  id: string;
  name: string;
  sub: string;
  hairStyle: PetHair;
  hair: string;
  hair2: string;
  skin: string;
  outfit: string;
  accent: string;
  eyes: string;
  accessory: PetAccessory;
  shirt: string;
}

export interface PetConfig {
  enabled: boolean;
  id: string;
  size: number;
  room: boolean;
  react: boolean;
  voiceProxy: boolean;
}

/**
 * The mascot set. Each pet is an original sprite, not a copy of another
 * product's character. The default pet wears the studio's own black tee.
 */
export const PETS: Pet[] = [
  {
    id: 'hermes',
    name: 'Hermes',
    sub: 'studio mascot · black tee',
    hairStyle: 'long',
    hair: '#2a2230',
    hair2: '#463a50',
    skin: '#e6b08b',
    outfit: '#121216',
    accent: '#ffd21e',
    eyes: '#79d7ff',
    accessory: 'headset',
    shirt: 'HER',
  },
  {
    id: 'ember',
    name: 'Ember',
    sub: 'warm desk ghost',
    hairStyle: 'long',
    hair: '#8d2f22',
    hair2: '#c75b3f',
    skin: '#e9b795',
    outfit: '#1a1212',
    accent: '#ff8a3d',
    eyes: '#ffc861',
    accessory: 'none',
    shirt: 'HM',
  },
  {
    id: 'nyx',
    name: 'Nyx',
    sub: 'cat-eared night shift',
    hairStyle: 'twin',
    hair: '#6d5aa8',
    hair2: '#9a86d8',
    skin: '#d9a381',
    outfit: '#15121e',
    accent: '#b79bff',
    eyes: '#f2d27a',
    accessory: 'cat',
    shirt: 'HER',
  },
  {
    id: 'mochi',
    name: 'Mochi',
    sub: 'soft bunny intern',
    hairStyle: 'bob',
    hair: '#d98ba2',
    hair2: '#f4b8c8',
    skin: '#f0c8ab',
    outfit: '#1b1418',
    accent: '#ff9ec4',
    eyes: '#88d6c9',
    accessory: 'bunny',
    shirt: 'HM',
  },
  {
    id: 'vex',
    name: 'Vex',
    sub: 'little trouble',
    hairStyle: 'short',
    hair: '#2f4a3d',
    hair2: '#4f7a62',
    skin: '#cf9a74',
    outfit: '#101612',
    accent: '#7dffb0',
    eyes: '#ffd75c',
    accessory: 'horns',
    shirt: 'HER',
  },
  {
    id: 'juno',
    name: 'Juno',
    sub: 'blue-screen baby',
    hairStyle: 'bob',
    hair: '#356080',
    hair2: '#5f93b8',
    skin: '#e6b08b',
    outfit: '#0e141a',
    accent: '#67c7ff',
    eyes: '#a7e6ff',
    accessory: 'visor',
    shirt: 'HM',
  },
  {
    id: 'sable',
    name: 'Sable',
    sub: 'silver-smoke mechanic',
    hairStyle: 'pony',
    hair: '#b9b6c6',
    hair2: '#e2dfea',
    skin: '#c9957a',
    outfit: '#141416',
    accent: '#e9e4d4',
    eyes: '#8fd4c4',
    accessory: 'goggles',
    shirt: 'HER',
  },
  {
    id: 'rook',
    name: 'Rook',
    sub: 'wire-tap gremlin',
    hairStyle: 'short',
    hair: '#19363d',
    hair2: '#2c5a63',
    skin: '#d8a47e',
    outfit: '#0c1416',
    accent: '#4ef0d0',
    eyes: '#4ef0d0',
    accessory: 'headset',
    shirt: 'HM',
  },
  {
    id: 'lumi',
    name: 'Lumi',
    sub: 'halo on standby',
    hairStyle: 'long',
    hair: '#ded7e6',
    hair2: '#f4eff8',
    skin: '#f0c9ad',
    outfit: '#17151d',
    accent: '#ffe6a3',
    eyes: '#b9a7ff',
    accessory: 'halo',
    shirt: 'HER',
  },
  {
    id: 'kite',
    name: 'Kite',
    sub: 'gopher with a cap',
    hairStyle: 'pony',
    hair: '#8a5b32',
    hair2: '#b98752',
    skin: '#d6a07a',
    outfit: '#161210',
    accent: '#ffb03a',
    eyes: '#7fd0ff',
    accessory: 'cap',
    shirt: 'HM',
  },
  {
    id: 'onyx',
    name: 'Onyx',
    sub: 'unimpressed security',
    hairStyle: 'bob',
    hair: '#1d1b24',
    hair2: '#383344',
    skin: '#b98062',
    outfit: '#0e0e12',
    accent: '#ff5470',
    eyes: '#ff8d9d',
    accessory: 'shades',
    shirt: 'HER',
  },
  {
    id: 'pixel',
    name: 'Pixel',
    sub: 'two braids, one brain cell',
    hairStyle: 'twin',
    hair: '#1e6c67',
    hair2: '#34a39a',
    skin: '#e8b48f',
    outfit: '#111418',
    accent: '#8bffea',
    eyes: '#ffd21e',
    accessory: 'headset',
    shirt: 'HM',
  },
];

export const DEFAULT_PET: PetConfig = {
  enabled: false,
  id: 'hermes',
  size: 100,
  room: false,
  react: true,
  voiceProxy: true,
};

export function petById(id: string): Pet {
  return PETS.find((pet) => pet.id === id) ?? PETS[0];
}
