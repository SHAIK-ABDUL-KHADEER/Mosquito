import { defineRoom, defineServer } from 'colyseus';
import { NightRoom } from './NightRoom';
import { mountAccounts } from './accounts/api';

/**
 * Game server: the night rooms plus the accounts API (/api/*).
 * `npm run dev` runs this inside the Vite dev server; `npm start`
 * runs it from server/main.ts in production.
 */
export const rooms = {
  night: defineRoom(NightRoom),
};

export const server = defineServer({
  rooms,
  express: (app) => mountAccounts(app),
});
