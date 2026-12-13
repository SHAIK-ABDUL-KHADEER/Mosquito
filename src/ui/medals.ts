import type { NightStats } from './Hud';

/** Little awards on the dawn screen: something to aim for besides the top spot. */
export interface Medal { icon: string; name: string; why: string }

export function medalsFor(st: NightStats & { victims?: number }, place: number, players: number): Medal[] {
  const m: Medal[] = [];
  if (players > 1 && place === 0 && st.banked > 0) m.push({ icon: '👑', name: 'Queen of the night', why: 'Most blood in the room' });
  if (st.banked >= 20) m.push({ icon: '🩸', name: 'Blood bank', why: 'Banked 20 µL or more' });
  else if (st.banked >= 10) m.push({ icon: '💉', name: 'Heavy drinker', why: 'Banked 10 µL or more' });
  if (st.deaths === 0 && st.bites > 0) m.push({ icon: '👻', name: 'Untouchable', why: 'Fed and never got squashed' });
  if (st.closest < 1.5) m.push({ icon: '😮‍💨', name: 'Close shave', why: `A swat missed by ${st.closest.toFixed(1)} cm` });
  if (st.bites >= 8) m.push({ icon: '🦟', name: 'Serial biter', why: `${st.bites} bites in one night` });
  if (st.deaths >= 6) m.push({ icon: '🪦', name: 'Never gives up', why: `Squashed ${st.deaths} times, kept coming back` });
  if (st.favourite === 'Arjun' && st.bites >= 2) m.push({ icon: '🎾', name: 'Racket dodger', why: 'Fed on the boy with the zapper' });
  if (st.favourite === 'Grandpa' && st.bites >= 3) m.push({ icon: '😴', name: 'Night nurse', why: 'Grandpa never stood a chance' });
  return m.slice(0, 4);
}
