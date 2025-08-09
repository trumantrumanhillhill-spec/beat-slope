import React, { useEffect, useMemo, useRef, useState, Suspense } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import * as Tone from "tone";

/**
 * Beat Slope — music‑synced endless runner.
 * Controls: A/D or ⬅️/➡️ to change lanes, Space to hop.
 * Click "Start" to unlock audio.
 */

// ---------- Game constants ----------
const LANES = [-2.5, 0, 2.5];
const PLAYER_RADIUS = 0.5;
const OBSTACLE_SIZE = { x: 1.8, y: 1.2, z: 1.2 };
const START_SPEED = 18; // world units per second
const MAX_SPEED = 38;
const ACCEL = 0.02; // per second
const JUMP_VEL = 6.5;
const GRAVITY = -18; // units/s^2

// ---------- Utils (pure) ----------
function checkCollision(playerX, playerY, playerZ, obstacle) {
  const sameLane = Math.abs(obstacle.x - playerX) < OBSTACLE_SIZE.x / 2 + PLAYER_RADIUS * 0.6;
  const closeZ = Math.abs(obstacle.z - playerZ) < OBSTACLE_SIZE.z / 2 + 0.4;
  const closeY = Math.abs(obstacle.y - playerY) < OBSTACLE_SIZE.y / 2 + PLAYER_RADIUS * 0.9;
  return sameLane && closeZ && closeY;
}

// ---------- Tone.js music setup ----------
function useBeatEngine({ bpm, running, volume }) {
  const [beatCount, setBeatCount] = useState(0);
  const synthRef = useRef(null);
  const kickRef = useRef(null);
  const hatRef = useRef(null);

  useEffect(() => {
    const kick = new Tone.MembraneSynth({ pitchDecay: 0.02, octaves: 6, envelope: { sustain: 0.01, release: 0.2 } }).toDestination();
    const hat = new Tone.MetalSynth({ envelope: { attack: 0.001, decay: 0.08, release: 0.01 }, harmonicity: 5.1, resonance: 8000, modulationIndex: 32 }).toDestination();
    const lead = new Tone.Synth({ oscillator: { type: "square" }, envelope: { attack: 0.005, decay: 0.15, sustain: 0.1, release: 0.2 } }).toDestination();
    kick.volume.value = volume;
    hat.volume.value = volume - 6;
    lead.volume.value = volume - 4;
    synthRef.current = lead;
    kickRef.current = kick;
    hatRef.current = hat;
    return () => { kick.dispose(); hat.dispose(); lead.dispose(); };
  }, [volume]);

  useEffect(() => { Tone.Transport.bpm.value = bpm; }, [bpm]);

  useEffect(() => {
    const id = Tone.Transport.scheduleRepeat((time) => {
      const step = (Tone.Transport.ticks / Tone.Transport.PPQ) % 4; // quarter notes 0..3
      if (step === 0 || step === 2) kickRef.current?.triggerAttackRelease("C1", "8n", time);
      if (step === 1 || step === 3) hatRef.current?.triggerAttackRelease("32n", time);
      const notes = ["C4", "D#4", "G4", "A#4"];
      synthRef.current?.triggerAttackRelease(notes[(beatCount + 1) % notes.length], "16n", time);
      setBeatCount((c) => c + 1);
    }, "4n");
    if (running && Tone.Transport.state !== "started") Tone.Transport.start();
    if (!running && Tone.Transport.state === "started") Tone.Transport.pause();
    return () => Tone.Transport.clear(id);
  }, [running, beatCount]);

  return beatCount;
}

