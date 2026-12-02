'use client';

import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from "three";
import s from "./Background.module.scss";

function usePrefersReducedMotion() {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    setPrefersReducedMotion(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }, []);

  return prefersReducedMotion;
}

export default function CanvasBackground() {
  const prefersReducedMotion = usePrefersReducedMotion();

  return <div className={s.canvas} style={{
    position: "absolute", 
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    // Just to remove the textNodes from the element
    display: "flex"
  }}>
    <Canvas
      camera={{ position: [0, 0, 0], fov: 60, near: 1, far: 2000 }}
      dpr={[1, 2]}
      frameloop={prefersReducedMotion ? 'demand' : 'always'}
    >
      <color attach="background" args={['#020617']} />
      <StarField paused={prefersReducedMotion} />
      <EffectComposer>
        <Bloom
          intensity={0.6}
          luminanceThreshold={0.35}
          luminanceSmoothing={0.3}
          mipmapBlur
        />
        <Vignette darkness={0.35} />
      </EffectComposer>
    </Canvas>
  </div>
}

// ---------------------------------------------------------------------------
// Starfield
//
// Stars sit on a sky sphere around the camera. Each one gets a magnitude drawn
// from a realistic number-count law (many faint stars, few bright ones), a
// colour from a black-body temperature, and a soft PSF-like falloff instead of
// a hard square. A share of the faint stars are concentrated along a tilted
// band, over a faint pre-baked glow texture, to suggest the Milky Way. That is
// two draw calls: one THREE.Points and one textured sky band.
// ---------------------------------------------------------------------------

const SKY_RADIUS = 1000;
const ROTATION_AXIS = new THREE.Vector3(1, 1, 1).normalize();

// Small deterministic PRNG so the sky looks the same on every visit.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand: () => number) {
  const u = Math.max(rand(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

// Approximate sRGB colour of a black body (Tanner Helland's fit), 0..1.
function blackbody(kelvin: number) {
  const t = kelvin / 100;
  let r: number, g: number, b: number;
  if (t <= 66) {
    r = 255;
    g = 99.47 * Math.log(t) - 161.12;
    b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  } else {
    r = 329.7 * Math.pow(t - 60, -0.1332);
    g = 288.12 * Math.pow(t - 60, -0.0755);
    b = 255;
  }
  const c = (v: number) => Math.min(Math.max(v, 0), 255) / 255;
  return new THREE.Color(c(r), c(g), c(b));
}

// Rough mix of spectral types among naked-eye stars.
function sampleTemperature(rand: () => number) {
  const x = rand();
  if (x < 0.06) return 15000 + rand() * 15000; // O/B: blue
  if (x < 0.3) return 8000 + rand() * 4000; //    A: blue-white
  if (x < 0.5) return 6200 + rand() * 1500; //    F: white
  if (x < 0.68) return 5300 + rand() * 900; //    G: yellow-white
  if (x < 0.9) return 4000 + rand() * 1200; //    K: orange
  return 3000 + rand() * 900; //                  M: red-orange
}

// Orientation of the galaxy. Local +Y is the galactic pole and local -X points
// at the bright, thick bulge. The pole is chosen so the band runs diagonally
// from the lower left of the view to the upper right, with the bulge low on
// the left, away from the text column.
const GALAXY_QUATERNION = (() => {
  const pole = new THREE.Vector3(0.6, -1, -0.06).normalize();
  const toBulge = new THREE.Vector3(-0.7, -0.4, -1);
  toBulge.addScaledVector(pole, -toBulge.dot(pole)).normalize();
  const x = toBulge.clone().negate();
  const z = new THREE.Vector3().crossVectors(x, pole);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, pole, z));
})();

// Galactic longitude/latitude (radians) to a unit vector in the local frame.
// Matches THREE.SphereGeometry's parametrisation so stars and glow line up.
function galacticToLocal(lon: number, lat: number, out: THREE.Vector3) {
  return out.set(-Math.cos(lon) * Math.cos(lat), Math.sin(lat), Math.sin(lon) * Math.cos(lat));
}

// How thick the band is at a given longitude: fatter toward the bulge.
function bandThickness(lon: number) {
  return 1 + 1.3 * Math.pow(Math.max(Math.cos(lon), 0), 3);
}

// Random direction, optionally squeezed toward the galactic plane.
function sampleDirection(rand: () => number, bandWidth: number | null, out: THREE.Vector3) {
  if (bandWidth === null) {
    const z = rand() * 2 - 1;
    const phi = rand() * Math.PI * 2;
    const r = Math.sqrt(1 - z * z);
    return out.set(r * Math.cos(phi), z, r * Math.sin(phi));
  }
  const lon = rand() * Math.PI * 2;
  const lat = gaussian(rand) * bandWidth * bandThickness(lon);
  return galacticToLocal(lon, lat, out).applyQuaternion(GALAXY_QUATERNION);
}

