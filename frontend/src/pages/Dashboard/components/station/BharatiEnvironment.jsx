/* eslint-disable no-unused-vars */
import React, { useMemo, useState, useEffect, useRef } from "react";
import * as THREE from "three";
import { Stars, Environment, Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { Helipad, WaterIceSurface, LandmarkPin } from "./TopologyEffects";

const DEFAULT_DOME_CONFIG = { d1X: -22.3, d1Z: -10.1, d2X: 1.6, d2Z: -21.3 };
const DEFAULT_PIPE_TARGET = { x: 5.1, z: -3.2 };
const HELIPORT_POS = { x: -38.0, z: 36.0 };
const SEA_LEVEL = -1.65;

const seededRandom = (seed) => {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
};

/**
 * Larsemann Hills coastal promontory terrain (Front = -X, Back = +X, Right = -Z, Left = +Z):
 * - Front (-X): clean open sea beyond the shoreline
 * - Left (+Z): huge rocky land gap (to z=62), wide sea channel (z=62..108), then distant flat coastal land surface (z>108)
 * - Right (-Z): shorter land gap (z=-18) into an enclosed coastal bay (Quilty Bay)
 * - Back (+X): slight rocky terrain rise
 */
const getTerrainHeight = (x, z) => {
    const dist = Math.sqrt(x * x + z * z);

    // Base Larsemann Hills rocky undulations
    let height =
        Math.sin(x * 0.08) * Math.cos(z * 0.08) * 3.0 +
        Math.sin(x * 0.22) * Math.cos(z * 0.22) * 1.3 +
        Math.sin(x * 0.65) * Math.cos(z * 0.65) * 0.45 +
        Math.sin(x * 1.4) * Math.cos(z * 1.4) * 0.14;

    // Station promontory plateau
    if (dist < 22) {
        height *= 0.16;
    } else if (dist < 32) {
        height *= 0.16 + 0.84 * ((dist - 22) / 10);
    }

    // Slight rocky mountain terrain on Back (+X) and Back-Right (+X, -Z)
    if (x > 10) {
        const backFactor = Math.min(1, (x - 10) / 42);
        const rightBias = z < 10 ? Math.min(1.25, 0.7 + (10 - z) / 55) : 0.6;
        const ridgeNoise = Math.abs(Math.sin(x * 0.07 + 0.5) * Math.cos(z * 0.06)) * 2.2;
        height = Math.max(height, 0.4) + backFactor * backFactor * 4.5 * rightBias + backFactor * ridgeNoise;
    }

    // Flatten and keep terrain slightly lower around Bharati Heliport (distanced from station)
    const distPad = Math.hypot(x - HELIPORT_POS.x, z - HELIPORT_POS.z);
    if (distPad < 7.5) {
        const blend = Math.max(0, Math.min(1, (distPad - 4.2) / 3.3));
        height = height * blend + 0.12 * (1 - blend);
    }

    // Asymmetric coastline:
    // - Front-Left (-X, +Z) extends far & long out to x=-64 (and z=62) before meeting the ocean
    // - Right (-Z) stays shorter (frontEdgeX=-24, rightEdgeZ=-18)
    const frontEdgeX = z < 0 ? Math.min(-24, -40 + (-z / 20) * 16) : Math.max(-64, -40 - (z / 28) * 24);
    const rightEdgeZ = x > 6 ? -55 : -18;
    const inPromontory = x > frontEdgeX && z < 62 && z > rightEdgeZ;
    if (inPromontory && height < 0.25) {
        height = 0.25 + Math.abs(height) * 0.15;
    }

    // Keep Back (+X > 10) inland terrain safely above sea level (except far left sea channel)
    if (x > 10 && z < 62 && height < 0.35) {
        height = 0.35 + Math.abs(height) * 0.15;
    }

    // Left (+Z) sea channel beyond the huge rocky gap (z: 62..108)
    if (z > 62 && z < 118) {
        const leftSeaIn = Math.min(1, (z - 62) / 14);
        const leftSeaOut = Math.min(1, (118 - z) / 14);
        const channelMask = leftSeaIn * leftSeaOut;
        height = height * (1 - channelMask) + (-3.4) * channelMask;
    }

    // Distant broad flat coastal land surface very far on the Left (+Z > 108)
    if (z > 108) {
        const farLand = Math.min(1, (z - 108) / 16);
        const gentleSurface = 1.1 + Math.sin(x * 0.04) * Math.cos(z * 0.04) * 0.6;
        height = height * (1 - farLand) + gentleSurface * farLand;
    }

    // Right (-Z) coastal bay (shorter gap at -18, enclosed further out beyond -56)
    if (z < -18 && x < 8) {
        const bayIn = Math.min(1, (-18 - z) / 12);
        const bayEnd = z < -56 ? Math.max(0, 1 - (-56 - z) / 18) : 1;
        const rightSea = bayIn * bayEnd * Math.min(1, (8 - x) / 16);
        height = height * (1 - rightSea) + (-3.4) * rightSea;
    }
    if (z < -62 && x > -55) {
        const farRightLand = Math.min(1, (-62 - z) / 18) * Math.min(1, (x + 55) / 25);
        const lowRidge = 1.6 + Math.abs(Math.sin(x * 0.06) * Math.cos(z * 0.06)) * 2.2;
        height = height * (1 - farRightLand) + lowRidge * farRightLand;
    }

    // Clean open sea across the Front (-X) beyond the shoreline (no islands in front)
    if (x < frontEdgeX && z < 108) {
        const frontSea = Math.min(1, (frontEdgeX - x) / 16);
        height = height * (1 - frontSea) + (-3.6) * frontSea;
    }

    if (height < -3.8) height = -3.8;
    return height - 0.5;
};

function BharatiFacilities({ viewMode, domeConfig = DEFAULT_DOME_CONFIG, pipeTarget = DEFAULT_PIPE_TARGET, activeCategory }) {
    const [activeDot, setActiveDot] = useState(null);
    const isEnergyHighlight = activeCategory === "Energy";
    const dome2Ref = useRef();

    useFrame((state) => {
        if (dome2Ref.current) {
            dome2Ref.current.emissiveIntensity = isEnergyHighlight
                ? 0.5 + ((Math.sin(state.clock.elapsedTime * 2.5) + 1) / 2) * 2.0
                : 0;
        }
    });

    useEffect(() => {
        const handleClose = () => setActiveDot(null);
        window.addEventListener("close-popovers", handleClose);
        return () => window.removeEventListener("close-popovers", handleClose);
    }, []);

    const dome1X = domeConfig?.d1X ?? DEFAULT_DOME_CONFIG.d1X;
    const dome1Z = domeConfig?.d1Z ?? DEFAULT_DOME_CONFIG.d1Z;
    const dome1Y = Math.max(SEA_LEVEL + 0.6, getTerrainHeight(dome1X, dome1Z));
    const dome2X = domeConfig?.d2X ?? DEFAULT_DOME_CONFIG.d2X;
    const dome2Z = domeConfig?.d2Z ?? DEFAULT_DOME_CONFIG.d2Z;
    const dome2Y = Math.max(SEA_LEVEL + 0.6, getTerrainHeight(dome2X, dome2Z));
    const targetX = pipeTarget?.x ?? DEFAULT_PIPE_TARGET.x;
    const targetZ = pipeTarget?.z ?? DEFAULT_PIPE_TARGET.z;

    const pipeCurves = useMemo(() => {
        const p1Start = new THREE.Vector3(dome1X, dome1Y, dome1Z);
        const p1End = new THREE.Vector3(dome2X, dome2Y, dome2Z);
        const p1Mid = new THREE.Vector3().addVectors(p1Start, p1End).multiplyScalar(0.5);
        p1Mid.x -= 2;
        p1Mid.y = Math.max(SEA_LEVEL + 0.4, getTerrainHeight(p1Mid.x, p1Mid.z) + 0.15);
        const curve1 = new THREE.CatmullRomCurve3([p1Start, p1Mid, p1End]);

        const p2Start = new THREE.Vector3(dome2X, dome2Y, dome2Z);
        const p2End = new THREE.Vector3(targetX, getTerrainHeight(targetX, targetZ), targetZ);
        const p2Mid = new THREE.Vector3().addVectors(p2Start, p2End).multiplyScalar(0.5);
        p2Mid.x += 1.5;
        p2Mid.y = Math.max(SEA_LEVEL + 0.4, getTerrainHeight(p2Mid.x, p2Mid.z) + 0.15);
        const curve2 = new THREE.CatmullRomCurve3([p2Start, p2Mid, p2End]);

        return { curve1, curve2 };
    }, [dome1X, dome1Y, dome1Z, dome2X, dome2Y, dome2Z, targetX, targetZ]);

    const fuelPos = [14.5, getTerrainHeight(14.5, -12), -12];

    return (
        <group>
            {/* Observatory Alpha */}
            <group position={[dome1X, dome1Y, dome1Z]}>
                <mesh position={[0, -0.2, 0]} receiveShadow>
                    <cylinderGeometry args={[2.7, 2.9, 0.5, 24]} />
                    <meshStandardMaterial color="#475569" roughness={0.85} />
                </mesh>
                <mesh castShadow receiveShadow>
                    <sphereGeometry args={[2.5, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2]} />
                    <meshStandardMaterial color="#ffffff" metalness={0.1} roughness={0.2} />
                </mesh>
                {viewMode === "xray" && (
                    <Html position={[0, 2.8, 0]} center zIndexRange={[100, 0]}>
                        <div className="relative flex items-center justify-center cursor-pointer group" onClick={(e) => { e.stopPropagation(); setActiveDot((prev) => (prev === "dome1" ? null : "dome1")); }}>
                            <div className={`w-1.5 h-1.5 rounded-full ${activeDot === "dome1" ? "bg-cyan-400 scale-150" : "bg-white/90"} shadow-[0_0_8px_rgba(255,255,255,1)] group-hover:scale-150 group-hover:bg-white transition-all`} />
                            {activeDot === "dome1" && (
                                <div className="absolute bottom-5 left-1/2 -translate-x-1/2 w-40 bg-slate-900/90 backdrop-blur-md border border-white/20 p-3 rounded-lg shadow-xl text-white pointer-events-none transition-all animate-in fade-in zoom-in-95 duration-200">
                                    <h3 className="text-[0.6rem] font-bold text-cyan-400 mb-1 uppercase tracking-wider">Observatory Alpha</h3>
                                    <div className="flex flex-col gap-1 text-[0.55rem] text-slate-300">
                                        <div className="flex justify-between"><span>Status:</span> <span className="text-emerald-400">Active</span></div>
                                        <div className="flex justify-between"><span>System:</span> <span>Life Support</span></div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </Html>
                )}
            </group>

            {/* Observatory Beta */}
            <group position={[dome2X, dome2Y, dome2Z]}>
                <mesh position={[0, -0.2, 0]} receiveShadow>
                    <cylinderGeometry args={[3.4, 3.6, 0.5, 24]} />
                    <meshStandardMaterial color="#475569" roughness={0.85} />
                </mesh>
                <mesh castShadow receiveShadow>
                    <sphereGeometry args={[3.2, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2]} />
                    <meshStandardMaterial ref={dome2Ref} color={isEnergyHighlight ? "#06b6d4" : "#ffffff"} metalness={0.1} roughness={0.2} emissive={isEnergyHighlight ? "#0891b2" : "#000000"} emissiveIntensity={isEnergyHighlight ? 1.5 : 0} />
                </mesh>
                {viewMode === "xray" && (
                    <Html position={[0, 3.5, 0]} center zIndexRange={[100, 0]}>
                        <div className="relative flex items-center justify-center cursor-pointer group" onClick={(e) => { e.stopPropagation(); setActiveDot((prev) => (prev === "dome2" ? null : "dome2")); }}>
                            <div className={`w-1.5 h-1.5 rounded-full ${activeDot === "dome2" ? "bg-cyan-400 scale-150" : "bg-white/90"} shadow-[0_0_8px_rgba(255,255,255,1)] group-hover:scale-150 group-hover:bg-white transition-all`} />
                            {activeDot === "dome2" && (
                                <div className="absolute bottom-5 left-1/2 -translate-x-1/2 w-40 bg-slate-900/90 backdrop-blur-md border border-white/20 p-3 rounded-lg shadow-xl text-white pointer-events-none transition-all animate-in fade-in zoom-in-95 duration-200">
                                    <h3 className="text-[0.6rem] font-bold text-cyan-400 mb-1 uppercase tracking-wider">Observatory Beta</h3>
                                    <div className="flex flex-col gap-1 text-[0.55rem] text-slate-300">
                                        <div className="flex justify-between"><span>Status:</span> <span className="text-emerald-400">Active</span></div>
                                        <div className="flex justify-between"><span>System:</span> <span>Power Gen</span></div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </Html>
                )}
            </group>

            {/* Arctic Fuel Farm */}
            <group position={fuelPos} rotation={[0, Math.PI / 5, 0]}>
                <mesh position={[0, 0.08, 0]} receiveShadow>
                    <boxGeometry args={[3.8, 0.16, 2.8]} />
                    <meshStandardMaterial color="#334155" roughness={0.9} />
                </mesh>
                {[-0.65, 0.65].map((zOff, i) => (
                    <mesh key={`ftank-${i}`} position={[0, 0.65, zOff]} rotation={[0, 0, Math.PI / 2]} castShadow>
                        <capsuleGeometry args={[0.42, 2.0, 12, 24]} />
                        <meshStandardMaterial
                            color={isEnergyHighlight ? "#06b6d4" : "#ea580c"}
                            roughness={0.5}
                            metalness={0.35}
                            emissive={isEnergyHighlight ? "#0891b2" : "#000000"}
                            emissiveIntensity={isEnergyHighlight ? 1.0 : 0}
                        />
                    </mesh>
                ))}
            </group>

            <mesh castShadow>
                <tubeGeometry args={[pipeCurves.curve1, 64, 0.02, 8, false]} />
                <meshStandardMaterial color="#64748b" metalness={0.8} roughness={0.3} />
            </mesh>
            <mesh castShadow>
                <tubeGeometry args={[pipeCurves.curve2, 64, 0.02, 8, false]} />
                <meshStandardMaterial color="#64748b" metalness={0.8} roughness={0.3} />
            </mesh>
        </group>
    );
}

function BharatiTerrain({
    viewMode,
    domeConfig,
    pipeTarget,
    activeCategory,
    windSpeed = 20,
    windDirectionDeg = 0,
    thawFactor = 0.25,
    sunElevation = 0.8,
    isFullscreen = false,
}) {
    const isEnvHighlight = activeCategory === "Environment";
    const isLogisticsHighlight = activeCategory === "Logistics";
    const [activeLandmark, setActiveLandmark] = useState(null);
    const logisticsRefs = useRef([]);
    const terrainMeshRef = useRef();

    useEffect(() => {
        const handleClose = () => setActiveLandmark(null);
        window.addEventListener("close-popovers", handleClose);
        return () => window.removeEventListener("close-popovers", handleClose);
    }, []);

    useFrame((state) => {
        const targetIntensity = isLogisticsHighlight ? 0.5 + ((Math.sin(state.clock.elapsedTime * 2.5) + 1) / 2) * 2.0 : 0;
        logisticsRefs.current.forEach((ref) => { if (ref) ref.emissiveIntensity = targetIntensity; });
    });

    const { geometry, baseColors } = useMemo(() => {
        const geo = new THREE.PlaneGeometry(500, 500, 256, 256);
        geo.rotateX(-Math.PI / 2);
        const pos = geo.attributes.position;
        const colors = [];
        const colorRockDark = new THREE.Color("#4f3e31");
        const colorRockWarm = new THREE.Color("#7a5f47");
        const colorSnow = new THREE.Color("#e2e8f0");
        const colorIce = new THREE.Color("#7dd3fc");

        for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const z = pos.getZ(i);
            const finalHeight = getTerrainHeight(x, z);
            pos.setY(i, finalHeight);
            const noise = Math.sin(x * 0.45) * Math.cos(z * 0.45) * 0.55 + Math.sin(x * 0.15 + z * 0.12) * 0.45;
            if (finalHeight <= SEA_LEVEL - 0.1) {
                colors.push(colorIce.r, colorIce.g, colorIce.b);
            } else if (noise < -0.22) {
                colors.push(colorSnow.r, colorSnow.g, colorSnow.b);
            } else if (noise > 0.22) {
                colors.push(colorRockWarm.r, colorRockWarm.g, colorRockWarm.b);
            } else {
                colors.push(colorRockDark.r, colorRockDark.g, colorRockDark.b);
            }
        }
        const base = new Float32Array(colors);
        geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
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

    const containers = useMemo(() => {
        const items = [];
        const colors = ["#1e3a8a", "#dc2626", "#166534", "#f97316"];
        const minX = 9, maxX = 16, minZ = -5, maxZ = 15;
        let seed = 500;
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
                    if (Math.hypot(existing.x - x, existing.z - z) < 2.5) {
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

    const heliportY = getTerrainHeight(HELIPORT_POS.x, HELIPORT_POS.z);
    const isNight = sunElevation < 0.35;

    return (
        <group>
            <mesh ref={terrainMeshRef} geometry={geometry} receiveShadow>
                <meshStandardMaterial vertexColors roughness={0.9} metalness={0.1} color={isEnvHighlight ? "#334155" : "#ffffff"} />
            </mesh>
            {isEnvHighlight && (
                <mesh geometry={geometry}>
                    <meshStandardMaterial color="#06b6d4" emissive="#0891b2" emissiveIntensity={0.5} wireframe transparent opacity={0.3} />
                </mesh>
            )}

            {/* Animated Coastal Water / Sea-Ice Interface (Thala Fjord, Quilty Bay, Prydz Bay) */}
            <WaterIceSurface
                position={[0, SEA_LEVEL, 0]}
                args={[600, 600, 72, 72]}
                windSpeed={windSpeed}
                thawFactor={thawFactor}
                sunElevation={sunElevation}
            />

            {/* Bharati Heliport */}
            <Helipad position={[HELIPORT_POS.x, heliportY, HELIPORT_POS.z]} sunElevation={sunElevation} />

            {/* Exterior Station Floodlights during Polar Night */}
            {isNight && (
                <>
                    <pointLight position={[-7, 5, 5]} color="#fef08a" intensity={3.5} distance={24} />
                    <pointLight position={[7, 5, -5]} color="#bae6fd" intensity={3.0} distance={24} />
                </>
            )}

            {containers.map((item, i) => (
                <group key={`b-container-${i}`} position={[item.x, item.y, item.z]} rotation={[0, item.rot, 0]}>
                    <mesh castShadow receiveShadow>
                        <boxGeometry args={[0.7, 0.5, 1.8, 4, 1, 10]} />
                        <meshStandardMaterial ref={(el) => (logisticsRefs.current[i] = el)} color={isLogisticsHighlight ? "#06b6d4" : item.color} roughness={0.9} metalness={0.1} emissive={isLogisticsHighlight ? "#0891b2" : "#000000"} emissiveIntensity={isLogisticsHighlight ? 1.5 : 0} />
                    </mesh>
                    <mesh>
                        <boxGeometry args={[0.701, 0.501, 1.801, 4, 1, 10]} />
                        <meshBasicMaterial color={isLogisticsHighlight ? "#22d3ee" : "#1e293b"} wireframe transparent opacity={isLogisticsHighlight ? 0.8 : 0.15} />
                    </mesh>
                </group>
            ))}

            <BharatiFacilities viewMode={viewMode} domeConfig={domeConfig} pipeTarget={pipeTarget} activeCategory={activeCategory} />

            {/* Interactive Full-Screen Spatial Landmark Pins */}
            {isFullscreen && viewMode === "normal" && (
                <>
                    <LandmarkPin
                        id="thala-fjord"
                        position={[-48, SEA_LEVEL + 2.2, 76]}
                        label="Thala Fjord"
                        detail="Deep coastal fjord bordering the far-left of Bharati's Larsemann Hills promontory."
                        accent="sky"
                        activeId={activeLandmark}
                        onToggle={setActiveLandmark}
                    />
                    <LandmarkPin
                        id="quilty-bay"
                        position={[-32, SEA_LEVEL + 2.2, -32]}
                        label="Quilty Bay"
                        detail="Enclosed coastal bay bordering the right side of the Larsemann Hills promontory."
                        accent="sky"
                        activeId={activeLandmark}
                        onToggle={setActiveLandmark}
                    />
                    <LandmarkPin
                        id="bharati-heliport"
                        position={[HELIPORT_POS.x, heliportY + 2.2, HELIPORT_POS.z]}
                        label="Bharati Heliport"
                        detail="Coastal rotorcraft pad for expedition cargo and ship-to-shore transfers."
                        accent="amber"
                        activeId={activeLandmark}
                        onToggle={setActiveLandmark}
                    />
                    <LandmarkPin
                        id="bharati-fuel"
                        position={[14.5, getTerrainHeight(14.5, -12) + 2.4, -12]}
                        label="Arctic Fuel Farm"
                        detail="Containment-bermed fuel storage supplying Bharati's CHP power plant."
                        accent="emerald"
                        activeId={activeLandmark}
                        onToggle={setActiveLandmark}
                    />
                    <LandmarkPin
                        id="bharati-generator"
                        position={[
                            domeConfig?.d2X ?? DEFAULT_DOME_CONFIG.d2X,
                            Math.max(SEA_LEVEL + 0.6, getTerrainHeight(domeConfig?.d2X ?? DEFAULT_DOME_CONFIG.d2X, domeConfig?.d2Z ?? DEFAULT_DOME_CONFIG.d2Z)) + 3.8,
                            domeConfig?.d2Z ?? DEFAULT_DOME_CONFIG.d2Z,
                        ]}
                        label="Main Generator"
                        detail="Observatory Beta power generation hub and primary station energy distribution node."
                        accent="cyan"
                        activeId={activeLandmark}
                        onToggle={setActiveLandmark}
                    />
                    <LandmarkPin
                        id="bharati-logistics"
                        position={[12.5, getTerrainHeight(12.5, 5) + 1.8, 5]}
                        label="Logistics Containers"
                        detail="Coastal expedition cargo and modular supply container yard."
                        accent="amber"
                        activeId={activeLandmark}
                        onToggle={setActiveLandmark}
                    />
                </>
            )}
        </group>
    );
}

export default function BharatiEnvironment({
    isDay = false,
    viewMode,
    domeConfig = DEFAULT_DOME_CONFIG,
    pipeTarget = DEFAULT_PIPE_TARGET,
    activeCategory,
    windSpeed = 20,
    windDirectionDeg = 0,
    thawFactor,
    sunElevation,
    isFullscreen = false,
}) {
    const resolvedSun = sunElevation !== undefined ? sunElevation : (isDay ? 0.85 : 0.1);
    // 6-month Antarctic season: Austral Summer (isDay=true) -> open coastal water; Polar Winter -> frozen sea ice
    const resolvedThaw = thawFactor !== undefined ? thawFactor : (isDay ? 0.78 : 0.04);
    return (
        <>
            {resolvedSun < 0.45 && <Stars radius={100} depth={50} count={4000} factor={4} saturation={0} fade speed={1} />}
            <Environment preset={resolvedSun >= 0.45 ? "city" : "night"} />
            <BharatiTerrain
                viewMode={viewMode}
                domeConfig={domeConfig}
                pipeTarget={pipeTarget}
                activeCategory={activeCategory}
                windSpeed={windSpeed}
                windDirectionDeg={windDirectionDeg}
                thawFactor={resolvedThaw}
                sunElevation={resolvedSun}
                isFullscreen={isFullscreen}
            />
        </>
    );
}