// ---------- Input (outside Canvas is fine) ----------
function useControls() {
  const [laneIdx, setLaneIdx] = useState(1);
  const [wantLeft, setWantLeft] = useState(false);
  const [wantRight, setWantRight] = useState(false);
  const [wantJump, setWantJump] = useState(false);

  useEffect(() => {
    const onDown = (e) => {
      if (e.code === "ArrowLeft" || e.code === "KeyA") setWantLeft(true);
      if (e.code === "ArrowRight" || e.code === "KeyD") setWantRight(true);
      if (e.code === "Space") setWantJump(true);
    };
    const onUp = (e) => {
      if (e.code === "ArrowLeft" || e.code === "KeyA") setWantLeft(false);
      if (e.code === "ArrowRight" || e.code === "KeyD") setWantRight(false);
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => { window.removeEventListener("keydown", onDown); window.removeEventListener("keyup", onUp); };
  }, []);

  useEffect(() => {
    if (wantLeft) setLaneIdx((i) => Math.max(0, i - 1));
    if (wantRight) setLaneIdx((i) => Math.min(LANES.length - 1, i + 1));
  }, [wantLeft, wantRight]);

  return { laneIdx, wantJump: [wantJump, setWantJump] };
}

function useScore() {
  const [score, setScore] = useState(0);
  const [high, setHigh] = useState(0);
  useEffect(() => { setHigh(Number(localStorage.getItem("beatSlopeHigh") || 0)); }, []);
  const add = (pts) => setScore((s) => s + pts);
  const reset = () => setScore(0);
  useEffect(() => {
    setHigh((h) => {
      if (score > h) { localStorage.setItem("beatSlopeHigh", String(score)); return score; }
      return h;
    });
  }, [score]);
  return { score, high, add, reset };
}

// ---------- 3D Components (Canvas children only) ----------
function Floor() {
  const tex = useMemo(() => {
    const repeat = 200;
    const canvas = document.createElement("canvas");
    canvas.width = 64; canvas.height = 64;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#0a0a12"; ctx.fillRect(0, 0, 64, 64);
    ctx.strokeStyle = "#1e1b4b"; ctx.lineWidth = 2;
    for (let i = 0; i < 8; i++) { ctx.beginPath(); ctx.moveTo(0, i * 8); ctx.lineTo(64, i * 8); ctx.stroke(); }
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(1, repeat);
    texture.anisotropy = 8;
    return texture;
  }, []);
  return (
    <mesh position={[0, -0.6, 30]} rotation={[-Math.PI / 2.5, 0, 0]}>
      <planeGeometry args={[10, 200]} />
      <meshStandardMaterial map={tex} color="#111119" />
    </mesh>
  );
}

function Player({ laneIdx, jumping, setJumping, onYChange }) {
  const ref = useRef();
  const vel = useRef({ y: 0 });
  const yRef = useRef(PLAYER_RADIUS);

  useFrame((_, delta) => {
    if (jumping) { vel.current.y = JUMP_VEL; setJumping(false); }
    vel.current.y += GRAVITY * delta;
    let ny = yRef.current + vel.current.y * delta;
    if (ny <= PLAYER_RADIUS) { ny = PLAYER_RADIUS; vel.current.y = 0; }
    yRef.current = ny;
    onYChange?.(ny);
    const targetX = LANES[laneIdx];
    if (ref.current) {
      ref.current.position.x = THREE.MathUtils.lerp(ref.current.position.x, targetX, 12 * delta);
      ref.current.position.y = ny;
      ref.current.position.z = 6;
    }
  });

  return (
    <mesh ref={ref}>
      <sphereGeometry args={[PLAYER_RADIUS, 16, 16]} />
      <meshStandardMaterial color="#8b5cf6" metalness={0.2} roughness={0.4} />
    </mesh>
  );
}

function Obstacle({ o }) {
  const ref = useRef();
  useFrame(() => {
    if (ref.current) {
      ref.current.position.set(o.x, o.y, o.z);
      ref.current.rotation.y += 0.01;
    }
  });
  return (
    <mesh ref={ref}>
      <boxGeometry args={[OBSTACLE_SIZE.x, OBSTACLE_SIZE.y, OBSTACLE_SIZE.z]} />
      <meshStandardMaterial color="#22d3ee" emissive="#0ea5e9" emissiveIntensity={0.2} />
    </mesh>
  );
}

function CameraRig() {
  const { camera } = useThree();
  useFrame((_, delta) => {
    camera.position.lerp(new THREE.Vector3(0, 4.5, 0), 4 * delta);
    camera.lookAt(0, 1.2, 8);
  });
  return null;
}

function ObstaclesManager({ autoSpawn, beatCount, speed, running, laneIdx, getPlayerY, onPassed, onCollision }) {
  const [obstacles, setObstacles] = useState([]);
  const playerZ = 6;

  // Clean up far-behind obstacles
  useEffect(() => {
    const t = setInterval(() => setObstacles((obs) => obs.filter((o) => o.z > -30)), 1000);
    return () => clearInterval(t);
  }, []);

  // Spawn on beat
  useEffect(() => {
    if (!autoSpawn || !running) return;
    const lane = LANES[Math.floor(Math.random() * LANES.length)];
    const jitter = (Math.random() - 0.5) * 1.4;
    setObstacles((obs) => [...obs, { id: Math.random().toString(36).slice(2), x: lane, y: OBSTACLE_SIZE.y / 2, z: 80 + jitter, hit: false }]);
  }, [beatCount, autoSpawn, running]);

  // Move obstacles & handle pass/collision
  useFrame((_, delta) => {
    if (!running) return;
    setObstacles((obs) => {
      let changed = false;
      const updated = obs.map((o) => {
        const nz = o.z - speed * delta;
        const playerY = getPlayerY?.() ?? PLAYER_RADIUS;
        if (!o.hit && nz < playerZ - 0.7) {
          changed = true;
          return { ...o, z: nz, hit: true };
        }
        if (!o.hit && checkCollision(LANES[laneIdx], playerY, playerZ, { ...o, z: nz })) {
          onCollision?.();
        }
        return { ...o, z: nz };
      });
      if (changed) onPassed?.(10);
      return updated;
    });
  });

  return <>{obstacles.map((o) => <Obstacle key={o.id} o={o} />)}</>;
}

// ---------- Root game ----------
function Game3D({ laneIdx, jumping, setJumping, speed, autoSpawn, beatCount, running, onPassed, onCollision }) {
  const playerYRef = useRef(PLAYER_RADIUS);
  const getPlayerY = () => playerYRef.current;

  return (
    <Canvas shadows camera={{ position: [0, 6, -6], fov: 60 }} style={{ background: "#020617", width: "100%", height: "100%" }}>
      <ambientLight intensity={0.6} />
      <directionalLight castShadow position={[2, 6, -4]} intensity={1.1} />
      <Suspense fallback={<Html><div style={{ color: "white" }}>Loading…</div></Html>}>
        <Floor />
        <Player laneIdx={laneIdx} jumping={jumping} setJumping={setJumping} onYChange={(y) => (playerYRef.current = y)} />
        <ObstaclesManager
          autoSpawn={autoSpawn}
          beatCount={beatCount}
          speed={speed}
          running={running}
          laneIdx={laneIdx}
          getPlayerY={getPlayerY}
          onPassed={onPassed}
          onCollision={onCollision}
        />
        <CameraRig />
      </Suspense>
    </Canvas>
  );
}

export default function App() {
  const [started, setStarted] = useState(false);
  const [running, setRunning] = useState(false);
  const [bpm, setBpm] = useState(120);
  const [volume, setVolume] = useState(-10);
  const [autoSpawn, setAutoSpawn] = useState(true);
  const [speed, setSpeed] = useState(START_SPEED);
  const { laneIdx, wantJump } = useControls();
  const [jumping, setJumping] = wantJump;
  const beatCount = useBeatEngine({ bpm, running, volume });
  const { score, high, add, reset } = useScore();
  const [dead, setDead] = useState(false);

  // Difficulty ramp
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setSpeed((s) => Math.min(MAX_SPEED, s + ACCEL)), 1000);
    return () => clearInterval(id);
  }, [running]);

  const handleStart = async () => {
    await Tone.start();
    setStarted(true);
    setDead(false);
    reset();
    setSpeed(START_SPEED);
    setRunning(true);
    Tone.Transport.start();
  };

  const handlePause = () => setRunning((r) => !r);

  const handleCollision = () => {
    setDead(true);
    setRunning(false);
  };

  return (
    <div className="w-full h-screen bg-slate-950 text-slate-100 flex flex-col">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="text-xl font-semibold">Beat Slope</div>
          <div className="text-xs opacity-70">A/D to move • Space to hop</div>
        </div>
        <div className="flex items-center gap-4 text-sm">
          <div>Score: <span className="font-semibold">{score}</span></div>
          <div>High: <span className="font-semibold">{high}</span></div>
          <button onClick={handlePause} disabled={!started} className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40">{running ? "Pause" : "Resume"}</button>
          <button onClick={handleStart} className="px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500">{started ? "Restart" : "Start"}</button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 px-4 py-3 text-sm">
        <label className="flex items-center gap-2">BPM
          <input type="range" min={80} max={180} value={bpm} onChange={(e) => setBpm(Number(e.target.value))} className="w-full" />
          <span className="w-10 text-right">{bpm}</span>
        </label>
        <label className="flex items-center gap-2">Speed
          <input type="range" min={12} max={40} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="w-full" />
          <span className="w-10 text-right">{speed.toFixed(0)}</span>
        </label>
        <label className="flex items-center gap-2">Volume
          <input type="range" min={-24} max={-2} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="w-full" />
          <span className="w-10 text-right">{volume}</span>
        </label>
        <label className="flex items-center gap-2">Auto Obstacles
          <input type="checkbox" checked={autoSpawn} onChange={(e) => setAutoSpawn(e.target.checked)} />
        </label>
      </div>

      <div className="flex-1 min-h-[60vh]">
        <Game3D
          laneIdx={laneIdx}
          jumping={jumping}
          setJumping={setJumping}
          speed={speed}
          autoSpawn={autoSpawn}
          beatCount={beatCount}
          running={running}
          onPassed={add}
          onCollision={handleCollision}
        />
      </div>

      {!started && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="pointer-events-auto bg-slate-900/80 border border-slate-700 p-6 rounded-2xl text-center max-w-sm">
            <div className="text-2xl font-bold mb-2">Click Start</div>
            <div className="opacity-80 mb-4">We need a user gesture to enable audio. Then the beat and obstacles will sync to the tempo.</div>
            <button onClick={handleStart} className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500">Start</button>
          </div>
        </div>
      )}

      {dead && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="pointer-events-auto bg-red-900/70 border border-red-700 p-6 rounded-2xl text-center max-w-sm">
            <div className="text-2xl font-bold mb-2">Game Over</div>
            <div className="opacity-90 mb-4">You hit a block. Restart and try a faster tempo!</div>
            <button onClick={handleStart} className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20">Restart</button>
          </div>
        </div>
      )}

      <div className="px-4 py-2 text-xs opacity-60 border-t border-slate-800">Pro tip: obstacle spawns are on the quarter‑note. Crank BPM or pause Auto Obstacles to freestyle.</div>
    </div>
  );
}
