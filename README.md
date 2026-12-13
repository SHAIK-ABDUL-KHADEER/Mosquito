# Mosquito

A realistic multiplayer 3D web game: you are a mosquito in a house at night. Collect blood and avoid the humans.

## Run

```powershell
npm install
npm run dev
```

Open http://localhost:5173 in Chrome or Edge. One `npm run dev` starts the game, the multiplayer server (Colyseus runs inside the Vite dev server) and the accounts API. Locally, accounts are kept in `data/accounts.json` (not committed).

- **Play as** (title and lobby): a **mosquito** (most blood banked wins) or one of the **family** (most mosquitoes killed wins): Grandpa, Dad, Mum or Arjun. A night always has **16 mosquitoes and 4 people**: bots fill every empty mosquito slot and the house's own AI plays every person nobody picked, so one player can start a full night alone.
- **Quick match**: joins any open room or makes one. The night starts when everyone is ready, or 30 s after a second player arrives.
- **Private room**: shows a 4-letter code in the lobby; friends type it and press **Join**. The host can start the night at any time.
- **Play solo**: the same night, simulated in your browser (time stops while paused).
- **Sign in / Create account** (top-right): your name, level and friends on any device. Guests can play too; their XP comes with them when they sign up.
- **Friends** (top-right): add players by name, accept requests, see who is online, in a lobby or mid-night (with the room code), **Join** them or **Invite** them to your room.
- **Levels**: every night earns XP (blood banked, bites, a win bonus). New species unlock at levels 2–15.
- **Species** (bottom-left of the title) opens the hangar; **Settings** has sensitivity, field of view, four volume levels, graphics quality and interface options, all saved in the browser.

To play with others on your Wi-Fi, run `npm run dev -- --host` and give them the "Network" address it prints. For the internet, deploy it (below).

Production locally: `npm run build` then `npm start` (one Node process serves the game, the API and the rooms on `$PORT`, default 2567). Set `DATABASE_URL` to use Postgres for accounts.

