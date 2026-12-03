'use client';

import { Canvas, createPortal, useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';
import { MutableRefObject, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from "three";
import s from "./Background.module.scss";
import { Flight, useFlightControls } from './flight';
import FlightHint from './FlightHint';
import Ship, { MAX_SPEED, Motion } from './Ship';

// A true dark-sky black with only a hint of blue. Keep in sync with the page
// background in globals.scss and themeColor in layout.tsx.
const DARK_SKY_COLOR = '#010206';

function usePrefersReducedMotion() {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    setPrefersReducedMotion(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }, []);

  return prefersReducedMotion;
}

export default function CanvasBackground() {
  const prefersReducedMotion = usePrefersReducedMotion();
  // The fly-the-ship easter egg is all motion, so it sits out reduced motion.
  const { flight, mode } = useFlightControls(!prefersReducedMotion);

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
      <color attach="background" args={[DARK_SKY_COLOR]} />
      <StarField paused={prefersReducedMotion} flight={flight} />
      <EffectComposer>
        <Bloom
          intensity={0.35}
          luminanceThreshold={0.6}
          luminanceSmoothing={0.2}
          mipmapBlur
        />
        <Vignette darkness={0.25} />
      </EffectComposer>
    </Canvas>
    {!prefersReducedMotion && <FlightHint mode={mode} />}
  </div>
}

// ---------------------------------------------------------------------------
// Starfield
//
// Ordinary stars fill a 3D volume around the camera, so they parallax as the
// view drifts and follows the cursor. Each one gets a magnitude drawn
// from a realistic number-count law (many faint stars, few bright ones), a
// colour from a black-body temperature, and a soft PSF-like falloff instead of
// a hard square.
//
// The Milky Way is built from three things that work together:
//  1. A glow texture, baked once on the GPU at load, with mottled star clouds,
//     a bright warm bulge, and sharp, filamentary dark dust lanes (including a
//     "Great Rift" that splits the band near the core).
//  2. Tens of thousands of very faint stars packed into the band. They are
//     what makes it look grainy and resolved rather than like a smear of fog.
//  3. Every star reads the baked texture in its vertex shader, so stars thin
//     out inside the dust lanes and crowd into the bright clouds.
//
// Rendering is two draw calls: one THREE.Points and one textured sky band.
// ---------------------------------------------------------------------------

const SKY_RADIUS = 1000;
// Ordinary stars live in a cube of this size around the camera, at real
// distances, so they parallax against each other and against the far-away
// Milky Way as the view drifts and follows the cursor. The cube wraps, so the
// drift never runs out of stars.
const FIELD_BOX = 900;
// Slow flight through the field, in scene units per second.
const DRIFT = new THREE.Vector3(0.25, 0.08, -1).normalize().multiplyScalar(6);
const ROTATION_AXIS = new THREE.Vector3(1, 1, 1).normalize();
// Piloting: cruise speed with no keys held, full thrust, and how fast the
// ship turns (radians per second).
const CRUISE_SPEED = 40;
const THRUST_SPEED = 150;
const TURN_RATE = 1.1;
const PITCH_RATE = 0.8;
const BASE_FOV = 60;
// The glow texture spans galactic latitude -GLOW_LAT_SPAN..GLOW_LAT_SPAN.
const GLOW_LAT_SPAN = Math.PI / 4;

// Orientation of the galaxy. Local +Y is the galactic pole and local -X points
// at the galactic centre. The band runs diagonally from the lower left of the
// view to the upper right, with the bright core low on the left, away from the
// text column.
const GALAXY_QUATERNION = (() => {
  const pole = new THREE.Vector3(0.6, -1, -0.06).normalize();
  const toCore = new THREE.Vector3(-0.75, -0.45, -1);
  toCore.addScaledVector(pole, -toCore.dot(pole)).normalize();
  const x = toCore.clone().negate();
  const z = new THREE.Vector3().crossVectors(x, pole);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, pole, z));
})();
const GALAXY_INVERSE = GALAXY_QUATERNION.clone().invert();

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

