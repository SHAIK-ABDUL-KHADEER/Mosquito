import * as THREE from 'three';

/**
 * Shading that makes people read as people rather than mannequins:
 * - skin: light bleeds past the shadow edge and comes back reddish, the
 *   way it scatters under real skin (wrap lighting per colour channel)
 * - cloth: a soft fabric sheen and large wrinkles and folds
 * - hair: stretched highlights along the strands
 */

// ------------------------------------------------------------------ skin scattering
const DIFFUSE_LINE = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
const SKIN_DIFFUSE = `
	#ifdef SKIN_SSS
		// red light travels further under the skin than green or blue
		float nlRaw = dot( geometryNormal, directLight.direction );
		vec3 wrapW = vec3( 0.52, 0.24, 0.16 );
		vec3 sssW = clamp( ( vec3( nlRaw ) + wrapW ) / ( 1.0 + wrapW ), 0.0, 1.0 );
		vec3 skinIrr = sssW * directLight.color;
		#ifdef USE_SHEEN
			skinIrr *= sheenEnergyComp;
		#endif
		reflectedLight.directDiffuse += skinIrr * diffuseBRDF * ( 1.0 - F );
	#else
		${DIFFUSE_LINE}
	#endif`;

let patchedChunk: string | null = null;
function skinChunk(): string | null {
  if (patchedChunk !== null) return patchedChunk || null;
  const src = THREE.ShaderChunk.lights_physical_pars_fragment;
  // only patch the version of three.js this was written against
  patchedChunk = src.includes(DIFFUSE_LINE) && src.includes('float sheenEnergyComp') ? src.replace(DIFFUSE_LINE, SKIN_DIFFUSE) : '';
  return patchedChunk || null;
}

export function addSkinScattering(m: THREE.MeshPhysicalMaterial): void {
  const chunk = skinChunk();
  if (!chunk) return;
  m.defines = { ...(m.defines ?? {}), SKIN_SSS: '' };
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>', chunk);
  };
  m.customProgramCacheKey = () => 'skin-sss';
}

// ------------------------------------------------------------------ cloth folds
let folds: THREE.Texture | null = null;
/** Normal map of soft wrinkles: long diagonal creases and a few deeper folds. */
export function foldNormals(): THREE.Texture {
  if (folds) return folds;
  const S = 256;
  const h = new Float32Array(S * S);
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const add = (cx: number, cy: number, ang: number, len: number, w: number, depth: number) => {
    const ca = Math.cos(ang), sa = Math.sin(ang);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      // wrap-around distance so the map tiles
      let dx = x - cx, dy = y - cy;
      dx -= Math.round(dx / S) * S;
      dy -= Math.round(dy / S) * S;
      const u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
      if (Math.abs(u) > len) continue;
      const taper = Math.cos((u / len) * Math.PI * 0.5);
      h[y * S + x] += depth * taper * Math.exp(-(v * v) / (2 * w * w));
    }
  };
  for (let i = 0; i < 26; i++) add(rnd() * S, rnd() * S, -0.5 + rnd() * 1.4, 30 + rnd() * 70, 2.5 + rnd() * 5, 0.6 + rnd() * 0.8);
  for (let i = 0; i < 6; i++) add(rnd() * S, rnd() * S, rnd() * Math.PI, 60 + rnd() * 60, 8 + rnd() * 6, 1.2);
  const img = new ImageData(S, S);
  const at = (x: number, y: number) => h[((y + S) % S) * S + ((x + S) % S)];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const nx = (at(x - 1, y) - at(x + 1, y)) * 1.4, ny = (at(x, y - 1) - at(x, y + 1)) * 1.4;
    const l = Math.hypot(nx, ny, 1);
    const o = (y * S + x) * 4;
    img.data[o] = (nx / l * 0.5 + 0.5) * 255;
    img.data[o + 1] = (ny / l * 0.5 + 0.5) * 255;
    img.data[o + 2] = (1 / l * 0.5 + 0.5) * 255;
    img.data[o + 3] = 255;
  }
  const c = document.createElement('canvas');
  c.width = c.height = S;
  c.getContext('2d')!.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 3);
  t.anisotropy = 4;
  folds = t;
  return t;
}

/** Cotton-like cloth: matte, a soft sheen at grazing angles, weave and folds. */
export function clothMaterial(map: THREE.Texture, weave: THREE.Texture | null, color: string): THREE.MeshPhysicalMaterial {
  const sheenCol = new THREE.Color(color).lerp(new THREE.Color(1, 1, 1), 0.35);
  return new THREE.MeshPhysicalMaterial({
    map, bumpMap: weave, bumpScale: 0.35,
    normalMap: foldNormals(), normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 0.88, metalness: 0,
    sheen: 1, sheenRoughness: 0.72, sheenColor: sheenCol,
    specularIntensity: 0.35,
  });
}

/** Hair: strand highlights stretched along the hair, slightly glossy. */
export function hairMaterial(color: string, tex: THREE.Texture): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color, map: tex, bumpMap: tex, bumpScale: 0.9,
    roughness: 0.5, anisotropy: 0.6, anisotropyRotation: Math.PI / 2,
    sheen: 0.6, sheenRoughness: 0.35, sheenColor: new THREE.Color(color).lerp(new THREE.Color(1, 0.95, 0.85), 0.25),
    specularIntensity: 0.45,
  });
}

// ------------------------------------------------------------------ MPFB people (textures come with the model)
type Textured = THREE.MeshStandardMaterial;

/** Real skin texture from the model, plus scattering, a faint oily sheen and tiled pores for close-ups. */
export function skinFromModel(src: Textured, pores: THREE.Texture | null): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({
    map: src.map, color: 0xffffff,
    bumpMap: pores, bumpScale: 0.45,
    roughness: 0.5, specularIntensity: 0.5,
    sheen: 0.3, sheenRoughness: 0.5, sheenColor: new THREE.Color(0.32, 0.12, 0.1),
    clearcoat: 0.1, clearcoatRoughness: 0.45,
  });
  addSkinScattering(m);
  return m;
}

/** A garment: its own colour and fold normals, cotton sheen on top. */
export function garmentFromModel(src: Textured): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    map: src.map, normalMap: src.normalMap ?? foldNormals(), normalScale: new THREE.Vector2(1, 1),
    roughness: 0.92, metalness: 0,
    // a faint grazing sheen: strong sheen washes dark cotton out to grey
    sheen: 0.6, sheenRoughness: 0.8, sheenColor: new THREE.Color(0.12, 0.12, 0.12),
    specularIntensity: 0.2, side: THREE.DoubleSide,
  });
}

/** Hair, brows and lashes: alpha-cut strand cards, both sides drawn. */
export function strandsFromModel(src: Textured, kind: 'Hair' | 'Brow' | 'Lashes'): THREE.MeshPhysicalMaterial {
  const hair = kind === 'Hair';
  return new THREE.MeshPhysicalMaterial({
    map: src.map, alphaTest: kind === 'Lashes' ? 0.25 : 0.4, side: THREE.DoubleSide,
    roughness: hair ? 0.5 : 0.7, specularIntensity: hair ? 0.45 : 0.2,
    anisotropy: hair ? 0.6 : 0, anisotropyRotation: Math.PI / 2,
    sheen: hair ? 0.5 : 0, sheenRoughness: 0.35, sheenColor: new THREE.Color(0.35, 0.32, 0.3),
  });
}

/** Wet, clear eyes. */
export function eyesFromModel(src: Textured): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({ map: src.map, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.03, specularIntensity: 0.8 });
}
