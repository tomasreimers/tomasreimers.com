'use client';

import { useFrame } from '@react-three/fiber';
import { MutableRefObject, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';

// What the ship needs to know about the flight, written by the starfield
// every frame.
export type Motion = {
  blend: number; //      0 = normal drift, 1 = flying
  speed: number; //      scene units per second
  yawRate: number; //    radians per second, positive = turning left
  pitchRate: number; //  radians per second, positive = nose up
  thrust: number; //     0..1, how hard the engines are burning
};

export const MAX_SPEED = 320;

// A small dart-shaped ship, built from a few primitives. It rides in front of
// and below the camera (it's portalled into the camera), banks into turns,
// and lights its engines with thrust.
export default function Ship({ motion }: { motion: MutableRefObject<Motion> }) {
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const flames = useRef<THREE.Group>(null);

  const parts = useMemo(() => {
    const hull = new THREE.MeshStandardMaterial({
      color: '#c3cbd9',
      metalness: 0.65,
      roughness: 0.35,
      flatShading: true,
    });
    const trim = new THREE.MeshStandardMaterial({
      color: '#5d6676',
      metalness: 0.5,
      roughness: 0.5,
      flatShading: true,
    });
    const glass = new THREE.MeshStandardMaterial({
      color: '#0b1a33',
      emissive: '#2a5aa8',
      emissiveIntensity: 0.6,
      metalness: 0.2,
      roughness: 0.1,
    });
    // Bright enough to trip the bloom pass.
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 2.4, 4), toneMapped: false });
    const flame = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.35, 0.65, 1.8),
      toneMapped: false,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // Fuselage: a long six-sided cone, nose pointing forward (-Z).
    const fuselage = new THREE.ConeGeometry(0.2, 1.7, 6);
    fuselage.rotateX(-Math.PI / 2);
    fuselage.scale(1, 0.6, 1);

    // Swept delta wing, extruded flat.
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, -0.35);
    wingShape.lineTo(1.0, 0.5);
    wingShape.lineTo(0.92, 0.66);
    wingShape.lineTo(0, 0.5);
    wingShape.lineTo(-0.92, 0.66);
    wingShape.lineTo(-1.0, 0.5);
    wingShape.closePath();
    const wings = new THREE.ExtrudeGeometry(wingShape, { depth: 0.04, bevelEnabled: false });
    wings.rotateX(Math.PI / 2);
    wings.translate(0, -0.02, 0.05);

    // Tail fin.
    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0);
    finShape.lineTo(0.42, 0);
    finShape.lineTo(0.5, 0.3);
    finShape.lineTo(0.36, 0.3);
    finShape.closePath();
    const fin = new THREE.ExtrudeGeometry(finShape, { depth: 0.03, bevelEnabled: false });
    fin.rotateY(-Math.PI / 2);
    fin.translate(0.015, 0.04, 0.3);

    const cockpit = new THREE.SphereGeometry(0.11, 12, 8);
    cockpit.scale(1, 0.75, 2.6);

    const nacelle = new THREE.CylinderGeometry(0.075, 0.09, 0.42, 8);
    nacelle.rotateX(Math.PI / 2);

    const nozzle = new THREE.CircleGeometry(0.065, 12);

    // Exhaust plume: a cone pointing backwards, scaled along Z with thrust.
    const plume = new THREE.ConeGeometry(0.06, 1, 10, 1, true);
    plume.rotateX(Math.PI / 2);
    plume.translate(0, 0, 0.5);

    return { hull, trim, glass, glow, flame, fuselage, wings, fin, cockpit, nacelle, nozzle, plume };
  }, []);

  useEffect(
    () => () => {
      Object.values(parts).forEach((p) => p.dispose());
    },
    [parts],
  );

  useFrame(({ clock }, delta) => {
    const m = motion.current;
    if (!root.current || !body.current || !flames.current) return;

    root.current.visible = m.blend > 0.005;
    if (!root.current.visible) return;

    // Slide up from below the screen as the flight starts, and back down when
    // it ends.
    const e = m.blend * m.blend * (3 - 2 * m.blend);
    const t = clock.elapsedTime;
    root.current.position.set(
      -m.yawRate * 0.5,
      -1.55 - (1 - e) * 3 + Math.sin(t * 1.3) * 0.03 + m.pitchRate * 0.25,
      -6.5 + (m.speed / MAX_SPEED) * 0.6,
    );

    // Bank into turns, nose into climbs, and a slow idle bob.
    const ease = Math.min(delta * 6, 1);
    const b = body.current.rotation;
    b.z += (m.yawRate * 0.45 + Math.sin(t * 0.9) * 0.02 - b.z) * ease;
    b.x += (m.pitchRate * 0.35 + 0.08 - b.x) * ease;
    b.y += (m.yawRate * 0.12 - b.y) * ease;

    const flicker = 0.85 + 0.15 * Math.sin(t * 40) * Math.sin(t * 23);
    const length = (0.12 + 0.6 * m.thrust) * flicker * e;
    flames.current.children.forEach((plume) => plume.scale.set(1, 1, Math.max(length, 0.001)));
  });

  const { hull, trim, glass, glow, flame, fuselage, wings, fin, cockpit, nacelle, nozzle, plume } = parts;

  return (
    <group ref={root} visible={false}>
      <directionalLight position={[-2, 3, 2]} intensity={2.2} color="#dfe8ff" />
      <directionalLight position={[3, -1, -2]} intensity={0.8} color="#ffcf9a" />
      <ambientLight intensity={0.35} color="#8aa0d0" />
      <group ref={body} scale={0.8}>
        <mesh geometry={fuselage} material={hull} />
        <mesh geometry={wings} material={trim} />
        <mesh geometry={fin} material={trim} />
        <mesh geometry={cockpit} material={glass} position={[0, 0.07, -0.15]} />
        {[-0.24, 0.24].map((x) => (
          <group key={x} position={[x, -0.02, 0.5]}>
            <mesh geometry={nacelle} material={hull} />
            <mesh geometry={nozzle} material={glow} position={[0, 0, 0.215]} />
          </group>
        ))}
        <group ref={flames}>
          {[-0.24, 0.24].map((x) => (
            <mesh key={x} geometry={plume} material={flame} position={[x, -0.02, 0.72]} />
          ))}
        </group>
      </group>
    </group>
  );
}