Headless checks: `npx tsx server/dev/smoke.ts` (the simulation), `npx tsx server/dev/hazards-check.ts` (spray, fumes, fan, power cut, dawn rush), `npx tsx server/dev/nav-check.ts` (the bots' flight map), `npx tsx server/dev/bots-check.ts 120` (16 bots against the family for 120 s), `npx tsx server/dev/pilot-check.ts` (a player as Dad: stand, walk, swat) and, with the dev server running, `npx tsx server/dev/lobby-check.ts` (two clients through the lobby into a night) and `npx tsx server/dev/roles-check.ts` (a player as Mum, a mosquito player and 15 bots).

## Controls

| Input | Action |
|---|---|
| Mouse | Steer / aim |
| W A S D | Fly (or walk when perched) |
| Space / C | Up / down |
| Shift | Burst (uses stamina) |
| Q | Silent glide (wings folded) |
| F | Land on the surface (or person) under the crosshair / take off |
| E (hold) | Bite bare skin: probe ~1 s, then drink up to 5 µL |
| Tab (hold) | Scoreboard |
| Esc | Pause menu |
| K | Change species |
| P | Graphics quality (low / high / ultra) |
| M | Sound on/off |
| H | Hide help |

Playing one of the family (first person):

| Input | Action |
|---|---|
| Mouse | Look |
| W A S D | Get up and walk |
| Left click (or F) | Swat (Arjun swings the racket) |
| Right click (or C) | Clap both hands |
| Q | Slap whatever is biting you (an alert shows where) |
| Shift (hold) | Squint: zoom in to spot them |
| E | Switch the nearest lamp |
| R | Bug spray (Mum) |
| G | Coil / ceiling fan (Dad), repellent (Grandpa) |

The crosshair turns red when a mosquito is within reach; swats get a little aim help, as the AI's do.

On phones and tablets (touch screens) the game shows on-screen controls instead: a stick under your left thumb, drag on the right half to look, and buttons for Bite, Land / Take off, Up, Down, Boost (with a stamina ring) and Glide. Tapping Fly goes full-screen; it plays best sideways. Add `?touch=1` to the address to try the touch layout on a computer.

## The night

- **The family**: Dad on the sofa (lights a mosquito coil, switches on the ceiling fan when hunting, dozes off if left alone), Mum in the kitchen (insecticide spray when you're out of reach), Arjun at the desk (electric racket), Grandpa asleep (wakes, switches on the lamp, plugs in a repellent).
- **Fumes** build up inside spray clouds, coil smoke and the repellent's haze: the **Fumes** bar fills, the screen turns green; get out before it's full. The **ceiling fan** pushes you down and drowns out your buzz.
- **Events**: one person's blood is **extra sweet** each night (50% faster drinking), a **power cut** darkens the house for 35 s, and in the last 45 s the **dawn rush** doubles banked blood.
- **Full-tank bonus**: bank a completely full belly in one trip for +20%.
- **Medals** at dawn: Queen of the night, Blood bank, Untouchable, Close shave, Serial biter and more.

## Rebuilding the family

The people are made with [MPFB](https://static.makehumancommunity.org/mpfb.html), the MakeHuman add-on for Blender, and the MakeHuman system asset pack (skins, eyes, hair, clothes), all CC0. To change them: install MPFB from Blender's extensions (Get Extensions → "MPFB"), unpack `makehuman_system_assets_cc0.zip` into MPFB's user data folder, edit `PEOPLE` in `blender/build_family.py` and run it in Blender. Keep the clothing zones in `src/humans/family.ts` in step with the garments (they decide where a bite lands on skin). The server loads the same GLBs without their textures.

## Deploy to Render

The repo has a Render Blueprint (`render.yaml`): one web service (game + API + rooms) and a Postgres database for accounts.

1. Sign in at https://render.com (GitHub sign-in is easiest).
2. **New → Blueprint**, pick this repository, then **Apply**. Render creates `mosquito` (web) and `mosquito-db` (Postgres) and wires `DATABASE_URL` itself.
3. Wait for the first build (a few minutes). The game is at the `https://mosquito-….onrender.com` address Render shows.

Notes: free web services sleep after 15 minutes without visitors (the first visit then takes ~1 minute to wake). Render's free Postgres expires after 30 days; for accounts that last, upgrade it, or point `DATABASE_URL` at a free Postgres elsewhere (e.g. Neon) in the service's **Environment** settings. Every push to `main` redeploys.
## Status

- [x] Phase 0–1: project setup, flight, landing, walking on any surface, test bedroom, HUD, post-processing
- [x] Phase 2: Blender mosquito (blender/build_mosquito.py → public/models/mosquito.glb): rigged, 6 clips, engorged shape key, 5 species skins
- [x] Phase 3: full house (blender/build_house.py → public/models/house.glb): living room, kitchen, bedroom, bathroom, hallway; 12 lights, spawn/nest/human markers, eye adaptation, ambient occlusion
- [x] Phase 4: the family: 4 people, 8 pose clips + code IK (slap, clap, racket, scratch, lamp, head look); hearing/touch/sight AI; biting bare skin, swats and death, banking blood in the bathroom bucket, 6-minute night with dawn results
- [x] Phase 5: multiplayer: Colyseus rooms (quick match, private 4-letter codes, 8 players), the server runs the family and counts every drop; smooth remote mosquitoes with name tags and 3D buzz, scoreboard, shared kill feed, dawn ranking and automatic next night
- [x] Phase 6: UI: loading screen with progress, title, hangar with species portraits and facts, settings, room lobby (ready-up, host start, countdown), pause menu, minimap
- [x] Phase 7: 14 species (unlocked by level), the family's spray / coil / fan / repellent, fumes, power cuts, sweet blood, dawn rush, full-tank bonus, medals
- [x] Accounts, XP and levels, friends with online status, join and invite
- [x] Phones and tablets: touch controls, responsive menus and HUD, lighter graphics by default
- [x] More natural shading: skin light scattering, fabric sheen and folds, hair highlights, AgX tone mapping
- [x] Realistic family built with MPFB (MakeHuman): real faces, skin textures, hair, eyes, brows, lashes and fitted clothes
- [x] Deploy: production server (`server/main.ts`), Render Blueprint
- [x] 16 mosquitoes vs 4 people: play as a mosquito or one of the family; mosquito bots (path-finding through the house, landing on bare skin, fleeing swats, banking at the bucket) fill empty slots; two winners at dawn (most blood, most kills)

## Code map

- `src/sim/NavGrid.ts`: the house's open air on a 20 cm grid, A* paths with shortcuts, for the bots
- `src/sim/Bots.ts`: mosquito bots (pick a victim, fly there, land on skin, drink, flee, bank) that report like a player's browser does
- `src/player/HumanPilot.ts`: first-person control of a family member (getting up, walking, looking, aim)
- `server/assets.ts`: loads the house and family on the server (collision for the bots, skin for landing)

- `src/ui/Menu.ts` / `menu.css`: title, hangar, settings, lobby, "night falls" and pause screens
- `src/ui/settings.ts`: saved player settings with change listeners
- `src/ui/species.ts`: hangar text for each species
- `src/ui/thumbs.ts`: species portraits rendered once at load
- `src/ui/Minimap.ts`: top-down plan of the house with you, other players, the family and the nest
- `src/net/protocol.ts`: lobby messages shared by server and client
- `src/sim/NightSim.ts`: the night itself (clock, family AI, feeding, banking, kills, respawns, results); runs on the server online and in the browser solo
- `src/sim/world.ts`: reads house markers (lights, spawns, nests, rooms, human spots) without any rendering, for the server
- `src/net/Session.ts`: LocalSession (solo) and NetSession (Colyseus client): same interface for the game
- `src/net/Remotes.ts`: other players' mosquitoes (interpolated 100 ms behind, pinned to skin when biting), name tags, positional buzz
- `server/NightRoom.ts`: the Colyseus room: codes, player reports, 20 snapshots/s, results and the next night
- `server/index.ts`: server entry (rooms + accounts API); `server/main.ts`: production entry (static files + API + rooms on $PORT)
- `server/accounts/`: accounts API (`api.ts`: sign-up/in, friends, presence, invites, XP) and storage (`store.ts`: Postgres or a JSON file)
- `src/net/Account.ts`: the signed-in account in the browser, guest XP, friends polling; `src/net/levels.ts`: XP/level maths shared with the server
- `src/ui/Social.ts`: profile chip, sign-in window, friends panel, invites
- `src/ui/TouchControls.ts` / `touch.css`: phone controls and phone HUD layout; `src/core/device.ts`: touch detection
- `src/sim/Hazards.ts`: spray puffs, coil smoke, repellent, fan wind (shared by server and client); `src/fx/HazardView.ts` draws them
- `src/humans/realism.ts`: skin scattering, cloth and hair materials
- `src/ui/medals.ts`: dawn medals
- `src/config.ts`: all tuning values (units are centimetres)
- `src/core/Game.ts`: renderer, post-processing, main loop
- `src/player/MosquitoController.ts`: flight, landing, wall-walking
- `src/player/MosquitoModel.ts`: loads the Blender mosquito, blends animations, applies species skins
- `src/player/mosquitoTextures.ts`: painted species textures (thorax lyre, abdomen bands, leg rings, wing veins)
- `blender/build_mosquito.py`: builds the mosquito in Blender and exports the GLB (re-run after edits)
- `blender/build_house.py`: builds the house (metres, real scale) with markers for lights, spawns, nest, humans, rooms; exports the GLB
- `src/player/ChaseCamera.ts`: third-person camera with wall collision
- `blender/build_family.py`: builds the family with MPFB (body from age/weight/height settings, skin, eyes, brows, lashes, hair, a garment trimmed and recoloured per person), moves each onto the game skeleton and exports `public/models/humans/<id>.glb` with the pose clips
- `blender/build_human.py`: the game skeleton and the 8 pose clips (used by build_family.py); run on its own it still builds the old procedural mannequin
- `src/humans/Human.ts`: one person: clothes/skin materials, clips, arm/head IK, eyelids, body capsules and exact skin hit tests
- `src/humans/HumanBrain.ts`: senses (buzz, touch, sight in light), calm/annoyed/hunting, slaps, claps, racket swings, scratching, waking and the lamp
- `src/humans/family.ts`: who is in the house, where, and what they wear
- `src/fx/Splats.ts`: squashed-mosquito marks on walls, skin and palms
- `src/world/House.ts`: loads house.glb, merges meshes per material, lights from markers, rooms/spawns/nests
- `src/world/houseMaterials.ts`: game materials (tiles, marble, wood, fabrics, art, TV picture) by Blender material name
- `src/world/Collision.ts`: BVH collision, raycasts, surface lookup
- `src/audio/Buzz.ts`: synthesised wing whine
- `src/ui/`: HUD and title screen
