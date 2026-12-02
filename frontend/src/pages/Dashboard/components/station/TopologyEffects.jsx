import { useMemo, useRef, useEffect } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";

const seededRandom = (seed) => {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
};

/**
 * Wind-driven 3D blowing snow / blizzard particle system.
 */
export function SnowParticles({ windSpeed = 20, windDirectionDeg = 0, snowIntensity = 0.25 }) {
    const pointsRef = useRef();
    const count = 2400;
    const volume = 110;
    const height = 38;

    const { geometry, speeds, circleTexture } = useMemo(() => {
        const geo = new THREE.BufferGeometry();
        const positions = new Float32Array(count * 3);
        const spd = new Float32Array(count);
        for (let i = 0; i < count; i++) {
            positions[i * 3] = (seededRandom(i * 4 + 1) - 0.5) * volume;
            positions[i * 3 + 1] = seededRandom(i * 4 + 2) * height - 2;
            positions[i * 3 + 2] = (seededRandom(i * 4 + 3) - 0.5) * volume;
            spd[i] = 0.7 + seededRandom(i * 4 + 4) * 0.6;
        }
        geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));

        // Procedural soft circular snowflake texture (avoids square GL_POINTS)
        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext("2d");
        const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
        grad.addColorStop(0, "rgba(255, 255, 255, 1)");
        grad.addColorStop(0.55, "rgba(241, 245, 249, 0.85)");
        grad.addColorStop(1, "rgba(241, 245, 249, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 64, 64);
        const tex = new THREE.CanvasTexture(canvas);

        return { geometry: geo, speeds: spd, circleTexture: tex };
    }, []);

    useEffect(() => () => {
        geometry.dispose();
        circleTexture.dispose();
    }, [geometry, circleTexture]);

    useFrame((state, delta) => {
        if (!pointsRef.current) return;
        const dt = Math.min(delta, 0.05);
        const posAttr = pointsRef.current.geometry.attributes.position;
        const arr = posAttr.array;

        const rad = ((Number(windDirectionDeg) || 0) * Math.PI) / 180;
        // Convert km/h to scene units/sec
        const windVel = Math.max(0.5, (Number(windSpeed) || 0) * 0.35);
        const vx = Math.sin(rad) * windVel;
        const vz = Math.cos(rad) * windVel;
        const fallSpeed = 1.5 + snowIntensity * 4.5;
        const t = state.clock.elapsedTime;
        const halfVol = volume / 2;

        // Active particle fraction based on snowIntensity & wind
        const activeRatio = Math.min(1, Math.max(0.08, snowIntensity * 0.85 + Math.min(windSpeed / 120, 0.45)));
        const activeCount = Math.floor(count * activeRatio);

        for (let i = 0; i < count; i++) {
            const idx = i * 3;
            if (i >= activeCount) {
                arr[idx + 1] = -999;
                continue;
            }
            if (arr[idx + 1] < -50) {
                arr[idx] = (Math.random() - 0.5) * volume;
                arr[idx + 1] = Math.random() * height;
                arr[idx + 2] = (Math.random() - 0.5) * volume;
            }
            const s = speeds[i];
            const swirl = Math.sin(t * 2.2 + i * 0.37) * (0.4 + windVel * 0.04);
            arr[idx] += (vx * s + swirl) * dt;
            arr[idx + 1] -= fallSpeed * s * dt;
            arr[idx + 2] += (vz * s + Math.cos(t * 1.9 + i * 0.53) * 0.4) * dt;

            if (arr[idx] > halfVol) arr[idx] -= volume;
            if (arr[idx] < -halfVol) arr[idx] += volume;
            if (arr[idx + 2] > halfVol) arr[idx + 2] -= volume;
            if (arr[idx + 2] < -halfVol) arr[idx + 2] += volume;
            if (arr[idx + 1] < -2) arr[idx + 1] = height - 2;
        }
        posAttr.needsUpdate = true;
    });

    const opacity = Math.min(0.92, 0.2 + snowIntensity * 0.65 + Math.min(windSpeed / 180, 0.25));
    const size = 0.22 + snowIntensity * 0.25;

    return (
        <points ref={pointsRef} geometry={geometry} frustumCulled={false}>
            <pointsMaterial
                color="#f1f5f9"
                map={circleTexture}
                size={size}
                transparent
                opacity={opacity}
                alphaTest={0.02}
                depthWrite={false}
                sizeAttenuation
            />
        </points>
    );
}

/**
 * Procedural Aurora Australis shader ribbon for Polar Night mode.
 */
