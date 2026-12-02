/* eslint-disable no-unused-vars */
import React, { useMemo, useState, useEffect, useRef } from 'react';
import * as THREE from 'three';
import { Stars, Environment, Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { Helipad, LandmarkPin } from './TopologyEffects';

const HELIPAD_POS = { x: -30, z: -16 };

// C-shaped Lake Priyadarshini starting in front of Maitri and curving to the left (-X) side
const LAKE_SPINE = [
    [4, 25],
    [-6, 25],
    [-16, 21],
    [-22, 12],
    [-23, 2],
];
const LAKE_HALF_WIDTH = 5.2;

const distToSegment = (px, pz, ax, az, bx, bz) => {
    const abx = bx - ax;
    const abz = bz - az;
    const apx = px - ax;
    const apz = pz - az;
    const abLenSq = abx * abx + abz * abz;
    const t = abLenSq > 0 ? Math.max(0, Math.min(1, (apx * abx + apz * abz) / abLenSq)) : 0;
    const cx = ax + abx * t;
    const cz = az + abz * t;
    return Math.hypot(px - cx, pz - cz);
};

const getLakeDistance = (x, z) => {
    let minD = Infinity;
    for (let i = 0; i < LAKE_SPINE.length - 1; i++) {
        const [ax, az] = LAKE_SPINE[i];
        const [bx, bz] = LAKE_SPINE[i + 1];
        const d = distToSegment(x, z, ax, az, bx, bz);
        if (d < minD) minD = d;
    }
    return minD;
};

const seededRandom = (seed) => {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
};

// Helper to calculate exact terrain height at any point, ensuring sharp roughness & carved C/L-shaped Lake Priyadarshini
const getTerrainHeight = (x, z) => {
    const dist = Math.sqrt(x * x + z * z);

    // Standard uneven Schirmacher Oasis rocky terrain
    const baseBumps = Math.sin(x * 0.5) * Math.cos(z * 0.5) * 0.4 + Math.sin(x * 0.18 + z * 0.14) * 0.35;
    let height = baseBumps;

    // Gentle plateau under main station
    if (dist < 11) {
        height = baseBumps * 0.25;
    } else if (dist < 18) {
        height = baseBumps * (0.25 + 0.75 * ((dist - 11) / 7));
    }

    // Flatten pad under Helipad
    const distPad = Math.hypot(x - HELIPAD_POS.x, z - HELIPAD_POS.z);
    if (distPad < 5.0) {
        const blend = Math.max(0, Math.min(1, (distPad - 3.6) / 1.4));
        height = height * blend + 0.05 * (1 - blend);
    }

    // Rolling Schirmacher Oasis hills in the distance
    if (dist > 25) {
        const hills = Math.max(
            0,
            Math.sin(x * 0.1) * Math.cos(z * 0.1) * 4 +
            Math.sin(x * 0.05) * Math.cos(z * 0.05) * 8
        );
        height += hills * Math.min(1, (dist - 25) / 20);
    }

    // Carve C / L-shaped Lake Priyadarshini freshwater basin directly in front of the station
    const distLake = getLakeDistance(x, z);
    if (distLake < LAKE_HALF_WIDTH + 2.8) {
        const lakeBlend = Math.max(0, Math.min(1, 1 - (distLake - (LAKE_HALF_WIDTH - 1.2)) / 4.0));
        height = height * (1 - lakeBlend) + (-1.9) * lakeBlend;
    }

    // Southern Continental Ice Sheet / Glacier Wall
    if (z < -36) {
        const wallFactor = Math.min(1, (-36 - z) / 28);
        const ridge = Math.sin(x * 0.08) * 2.5 + Math.cos(x * 0.03) * 3.0;
        height += wallFactor * wallFactor * 22 + wallFactor * ridge;
    }

    return height - 0.5;
};

/**
 * Custom C / L-shaped Lake Priyadarshini surface matching the carved terrain basin 1:1.
 */
function LakePriyadarshiniSurface({ windSpeed = 20, thawFactor = 0.15, sunElevation = 0.8 }) {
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
                varying vec3 vWorldPos;
                varying float vWave;
                uniform float uTime;
                uniform float uWind;
                uniform float uThaw;
                void main() {
                    vUv = uv;
                    vec3 pos = position;
                    float amp = mix(0.015, 0.16, uThaw) * (0.25 + uWind * 1.4);
                    float freq = 1.6 + uWind * 1.5;
                    float w1 = sin(pos.x * freq + uTime * (1.5 + uWind * 4.0));
                    float w2 = cos(pos.y * freq * 1.3 + uTime * (1.2 + uWind * 3.2));
                    float wave = (w1 + w2) * 0.5 * amp;
                    pos.z += wave;
                    vWave = wave;
                    vec4 worldPosition = modelMatrix * vec4(pos, 1.0);
                    vWorldPos = worldPosition.xyz;
                    gl_Position = projectionMatrix * viewMatrix * worldPosition;
                }
            `,
            fragmentShader: `
                varying vec2 vUv;
                varying vec3 vWorldPos;
                varying float vWave;
                uniform float uTime;
                uniform float uWind;
                uniform float uThaw;
                uniform float uSun;

                float sdSegment(vec2 p, vec2 a, vec2 b) {
                    vec2 pa = p - a, ba = b - a;
                    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
                    return length(pa - ba * h);
                }

                void main() {
                    vec2 p = vWorldPos.xz;
                    float d1 = sdSegment(p, vec2(4.0, 25.0), vec2(-6.0, 25.0));
                    float d2 = sdSegment(p, vec2(-6.0, 25.0), vec2(-16.0, 21.0));
                    float d3 = sdSegment(p, vec2(-16.0, 21.0), vec2(-22.0, 12.0));
                    float d4 = sdSegment(p, vec2(-22.0, 12.0), vec2(-23.0, 2.0));
                    float d = min(min(d1, d2), min(d3, d4));
                    if (d > 5.55) discard;

                    vec3 iceCol = vec3(0.68, 0.86, 0.96);
                    vec3 deepWater = vec3(0.03, 0.16, 0.30);
                    vec3 shallowWater = vec3(0.07, 0.36, 0.52);
                    float shimmer = sin(p.x * 1.8 + uTime * (1.0 + uWind * 3.0)) * cos(p.y * 1.8 - uTime * 1.4);
                    vec3 waterCol = mix(deepWater, shallowWater, clamp(vWave * 4.0 + 0.5 + shimmer * 0.12, 0.0, 1.0));
                    vec3 col = mix(iceCol, waterCol, uThaw);
                    float foam = smoothstep(0.05, 0.14, abs(vWave) * (0.5 + uWind)) * uThaw;
                    col = mix(col, vec3(0.88, 0.95, 1.0), foam * 0.55);
                    float edgeFade = 1.0 - smoothstep(4.6, 5.55, d);
                    float lightScale = mix(0.28, 1.0, clamp(uSun, 0.0, 1.0));
                    gl_FragColor = vec4(col * lightScale, mix(0.95, 0.88, uThaw) * edgeFade);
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
        <mesh position={[-9, -1.12, 14]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[46, 40, 96, 96]} />
            <shaderMaterial ref={matRef} args={[shaderArgs]} />
        </mesh>
    );
}

function ExternalFacilities({ pipeTarget, viewMode, activeCategory }) {
    const [activeDot, setActiveDot] = useState(null);

    useEffect(() => {
        const handleClose = () => setActiveDot(null);
        window.addEventListener('close-popovers', handleClose);
        return () => window.removeEventListener('close-popovers', handleClose);
    }, []);

    const centerX = 6;
    const centerZ = -13;
    const baseY = getTerrainHeight(centerX, centerZ) + 0.2;

    const containerL = 1.8;
    const containerW = 0.7;
    const containerH = 0.5;
    const isEnergyHighlight = activeCategory === 'Energy';
    const genColor = isEnergyHighlight ? "#06b6d4" : "#94a3b8";
    const oilColor = isEnergyHighlight ? "#06b6d4" : "#ea580c";

    const genRefs = useRef([]);
    const hubRef = useRef();
    const oilRef = useRef();

    useFrame((state) => {
        if (isEnergyHighlight) {
            const pulse = (Math.sin(state.clock.elapsedTime * 2.5) + 1) / 2;
            const dynamicIntensity = 0.5 + (pulse * 2.0);
            genRefs.current.forEach(ref => { if (ref) ref.emissiveIntensity = dynamicIntensity; });
            if (hubRef.current) hubRef.current.emissiveIntensity = dynamicIntensity;
            if (oilRef.current) oilRef.current.emissiveIntensity = dynamicIntensity;
        }
    });

    const oilTankX = centerX - 4;
    const oilTankZ = centerZ + 1;
    const oilTankY = getTerrainHeight(oilTankX, oilTankZ) + 0.4;

    const pipeCurves = useMemo(() => {
        const targetX = pipeTarget?.x ?? -6.00;
        const targetZ = pipeTarget?.z ?? -3.40;

        const start = new THREE.Vector3(centerX, baseY - 0.05, centerZ);
        const end = new THREE.Vector3(targetX, baseY - 0.05, targetZ);

        const dx = end.x - start.x;
        const dz = end.z - start.z;
        const len = Math.sqrt(dx * dx + dz * dz);
        const perpX = (dz / len) * -1.5;
        const perpZ = (-dx / len) * -1.5;

        const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
        mid.x += perpX;
        mid.z += perpZ;

        return [-0.1, 0, 0.1].map(offset => {
            const px = (dz / len) * offset;
            const pz = (-dx / len) * offset;
            const oStart = new THREE.Vector3(start.x + px, start.y, start.z + pz);
            const oMid = new THREE.Vector3(mid.x + px, mid.y, mid.z + pz);
            const oEnd = new THREE.Vector3(end.x + px, end.y, end.z + pz);
            return new THREE.CatmullRomCurve3([oStart, oMid, oEnd]);
        });
    }, [pipeTarget, centerX, centerZ, baseY]);

    // Lake Priyadarshini Pump House on the inner shore facing Maitri
    const pumpX = -11.5;
    const pumpZ = 16.0;
    const pumpY = getTerrainHeight(pumpX, pumpZ) + 0.35;

    return (
        <group>
            {/* GENERATOR: 3 containers in a triangle/Y-shape */}
            <group position={[centerX, baseY, centerZ]}>
                {[0, (2 * Math.PI) / 3, (4 * Math.PI) / 3].map((angle, i) => (
                    <group key={`gen-${i}`} rotation={[0, angle, 0]} position={[Math.sin(angle) * (containerL / 2), 0, Math.cos(angle) * (containerL / 2)]}>
                        <mesh castShadow receiveShadow>
                            <boxGeometry args={[containerW, containerH, containerL, 4, 1, 10]} />
                            <meshStandardMaterial ref={(el) => genRefs.current[i] = el} color={genColor} metalness={0.5} roughness={0.7} emissive={isEnergyHighlight ? "#0891b2" : "#000000"} emissiveIntensity={isEnergyHighlight ? 1.5 : 0} />
                        </mesh>
                        <mesh>
                            <boxGeometry args={[containerW + 0.001, containerH + 0.001, containerL + 0.001, 4, 1, 10]} />
                            <meshBasicMaterial color={isEnergyHighlight ? "#22d3ee" : "#1e293b"} wireframe transparent opacity={isEnergyHighlight ? 0.8 : 0.15} />
                        </mesh>
                    </group>
                ))}
                <mesh position={[0, containerH / 2, 0]} castShadow>
                    <cylinderGeometry args={[containerW * 0.8, containerW * 0.8, containerH * 1.5, 16]} />
                    <meshStandardMaterial ref={hubRef} color={isEnergyHighlight ? "#06b6d4" : "#64748b"} metalness={0.6} emissive={isEnergyHighlight ? "#0891b2" : "#000000"} emissiveIntensity={isEnergyHighlight ? 1.5 : 0} />
                </mesh>

                {viewMode === 'xray' && (
                    <Html position={[0, containerH + 0.8, 0]} center zIndexRange={[100, 0]}>
                        <div
                            className="relative flex items-center justify-center cursor-pointer group"
                            onClick={(e) => { e.stopPropagation(); setActiveDot(prev => prev === 'gen' ? null : 'gen'); }}
                        >
                            <div className={`w-1.5 h-1.5 rounded-full ${activeDot === 'gen' ? 'bg-cyan-400 scale-150' : 'bg-white/90'} shadow-[0_0_8px_rgba(255,255,255,1)] group-hover:scale-150 group-hover:bg-white transition-all`} />
                            {activeDot === 'gen' && (
                                <div className="absolute bottom-5 left-1/2 -translate-x-1/2 w-40 bg-slate-900/90 backdrop-blur-md border border-white/20 p-3 rounded-lg shadow-xl text-white pointer-events-none transition-all animate-in fade-in zoom-in-95 duration-200">
                                    <h3 className="text-[0.6rem] font-bold text-cyan-400 mb-1 uppercase tracking-wider">Main Generator</h3>
                                    <div className="flex flex-col gap-1 text-[0.55rem] text-slate-300">
                                        <div className="flex justify-between"><span>Status:</span> <span className="text-emerald-400">Active</span></div>
                                        <div className="flex justify-between"><span>Output:</span> <span className="text-cyan-300 font-mono">250 kW</span></div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </Html>
                )}
            </group>

            {/* OIL STORAGE */}
            <group position={[oilTankX, oilTankY, oilTankZ]} rotation={[0, -Math.PI / 6, 0]}>
                <mesh castShadow receiveShadow rotation={[0, 0, Math.PI / 2]}>
                    <capsuleGeometry args={[0.4, 1.5, 16, 32]} />
                    <meshStandardMaterial ref={oilRef} color={oilColor} roughness={0.6} metalness={0.3} emissive={isEnergyHighlight ? "#0891b2" : "#000000"} emissiveIntensity={isEnergyHighlight ? 1.5 : 0} />
                </mesh>
                <mesh position={[-0.6, -0.4, 0]} castShadow>
                    <boxGeometry args={[0.1, 0.8, 0.6]} />
                    <meshStandardMaterial color="#0f172a" />
                </mesh>
                <mesh position={[0.6, -0.4, 0]} castShadow>
                    <boxGeometry args={[0.1, 0.8, 0.6]} />
                    <meshStandardMaterial color="#0f172a" />
                </mesh>

                {viewMode === 'xray' && (
                    <Html position={[0, 1.2, 0]} center zIndexRange={[100, 0]}>
                        <div
                            className="relative flex items-center justify-center cursor-pointer group"
                            onClick={(e) => { e.stopPropagation(); setActiveDot(prev => prev === 'fuel' ? null : 'fuel'); }}
                        >
                            <div className={`w-1.5 h-1.5 rounded-full ${activeDot === 'fuel' ? 'bg-cyan-400 scale-150' : 'bg-white/90'} shadow-[0_0_8px_rgba(255,255,255,1)] group-hover:scale-150 group-hover:bg-white transition-all`} />
                            {activeDot === 'fuel' && (
                                <div className="absolute bottom-5 left-1/2 -translate-x-1/2 w-40 bg-slate-900/90 backdrop-blur-md border border-white/20 p-3 rounded-lg shadow-xl text-white pointer-events-none transition-all animate-in fade-in zoom-in-95 duration-200">
                                    <h3 className="text-[0.6rem] font-bold text-orange-400 mb-1 uppercase tracking-wider">Fuel Storage</h3>
                                    <div className="flex flex-col gap-1 text-[0.55rem] text-slate-300">
                                        <div className="flex justify-between"><span>Status:</span> <span className="text-emerald-400">Secure</span></div>
                                        <div className="flex justify-between"><span>Level:</span> <span className="text-orange-300 font-mono">82%</span></div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </Html>
                )}
            </group>

            {/* LAKE PRIYADARSHINI PUMP HOUSE */}
            <group position={[pumpX, pumpY, pumpZ]} rotation={[0, 0.15, 0]}>
                <mesh castShadow receiveShadow>
                    <boxGeometry args={[1.5, 0.85, 1.1]} />
                    <meshStandardMaterial color="#0284c7" roughness={0.6} metalness={0.25} />
                </mesh>
                <mesh position={[0, 0.48, 0]}>
                    <boxGeometry args={[1.6, 0.1, 1.2]} />
                    <meshStandardMaterial color="#cbd5e1" />
                </mesh>
            </group>

            {/* PIPES */}
            {(() => {
                const dx = centerX - oilTankX;
                const dz = centerZ - oilTankZ;
                const length = Math.sqrt(dx * dx + dz * dz);
                const angle = Math.atan2(dx, dz);
                return (
                    <group position={[oilTankX + dx / 2, baseY - 0.05, oilTankZ + dz / 2]} rotation={[0, angle, 0]}>
                        {[-0.08, 0.08].map((offset, i) => (
                            <mesh key={`oilpipe-${i}`} position={[offset, 0, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
                                <cylinderGeometry args={[0.02, 0.02, length, 8]} />
                                <meshStandardMaterial color="#94a3b8" metalness={0.7} roughness={0.4} />
                            </mesh>
                        ))}
                    </group>
                );
            })()}

            {pipeCurves.map((curve, i) => (
                <mesh key={`mainpipe-${i}`} castShadow>
                    <tubeGeometry args={[curve, 32, 0.03, 8, false]} />
                    <meshStandardMaterial color="#64748b" metalness={0.8} roughness={0.3} />
                </mesh>
            ))}
        </group>
    );
}

function MaitriTerrain({
    pipeTarget,
    viewMode,
    activeCategory,
    windSpeed = 20,
    thawFactor = 0.15,
    sunElevation = 0.8,
    isFullscreen = false,
}) {
    const isEnvHighlight = activeCategory === 'Environment';
    const isLogisticsHighlight = activeCategory === 'Logistics';
    const [activeLandmark, setActiveLandmark] = useState(null);
    const logisticsRefs = useRef([]);
    const terrainMeshRef = useRef();

    useEffect(() => {
        const handleClose = () => setActiveLandmark(null);
        window.addEventListener('close-popovers', handleClose);
        return () => window.removeEventListener('close-popovers', handleClose);
    }, []);

    useFrame((state) => {
        if (isLogisticsHighlight) {
            const pulse = (Math.sin(state.clock.elapsedTime * 2.5) + 1) / 2;
            const dynamicIntensity = 0.5 + (pulse * 2.0);
            logisticsRefs.current.forEach(ref => { if (ref) ref.emissiveIntensity = dynamicIntensity; });
        }
    });

    const { geometry, baseColors } = useMemo(() => {
        const geo = new THREE.PlaneGeometry(300, 300, 256, 256);
        geo.rotateX(-Math.PI / 2);
        const pos = geo.attributes.position;

        const colors = [];
        const colorRock = new THREE.Color('#5c544d');
        const colorSnow = new THREE.Color('#e2e8f0');
        const colorDirt = new THREE.Color('#8b7765');
        const colorGlacier = new THREE.Color('#bae6fd');

        for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const z = pos.getZ(i);
            const finalHeight = getTerrainHeight(x, z);
            pos.setY(i, finalHeight);

            const noise = (Math.sin(x * 0.8) * Math.cos(z * 0.8) * 0.5) + (Math.sin(x * 0.2) * Math.cos(z * 0.2) * 0.5);
            if (z < -38) {
                colors.push(colorGlacier.r, colorGlacier.g, colorGlacier.b);
            } else if ((finalHeight + 0.5) > 2 || noise > 0.35) {
                colors.push(colorSnow.r, colorSnow.g, colorSnow.b);
            } else if (noise < -0.15) {
                colors.push(colorDirt.r, colorDirt.g, colorDirt.b);
            } else {
                colors.push(colorRock.r, colorRock.g, colorRock.b);
            }
        }
        const base = new Float32Array(colors);
        geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        geo.computeVertexNormals();
        return { geometry: geo, baseColors: base };
    }, []);

    // Blanket rocky terrain in white snow during 6-month Polar Night / Austral Winter
    const snowCover = sunElevation < 0.38 || thawFactor < 0.22
        ? Math.min(1, Math.max(sunElevation < 0.38 ? 0.92 : 0, (0.28 - thawFactor) * 3.5))
        : 0;

    useEffect(() => {
        const colorAttr = terrainMeshRef.current?.geometry?.attributes?.color;
        if (!colorAttr) return;
        const arr = colorAttr.array;
        const snowR = 0.89, snowG = 0.91, snowB = 0.94;
        for (let i = 0; i < arr.length; i += 3) {
            arr[i] = baseColors[i] + (snowR - baseColors[i]) * snowCover;
            arr[i + 1] = baseColors[i + 1] + (snowG - baseColors[i + 1]) * snowCover;
            arr[i + 2] = baseColors[i + 2] + (snowB - baseColors[i + 2]) * snowCover;
        }
        colorAttr.needsUpdate = true;
    }, [baseColors, snowCover]);

    useEffect(() => () => geometry.dispose(), [geometry]);

    const details = useMemo(() => {
        const items = [];
        for (let i = 0; i < 150; i++) {
            const angle = ((i * 137.5) % 360) * (Math.PI / 180);
            const radius = 14 + ((i * 29) % 70);
            const x = Math.cos(angle) * radius;
            const z = Math.sin(angle) * radius;
            if (getLakeDistance(x, z) < LAKE_HALF_WIDTH + 2.0) continue;
            if (Math.hypot(x - HELIPAD_POS.x, z - HELIPAD_POS.z) < 4.5) continue;
            const y = getTerrainHeight(x, z);
            const size = 0.2 + ((i * 7) % 10) * 0.07;
            items.push({ x, y, z, size, rot: (i * 0.7) % Math.PI });
        }
        return items;
    }, []);

    const containers = useMemo(() => {
        const items = [];
        const colors = ['#a6683f', '#445a7a', '#9ca3af', '#994b4b'];
        const minX = 8, maxX = 16, minZ = -15, maxZ = -8;
        let seed = 101;

        for (let i = 0; i < 15; i++) {
            let x, y, z, rot, color;
            let isOverlapping = true;
            let attempts = 0;
            while (isOverlapping && attempts < 50) {
                x = minX + seededRandom(seed++) * (maxX - minX);
                z = minZ + seededRandom(seed++) * (maxZ - minZ);
                rot = seededRandom(seed++) * Math.PI;
                color = colors[Math.floor(seededRandom(seed++) * colors.length)];
                isOverlapping = false;
                for (const existing of items) {
                    if (Math.hypot(existing.x - x, existing.z - z) < 2.2) {
                        isOverlapping = true;
                        break;
                    }
                }
                attempts++;
            }
            if (!isOverlapping) {
                y = getTerrainHeight(x, z) + 0.25;
                items.push({ x, y, z, rot, color });
            }
        }
        return items;
    }, []);

    const helipadY = getTerrainHeight(HELIPAD_POS.x, HELIPAD_POS.z);
    const isNight = sunElevation < 0.35;

    return (
        <group>
            <mesh ref={terrainMeshRef} geometry={geometry} receiveShadow>
                <meshStandardMaterial vertexColors={true} roughness={1.0} metalness={0.0} color={isEnvHighlight ? "#334155" : "#ffffff"} />
            </mesh>

            {isEnvHighlight && (
                <mesh geometry={geometry}>
                    <meshStandardMaterial color="#06b6d4" emissive="#0891b2" emissiveIntensity={0.5} wireframe transparent opacity={0.3} />
                </mesh>
            )}

            {/* C / L-shaped Lake Priyadarshini directly in front of Maitri */}
            <LakePriyadarshiniSurface
                windSpeed={windSpeed}
                thawFactor={thawFactor}
                sunElevation={sunElevation}
            />

            {/* Helipad */}
            <Helipad position={[HELIPAD_POS.x, helipadY, HELIPAD_POS.z]} sunElevation={sunElevation} />

            {/* Exterior Station Floodlights during Polar Night */}
            {isNight && (
                <>
                    <pointLight position={[-6, 5, 6]} color="#fef08a" intensity={3.2} distance={22} />
                    <pointLight position={[7, 5, -5]} color="#bae6fd" intensity={2.8} distance={22} />
                </>
            )}

            {details.map((item, i) => (
                <mesh key={i} position={[item.x, item.y, item.z]} rotation={[item.rot, item.rot, item.rot]} castShadow receiveShadow>
                    <dodecahedronGeometry args={[item.size, 0]} />
                    <meshStandardMaterial color="#4a443f" roughness={0.9} flatShading />
                </mesh>
            ))}

            {containers.map((item, i) => (
                <group key={`container-${i}`} position={[item.x, item.y, item.z]} rotation={[0, item.rot, 0]}>
                    <mesh castShadow receiveShadow>
                        <boxGeometry args={[0.7, 0.5, 1.8, 4, 1, 10]} />
                        <meshStandardMaterial ref={(el) => logisticsRefs.current[i] = el} color={activeCategory === 'Logistics' ? "#06b6d4" : item.color} roughness={0.9} metalness={0.1} emissive={activeCategory === 'Logistics' ? "#0891b2" : "#000000"} emissiveIntensity={activeCategory === 'Logistics' ? 1.5 : 0} />
                    </mesh>
                    <mesh>
                        <boxGeometry args={[0.701, 0.501, 1.801, 4, 1, 10]} />
                        <meshBasicMaterial color={activeCategory === 'Logistics' ? "#22d3ee" : "#1e293b"} wireframe transparent opacity={activeCategory === 'Logistics' ? 0.8 : 0.15} />
                    </mesh>
                </group>
            ))}

            <ExternalFacilities pipeTarget={pipeTarget} viewMode={viewMode} activeCategory={activeCategory} />

            {/* Interactive Full-Screen Spatial Landmark Pins */}
            {isFullscreen && viewMode === 'normal' && (
                <>
                    <LandmarkPin
                        id="lake-priyadarshini"
                        position={[-14, 1.4, 20]}
                        label="Lake Priyadarshini"
                        detail="C-shaped freshwater proglacial lake sweeping from the front toward the left side of Maitri."
                        accent="sky"
                        activeId={activeLandmark}
                        onToggle={setActiveLandmark}
                    />
                    <LandmarkPin
                        id="maitri-helipad"
                        position={[HELIPAD_POS.x, helipadY + 2.2, HELIPAD_POS.z]}
                        label="Maitri Helipad"
                        detail="On-site rotorcraft pad supporting ship-to-shore transfers and DROMLAN Novo Airfield (~5 km) shuttles."
                        accent="amber"
                        activeId={activeLandmark}
                        onToggle={setActiveLandmark}
                    />
                    <LandmarkPin
                        id="ice-sheet"
                        position={[0, 12.5, -52]}
                        label="Continental Ice Sheet"
                        detail="Southern Antarctic polar plateau glacier wall bordering the ice-free Schirmacher Oasis."
                        accent="sky"
                        activeId={activeLandmark}
                        onToggle={setActiveLandmark}
                    />
                    <LandmarkPin
                        id="maitri-generator"
                        position={[6, getTerrainHeight(6, -13) + 1.8, -13]}
                        label="Main Generator"
                        detail="Y-shaped 3-container diesel power plant delivering 250 kW primary station output."
                        accent="cyan"
                        activeId={activeLandmark}
                        onToggle={setActiveLandmark}
                    />
                    <LandmarkPin
                        id="maitri-fuel"
                        position={[2, getTerrainHeight(2, -12) + 1.8, -12]}
                        label="Fuel Storage"
                        detail="Insulated arctic fuel storage tank feeding the main diesel generator via heated pipelines."
                        accent="amber"
                        activeId={activeLandmark}
                        onToggle={setActiveLandmark}
                    />
                    <LandmarkPin
                        id="maitri-logistics"
                        position={[12, getTerrainHeight(12, -11.5) + 1.8, -11.5]}
                        label="Logistics Containers"
                        detail="Modular cargo and supply container yard for expedition equipment and spares."
                        accent="emerald"
                        activeId={activeLandmark}
                        onToggle={setActiveLandmark}
                    />
                </>
            )}
        </group>
    );
}

export default function MaitriEnvironment({
    isDay = false,
    pipeTarget,
    viewMode,
    activeCategory,
    windSpeed = 20,
    thawFactor = 0.15,
    sunElevation,
    isFullscreen = false,
}) {
    const resolvedSun = sunElevation !== undefined ? sunElevation : (isDay ? 0.85 : 0.1);
    return (
        <>
            {resolvedSun < 0.45 && <Stars radius={100} depth={50} count={4000} factor={4} saturation={0} fade speed={1} />}
            <Environment preset={resolvedSun >= 0.45 ? "city" : "night"} />
            <MaitriTerrain
                pipeTarget={pipeTarget}
                viewMode={viewMode}
                activeCategory={activeCategory}
                windSpeed={windSpeed}
                thawFactor={thawFactor}
                sunElevation={resolvedSun}
                isFullscreen={isFullscreen}
            />
        </>
    );
}
