import type { HumanSpec } from './Human';

/**
 * The household for one night. Each person sits at a Human_* marker in the
 * house; what they wear decides where a mosquito can bite. Their bodies,
 * faces, hair and clothes are built by blender/build_family.py (MPFB): keep
 * the clothing zones here in step with the garments made there.
 */
export const FAMILY: HumanSpec[] = [
  {
    id: 'grandpa', name: 'Grandpa', spot: 'Bed', pose: 'sleep',
    height: 1.69, female: 0, heavy: 0.3, skin: '#b98566', hair: 'HairOld', hairColor: '#d9d6cf', iris: '#4a3020',
    clothes: {
      Torso: { color: '#ebe7dc' }, // sleeveless cotton vest
      Hips: { color: '#5b6b86', pattern: 'check', color2: '#c9ced8' }, // pyjama
      ThighUpper: { color: '#5b6b86', pattern: 'check', color2: '#c9ced8' },
      ThighLower: { color: '#5b6b86', pattern: 'check', color2: '#c9ced8' },
      Shin: { color: '#5b6b86', pattern: 'check', color2: '#c9ced8' },
    },
    weapon: 'hand', hearing: 1.0, touch: 1.15, reaction: 1.2, lamp: 'Light_BedsideL', tools: ['repellent'],
  },
  {
    id: 'dad', name: 'Dad', spot: 'Sofa', pose: 'sofa',
    height: 1.77, female: 0, heavy: 0.6, skin: '#a87452', hair: 'HairShort', hairColor: '#1b1411', iris: '#3a2416',
    clothes: {
      Torso: { color: '#2c4c78' }, SleeveShort: { color: '#2c4c78' }, // t-shirt
      Hips: { color: '#7a705a' }, ThighUpper: { color: '#7a705a' }, // shorts
    },
    weapon: 'hand', hearing: 0.85, touch: 1.0, reaction: 1.0, tools: ['coil', 'fan'],
  },
  {
    id: 'mum', name: 'Mum', spot: 'Kitchen', pose: 'cook',
    height: 1.59, female: 1, heavy: 0.15, skin: '#c08b68', hair: 'HairLong', hairColor: '#120d0a', iris: '#2a1a10',
    clothes: {
      // blouse with three-quarter sleeves, knee-length skirt: forearms, shins and feet are bare
      Torso: { color: '#7a1f3b' },
      SleeveShort: { color: '#7a1f3b' },
      SleeveLong: { color: '#7a1f3b' },
      Hips: { color: '#e2d6bb' },
      ThighUpper: { color: '#e2d6bb' },
      ThighLower: { color: '#e2d6bb' },
    },
    weapon: 'hand', hearing: 1.1, touch: 1.25, reaction: 0.85, tools: ['spray'],
  },
  {
    id: 'teen', name: 'Arjun', spot: 'Desk', pose: 'desk',
    height: 1.73, female: 0, heavy: 0, skin: '#b07b5a', hair: 'HairMessy', hairColor: '#241913', iris: '#3b2a1c',
    clothes: {
      // long-sleeved top and joggers: face, neck, hands and bare feet
      Torso: { color: '#3b4048' }, SleeveShort: { color: '#3b4048' }, SleeveLong: { color: '#3b4048' }, Forearm: { color: '#3b4048' },
      Hips: { color: '#1c1f25' }, ThighUpper: { color: '#1c1f25' }, ThighLower: { color: '#1c1f25' }, Shin: { color: '#1c1f25' },
    },
    weapon: 'racket', hearing: 1.15, touch: 1.1, reaction: 0.9,
  },
];
