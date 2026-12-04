import { Html } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';

import { FLOW_STEPS } from './FlowStrip';

/**
 * Steady 3D "Show → Say → … → Track" journey for a light background.
 * Labels and icons never move (no bobbing, no camera wobble), so text stays crisp; only the
 * data pulses travel along the path and the active node's halo breathes gently.
 */
function Node({ pos, step, active, done, compact }: { pos: THREE.Vector3; step: (typeof FLOW_STEPS)[number]; active: boolean; done: boolean; compact: boolean }) {
  const halo = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (halo.current && active) {
      const s = 1 + (Math.sin(clock.getElapsedTime() * 2.2) + 1) * 0.12;
      halo.current.scale.setScalar(s);
      (halo.current.material as THREE.MeshBasicMaterial).opacity = 0.32 - (s - 1) * 0.8;
    }
  });
  const on = done || active;
  const color = new THREE.Color(on ? step.color : '#CBD5E1');
  const Icon = step.Icon;
  return (
    <group position={pos}>
      <mesh>
        <sphereGeometry args={[0.3, 40, 40]} />
        <meshStandardMaterial color={color} roughness={0.35} metalness={0.15} emissive={color} emissiveIntensity={active ? 0.35 : 0.08} />
      </mesh>
      {active && (
        <mesh ref={halo}>
          <sphereGeometry args={[0.42, 32, 32]} />
          <meshBasicMaterial color={color} transparent opacity={0.25} depthWrite={false} />
        </mesh>
      )}
      <Html center position={[0, 0, 0.31]} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
        <Icon style={{ width: 16, height: 16, color: on ? '#fff' : '#64748B', display: 'block' }} strokeWidth={2.4} />
      </Html>
      <Html center position={[0, -0.72, 0]} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
        <div style={{ textAlign: 'center', whiteSpace: 'nowrap', fontFamily: 'Inter, sans-serif' }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: on ? '#0F172A' : '#94A3B8' }}>{step.label}</div>
          {!compact && <div style={{ fontSize: 10, color: active ? step.color : '#64748B', fontWeight: active ? 600 : 400 }}>{step.sub}</div>}
        </div>
      </Html>
    </group>
  );
}

function Pulses({ curve, count = 12 }: { curve: THREE.CatmullRomCurve3; count?: number }) {
  const refs = useRef<Array<THREE.Mesh | null>>([]);
  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    refs.current.forEach((m, i) => {
      if (!m) return;
      m.position.copy(curve.getPointAt((t * 0.06 + i / count) % 1));
    });
  });
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <mesh key={i} ref={(el) => (refs.current[i] = el)}>
          <sphereGeometry args={[0.045, 12, 12]} />
          <meshBasicMaterial color={i % 3 === 0 ? '#F97360' : i % 2 ? '#0D9488' : '#4F46E5'} />
        </mesh>
      ))}
    </>
  );
}

/** Fits the whole path into the canvas whatever its width, so nodes and labels never crowd. */
function FitCamera() {
  const { camera, size } = useThree();
  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    const half = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const aspect = size.width / Math.max(1, size.height);
    cam.position.z = Math.max(6.4 / (half * aspect), 1.9 / half);
    cam.updateProjectionMatrix();
  }, [camera, size.width, size.height]);
  return null;
}

function Scene({ active }: { active: number }) {
  const { size } = useThree();
  const compact = size.width / FLOW_STEPS.length < 96;
  const points = useMemo(() => FLOW_STEPS.map((_, i) => {
    const u = i / (FLOW_STEPS.length - 1);
    return new THREE.Vector3((u - 0.5) * 10.6, Math.sin(u * Math.PI * 2) * 0.35 + 0.15, Math.sin(u * Math.PI) * 0.6 - 0.3);
  }), []);
  const curve = useMemo(() => new THREE.CatmullRomCurve3(points), [points]);
  const tube = useMemo(() => new THREE.TubeGeometry(curve, 160, 0.03, 10, false), [curve]);
  return (
    <group rotation={[0.12, 0, 0]}>
      <mesh geometry={tube}>
        <meshStandardMaterial color="#99F6E4" roughness={0.6} />
      </mesh>
      <Pulses curve={curve} />
      {FLOW_STEPS.map((s, i) => <Node key={s.key} pos={points[i]} step={s} active={i === active} done={i < active} compact={compact} />)}
    </group>
  );
}

export default function Flow3D({ active = 2, height = 260 }: { active?: number; height?: number }) {
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return (
    <div style={{ height }} className="w-full" aria-label="FixNexus repair journey: show, say, understand, ground, decide, book, track">
      <Canvas camera={{ position: [0, 0.6, 7.4], fov: 46 }} dpr={[1, 2]} frameloop={reduce ? 'demand' : 'always'} gl={{ antialias: true, alpha: true }}>
        <ambientLight intensity={1.1} />
        <directionalLight position={[3, 5, 6]} intensity={1.6} />
        <FitCamera />
        <Scene active={active} />
      </Canvas>
    </div>
  );
}