export function AuroraAustralis({ sunElevation = 1 }) {
    const matRef = useRef();
    const visibility = Math.max(0, Math.min(1, (0.35 - sunElevation) / 0.35));

    const shaderArgs = useMemo(
        () => ({
            uniforms: {
                uTime: { value: 0 },
                uOpacity: { value: 0 },
            },
            vertexShader: `
                varying vec2 vUv;
                uniform float uTime;
                void main() {
                    vUv = uv;
                    vec3 pos = position;
                    pos.y += sin(pos.x * 0.08 + uTime * 0.5) * 3.5;
                    pos.z += cos(pos.x * 0.06 + uTime * 0.4) * 4.0;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
                }
            `,
            fragmentShader: `
                varying vec2 vUv;
                uniform float uTime;
                uniform float uOpacity;
                void main() {
                    float wave = sin(vUv.x * 14.0 + uTime * 0.7) * 0.5 + 0.5;
                    float wave2 = sin(vUv.x * 23.0 - uTime * 0.5) * 0.5 + 0.5;
                    float verticalFade = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.4, 1.0, vUv.y));
                    float edgeFade = smoothstep(0.0, 0.15, vUv.x) * smoothstep(1.0, 0.85, vUv.x);
                    vec3 green = vec3(0.12, 0.95, 0.58);
                    vec3 violet = vec3(0.45, 0.25, 0.95);
                    vec3 col = mix(green, violet, smoothstep(0.35, 0.95, vUv.y) * 0.7 + wave2 * 0.25);
                    float alpha = verticalFade * edgeFade * (0.45 + 0.55 * wave) * uOpacity;
                    gl_FragColor = vec4(col, alpha);
                }
            `,
            transparent: true,
            side: THREE.DoubleSide,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
        }),
        []
    );

    useFrame((state) => {
        if (matRef.current) {
            matRef.current.uniforms.uTime.value = state.clock.elapsedTime;
            matRef.current.uniforms.uOpacity.value = visibility * 0.72;
        }
    });

    if (visibility <= 0.01) return null;

    return (
        <mesh position={[0, 42, -55]} rotation={[0.25, 0.15, 0]}>
            <planeGeometry args={[150, 26, 64, 16]} />
            <shaderMaterial ref={matRef} args={[shaderArgs]} />
        </mesh>
    );
}

/**
 * Animated Water & Sea-Ice / Lake Ice surface shader.
 * Responds to windSpeed (ripple speed & choppiness) and thawFactor (0 = frozen ice, 1 = open meltwater).
 */
export function WaterIceSurface({
    position = [0, 0, 0],
    args = [20, 20, 48, 48],
    isCircle = false,
    windSpeed = 20,
    thawFactor = 0.2,
    sunElevation = 0.8,
}) {
    const matRef = useRef();

    const shaderArgs = useMemo(
        () => ({
            uniforms: {
                uTime: { value: 0 },
                uWind: { value: 0.2 },
                uThaw: { value: 0.2 },
                uSun: { value: 0.8 },
            },
            vertexShader: `
                varying vec2 vUv;
                varying float vWave;
                uniform float uTime;
                uniform float uWind;
                uniform float uThaw;
                void main() {
                    vUv = uv;
                    vec3 pos = position;
                    float amp = mix(0.015, 0.18, uThaw) * (0.25 + uWind * 1.4);
                    float freq = 1.6 + uWind * 1.5;
                    float w1 = sin(pos.x * freq + uTime * (1.5 + uWind * 4.0));
                    float w2 = cos(pos.y * freq * 1.3 + uTime * (1.2 + uWind * 3.2));
                    float wave = (w1 + w2) * 0.5 * amp;
                    pos.z += wave;
                    vWave = wave;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
                }
            `,
            fragmentShader: `
                varying vec2 vUv;
                varying float vWave;
                uniform float uTime;
                uniform float uWind;
                uniform float uThaw;
                uniform float uSun;
                void main() {
                    vec3 iceCol = vec3(0.68, 0.86, 0.96);
                    vec3 deepWater = vec3(0.03, 0.16, 0.30);
                    vec3 shallowWater = vec3(0.07, 0.36, 0.52);
                    float shimmer = sin(vUv.x * 40.0 + uTime * (1.0 + uWind * 3.0)) * cos(vUv.y * 40.0 - uTime * 1.4);
                    vec3 waterCol = mix(deepWater, shallowWater, clamp(vWave * 4.0 + 0.5 + shimmer * 0.12, 0.0, 1.0));
                    vec3 col = mix(iceCol, waterCol, uThaw);
                    float foam = smoothstep(0.06, 0.16, abs(vWave) * (0.5 + uWind)) * uThaw;
                    col = mix(col, vec3(0.88, 0.95, 1.0), foam * 0.55);
                    float lightScale = mix(0.28, 1.0, clamp(uSun, 0.0, 1.0));
                    gl_FragColor = vec4(col * lightScale, mix(0.95, 0.86, uThaw));
                }
            `,
            transparent: true,
        }),
        []
    );

    useFrame((state) => {
        if (matRef.current) {
            matRef.current.uniforms.uTime.value = state.clock.elapsedTime;
            matRef.current.uniforms.uWind.value = Math.min(1.5, (Number(windSpeed) || 0) / 80);
            matRef.current.uniforms.uThaw.value = thawFactor;
            matRef.current.uniforms.uSun.value = sunElevation;
        }
    });

    return (
        <mesh position={position} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            {isCircle ? <circleGeometry args={args} /> : <planeGeometry args={args} />}
            <shaderMaterial ref={matRef} args={[shaderArgs]} />
        </mesh>
    );
}

