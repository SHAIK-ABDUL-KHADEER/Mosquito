# Mosquito

A realistic multiplayer 3D web game: you are a mosquito in a house at night. Collect blood and avoid the humans.

## Run

```powershell
npm install
npm run dev
```

Open http://localhost:5173 in Chrome or Edge. One `npm run dev` starts both the game and the multiplayer server (Colyseus runs inside the Vite dev server).

- **Quick match**: joins any open room (up to 8 mosquitoes) or makes one. The night starts when everyone is ready, or 30 s after a second player arrives.
- **Private room**: shows a 4-letter code in the lobby; friends type it and press **Join**. The host can start the night at any time.
- **Play solo**: the same night, simulated in your browser (time stops while paused).
- **Species** (bottom-left of the title) opens the hangar; **Settings** has sensitivity, field of view, four volume levels, graphics quality and interface options, all saved in the browser.

To play with others on your Wi-Fi, run `npm run dev -- --host` and give them the "Network" address it prints. Playing over the internet needs hosting (Phase 9).

Headless checks: `npx tsx server/dev/smoke.ts` (the simulation) and, with the dev server running, `npx tsx server/dev/lobby-check.ts` (two bots through the lobby into a night).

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

## Status

- [x] Phase 0–1: project setup, flight, landing, walking on any surface, test bedroom, HUD, post-processing
- [x] Phase 2: Blender mosquito (blender/build_mosquito.py → public/models/mosquito.glb): rigged, 6 clips, engorged shape key, 5 species skins
- [x] Phase 3: full house (blender/build_house.py → public/models/house.glb): living room, kitchen, bedroom, bathroom, hallway; 12 lights, spawn/nest/human markers, eye adaptation, ambient occlusion
- [x] Phase 4: the family (blender/build_human.py → public/models/human.glb): 4 people dressed per person, 8 pose clips + code IK (slap, clap, racket, scratch, lamp, head look); hearing/touch/sight AI; biting bare skin, swats and death, banking blood in the bathroom bucket, 6-minute night with dawn results
- [x] Phase 5: multiplayer: Colyseus rooms (quick match, private 4-letter codes, 8 players), the server runs the family and counts every drop; smooth remote mosquitoes with name tags and 3D buzz, scoreboard, shared kill feed, dawn ranking and automatic next night
- [x] Phase 6: UI: loading screen with progress, title, hangar with species portraits and facts, settings, room lobby (ready-up, host start, countdown), pause menu, minimap
- [ ] Phase 7–9: skins and content, polish, deploy

## Code map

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
- `server/index.ts`: server entry (rooms)
- `src/config.ts`: all tuning values (units are centimetres)
- `src/core/Game.ts`: renderer, post-processing, main loop
- `src/player/MosquitoController.ts`: flight, landing, wall-walking
- `src/player/MosquitoModel.ts`: loads the Blender mosquito, blends animations, applies species skins
- `src/player/mosquitoTextures.ts`: painted species textures (thorax lyre, abdomen bands, leg rings, wing veins)
- `blender/build_mosquito.py`: builds the mosquito in Blender and exports the GLB (re-run after edits)
- `blender/build_house.py`: builds the house (metres, real scale) with markers for lights, spawns, nest, humans, rooms; exports the GLB
- `src/player/ChaseCamera.ts`: third-person camera with wall collision
- `blender/build_human.py`: builds the rigged human (skeleton, body, head, eyes, hair styles, racket, Female/Heavy shapes, 8 clips) and exports human.glb
- `src/humans/Human.ts`: one person: clothes/skin materials, clips, arm/head IK, eyelids, body capsules and exact skin hit tests
- `src/humans/HumanBrain.ts`: senses (buzz, touch, sight in light), calm/annoyed/hunting, slaps, claps, racket swings, scratching, waking and the lamp
- `src/humans/family.ts`: who is in the house, where, and what they wear
- `src/fx/Splats.ts`: squashed-mosquito marks on walls, skin and palms
- `src/world/House.ts`: loads house.glb, merges meshes per material, lights from markers, rooms/spawns/nests
- `src/world/houseMaterials.ts`: game materials (tiles, marble, wood, fabrics, art, TV picture) by Blender material name
- `src/world/Collision.ts`: BVH collision, raycasts, surface lookup
- `src/audio/Buzz.ts`: synthesised wing whine
- `src/ui/`: HUD and title screen