function buildStars(count: number) {
  const rand = mulberry32(1337);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const brightness = new Float32Array(count);
  const twinkle = new Float32Array(count * 2);
  const dir = new THREE.Vector3();
  const white = new THREE.Color(1, 1, 1);

  for (let i = 0; i < count; i++) {
    const inBand = rand() < 0.45;
    sampleDirection(rand, inBand ? 0.11 : null, dir).multiplyScalar(SKY_RADIUS);
    positions.set([dir.x, dir.y, dir.z], i * 3);

    // N(<m) ∝ 10^(0.5 m): invert the CDF so faint stars dominate.
    const mMin = -1.2;
    const mMax = inBand ? 7.5 : 6.8;
    const span = Math.pow(10, 0.5 * mMax) - Math.pow(10, 0.5 * mMin);
    const m = 2 * Math.log10(Math.pow(10, 0.5 * mMin) + rand() * span);
    // Linear flux relative to a magnitude-4.5 star, compressed so the range
    // fits on a screen without the brightest stars blowing out.
    const flux = Math.pow(10, -0.4 * (m - 4.5));
    brightness[i] = Math.pow(flux, 0.55);

    // The eye sees star colours as pale tints, so blend toward white.
    const tint = blackbody(sampleTemperature(rand)).lerp(white, 0.35);
    colors.set([tint.r, tint.g, tint.b], i * 3);

    // Twinkle phase and speed.
    twinkle[i * 2] = rand() * Math.PI * 2;
    twinkle[i * 2 + 1] = 0.6 + rand() * 1.8;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('brightness', new THREE.BufferAttribute(brightness, 1));
  geometry.setAttribute('twinkle', new THREE.BufferAttribute(twinkle, 2));
  return geometry;
}

// Bakes the diffuse glow of the Milky Way into a small texture once, so drawing
// it costs one texture lookup per pixel. The texture spans galactic latitude
// -LAT_SPAN..LAT_SPAN and wraps seamlessly in longitude.
const GLOW_LAT_SPAN = Math.PI / 4;

function hash3(x: number, y: number, z: number) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise3(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const s = (t: number) => t * t * (3 - 2 * t);
  const u = s(xf), v = s(yf), w = s(zf);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
}

function fbm(x: number, y: number, z: number) {
  let sum = 0, amp = 0.5, freq = 1;
  for (let o = 0; o < 5; o++) {
    sum += amp * valueNoise3(x * freq, y * freq, z * freq);
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

function buildGlowTexture(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  const rand = mulberry32(7);
  const warm = [0.98, 0.88, 0.76];
  const cool = [0.62, 0.72, 1.0];

  for (let y = 0; y < height; y++) {
    // Row 0 is the top of the texture (north galactic latitude).
    const lat = (0.5 - (y + 0.5) / height) * 2 * GLOW_LAT_SPAN;
    for (let x = 0; x < width; x++) {
      const lon = ((x + 0.5) / width) * Math.PI * 2;
      const thick = bandThickness(lon);
      // Sample noise on a cylinder so longitude wraps without a seam.
      const cx = Math.cos(lon) * 3, cz = Math.sin(lon) * 3, cy = lat * 6;
      const clouds = fbm(cx + 11, cy, cz);
      const fine = fbm(cx * 3 + 5, cy * 3, cz * 3);
      const sigma = 0.1 * thick;
      const wobble = (clouds - 0.5) * 0.12;
      let band = Math.exp(-((lat + wobble) ** 2) / (2 * sigma * sigma));
      band *= Math.max(0, 0.15 + 1.6 * clouds * clouds * clouds + 0.35 * (fine - 0.5));
      // Dark dust lane slightly off the midplane, patchy.
      const lane = Math.exp(-((lat - 0.015 - wobble * 0.5) ** 2) / (2 * (0.025 * thick) ** 2));
      band *= 1 - 0.65 * lane * Math.min(1, fbm(cx * 2 + 3, cy * 2 + 9, cz * 2) * 1.6);
      // Brighter, warmer toward the galactic centre.
      const centre = Math.pow(Math.max(Math.cos(lon), 0), 2);
      band *= 0.55 + 0.9 * centre;
      // Fade out before the texture's edge.
      band *= 1 - Math.pow(Math.abs(lat) / GLOW_LAT_SPAN, 4);
      const t = Math.min(1, 0.15 + 0.75 * centre);
      const i = (y * width + x) * 4;
      for (let k = 0; k < 3; k++) {
        const col = cool[k] + (warm[k] - cool[k]) * t;
        // Small random dither hides 8-bit banding once the glow is dimmed.
        data[i + k] = Math.max(0, Math.min(255, Math.round(band * col * 200 + (rand() - 0.5) * 2)));
      }
      data[i + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, width, height);
  texture.wrapS = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

const starVertexShader = /* glsl */ `
  attribute vec3 color;
  attribute float brightness;
  attribute vec2 twinkle;
  uniform float uTime;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vIntensity;
  varying float vSize;

  void main() {
    // Atmospheric scintillation: two incommensurate sines per star, stronger
    // on faint stars (bright ones mostly hold steady to the eye).
    float t = uTime * twinkle.y + twinkle.x;
    float flicker = 0.5 * sin(t) + 0.5 * sin(t * 2.37 + 1.3);
    float amount = mix(0.3, 0.1, clamp(brightness / 4.0, 0.0, 1.0));
    vIntensity = brightness * (1.0 + amount * flicker);
    vColor = color;

    // Sprite size in CSS px: room for the halo on brighter stars.
    float sizePx = 3.0 + 4.5 * sqrt(brightness);
    vSize = sizePx;
    gl_PointSize = sizePx * uPixelRatio;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const starFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vIntensity;
  varying float vSize;

  void main() {
    // Distance from the sprite centre in CSS px.
    float r = length(gl_PointCoord - 0.5) * vSize;
    // Tight Gaussian core plus a faint exponential halo, like a real PSF.
    float core = exp(-r * r / 0.9);
    float halo = 0.07 * exp(-r / 1.6);
    float edge = 1.0 - smoothstep(0.35 * vSize, 0.5 * vSize, r);
    float a = (core + halo * vIntensity) * edge;
    // Faint stars fade by dimming rather than shrinking below a pixel.
    float level = pow(min(vIntensity, 1.0), 1.15) * 0.9 + max(vIntensity - 1.0, 0.0) * 0.1;
    vec3 rgb = vColor * a * level;
    if (dot(rgb, vec3(1.0)) < 0.002) discard;
    gl_FragColor = vec4(rgb, 1.0);
  }
`;

const glowVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const glowFragmentShader = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uStrength;
  varying vec2 vUv;
  void main() {
    gl_FragColor = vec4(texture2D(uMap, vUv).rgb * uStrength, 1.0);
  }
`;

function StarField({ paused }: { paused: boolean }) {
  const skyRef = useRef<THREE.Group>(null);
  const groupRef = useRef<THREE.Group>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const pixelRatio = useThree((state) => state.viewport.dpr);
  const isSmallScreen = useThree((state) => Math.min(state.size.width, state.size.height) < 600);

  // Fewer stars on phones: a smaller view shows fewer anyway, and it keeps the
  // vertex work light on low-end GPUs.
  const starCount = isSmallScreen ? 3500 : 6000;

  const starGeometry = useMemo(() => buildStars(starCount), [starCount]);
  const glowTexture = useMemo(() => buildGlowTexture(512, 128), []);
  const glowGeometry = useMemo(
    () => new THREE.SphereGeometry(SKY_RADIUS * 1.1, 64, 16, 0, Math.PI * 2, Math.PI / 2 - GLOW_LAT_SPAN, GLOW_LAT_SPAN * 2),
    [],
  );

  const starMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uPixelRatio: { value: 1 } },
        vertexShader: starVertexShader,
        fragmentShader: starFragmentShader,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        transparent: true,
      }),
    [],
  );

  const glowMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uMap: { value: glowTexture }, uStrength: { value: 0.095 } },
        vertexShader: glowVertexShader,
        fragmentShader: glowFragmentShader,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        transparent: true,
      }),
    [glowTexture],
  );

  useEffect(() => {
    starMaterial.uniforms.uPixelRatio.value = pixelRatio;
  }, [pixelRatio, starMaterial]);

  useEffect(() => () => starGeometry.dispose(), [starGeometry]);
  useEffect(
    () => () => {
      glowGeometry.dispose();
      glowTexture.dispose();
      glowMaterial.dispose();
    },
    [glowGeometry, glowTexture, glowMaterial],
  );
  useEffect(
    () => () => {
      starMaterial.dispose();
    },
    [starMaterial],
  );

  // Track the cursor over the whole window (content sits above the canvas,
  // so canvas-local pointer events would miss most of the page).
  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      pointer.current.x = (event.clientX / window.innerWidth) * 2 - 1;
      pointer.current.y = (event.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener('pointermove', onPointerMove);
    return () => window.removeEventListener('pointermove', onPointerMove);
  }, []);

  useFrame((_, delta) => {
    if (paused) {
      return;
    }

    starMaterial.uniforms.uTime.value += delta;

    if (skyRef.current) {
      // Slow sidereal-style drift around a tilted axis.
      skyRef.current.rotateOnAxis(ROTATION_AXIS, delta * 0.006);
    }

    if (groupRef.current) {
      // Ease the whole field toward a slight tilt opposite the cursor
      const targetX = pointer.current.y * 0.03;
      const targetY = pointer.current.x * 0.03;
      const ease = Math.min(delta * 2, 1);
      groupRef.current.rotation.x += (targetX - groupRef.current.rotation.x) * ease;
      groupRef.current.rotation.y += (targetY - groupRef.current.rotation.y) * ease;
    }
  });

  return (
    <group ref={groupRef}>
      <group ref={skyRef}>
        <mesh
          geometry={glowGeometry}
          material={glowMaterial}
          quaternion={GALAXY_QUATERNION}
          frustumCulled={false}
          renderOrder={0}
        />
        <points geometry={starGeometry} material={starMaterial} frustumCulled={false} renderOrder={1} />
      </group>
    </group>
  );
}
