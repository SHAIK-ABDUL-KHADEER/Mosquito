/**
 * Levels and experience, shared by the game and the server.
 * Reaching level L takes 40·L·(L−1) XP in total: level 2 at 80,
 * level 5 at 800, level 15 at 8,400 (about 50 good nights).
 */
export const MAX_LEVEL = 50;

export const xpForLevel = (level: number) => 40 * level * (level - 1);

export function levelOf(xp: number): number {
  let l = 1;
  while (l < MAX_LEVEL && xp >= xpForLevel(l + 1)) l++;
  return l;
}

/** Progress inside the current level, 0..1. */
export function levelProgress(xp: number): number {
  const l = levelOf(xp);
  if (l >= MAX_LEVEL) return 1;
  const a = xpForLevel(l), b = xpForLevel(l + 1);
  return (xp - a) / (b - a);
}

/** XP for one night: blood banked counts most, bites a little, winning a lot. */
export function nightXp(r: { banked: number; bites: number; deaths?: number }, won: boolean, solo: boolean): number {
  const xp = 20 + r.banked * 12 + r.bites * 3 + (won ? 40 : 0);
  return Math.round(Math.min(solo ? 250 : 400, Math.max(0, xp)));
}

/** Public view of an account. */
export interface Profile {
  id: string;
  name: string;
  xp: number;
  level: number;
  nights: number;
  wins: number;
  best: number;
}

export type Presence = 'offline' | 'menu' | 'solo' | 'lobby' | 'night';

export interface FriendView extends Pick<Profile, 'id' | 'name' | 'level'> {
  status: Presence;
  /** Room code when they are in an online room. */
  room?: string;
  /** Room is full or mid-night (joining waits for the lobby). */
  roomBusy?: boolean;
}

export interface FriendsReply {
  friends: FriendView[];
  incoming: FriendView[];
  outgoing: FriendView[];
  invites: { from: string; name: string; room: string; at: number }[];
}
