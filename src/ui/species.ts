/** Hangar text for each species skin (by MosquitoSkin.id). Skins are cosmetic: every species flies the same. */
export interface SpeciesInfo {
  blurb: string;
  facts: [string, string][];
}

export const SPECIES_INFO: Record<string, SpeciesInfo> = {
  aedes: {
    blurb: 'Black with a white lyre on its back and white-banded legs. Lives right beside people and lays eggs in anything that holds water: a pot saucer, a bucket, a bottle cap.',
    facts: [['Bites', 'By day, ankles first'], ['Range', 'Tropics worldwide'], ['Known for', 'Dengue, Zika, yellow fever'], ['Flight range', 'About 100 m in a lifetime']],
  },
  tiger: {
    blurb: 'One bright white stripe down the middle of its back. An aggressive daytime biter that hitched a ride around the world in shipments of used tyres.',
    facts: [['Bites', 'Day, in short fast bursts'], ['Range', 'From Asia, now worldwide'], ['Known for', 'Chikungunya, dengue'], ['Eggs', 'Survive months dry']],
  },
  culex: {
    blurb: 'The plain brown mosquito of bedrooms everywhere, and the owner of the whine that wakes you at 3 a.m. Rests with its body flat to the wall.',
    facts: [['Bites', 'At night, indoors'], ['Range', 'Almost everywhere'], ['Known for', 'West Nile virus'], ['Wing beat', 'Around 500 per second']],
  },
  anopheles: {
    blurb: 'Rests head-down with its tail in the air, at about 45° to the wall. Dark spots on the wings. Feeds late at night while people sleep.',
    facts: [['Bites', 'Midnight to dawn'], ['Range', 'Africa, Asia, Americas'], ['Known for', 'Malaria'], ['Stance', 'Tilted 45° when resting']],
  },
  toxo: {
    blurb: 'The giant of the family, with metallic blue and gold scales. In real life it never drinks blood: adults sip nectar, and its larvae eat other mosquito larvae. Tonight it makes an exception.',
    facts: [['Bites', 'Never (normally)'], ['Size', 'Largest mosquitoes alive'], ['Known for', 'Eating other larvae'], ['Diet', 'Nectar and fruit juice']],
  },
  quinque: {
    blurb: 'The night-time house mosquito of the warm half of the world. Plain and brown, patient, and almost always the one in your room when the lights go off.',
    facts: [['Bites', 'After dark, indoors'], ['Range', 'Tropics and subtropics'], ['Known for', 'Filariasis, West Nile'], ['Breeds in', 'Drains and dirty water']],
  },
  gallinipper: {
    blurb: 'A giant with shaggy, hairy hind legs and golden scales. Its bite is famously painful. Eggs can wait for years in dry ground and hatch the moment a flood arrives.',
    facts: [['Bites', 'Day and night'], ['Range', 'Eastern Americas'], ['Size', 'Several times a house mosquito'], ['Larvae', 'Eat other larvae']],
  },
  japonicus: {
    blurb: 'Five fine golden lines down its back. Came from Japan and Korea and has spread across North America and Europe since the 1990s. Copes with cold better than most.',
    facts: [['Bites', 'Mostly by day'], ['Range', 'East Asia, now N. America, Europe'], ['Known for', 'Cold tolerance'], ['Breeds in', 'Rock pools, tyres']],
  },
  vexans: {
    blurb: 'Pale "B"-shaped bands across the abdomen. After heavy rain it hatches in enormous numbers from flooded fields and can fly many kilometres to find blood.',
    facts: [['Bites', 'Dusk and night'], ['Range', 'Almost worldwide'], ['Known for', 'Huge swarms after floods'], ['Flight range', 'Several kilometres']],
  },
  culiseta: {
    blurb: "One of Europe's biggest mosquitoes, with ringed legs and dark spots on its wings. Females spend the winter tucked inside sheds and houses, then bite in the spring.",
    facts: [['Bites', 'Evening, indoors too'], ['Range', 'Europe, N. Africa'], ['Winters', 'Inside buildings'], ['Wings', 'Dark-spotted']],
  },
  mansonia: {
    blurb: 'Speckled all over with pale and dark "salt and pepper" scales. Its larvae never come up for air: they pierce the roots of water plants and breathe from them.',
    facts: [['Bites', 'Dusk, aggressively'], ['Range', 'Tropical Americas'], ['Larvae', 'Breathe from plant roots'], ['Look', 'Salt-and-pepper scales']],
  },
  whiteeye: {
    blurb: 'A real lab mutant of the yellow fever mosquito: one gene stops its eyes making pigment, so they stay white. Scientists use it as a marker to follow genes between generations.',
    facts: [['Origin', 'Research labs'], ['Gene', 'Eye pigment (kynurenine)'], ['Used for', 'Genetics research'], ['Unlock', 'Level 9']],
  },
  gfp: {
    blurb: 'Lab strains carry a fluorescent protein from jellyfish as a marker. In a real lab the glow only shows under blue light; in this house it glows all night.',
    facts: [['Origin', 'Research labs'], ['Marker', 'Fluorescent protein'], ['Used for', 'Tracking released mosquitoes'], ['Unlock', 'Level 12']],
  },
  bloodmoon: {
    blurb: 'A rare colour of the elephant mosquito: dark crimson with copper scales. Not found in nature. A trophy for the most dangerous mosquitoes in the house.',
    facts: [['Origin', 'Cosmetic colour'], ['Based on', 'Toxorhynchites'], ['Look', 'Crimson and copper'], ['Unlock', 'Level 15']],
  },
};