// Galactic longitude/latitude (radians) to a unit vector in the galaxy's local
// frame. Matches THREE.SphereGeometry's parametrisation so stars and the glow
// texture line up.
function galacticToLocal(lon: number, lat: number, out: THREE.Vector3) {
  return out.set(-Math.cos(lon) * Math.cos(lat), Math.sin(lat), Math.sin(lon) * Math.cos(lat));
}

// Where a world-space direction lands on the glow texture.
function glowUv(dir: THREE.Vector3) {
  const local = dir.clone().normalize().applyQuaternion(GALAXY_INVERSE);
  const lat = Math.asin(THREE.MathUtils.clamp(local.y, -1, 1));
  let lon = Math.atan2(local.z, -local.x);
  if (lon < 0) lon += Math.PI * 2;
  return [lon / (Math.PI * 2), lat / (2 * GLOW_LAT_SPAN) + 0.5];
}

// Angular half-thickness of the disk at a longitude: fatter toward the core.
function diskSigma(lon: number) {
  const fromCore = Math.atan2(Math.sin(lon), Math.cos(lon));
  return 0.07 + 0.08 * Math.exp(-(fromCore * fromCore) / (2 * 0.5 * 0.5));
}

function randomBandDirection(rand: () => number, out: THREE.Vector3) {
  // Favour longitudes near the core, where the band is densest.
  let lon = 0;
  for (let tries = 0; tries < 8; tries++) {
    lon = rand() * Math.PI * 2;
    if (rand() < 0.35 + 0.65 * Math.pow(Math.max(Math.cos(lon), 0), 2)) break;
  }
  const lat = gaussian(rand) * diskSigma(lon) * 0.9;
  return galacticToLocal(lon, lat, out).applyQuaternion(GALAXY_QUATERNION);
}

