import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { CFG } from '../config';
import { Input } from './Input';
import { buildHouse, type HouseBuild } from '../world/House';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { WorldCollider } from '../world/Collision';
import { MosquitoModel, SKINS } from '../player/MosquitoModel';
import { MosquitoController } from '../player/MosquitoController';
import { HumanPilot } from '../player/HumanPilot';
import { ChaseCamera } from '../player/ChaseCamera';
import { Buzz } from '../audio/Buzz';
import { Hud, type HudFrame, type NightStats } from '../ui/Hud';
import { Menu, type MenuChoice, type Screen } from '../ui/Menu';
import { settings, setSetting, onSettings, type Quality } from '../ui/settings';
import { Minimap } from '../ui/Minimap';
import { Social } from '../ui/Social';
import { TouchControls } from '../ui/TouchControls';
import { keyName } from './device';
import { account } from '../net/Account';
import { renderSkinThumbs } from '../ui/thumbs';
import type { LobbyInfo, Role } from '../net/protocol';
import { Human, PART_NAMES, SENSITIVITY } from '../humans/Human';
import { FAMILY } from '../humans/family';
import { Splats } from '../fx/Splats';
import { HazardView } from '../fx/HazardView';
import { airAt } from '../sim/Hazards';
import { BLOOD_CAPACITY, NightSim, RESPAWN_TIME, type KillEvent, type NightResults, type PlayerReport, type V3 } from '../sim/NightSim';
import { LocalSession, NetSession, type Session, type SessionHandlers, type HumanView } from '../net/Session';
import { Remotes } from '../net/Remotes';

const key = (k: string) => `<span class="key">${keyName(k)}</span>`;