/**
 * Meteorological & Comms Tower with spinning anemometer, wind vane, swaying flag, and night beacon.
 */
export function MetTower({ position = [0, 0, 0], windSpeed = 20, windDirectionDeg = 0, sunElevation = 0.8 }) {
    const anemometerRef = useRef();
    const flagRef = useRef();
    const beaconRef = useRef();
    const windRad = ((Number(windDirectionDeg) || 0) * Math.PI) / 180;
    const isNight = sunElevation < 0.35;

    useFrame((state, delta) => {
        const dt = Math.min(delta, 0.05);
        const speedNorm = Math.max(0.2, (Number(windSpeed) || 0) / 15);
        if (anemometerRef.current) {
            anemometerRef.current.rotation.y += dt * speedNorm * 6.0;
        }
        if (flagRef.current) {
            const t = state.clock.elapsedTime;
            const flutter = Math.sin(t * (3 + speedNorm * 4)) * (0.08 + Math.min(0.35, speedNorm * 0.08));
            const lean = Math.min(0.6, speedNorm * 0.1);
            flagRef.current.rotation.z = flutter;
            flagRef.current.rotation.x = -lean * 0.3;
        }
        if (beaconRef.current) {
            const blink = Math.sin(state.clock.elapsedTime * 3.5) > 0.2 ? 2.5 : 0.2;
            beaconRef.current.emissiveIntensity = isNight ? blink : 0.2;
        }
    });

    return (
        <group position={position}>
            {/* Concrete foundation */}
            <mesh position={[0, 0.2, 0]} castShadow receiveShadow>
                <boxGeometry args={[1.1, 0.4, 1.1]} />
                <meshStandardMaterial color="#475569" roughness={0.9} />
            </mesh>
            {/* Lattice mast */}
            <mesh position={[0, 2.7, 0]} castShadow>
                <cylinderGeometry args={[0.08, 0.18, 5.0, 6]} />
                <meshStandardMaterial color="#cbd5e1" metalness={0.7} roughness={0.35} />
            </mesh>
            {/* Crossbar */}
            <mesh position={[0, 4.4, 0]} rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.03, 0.03, 1.4, 6]} />
                <meshStandardMaterial color="#94a3b8" metalness={0.7} />
            </mesh>
            {/* Spinning 3-cup Anemometer */}
            <group ref={anemometerRef} position={[0.65, 4.55, 0]}>
                {[0, (2 * Math.PI) / 3, (4 * Math.PI) / 3].map((ang, i) => (
                    <group key={i} rotation={[0, ang, 0]}>
                        <mesh position={[0.18, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
                            <cylinderGeometry args={[0.012, 0.012, 0.36, 4]} />
                            <meshStandardMaterial color="#e2e8f0" />
                        </mesh>
                        <mesh position={[0.36, 0, 0]}>
                            <sphereGeometry args={[0.06, 8, 8]} />
                            <meshStandardMaterial color="#f97316" />
                        </mesh>
                    </group>
                ))}
            </group>
            {/* Swaying Flag aligned with Wind Direction */}
            <group position={[-0.65, 4.45, 0]} rotation={[0, windRad, 0]}>
                <group ref={flagRef}>
                    <mesh position={[0.45, 0.2, 0]}>
                        <boxGeometry args={[0.9, 0.45, 0.03]} />
                        <meshStandardMaterial color="#f97316" roughness={0.8} />
                    </mesh>
                </group>
            </group>
            {/* Aviation Beacon */}
            <mesh position={[0, 5.3, 0]}>
                <sphereGeometry args={[0.1, 10, 10]} />
                <meshStandardMaterial ref={beaconRef} color="#ef4444" emissive="#ef4444" emissiveIntensity={isNight ? 2.0 : 0.2} />
            </mesh>
            {isNight && <pointLight position={[0, 5.3, 0]} color="#ef4444" intensity={1.8} distance={10} />}
        </group>
    );
}