function buildStars(fieldCount: number, bandCount: number) {
  const count = fieldCount + bandCount;
  const rand = mulberry32(1337);
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const brightness = new Float32Array(count);
  const twinkle = new Float32Array(count * 2);
  const uvs = new Float32Array(count * 2);
  const glowWeight = new Float32Array(count);
  const depth = new Float32Array(count);
  const dir = new THREE.Vector3();
  const white = new THREE.Color(1, 1, 1);

  for (let i = 0; i < count; i++) {
    const isBandStar = i >= fieldCount;
    if (isBandStar) {
      // Band stars are a distant backdrop on the sky sphere.
      randomBandDirection(rand, dir);
      positions.set([dir.x * SKY_RADIUS, dir.y * SKY_RADIUS, dir.z * SKY_RADIUS], i * 3);
      uvs.set(glowUv(dir), i * 2);
    } else {
      // Ordinary stars fill a 3D volume; they sit in front of the Milky Way's
      // dust, so they skip the glow lookup (uv outside the texture).
      positions.set(
        [(rand() - 0.5) * FIELD_BOX, (rand() - 0.5) * FIELD_BOX, (rand() - 0.5) * FIELD_BOX],
        i * 3,
      );
      uvs.set([0, -1], i * 2);
      depth[i] = 1;
    }

    let m: number;
    if (isBandStar) {
      // The unresolved-looking background of the band: magnitude 6.5 to 9.
      m = 6.5 + 2.5 * Math.pow(rand(), 0.6);
    } else {
      // N(<m) ∝ 10^(0.5 m): invert the CDF so faint stars dominate.
      const mMin = -1.2;
      const mMax = 7;
      const span = Math.pow(10, 0.5 * mMax) - Math.pow(10, 0.5 * mMin);
      m = 2 * Math.log10(Math.pow(10, 0.5 * mMin) + rand() * span);
    }
    // Linear flux relative to a magnitude-4.5 star, compressed so the range
    // fits on a screen without the brightest stars blowing out.
    const flux = Math.pow(10, -0.4 * (m - 4.5));
    brightness[i] = Math.pow(flux, 0.55);
    // How much the star follows the glow texture: band stars fully (they
    // trace the clouds), ordinary stars only through dust dimming.
    glowWeight[i] = isBandStar ? 1 : 0;

    // Keep colour subtle the way a camera records it: a light blend toward white.
    const tint = blackbody(sampleTemperature(rand)).lerp(white, isBandStar ? 0.4 : 0.2);
    colors.set([tint.r, tint.g, tint.b], i * 3);

    twinkle[i * 2] = rand() * Math.PI * 2;
    twinkle[i * 2 + 1] = 0.6 + rand() * 1.8;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('brightness', new THREE.BufferAttribute(brightness, 1));
  geometry.setAttribute('twinkle', new THREE.BufferAttribute(twinkle, 2));
  geometry.setAttribute('glowUv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('glowWeight', new THREE.BufferAttribute(glowWeight, 1));
  geometry.setAttribute('depth', new THREE.BufferAttribute(depth, 1));
  return geometry;
}

// --- Milky Way glow, baked once into a render target ------------------------

// 3D simplex noise by Ian McEwan / Ashima Arts (MIT), sampled on the unit
// sphere so the texture wraps without a seam.
const simplexNoise = /* glsl */ `
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
  vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

  float snoise(vec3 v) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 i = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);
    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;
    i = mod289(i);
    vec4 p = permute(permute(permute(
      i.z + vec4(0.0, i1.z, i2.z, 1.0))
      + i.y + vec4(0.0, i1.y, i2.y, 1.0))
      + i.x + vec4(0.0, i1.x, i2.x, 1.0));
    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);
    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);
    vec4 s0 = floor(b0) * 2.0 + 1.0;
    vec4 s1 = floor(b1) * 2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);
    vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
    vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }

  // Fractal noise in 0..1.
  float fbm(vec3 p, int octaves) {
    float sum = 0.0, amp = 0.5;
    for (int i = 0; i < 7; i++) {
      if (i >= octaves) break;
      sum += amp * snoise(p);
      p = p * 2.07 + vec3(17.1, 3.7, 9.2);
      amp *= 0.5;
    }
    return 0.5 + 0.5 * sum;
  }

  // Sharp-crested noise, good for filamentary dust.
  float ridged(vec3 p, int octaves) {
    float sum = 0.0, amp = 0.5;
    for (int i = 0; i < 7; i++) {
      if (i >= octaves) break;
      sum += amp * (1.0 - abs(snoise(p)));
      p = p * 2.13 + vec3(5.3, 11.9, 2.1);
      amp *= 0.5;
    }
    return sum;
  }
`;

const bakeVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const bakeFragmentShader = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uLatSpan;
  ${simplexNoise}

  void main() {
    const float PI = 3.14159265;
    float lon = vUv.x * 2.0 * PI;
    float lat = (vUv.y - 0.5) * 2.0 * uLatSpan;
    // Signed longitude from the galactic centre, -PI..PI.
    float fromCore = atan(sin(lon), cos(lon));
    vec3 p = vec3(-cos(lon) * cos(lat), sin(lat), sin(lon) * cos(lat));

    // Domain warp so every structure is irregular instead of noise-shaped.
    vec3 warp = vec3(fbm(p * 2.5, 4), fbm(p * 2.5 + 7.3, 4), fbm(p * 2.5 + 13.1, 4)) - 0.5;
    vec3 q = p + warp * 0.35;

    float coreness = exp(-fromCore * fromCore / (2.0 * 0.5 * 0.5));
    float sigma = 0.07 + 0.08 * coreness;
    float latW = lat + (fbm(q * 3.0, 4) - 0.5) * 0.06;

    // The disk, with the brightness piled up in clumpy star clouds.
    float disk = exp(-latW * latW / (2.0 * sigma * sigma));
    float clouds = fbm(q * 7.0, 6);
    float clumps = pow(clamp(clouds * 1.25 - 0.15, 0.0, 1.0), 2.4);
    float grain = fbm(p * 60.0, 3);
    float light = disk * (0.18 + 1.6 * clumps) * (0.8 + 0.4 * grain);

    // A faint, wide halo of unresolved stars so the band has soft shoulders.
    light += 0.12 * exp(-lat * lat / (2.0 * (sigma * 2.6) * (sigma * 2.6)));

    // The bulge: a bright, warm, slightly flattened glow around the centre.
    float bulge = exp(-(fromCore * fromCore) / (2.0 * 0.22 * 0.22) - (lat * lat) / (2.0 * 0.13 * 0.13));
    light += bulge * (1.1 + 0.6 * clouds);
    light *= 0.45 + 0.75 * coreness;

    // Dust. Filaments everywhere near the plane, plus the Great Rift: a long
    // dark lane that wanders just off the midplane and splits the band on one
    // side of the core.
    float filaments = smoothstep(0.66, 0.88, ridged(q * 5.0, 5));
    float patches = smoothstep(0.5, 0.75, fbm(q * 4.0 + 3.0, 5));
    float nearPlane = exp(-latW * latW / (2.0 * (sigma * 0.75) * (sigma * 0.75)));
    float riftLat = 0.012 + 0.02 * sin(fromCore * 2.3 + 0.7);
    float riftWidth = (0.012 + 0.018 * fbm(q * 6.0, 4)) * (1.0 + 1.5 * coreness);
    float riftSpan = smoothstep(-0.6, -0.1, fromCore) * (1.0 - smoothstep(1.6, 2.4, fromCore));
    float rift = exp(-pow((latW - riftLat) / riftWidth, 2.0)) * riftSpan;
    rift *= 0.55 + 0.6 * fbm(q * 9.0, 4);
    float dust = clamp(nearPlane * max(filaments * 0.85, patches * 0.6) + rift, 0.0, 1.0);
    float transmission = 1.0 - 0.85 * dust;

    // Colour: warm cream toward the bulge, cooler blue-white in the outer
    // star clouds, a hint of reddening at the dust edges, and a few faint
    // pink emission patches.
    vec3 warm = vec3(1.0, 0.82, 0.62);
    vec3 cream = vec3(0.9, 0.91, 0.95);
    vec3 cool = vec3(0.68, 0.78, 1.0);
    vec3 col = mix(cool, cream, smoothstep(0.1, 0.6, clumps + coreness * 0.4));
    col = mix(col, warm, clamp(bulge * 1.2 + coreness * 0.12, 0.0, 1.0));
    col = mix(col, vec3(1.0, 0.72, 0.55), dust * 0.35);
    float hii = smoothstep(0.78, 0.92, fbm(q * 14.0 + 21.0, 4)) * nearPlane;
    col += vec3(0.5, 0.08, 0.18) * hii;

    // Fade out well before the texture's top and bottom edges.
    float edge = 1.0 - smoothstep(0.55, 0.95, abs(lat) / uLatSpan);
    gl_FragColor = vec4(col * light * transmission * edge * 0.8, transmission);
  }
`;

function createGlowBaker(width: number, height: number) {
  const target = new THREE.WebGLRenderTarget(width, height, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
  });
  target.texture.wrapS = THREE.RepeatWrapping;
  const material = new THREE.ShaderMaterial({
    uniforms: { uLatSpan: { value: GLOW_LAT_SPAN } },
    vertexShader: bakeVertexShader,
    fragmentShader: bakeFragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  return {
    texture: target.texture,
    bake(gl: THREE.WebGLRenderer) {
      const previous = gl.getRenderTarget();
      gl.setRenderTarget(target);
      gl.render(scene, camera);
      gl.setRenderTarget(previous);
    },
    dispose() {
      target.dispose();
      material.dispose();
      quad.geometry.dispose();
    },
  };
}

// --- Shaders used every frame ------------------------------------------------

const starVertexShader = /* glsl */ `
  attribute vec3 color;
  attribute float brightness;
  attribute vec2 twinkle;
  attribute vec2 glowUv;
  attribute float glowWeight;
  attribute float depth;
  uniform sampler2D uGlow;
  uniform vec3 uOffset;
  uniform float uBox;
  uniform float uTime;
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vIntensity;
  varying float vSize;

  void main() {
    // Read the Milky Way at this star: dust (alpha) hides stars behind it, and
    // band stars are only visible where the star clouds are bright.
    float inside = step(0.0, glowUv.y) * step(glowUv.y, 1.0);
    vec4 glow = texture2D(uGlow, vec2(glowUv.x, clamp(glowUv.y, 0.0, 1.0)));
    float transmission = mix(1.0, glow.a, inside);
    float cloud = dot(glow.rgb, vec3(0.33)) * inside;
    float cloudBoost = mix(1.0, smoothstep(0.02, 0.5, cloud) * 1.6, glowWeight);
    float b = brightness * mix(0.15, 1.0, transmission) * cloudBoost;

    // 3D field stars: wrap the position into a cube around the origin as the
    // view drifts, fade them in and out at the cube's edge so nothing pops,
    // and let nearer stars read a little brighter.
    vec3 pos = position;
    if (depth > 0.5) {
      pos = mod(position - uOffset + 0.5 * uBox, uBox) - 0.5 * uBox;
      float dist = length(pos);
      float fade = (1.0 - smoothstep(0.36 * uBox, 0.5 * uBox, dist)) * smoothstep(6.0, 30.0, dist);
      b *= fade * clamp(260.0 / dist, 0.6, 2.2);
    }

    // A gentle shimmer, kept small: long-exposure photos show no twinkle,
    // so this only stops the sky from looking frozen.
    float t = uTime * twinkle.y + twinkle.x;
    float flicker = 0.5 * sin(t) + 0.5 * sin(t * 2.37 + 1.3);
    float amount = mix(0.15, 0.03, clamp(b / 3.0, 0.0, 1.0));
    vIntensity = b * (1.0 + amount * flicker);
    vColor = color;

    // Sprite size in CSS px. Most stars only need room for a pinpoint; the
    // brightest few also get room for diffraction spikes.
    float sizePx = 3.0 + 2.0 * sqrt(b) + 16.0 * sqrt(max(b - 2.5, 0.0));
    sizePx = min(sizePx, 48.0);
    vSize = sizePx * uPixelRatio;
    gl_PointSize = vSize;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
    // Skip invisible stars entirely.
    if (b < 0.01) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

const starFragmentShader = /* glsl */ `
  uniform float uPixelRatio;
  varying vec3 vColor;
  varying float vIntensity;
  varying float vSize;

  void main() {
    // Offset from the sprite centre in device pixels.
    vec2 d = (gl_PointCoord - 0.5) * vSize;
    float r = length(d);
    float I = vIntensity;

    // Pinpoint core, like a star in a photo: about one device pixel wide for
    // faint stars, growing into a small saturated disk for bright ones.
    float sigma = max(0.55 * uPixelRatio, 0.6) * (1.0 + 0.45 * sqrt(max(I - 0.6, 0.0)));
    float core = exp(-r * r / (2.0 * sigma * sigma));
    float peak = pow(min(I, 1.0), 1.1);

    // Bright stars burn out to white in the middle, with their colour in the
    // fringe.
    float burn = clamp(I - 0.7, 0.0, 1.0) * exp(-r * r / (2.0 * 0.6 * sigma * 0.6 * sigma));
    vec3 col = mix(vColor, vec3(1.0), burn);
    vec3 rgb = col * core * peak;

    // Only the brightest few get a soft halo and thin four-point diffraction
    // spikes, as from a telescope's secondary-mirror supports.
    float bright = max(I - 2.5, 0.0);
    if (bright > 0.0) {
      float px = uPixelRatio;
      float halo = 0.05 * bright * exp(-r / (2.5 * px));
      float len = (5.0 + 7.0 * sqrt(bright)) * px;
      float width = 0.45 * px;
      float spikes = exp(-abs(d.y) / width) * exp(-abs(d.x) / len)
                   + exp(-abs(d.x) / width) * exp(-abs(d.y) / len);
      rgb += vColor * (halo + 0.25 * min(bright, 2.0) * spikes);
    }

    // Fade to zero before the sprite's square edge.
    rgb *= 1.0 - smoothstep(0.38 * vSize, 0.5 * vSize, r);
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

function StarField({ paused, flight }: { paused: boolean; flight: MutableRefObject<Flight> }) {
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera;
  const scene = useThree((state) => state.scene);
  const motion = useRef<Motion>({ blend: 0, speed: 0, yawRate: 0, pitchRate: 0, thrust: 0 });
  const scratch = useMemo(
    () => ({ forward: new THREE.Vector3(), skyQuat: new THREE.Quaternion(), home: new THREE.Quaternion() }),
    [],
  );
  const skyRef = useRef<THREE.Group>(null);
  const groupRef = useRef<THREE.Group>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const baked = useRef(false);
  const pixelRatio = useThree((state) => state.viewport.dpr);
  const isSmallScreen = useThree((state) => Math.min(state.size.width, state.size.height) < 600);

  // Phones get fewer stars and a smaller glow texture: a smaller view shows
  // less of the sky anyway, and it keeps memory and vertex work light.
  const fieldCount = isSmallScreen ? 7000 : 12000;
  const bandCount = isSmallScreen ? 14000 : 30000;
  const [glowWidth, glowHeight] = isSmallScreen ? [2048, 512] : [4096, 1024];

  const starGeometry = useMemo(() => buildStars(fieldCount, bandCount), [fieldCount, bandCount]);
  const baker = useMemo(() => createGlowBaker(glowWidth, glowHeight), [glowWidth, glowHeight]);
  const glowGeometry = useMemo(
    () => new THREE.SphereGeometry(SKY_RADIUS * 1.1, 96, 24, 0, Math.PI * 2, Math.PI / 2 - GLOW_LAT_SPAN, GLOW_LAT_SPAN * 2),
    [],
  );

  const starMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uPixelRatio: { value: 1 },
          uGlow: { value: null },
          uOffset: { value: new THREE.Vector3() },
          uBox: { value: FIELD_BOX },
        },
        vertexShader: starVertexShader,
        fragmentShader: starFragmentShader,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        // Stars never write depth, but they test it so the ship hides them.
        depthTest: true,
        transparent: true,
      }),
    [],
  );

  const glowMaterial = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uMap: { value: null }, uStrength: { value: 0.11 } },
        vertexShader: glowVertexShader,
        fragmentShader: glowFragmentShader,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        // Stars never write depth, but they test it so the ship hides them.
        depthTest: true,
        transparent: true,
      }),
    [],
  );

  useEffect(() => {
    starMaterial.uniforms.uPixelRatio.value = pixelRatio;
  }, [pixelRatio, starMaterial]);

  useEffect(() => {
    starMaterial.uniforms.uGlow.value = baker.texture;
    glowMaterial.uniforms.uMap.value = baker.texture;
    baked.current = false;
    return () => baker.dispose();
  }, [baker, starMaterial, glowMaterial]);

  useEffect(() => () => starGeometry.dispose(), [starGeometry]);
  useEffect(
    () => () => {
      starMaterial.dispose();
      glowMaterial.dispose();
      glowGeometry.dispose();
    },
    [starMaterial, glowMaterial, glowGeometry],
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

  // The ship is portalled into the camera so it rides along with the view;
  // the camera has to be in the scene graph for that to render.
  useEffect(() => {
    scene.add(camera);
    return () => {
      scene.remove(camera);
    };
  }, [scene, camera]);

  useFrame(({ gl }, delta) => {
    // Bake the Milky Way once, before the first frame that shows it.
    if (!baked.current) {
      baker.bake(gl);
      baked.current = true;
    }

    if (paused) {
      return;
    }

    // Long frames (a background tab) shouldn't fling the ship across the sky.
    delta = Math.min(delta, 0.1);
    starMaterial.uniforms.uTime.value += delta;
    // Fly slowly through the 3D star field.
    starMaterial.uniforms.uOffset.value.addScaledVector(DRIFT, delta);

    // Piloting. Everything eases, so taking off, turning and landing all glide.
    const f = flight.current;
    const m = motion.current;
    m.blend += ((f.active ? 1 : 0) - m.blend) * Math.min(delta * 1.6, 1);
    const turnEase = Math.min(delta * 4, 1);
    m.yawRate += ((f.active ? f.yaw * TURN_RATE : 0) - m.yawRate) * turnEase;
    m.pitchRate += ((f.active ? f.pitch * PITCH_RATE : 0) - m.pitchRate) * turnEase;
    const targetSpeed = !f.active
      ? 0
      : f.thrust > 0
        ? THRUST_SPEED + (f.boost ? MAX_SPEED - THRUST_SPEED : 0)
        : f.thrust < 0
          ? 0
          : CRUISE_SPEED;
    m.speed += (targetSpeed - m.speed) * Math.min(delta * (targetSpeed > m.speed ? 1.2 : 0.8), 1);
    m.thrust += ((f.active ? Math.max(f.thrust, 0.15) * (f.boost ? 1.4 : 1) : 0) - m.thrust) * turnEase;

    if (f.active) {
      camera.rotateY(m.yawRate * delta);
      camera.rotateX(m.pitchRate * delta);
    } else {
      // Back to the composed view once the pilot lets go.
      camera.quaternion.slerp(scratch.home, Math.min(delta * 0.9, 1));
    }
    // A wider lens at speed sells the rush.
    const fov = BASE_FOV + 14 * Math.min(m.speed / MAX_SPEED, 1);
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    if (m.speed > 0.01 && skyRef.current) {
      // The star field lives in the sky group's frame, so move along the
      // camera's heading expressed in that frame.
      skyRef.current.getWorldQuaternion(scratch.skyQuat).invert();
      scratch.forward.set(0, 0, -1).applyQuaternion(camera.quaternion).applyQuaternion(scratch.skyQuat);
      starMaterial.uniforms.uOffset.value.addScaledVector(scratch.forward, m.speed * delta);
    }

    if (skyRef.current) {
      // Slow sidereal-style drift around a tilted axis.
      skyRef.current.rotateOnAxis(ROTATION_AXIS, delta * 0.006);
    }

    if (groupRef.current) {
      // Follow the cursor by shifting the viewpoint, not just tilting it: near
      // stars slide past far ones, which is what makes the field read as 3D.
      // The cursor lets go of the view while you're flying.
      const ease = Math.min(delta * 2, 1);
      const group = groupRef.current;
      const follow = 1 - m.blend;
      const px = pointer.current.x * follow;
      const py = pointer.current.y * follow;
      group.position.x += (-px * 22 - group.position.x) * ease;
      group.position.y += (py * 14 - group.position.y) * ease;
      group.rotation.x += (py * 0.015 - group.rotation.x) * ease;
      group.rotation.y += (px * 0.015 - group.rotation.y) * ease;
    }
  });

  return (
    <>
    {createPortal(<Ship motion={motion} />, camera)}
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
    </>
  );
}
