/** Messages shared by the room (server/NightRoom.ts) and the client (Session.ts). */

export type Phase = 'lobby' | 'countdown' | 'night' | 'dawn';

export type Role = 'mosquito' | 'human';

export interface LobbyPlayer {
  id: string;
  name: string;
  skin: number;
  ready: boolean;
  role: Role;
  /** Which person they play (index into FAMILY), -1 for a mosquito. */
  h: number;
}

export interface LobbyInfo {
  phase: Phase;
  /** Session id of the player who can start the night. */
  host: string;
  /** Public quick-match room (starts on its own once 2+ are in). */
  quick: boolean;
  /** Seconds until the phase ends (countdown / dawn), else null. */
  endsIn: number | null;
  players: LobbyPlayer[];
  /** Mosquito slots the computer will fly (16 minus mosquito players). */
  bots: number;
}