/** Macro-lens finish: chromatic fringing, vignette and film grain. */
const LensShader = {
  uniforms: {
    tDiffuse: { value: null },
    time: { value: 0 },
    grain: { value: 0.045 },
    vignette: { value: 1.15 },
    chroma: { value: 0.012 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float time, grain, vignette, chroma;
    varying vec2 vUv;
    float rand(vec2 co) { return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 d = vUv - 0.5;
      float r2 = dot(d, d);
      vec2 off = d * chroma * r2 * 4.0;
      vec3 col = vec3(
        texture2D(tDiffuse, vUv + off).r,
        texture2D(tDiffuse, vUv).g,
        texture2D(tDiffuse, vUv - off).b);
      col *= mix(1.0, smoothstep(0.95, 0.15, sqrt(r2) * vignette), 0.75);
      float n = rand(vUv * vec2(1920.0, 1080.0) + fract(time) * 17.0) - 0.5;
      col += n * grain;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private composer!: EffectComposer;
  private bokeh!: BokehPass;
  private lens!: ShaderPass;
  private bloom!: UnrealBloomPass;
  private input: Input;
  private house: HouseBuild;
  private gtao!: GTAOPass;
  private world: WorldCollider;
  private model: MosquitoModel;
  private player: MosquitoController;
  private chase: ChaseCamera;
  private buzz = new Buzz();
  private hud: Hud;
  private marker: THREE.Mesh;
  private clock = new THREE.Clock();
  private playing = false;
  private flown = false;
  private skinIndex = Math.min(SKINS.length - 1, Math.max(0, Math.floor(Number(localStorage.getItem('mosquito.skin')) || 0)));
  private menu!: Menu;
  private minimap!: Minimap;
  /** title: no night · lobby: waiting in a room · night: a night is running */
  private mode: 'title' | 'lobby' | 'night' = 'title';
  private screen: Screen = 'main';
  private camDist = 2.4;
  private showcase = { key: new THREE.PointLight(0xffe6c8, 0, 40, 2), rim: new THREE.PointLight(0x9fbfff, 0, 40, 2), k: 0 };
  private initialLights: Record<string, boolean> = {};
  private leaving = false;
  private mapT = 0;
  private viewOff = { x: 0, y: 0 };
  private time = 0;
  private exposure = 1.05;
  debugCam: { pos: number[]; look: number[] } | null = null;
  private humans: Human[] = [];
  private splats = new Splats();
  private hazards!: HazardView;
  private social!: Social;
  private touch: TouchControls | null = null;
  private session: Session | null = null;
  private remotes!: Remotes;
  private life = 0;
  private report: PlayerReport | null = null;
  private nightOver = false;
  private deathT = 0;
  private deathPos = new THREE.Vector3();
  private deathNormal = new THREE.Vector3(0, 1, 0);
  private sfxT = 0;
  private joining = false;
  /** Playing one of the family (first person). */
  private pilot: HumanPilot;
  private sideKey = '';

  constructor(container: HTMLElement) {
    // ---------- renderer ----------
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // AgX rolls highlights off gently and keeps skin and lamp light from going orange
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(CFG.camera.fov, window.innerWidth / window.innerHeight, CFG.camera.near, CFG.camera.far);

    // soft image-based fill so PBR materials have something to reflect
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.12;
    this.scene.background = new THREE.Color(0x020306);

    // ---------- world ----------
    this.house = buildHouse();
    this.scene.add(this.house.group);
    this.hazards = new HazardView(this.house.fans);
    this.scene.add(this.hazards.group);
    this.world = new WorldCollider(this.house.collidables);

    // ---------- player ----------
    this.model = new MosquitoModel(SKINS[this.skinIndex]);
    this.scene.add(this.model);
    this.player = new MosquitoController(this.world);
    const sp = this.house.spawns[0] ?? new THREE.Vector3(0, 150, 0);
    const toCentre = this.house.bounds.getCenter(new THREE.Vector3()).sub(sp);
    this.player.spawn(sp.x, sp.y, sp.z, Math.atan2(-toCentre.x, -toCentre.z));
    this.player.onBump = (s) => {
      this.buzz.bump(s);
      this.chase.shake = Math.min(1, s / 150);
    };
    this.chase = new ChaseCamera(this.camera, this.world);
    this.pilot = new HumanPilot(this.world);
    this.house.collider = this.world;
    this.player.onShaken = (h) => this.hud.feed(`${h.spec.name} shook you off`, 'warn');

    // ---------- the family (driven by the session once a night starts) ----------
    this.humans = NightSim.family(this.house, FAMILY);
    for (const h of this.humans) this.scene.add(h.root);
    this.player.humans = this.humans;
    this.remotes = new Remotes(this.scene, this.humans, this.world, this.buzz);

    // landing marker: a soft ring projected on the target surface
    this.marker = new THREE.Mesh(
      new THREE.RingGeometry(0.35, 0.5, 40),
      new THREE.MeshBasicMaterial({ color: 0xff3350, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }),
    );
    this.marker.renderOrder = 5;
    this.scene.add(this.marker);

    // ---------- input + UI ----------
    this.input = new Input(this.renderer.domElement);
    this.hud = new Hud(document.body);
    if (!this.house.nests.length) console.warn('no nest in the house');
    this.hud.setSkin(SKINS[this.skinIndex]);
    this.minimap = new Minimap(this.hud.root);
    this.scene.add(this.showcase.key, this.showcase.rim);
    this.initialLights = this.house.lightStates();
    this.menu = new Menu(document.body, {
      play: (c) => void this.startNight(c),
      skin: (i) => this.model.setSkin(SKINS[i]),
      choose: (i) => this.chooseSkin(i, false),
      screen: (sc) => {
        this.screen = sc;
        this.social?.setScreen(sc);
      },
      fly: () => {
        this.buzz.start();
        this.input.lock();
      },
      ready: (on) => this.session?.setReady(on),
      side: (role, h) => this.session?.setRole(role, h),
      start: () => this.session?.startNight(),
      leave: () => this.leaveToTitle(),
    }, SKINS, this.skinIndex);
    this.input.onLockChange = (locked) => this.onLock(locked);
    if (this.input.touch) {
      this.touch = new TouchControls(this.hud.root, this.input, () => this.input.unlock());
      this.hud.root.classList.add('touch');
      document.documentElement.classList.add('touch');
    }
    this.social = new Social(document.body, {
      join: (code) => this.joinFriend(code),
      room: () => (this.session?.online ? this.session.code : null),
    });
    let lastLevel = 0;
    account.on(() => {
      this.menu.setAccount(account.name, account.level);
      if (lastLevel && account.level > lastLevel) {
        const unlocked = SKINS.filter((s) => s.unlock > lastLevel && s.unlock <= account.level).map((s) => s.name);
        this.hud.toast(`Level ${account.level}!${unlocked.length ? ` Unlocked: ${unlocked.join(', ')}` : ''}`, 4500);
      }
      lastLevel = account.level;
      // signed out with a locked species picked: fall back to the default
      if (SKINS[this.skinIndex].unlock > account.level) this.chooseSkin(0, false);
    });
    void account.init();

    window.addEventListener('keydown', (e) => {
      if (!this.playing) return;
      if (e.code === 'KeyK' && this.session?.role !== 'human') {
        let i = this.skinIndex;
        do i = (i + 1) % SKINS.length;
        while (SKINS[i].unlock > account.level && i !== this.skinIndex);
        this.chooseSkin(i, true);
      }
      if (e.code === 'KeyP') {
        const order: Quality[] = ['low', 'high', 'ultra'];
        setSetting('quality', order[(order.indexOf(settings.quality) + 1) % order.length]);
        this.hud.toast(`Graphics: ${settings.quality}`);
      }
      if (e.code === 'KeyM') {
        this.buzz.muted = !this.buzz.muted;
        this.hud.toast(this.buzz.muted ? 'Sound off' : 'Sound on');
      }
    });

    this.setupPost();
    onSettings((st, changed) => {
      this.buzz.setVolumes(st);
      if (changed === null || changed === 'quality') this.applyQuality();
      this.bokeh.enabled = st.dof;
      this.hud.setOptions(st);
      this.remotes.showTags = st.nameTags;
    });
    window.addEventListener('resize', () => this.onResize());
  }

  /**
   * Behind the loading screen: compile every shader, paint the species
   * portraits and the minimap plan, then start the frame loop.
   */
  async warmup(stage: (text: string, f: number) => void): Promise<void> {
    stage('Warming up shaders', 0.86);
    await this.renderer.compileAsync(this.scene, this.camera);
    this.composer.render(0);
    stage('Painting species', 0.93);
    await nextFrame();
    this.menu.setThumbs(renderSkinThumbs(this.renderer, this.scene.environment));
    stage('Drawing the floor plan', 0.97);
    await nextFrame();
    this.minimap.renderPlan(this.renderer, this.scene, this.house.bounds, [this.model, this.marker]);
    this.onResize();
    this.menu.show('main');
    this.renderer.setAnimationLoop(() => this.tick());
  }

  private chooseSkin(i: number, announce: boolean): void {
    this.skinIndex = i;
    localStorage.setItem('mosquito.skin', String(i));
    const skin = SKINS[i];
    this.model.setSkin(skin);
    this.hud.setSkin(skin);
    this.menu.setSkin(i);
    this.session?.setSkin(i);
    if (announce) this.hud.toast(`${skin.name} · ${skin.species}`);
  }

  private onLock(locked: boolean): void {
    if (locked) {
      if (!this.session || this.mode !== 'night') return void this.input.unlock();
      this.playing = true;
      this.viewOff.x = this.viewOff.y = 0;
      this.camera.clearViewOffset();
      this.menu.show('none');
      this.hud.setPlaying(true);
      if (this.session.role === 'human') {
        this.hud.toast(this.input.touch ? 'Listen for the whine · SWAT when the ring turns red' : 'Listen for the whine · click to swat when the ring turns red · Q slaps a biter', 4200);
      } else if (!this.flown) {
        this.flown = true;
        this.hud.toast(this.input.touch ? 'Find the family · land on bare skin · hold BITE' : 'Find the family · land on bare skin · hold E to bite', 3600);
      }
      return;
    }
    this.playing = false;
    this.hud.setPlaying(false);
    this.buzz.update(0, 0, false);
    if (this.session && this.mode === 'night' && !this.nightOver && this.menu.current === 'none') {
      this.menu.setPause({ online: this.session.online, code: this.session.code });
      this.menu.show('pause');
    }
  }

  private setupPost(): void {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    // ambient occlusion: contact shadows in corners, under furniture, around the mosquito's feet
    this.gtao = new GTAOPass(this.scene, this.camera, size.x, size.y);
    this.gtao.updateGtaoMaterial({ radius: 14, distanceExponent: 1.4, thickness: 8, scale: 1.1, samples: 16 });
    this.gtao.blendIntensity = 0.85;
    this.composer.addPass(this.gtao);
    this.bokeh = new BokehPass(this.scene, this.camera, { focus: 3.4, aperture: 0.00011, maxblur: 0.0045 });
    this.composer.addPass(this.bokeh);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.32, 0.5, 0.96);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.lens = new ShaderPass(LensShader);
    this.composer.addPass(this.lens);
  }

  private applyQuality(): void {
    const dpr = window.devicePixelRatio || 1;
    const pr = settings.quality === 'low' ? Math.min(dpr, 1) : settings.quality === 'high' ? Math.min(dpr, 1.5) : Math.min(dpr, 2);
    this.renderer.setPixelRatio(pr);
    this.renderer.shadowMap.enabled = settings.quality !== 'low';
    if (this.gtao) this.gtao.enabled = settings.quality !== 'low';
    const moonMap = settings.quality === 'ultra' ? 4096 : 2048;
    if (this.house.moon.shadow.mapSize.x !== moonMap) {
      this.house.moon.shadow.mapSize.set(moonMap, moonMap);
      this.house.moon.shadow.map?.dispose();
      this.house.moon.shadow.map = null;
    }
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (m) (Array.isArray(m) ? m : [m]).forEach((mm) => (mm.needsUpdate = true));
    });
    this.onResize();
  }

  private onResize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
  }

  private tick(): void {
    const dt = Math.min(0.05, this.clock.getDelta());
    this.time += dt;
    const p = this.player;

    // people first (brains solo, puppets online), so a mosquito riding on someone uses this frame's pose
    const asHuman = this.session?.role === 'human' && !!this.pilot.human;
    if (this.session) {
      // solo: the night stops while paused; online it goes on
      const frozen = !this.session.online && !this.playing;
      const night = this.mode === 'night';
      this.session.update(frozen ? 0 : dt, !asHuman && p.alive && night ? this.report : null, asHuman && night ? this.pilot.report() : null);
      p.carried = this.session.me.carried;
    } else for (const h of this.humans) h.update(dt);
    this.splats.update(dt);
    const env = this.session?.env;
    this.hazards.update(dt, env?.hazards ?? [], this.camera);
    p.slow = env ? airAt(env.hazards, p.pos, p.wind) : 1;
    if (!env) p.wind.set(0, 0, 0);
    this.remotes.tagsHidden = !this.playing || this.nightOver;
    if (this.session) this.remotes.update(dt, this.session.remotes, this.camera);

    if (asHuman && this.screen !== 'hangar') {
      // first person as one of the family
      this.pilot.update(this.playing ? dt : 0, this.input, this.camera);
      if (this.playing) this.humanOrders();
      if (!this.playing && this.camera.view) this.camera.clearViewOffset();
    } else if (this.playing && !p.alive) {
      this.updateDeath(dt);
    } else if (this.playing) {
      p.update(dt, this.input, this.camera);
      this.touch?.update(p);
      this.chase.update(dt, p);
      this.feedingSounds(dt);
    } else {
      // menus: the mosquito hovers while the camera circles it
      p.update(dt, this.input, this.camera);
      this.menuCamera(dt);
    }
    if (this.playing || this.showcase.k > 0.001) this.updateShowcase(dt);

    // model follows the controller
    this.model.position.copy(p.pos);
    this.model.quaternion.copy(p.bodyQuat);
    const tilt = this.model.skin.perchTilt * p.perchBlend;
    if (tilt) {
      this.model.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -tilt));
      this.model.position.addScaledVector(p.surfaceNormal, tilt * 0.18);
    }
    this.model.update(dt, {
      flap: p.flap,
      perch: p.perchBlend,
      walkSpeed: p.walkSpeedNow,
      walking: p.walking,
      blood: p.fill,
      feeding: p.feeding !== 'none',
      speed: p.speed,
    });

    // landing marker
    const t = p.landTarget;
    this.marker.visible = this.playing && !!t && !asHuman;
    if (t) {
      this.marker.position.copy(t.point).addScaledVector(t.normal, 0.03);
      this.marker.lookAt(t.point.clone().add(t.normal));
      this.marker.scale.setScalar(1 + Math.sin(this.time * 8) * 0.12);
    }

    this.report = this.session ? this.makeReport() : null;

    // audio
    this.buzz.update(this.playing && p.alive && !asHuman ? p.flap : 0, p.speed, p.boosting);
    const cq = this.camera.quaternion;
    this.buzz.listener(this.camera.position, new THREE.Vector3(0, 0, -1).applyQuaternion(cq), new THREE.Vector3(0, 1, 0).applyQuaternion(cq));

    // depth of field focuses on the mosquito
    const focus = asHuman ? this.world.raycast(this.camera.position, this.pilot.dir, 800)?.distance ?? 400 : this.camera.position.distanceTo(p.pos);
    (this.bokeh.uniforms as Record<string, THREE.IUniform>).focus.value = focus;
    this.lens.uniforms.time.value = this.time;
    this.house.update(dt);
    this.adaptExposure(dt);

    if (this.playing && this.session) {
      if (asHuman) this.hud.updateHuman(dt, this.humanFrame());
      else this.hud.update(dt, p, this.hudFrame());
      this.hud.setScores(this.session.table, this.session.myId, this.session.people);
      this.mapT -= dt;
      if (settings.minimap && this.mapT <= 0) {
        this.mapT = 1 / 15;
        this.drawMap();
      }
    }
    this.input.endFrame();

    // console debugging: game.debugCam = { pos: [x,y,z], look: [x,y,z] }
    if (this.debugCam) {
      this.camera.position.fromArray(this.debugCam.pos);
      this.camera.lookAt(new THREE.Vector3().fromArray(this.debugCam.look));
      (this.bokeh.uniforms as Record<string, THREE.IUniform>).focus.value = this.camera.position.distanceTo(new THREE.Vector3().fromArray(this.debugCam.look));
    }

    if (settings.quality === 'low') this.renderer.render(this.scene, this.camera);
    else this.composer.render(dt);
  }

  // ------------------------------------------------------------------ the night
  private async startNight(c: MenuChoice): Promise<void> {
    if (this.joining || this.session) return;
    this.joining = true;
    const name = account.name || c.name || 'Mosquito';
    const handlers = this.sessionHandlers();
    try {
      if (c.mode === 'solo') {
        this.menu.status('Waking the house…');
        await nextFrame();
        this.session = new LocalSession(this.house, this.humans, handlers, name, this.skinIndex, c.role, c.human);
      } else {
        this.menu.status(c.mode === 'join' ? `Joining room ${c.code}…` : c.mode === 'create' ? 'Making your room…' : 'Finding a night…');
        this.session = await NetSession.connect({ mode: c.mode, code: c.code, name, skin: this.skinIndex, token: account.authToken, role: c.role, human: c.human }, this.humans, handlers);
      }
      this.applySide();
      this.menu.status('');
      this.hud.setRoom(this.session.online ? this.session.code : '');
      const lobby = this.session.lobby;
      if (lobby && lobby.phase !== 'night') this.onLobby(lobby);
      else this.enterNight();
    } catch (err) {
      console.warn(err);
      const msg = String((err as Error)?.message ?? err);
      this.menu.status(c.mode === 'join' && /not found|locked|full|invalid/i.test(msg) ? `Room ${c.code} wasn't found, or it's full` : `Couldn't reach the game server (${msg})`, true);
    } finally {
      this.joining = false;
    }
  }

  /** Join a friend's room (from the friends panel or an invite). */
  private joinFriend(code: string): void {
    if (!/^[A-Z]{4}$/.test(code)) return;
    if (this.session?.online && this.session.code === code) return;
    if (this.session) this.leaveToTitle();
    void this.startNight({ mode: 'join', code, name: account.name || localStorage.getItem('mosquito.name') || '', role: this.menu.role, human: this.menu.human });
  }

  /** Mosquito or person: set up the body, camera and HUD for my side. */
  private applySide(force = false): void {
    const s = this.session;
    const role: Role = s?.role ?? 'mosquito';
    const h = s?.myHuman ?? -1;
    const key = `${role}:${h}`;
    if (key === this.sideKey && !force) return;
    this.sideKey = key;
    this.pilot.detach();
    if (role === 'human' && this.humans[h]) {
      this.pilot.attach(this.humans[h]);
      this.model.visible = false;
    } else this.model.visible = this.player.alive;
    this.hud.setRole(role === 'human' && this.humans[h] ? 'human' : 'mosquito');
    const tools = this.humans[h]?.spec.tools ?? [];
    this.touch?.setRole(role, tools.includes('spray') ? { code: 'KeyR', label: 'SPRAY' } : tools.length ? { code: 'KeyG', label: 'GADGET' } : { code: 'KeyQ', label: 'ITCH' });
    this.remotes.showTags = settings.nameTags && role !== 'human';
  }

  /** My person's orders from the keys and mouse. */
  private humanOrders(): void {
    const s = this.session!;
    const i = this.input;
    const d = this.pilot.aim();
    if (i.hit('Mouse0') || i.hit('KeyF')) s.command({ k: 'swat', d });
    if (i.hit('Mouse2') || i.hit('KeyC')) s.command({ k: 'clap', d });
    if (i.hit('KeyQ')) s.command({ k: 'itch', d });
    if (i.hit('KeyE')) s.command({ k: 'lamp', d });
    if (i.hit('KeyR')) s.command({ k: 'spray', d });
    if (i.hit('KeyG')) s.command({ k: 'device', d });
  }

  /** What the HUD shows while playing a person. */
  private humanFrame() {
    const s = this.session!;
    const H = this.humans[s.myHuman];
    const eye = this.pilot.eye, dir = this.pilot.dir;
    // the same aim assist the night uses: a mosquito near the line of sight, in reach
    let locked = false;
    let itch: { where: string; drinking: boolean } | null = null;
    for (const t of s.remotes.values()) {
      const r = t.buf.at(-1)?.r;
      if (!r || !t.info.alive || t.info.shield) continue;
      if (r.at && r.at.h === s.myHuman && r.st === 2) {
        const part = PART_NAMES[r.at.b.replace(/_[LR]$/, '')] ?? 'skin';
        const side = r.at.b.endsWith('_L') ? 'left ' : r.at.b.endsWith('_R') ? 'right ' : '';
        if (!itch || r.feed === 2) itch = { where: `${['face', 'neck', 'chest', 'belly'].includes(part) ? '' : side}${part}`, drinking: r.feed === 2 };
      }
      const v = new THREE.Vector3(...r.p).sub(eye);
      const along = v.dot(dir);
      if (along < 8 || along > H.reach + 12) continue;
      if (v.addScaledVector(dir, -along).length() < Math.max(5, along * 0.16)) locked = true;
    }
    const fam = [...s.people].sort((a, b) => b.kills - a.kills);
    const mine = s.people[s.myHuman];
    const place = fam.findIndex((x) => x.h === s.myHuman) + 1;
    const tools = H.spec.tools ?? [];
    const row = (keys: string, what: string, on = true) => `<span class="${on ? '' : 'off'}">${keys}</span><span class="${on ? '' : 'off'}">${what}</span>`;
    const hints = [
      row(this.input.touch ? 'SWAT' : '<span class="key">Click</span>', H.spec.weapon === 'racket' ? 'Swing the racket' : 'Swat'),
      row(this.input.touch ? 'CLAP' : '<span class="key">Right</span>', 'Clap'),
      row(key('Q'), 'Slap a biter', !!itch),
      row(key('Shift'), 'Squint'),
      row(key('E'), 'Lamp'),
      tools.includes('spray') ? row(key('R'), 'Bug spray') : '',
      tools.some((t) => t !== 'spray') ? row(key('G'), tools.filter((t) => t !== 'spray').map((t) => ({ coil: 'Light the coil', fan: 'Ceiling fan', repellent: 'Repellent' })[t] ?? t).join(' / ')) : '',
      H.standing ? '' : row(`${key('W')}${key('A')}${key('S')}${key('D')}`, 'Get up'),
    ].join('');
    const env = this.eventChips();
    return {
      character: H.spec.name, kills: mine?.kills ?? 0, rank: fam.length > 1 ? `#${place} of ${fam.length} in the family` : '',
      night: s.night, nightLength: s.length, room: this.house.roomAt(this.pilot.pos), locked, itch, hints, events: env,
    };
  }

  /** A night is running: show "click to fly". */
  private enterNight(): void {
    this.applySide(true);
    this.mode = 'night';
    this.nightOver = false;
    this.hud.hideResults();
    this.menu.setReadyScreen({ online: !!this.session?.online, code: this.session?.code ?? '', resume: false });
    if (this.playing) return;
    this.menu.show('ready');
  }

  private onLobby(info: LobbyInfo): void {
    const s = this.session;
    if (!s) return;
    this.menu.setLobby(info, s.myId, s.code);
    this.applySide();
    const waiting = info.phase === 'lobby' || info.phase === 'countdown';
    if (waiting && this.mode !== 'lobby') {
      this.mode = 'lobby';
      this.nightOver = false;
      s.remotes.clear();
      this.hud.hideResults();
      this.hud.hideDeath();
      this.releaseMouse();
      this.menu.show('lobby');
    }
  }

  /** Out of flight (results, lobby, title): free the mouse and hide the HUD. */
  private releaseMouse(): void {
    this.playing = false;
    this.hud.setPlaying(false);
    this.buzz.update(0, 0, false);
    this.input.unlock();
  }

  private leaveToTitle(): void {
    this.leaving = true;
    this.session?.leave();
    this.session = null;
    this.leaving = false;
    this.mode = 'title';
    this.nightOver = false;
    this.releaseMouse();
    this.remotes.clear();
    this.hud.hideResults();
    this.hud.hideDeath();
    this.hud.clearFeed();
    this.hud.setPlaying(false);
    for (const [n, on] of Object.entries(this.initialLights)) this.house.setLight(n, on);
    this.pilot.detach();
    this.sideKey = '';
    this.hud.setRole('mosquito');
    this.touch?.setRole('mosquito');
    this.remotes.showTags = settings.nameTags;
    for (const h of this.humans) {
      h.arms.L.weight = h.arms.R.weight = 0;
      h.look.weight = 0;
      h.racketOut = false;
      h.setStanding(false);
    }
    const p = this.player;
    p.alive = true;
    p.carried = 0;
    p.takeOff();
    this.model.visible = true;
    const sp = this.house.spawns[0];
    if (sp) p.spawn(sp.x, sp.y, sp.z, p.yaw);
    this.menu.status('');
    this.menu.show('main');
  }

  private sessionHandlers(): SessionHandlers {
    return {
      feed: (text, tone) => this.hud.feed(text, tone),
      sfx: (kind, at, gain) => {
        const d = new THREE.Vector3(...at).distanceTo(this.camera.position);
        this.buzz.sfx(kind as Parameters<Buzz['sfx']>[0], gain / (1 + d / 140));
      },
      kill: (e) => this.onKill(e),
      respawn: (pos, yaw, life) => this.onRespawn(pos, yaw, life),
      light: (n, on) => this.house.setLight(n, on),
      results: (res, nextIn) => this.onResults(res, nextIn),
      lobby: (info) => this.onLobby(info),
      xp: (m) => {
        account.setFromServer(m.user);
        this.hud.toast(`+${m.xp} XP`, 3000);
      },
      newNight: () => this.enterNight(),
      disconnected: (reason) => {
        if (this.leaving || !this.session) return;
        this.leaveToTitle();
        this.menu.status(`${reason}. The room closed or the connection dropped.`, true);
      },
    };
  }

  private makeReport(): PlayerReport {
    const p = this.player;
    const m = this.model;
    const a = p.attach;
    const v = (x: THREE.Vector3): V3 => [+x.x.toFixed(2), +x.y.toFixed(2), +x.z.toFixed(2)];
    return {
      life: this.life,
      p: v(m.position), v: v(p.vel), q: [m.quaternion.x, m.quaternion.y, m.quaternion.z, m.quaternion.w].map((x) => +x.toFixed(4)) as PlayerReport['q'],
      st: p.state === 'flying' ? 0 : p.state === 'landing' ? 1 : 2,
      sn: p.state === 'perched' ? v(p.surfaceNormal) : undefined,
      flap: +p.flap.toFixed(2), perch: +p.perchBlend.toFixed(2), walk: p.walking ? p.walkSpeedNow : 0,
      glide: p.gliding, boost: p.boosting,
      feed: p.feeding === 'suck' ? 2 : p.feeding === 'probe' ? 1 : 0,
      at: a ? { h: this.humans.indexOf(a.human), b: a.bone.name, l: v(a.local), n: v(a.localN), f: v(a.localF), z: a.zone } : undefined,
    };
  }

  private onRespawn(pos: V3, yaw: number, life: number): void {
    const p = this.player;
    this.life = life;
    const wasDead = !p.alive;
    p.spawn(pos[0], pos[1], pos[2], yaw);
    p.alive = true;
    p.carried = 0;
    this.model.visible = true;
    this.hud.hideDeath();
    if (wasDead) this.hud.toast(`Back in the air · ${this.house.roomAt(new THREE.Vector3(...pos))}`, 1800);
  }

  private onKill(e: KillEvent): void {
    const by = this.humans[e.by];
    const me = this.session && e.victim === this.session.myId;
    const byName = e.byPlayer ? `${e.byPlayer} (${by?.spec.name ?? '?'})` : by?.spec.name ?? 'Someone';
    if (this.session && e.byId === this.session.myId) {
      this.hud.toast(`Got ${e.victimName}!`, 1100);
      this.buzz.sfx('death', 0.5);
    }
    const verb = { racket: 'zapped', clap: 'clapped', hand: 'slapped', spray: 'sprayed', fumes: 'gassed' }[e.weapon];
    // the mark: on the person, the surface, or the palm that did it
    const sp = e.splat;
    if (sp?.kind === 'bone') {
      const bone = this.humans[sp.h]?.bones[sp.bone];
      if (bone) {
        const n = new THREE.Vector3(...sp.n).applyQuaternion(bone.getWorldQuaternion(new THREE.Quaternion())).normalize();
        const at = bone.localToWorld(new THREE.Vector3(...sp.local)).addScaledVector(n, -0.2);
        this.splats.add(bone, at, n, e.lost);
        if (me) this.deathNormal.copy(n);
      }
    } else if (sp?.kind === 'world') {
      const n = new THREE.Vector3(...sp.n);
      this.splats.add(this.scene, new THREE.Vector3(...sp.pos).addScaledVector(n, -0.2), n, e.lost);
      if (me) this.deathNormal.copy(n);
    } else if (sp?.kind === 'hand') {
      const bone = this.humans[sp.h]?.bones[`hand_${sp.side}`];
      if (bone) this.splats.add(bone, new THREE.Vector3(...sp.pos), new THREE.Vector3(...sp.n), e.lost);
      if (me) this.deathNormal.set(...sp.n);
    } else if (me) this.deathNormal.set(0, 1, 0);

    const lostTxt = e.lost > 0.05 ? ` · lost ${e.lost.toFixed(1)} µL` : '';
    if (!me) {
      this.hud.feed(`${byName} ${verb} ${e.victimName}${lostTxt}`, 'kill');
      this.buzz.sfx('death', 0.4 / (1 + new THREE.Vector3(...e.at).distanceTo(this.camera.position) / 140));
      return;
    }
    const p = this.player;
    this.deathPos.copy(p.pos);
    p.alive = false;
    p.carried = 0;
    p.takeOff();
    p.vel.set(0, 0, 0);
    this.model.visible = false;
    this.deathT = RESPAWN_TIME;
    this.hud.feed(`${byName} ${verb} you${lostTxt}`, 'kill');
    this.hud.showDeath({ racket: 'ZAPPED', spray: 'SPRAYED', fumes: 'CHOKED', hand: 'SQUASHED', clap: 'SQUASHED' }[e.weapon], `${byName} ${verb} you${e.lost > 0.05 ? ` · ${e.lost.toFixed(1)} µL lost` : ''}`, RESPAWN_TIME);
    this.buzz.sfx('death', 1);
  }

  private updateDeath(dt: number): void {
    this.deathT -= dt;
    // slow pull-back from the mark; the session respawns us
    const want = this.deathPos.clone().addScaledVector(this.deathNormal, 9).add(new THREE.Vector3(0, 4, 0));
    this.camera.position.lerp(want, 1 - Math.exp(-2.5 * dt));
    this.camera.lookAt(this.deathPos);
    this.hud.deathCountdown(Math.max(0, this.deathT));
  }

  private feedingSounds(dt: number): void {
    const p = this.player;
    this.sfxT -= dt;
    if (this.sfxT > 0) return;
    if (p.feeding === 'suck' && p.carried < BLOOD_CAPACITY - 1e-3) {
      this.buzz.sfx('slurp', 0.8);
      this.sfxT = 0.45 + Math.random() * 0.3;
    } else if (this.banking()) {
      this.buzz.sfx('bank', 0.7);
      this.sfxT = 0.3;
    }
  }

  private nestNear(): { pos: THREE.Vector3; radius: number } | null {
    const p = this.player;
    if (p.state !== 'perched' || p.attach) return null;
    for (const n of this.house.nests) {
      const dx = p.pos.x - n.pos.x, dz = p.pos.z - n.pos.z, dy = p.pos.y - n.pos.y;
      if (Math.hypot(dx, dz) < n.radius + 3 && dy > -35 && dy < 6) return n;
    }
    return null;
  }

  private banking(): boolean {
    return !!this.nestNear() && this.player.carried > 0;
  }

  private onResults(res: NightResults, nextIn: number | null): void {
    if (!this.session) return;
    this.nightOver = true;
    const rows = res.mosquitoes;
    const asHuman = this.session.role === 'human';
    const people = res.humans.map((h) => ({ id: h.id, name: h.name, character: h.character, kills: h.kills, bitten: h.bitten }));
    const myPerson = res.humans.find((h) => h.id && h.id === this.session!.myId);
    const mine = rows.find((r) => r.id === this.session!.myId);
    const st: NightStats = mine ?? { banked: 0, drunk: 0, bites: 0, deaths: 0, closest: 99, favourite: '' };
    this.releaseMouse();
    const board = rows.map((r) => ({ id: r.id, name: r.name, banked: r.banked, carried: 0, deaths: r.deaths, bites: r.bites, alive: true, bot: r.bot }));
    const replay = () => {
      const s = this.session;
      if (s instanceof LocalSession) {
        s.sim.reset();
        this.enterNight();
      } else this.leaveToTitle();
    };
    this.hud.showResults(st, replay, board, this.session.myId, nextIn, people, asHuman);
    // experience: solo is claimed here; online the server awards it (guests keep theirs locally)
    const kills = myPerson?.kills ?? 0;
    const score = asHuman ? { banked: kills * 0.6, bites: kills * 2 } : { banked: st.banked, bites: st.bites };
    if (!this.session.online) {
      void account.soloNight(score.banked, score.bites).then((xp) => xp > 0 && this.hud.toast(`+${xp} XP`, 3000));
    } else if (!account.signedIn) {
      const won = asHuman ? kills > 0 && res.humans[0]?.id === this.session.myId : rows.length > 1 && rows[0]?.id === this.session.myId && st.banked > 0;
      const xp = account.guestOnlineNight(score.banked, score.bites, won);
      if (xp > 0) this.hud.toast(`+${xp} XP · sign in to keep it everywhere`, 3500);
    }
  }

  private hudFrame(): HudFrame {
    const p = this.player;
    const s = this.session!;
    // nearest person
    let best: HumanView | null = null, bestD = Infinity;
    for (const b of s.views) {
      const d = b.human.headPos().distanceTo(p.pos);
      if (d < bestD) { bestD = d; best = b; }
    }
    const threat = best && (bestD < 450 || best.awareness > 5)
      ? { name: best.name, state: best.stateLabel(), awareness: best.awareness, dist: bestD } : null;
    let swat = 0, swatBy = '';
    for (const b of s.views) if (b.threatTarget === s.myId && b.threat > swat) { swat = b.threat; swatBy = `${b.name} is coming for you`; }
    const viewOf = (h: Human) => s.views.find((v) => v.human === h)!;

    // what the prompt says about what we're on / aiming at
    let context = '';
    const t = p.landTarget;
    if (p.state === 'flying' && t?.human && t.bone) context = viewOf(t.human).describe(t.bone);
    else if (p.attach) {
      const a = p.attach;
      const where = viewOf(a.human).describe(a.bone.name);
      const sens = SENSITIVITY[a.bone.name.replace(/_[LR]$/, '')] ?? 1;
      if (p.feeding === 'suck') context = `Drinking · ${p.carried.toFixed(1)} / ${BLOOD_CAPACITY} µL`;
      else if (p.feeding === 'probe') context = 'Probing for a capillary…';
      else if (p.carried >= BLOOD_CAPACITY - 1e-3) context = `Full! ${key('F')} fly to the bucket in the bathroom · +20% for a full load`;
      else if (!a.skin) context = `<span class="bad">${where} · clothes, can't bite through</span><span class="hint">find bare skin</span>`;
      else context = `${key('E')} Hold to bite ${where}<span class="hint">${sens >= 1.3 ? 'very sensitive spot' : sens <= 0.7 ? 'less sensitive spot' : ''}</span>`;
    } else if (this.nestNear()) context = p.carried > 0 ? 'Banking blood in the nest…' : 'The nest · bring blood here';
    if (s.me.shield && p.alive) context = context || 'Spawn shield · the family can\'t hurt you for a moment';

    // nest waypoint when carrying blood
    let nest: HudFrame['nest'] = null;
    const n0 = this.house.nests[0];
    if (n0 && p.alive && p.carried >= 0.3) {
      const w = window.innerWidth, h = window.innerHeight;
      const v = n0.pos.clone().add(new THREE.Vector3(0, 6, 0)).project(this.camera);
      const behind = v.z > 1;
      let x = (v.x * 0.5 + 0.5) * w, y = (-v.y * 0.5 + 0.5) * h;
      if (behind) { x = w - x; y = h - y; }
      const m = 56;
      const on = !behind && x > m && x < w - m && y > m && y < h - m;
      if (!on) {
        const cx = w / 2, cy = h / 2, dx = x - cx, dy = y - cy;
        const k = Math.min((w / 2 - m) / Math.max(1e-3, Math.abs(dx)), (h / 2 - m) / Math.max(1e-3, Math.abs(dy)));
        x = cx + dx * k;
        y = cy + dy * k;
      }
      nest = { x, y, dist: n0.pos.distanceTo(p.pos), onScreen: on, angle: 0 };
    }
    return {
      room: this.house.roomAt(p.pos), night: s.night, nightLength: s.length, banked: s.me.banked,
      threat, swat, swatBy, context, nest, banking: this.banking(),
      tox: s.me.tox, events: this.eventChips(),
    };
  }

  private eventChips(): HudFrame['events'] {
    const e = this.session!.env;
    const out: HudFrame['events'] = [];
    if (e.rush) out.push({ text: 'Dawn rush ×2', tone: 'good' });
    if (e.cut) out.push({ text: 'Power cut', tone: 'warn' });
    const sweet = this.humans[e.sweet];
    if (sweet) out.push({ text: `${sweet.spec.name} · sweet blood`, tone: 'info' });
    return out;
  }

  /**
   * Eye adaptation: estimate how much lamp light reaches the camera and
   * close the "iris" near bright bulbs, open it again in dark rooms.
   */
  /** Camera for the menus: a slow orbit, close in for the hangar. */
  private menuCamera(dt: number): void {
    const p = this.player;
    const sc = this.screen;
    const aspect = window.innerWidth / window.innerHeight;
    const want = sc === 'hangar' ? 1.25 * Math.max(1, 1.8 / aspect) : sc === 'main' || sc === 'none' ? 2.4 : 3.2;
    // frame the hangar subject in the free space between the panels
    const off = this.menu.focusOffset();
    this.viewOff.x = THREE.MathUtils.damp(this.viewOff.x, off.x, 4, dt);
    this.viewOff.y = THREE.MathUtils.damp(this.viewOff.y, off.y, 4, dt);
    if (Math.abs(this.viewOff.x) + Math.abs(this.viewOff.y) > 0.5) {
      this.camera.setViewOffset(window.innerWidth, window.innerHeight, this.viewOff.x, this.viewOff.y, window.innerWidth, window.innerHeight);
    } else if (this.camera.view) this.camera.clearViewOffset();
    this.camDist = THREE.MathUtils.damp(this.camDist, want, 2.5, dt);
    const a = this.time * (sc === 'hangar' ? 0.32 : 0.18);
    const lift = sc === 'hangar' ? 0.32 : 0.5;
    this.camera.position.set(p.pos.x + Math.sin(a) * this.camDist, p.pos.y + lift * (this.camDist / 2.4), p.pos.z + Math.cos(a) * this.camDist);
    this.camera.lookAt(p.pos);
    this.camera.fov = THREE.MathUtils.damp(this.camera.fov, sc === 'hangar' ? 40 : settings.fov, 3, dt);
    this.camera.updateProjectionMatrix();
    this.updateShowcase(dt);
  }

  /** Studio lights on the mosquito in the hangar (a little on the title). */
  private updateShowcase(dt: number): void {
    const target = this.playing ? 0 : this.screen === 'hangar' ? 1 : this.screen === 'main' ? 0.35 : 0;
    const sh = this.showcase;
    sh.k = THREE.MathUtils.damp(sh.k, target, 3, dt);
    const p = this.player.pos;
    const cam = this.camera.position;
    const side = new THREE.Vector3().subVectors(cam, p).normalize();
    sh.key.position.copy(p).addScaledVector(side, 5).add(new THREE.Vector3(0, 4, 0));
    sh.rim.position.copy(p).addScaledVector(side, -5).add(new THREE.Vector3(0, 2, 0));
    sh.key.intensity = 60 * sh.k;
    sh.rim.intensity = 45 * sh.k;
  }

  private drawMap(): void {
    const s = this.session!;
    const p = this.player;
    const others: { x: number; z: number }[] = [];
    const asHuman = s.role === 'human' && !!this.pilot.human;
    // a person can't see mosquitoes through walls: only other mosquitoes get them on the map
    if (!asHuman) {
      for (const t of s.remotes.values()) {
        const r = t.buf.at(-1)?.r;
        if (r && t.info.alive) others.push({ x: r.p[0], z: r.p[2] });
      }
    }
    const n = this.house.nests[0];
    this.minimap.draw({
      me: asHuman ? { x: this.pilot.pos.x, z: this.pilot.pos.z, yaw: this.pilot.yaw + Math.PI, alive: true } : { x: p.pos.x, z: p.pos.z, yaw: p.yaw, alive: p.alive },
      others,
      humans: s.views.map((v) => {
        const hp = v.human.headPos();
        return { x: hp.x, z: hp.z, awareness: v.awareness, name: v.name };
      }),
      nest: n ? { x: n.pos.x, z: n.pos.z } : null,
      room: this.house.roomAt(asHuman ? this.pilot.pos : p.pos),
    });
  }

  private adaptExposure(dt: number): void {
    const cam = this.camera.position;
    let illum = 0;
    for (const l of this.house.lights) {
      const I = l.light.intensity;
      if (I <= 0) continue;
      const d = Math.max(8, l.light.position.distanceTo(cam));
      illum += I / (d * d);
    }
    const target = 1.3 * Math.min(1, Math.pow(14 / Math.max(illum, 1e-3), 0.75)); // AgX needs a little more exposure than ACES
    const k = 1 - Math.exp(-dt * (target < this.exposure ? 3.5 : 1.2)); // pupils close faster than they open
    this.exposure += (target - this.exposure) * k;
    this.renderer.toneMappingExposure = this.exposure;
  }
}

// a frame to let the screen update; a timer too, since background tabs get no frames
const nextFrame = () => new Promise<void>((r) => {
  requestAnimationFrame(() => r());
  setTimeout(r, 60);
});
