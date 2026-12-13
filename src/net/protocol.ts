/** Messages shared by the room (server/NightRoom.ts) and the client (Session.ts). */

export type Phase = 'lobby' | 'countdown' | 'night' | 'dawn';

export interface LobbyPlayer {
  id: string;
  name: string;
  skin: number;
  ready: boolean;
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
}