/**
 * Marked Helipad with perimeter beacons.
 */
export function Helipad({ position = [0, 0, 0], sunElevation = 0.8 }) {
    const isNight = sunElevation < 0.35;
    const beaconAngles = [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4, Math.PI, (5 * Math.PI) / 4, (3 * Math.PI) / 2, (7 * Math.PI) / 4];

    return (
        <group position={position}>
            {/* Pad base */}
            <mesh position={[0, 0.08, 0]} receiveShadow>
                <cylinderGeometry args={[3.4, 3.6, 0.16, 24]} />
                <meshStandardMaterial color="#334155" roughness={0.85} />
            </mesh>
            {/* Yellow safety ring */}
            <mesh position={[0, 0.17, 0]} rotation={[-Math.PI / 2, 0, 0]}>
                <ringGeometry args={[2.5, 2.8, 32]} />
                <meshStandardMaterial color="#eab308" roughness={0.6} />
            </mesh>
            {/* Letter H */}
            <group position={[0, 0.175, 0]}>
                <mesh position={[-0.7, 0, 0]}>
                    <boxGeometry args={[0.28, 0.02, 2.0]} />
                    <meshStandardMaterial color="#f8fafc" />
                </mesh>
                <mesh position={[0.7, 0, 0]}>
                    <boxGeometry args={[0.28, 0.02, 2.0]} />
                    <meshStandardMaterial color="#f8fafc" />
                </mesh>
                <mesh position={[0, 0, 0]}>
                    <boxGeometry args={[1.4, 0.02, 0.28]} />
                    <meshStandardMaterial color="#f8fafc" />
                </mesh>
            </group>
            {/* Perimeter Lights */}
            {beaconAngles.map((ang, i) => (
                <mesh key={i} position={[Math.cos(ang) * 3.3, 0.2, Math.sin(ang) * 3.3]}>
                    <sphereGeometry args={[0.08, 8, 8]} />
                    <meshStandardMaterial
                        color={isNight ? "#fbbf24" : "#64748b"}
                        emissive="#f59e0b"
                        emissiveIntensity={isNight ? 2.2 : 0.1}
                    />
                </mesh>
            ))}
            {isNight && <pointLight position={[0, 1.5, 0]} color="#fde68a" intensity={2.2} distance={12} />}
        </group>
    );
}

/**
 * Interactive Spatial Landmark Pin for Full-Screen Topology Mode.
 * Compact dot + micro-label so horizontal views stay unobstructed, with high z-index when expanded.
 */
export function LandmarkPin({ position = [0, 0, 0], label, detail, accent = "cyan", activeId, id, onToggle }) {
    const isOpen = activeId === id;
    const dotColors = {
        cyan: "bg-cyan-400 border-cyan-200",
        amber: "bg-amber-400 border-amber-200",
        emerald: "bg-emerald-400 border-emerald-200",
        sky: "bg-sky-400 border-sky-200",
    };

    return (
        <Html position={position} center zIndexRange={isOpen ? [600, 500] : [20, 0]}>
            <div className="relative flex flex-col items-center select-none">
                {isOpen && (
                    <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute bottom-full mb-2 w-52 bg-slate-950/95 backdrop-blur-xl border border-cyan-500/40 rounded-lg p-2.5 shadow-2xl text-left z-50 animate-in fade-in zoom-in-95 duration-150"
                    >
                        <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-400">{label}</span>
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onToggle(null);
                                }}
                                className="text-slate-400 hover:text-white text-xs leading-none px-1"
                                aria-label="Close landmark details"
                            >
                                ×
                            </button>
                        </div>
                        <p className="text-[11px] leading-snug text-slate-200">{detail}</p>
                    </div>
                )}
                <button
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        onToggle(isOpen ? null : id);
                    }}
                    className={`group flex items-center gap-1 px-1.5 py-0.5 rounded-full backdrop-blur-sm border transition-all cursor-pointer whitespace-nowrap shadow-md ${
                        isOpen
                            ? "bg-slate-900/95 border-cyan-400/70 scale-105"
                            : "bg-slate-950/60 hover:bg-slate-900/90 border-white/15 opacity-80 hover:opacity-100"
                    }`}
                >
                    <span className={`w-1.5 h-1.5 rounded-full border ${dotColors[accent] || dotColors.cyan} shrink-0`} />
                    <span className="text-[9px] font-semibold tracking-wide text-slate-100 group-hover:text-cyan-300">
                        {label}
                    </span>
                </button>
            </div>
        </Html>
    );
}
