/* eslint-disable no-unused-vars */
/* eslint-disable react-hooks/immutability */
import React, { useMemo, Suspense, useEffect, useState, useRef } from "react";
import { createPortal } from "react-dom";
import {
    Navigation,
    Thermometer,
    Gauge,
    Loader2,
    X,
    Layers,
    Wind,
    CloudSnow,
    Sun,
    Moon,
    Sliders,
    Volume2,
    VolumeX,
    ChevronDown,
    Sparkles,
    RotateCcw,
    MapPin,
    Snowflake,
} from "lucide-react";
import { Canvas, useFrame } from "@react-three/fiber";
import { useGLTF, OrbitControls, Html, Center } from "@react-three/drei";
import * as THREE from "three";
import MaitriEnvironment from "./MaitriEnvironment";
import BharatiEnvironment from "./BharatiEnvironment";
import MaitriXray from "./MaitriXray";
import BharatiXray from "./BharatiXray";
import { SnowParticles, AuroraAustralis } from "./TopologyEffects";
import { TopologyAudioEngine } from "./topologyAudio";

const STATUS_COLORS = {
    ok: "#10b981", warn: "#f59e0b", warning: "#f59e0b", danger: "#ef4444",
    operational: "#10b981", nominal: "#10b981", fault: "#ef4444",
    maintenance: "#f59e0b", offline: "#64748b",
};

const LEGEND_LABELS = {
    operational: "Online", warning: "Warning", danger: "Critical", offline: "Offline",
};

const STATION_LAYOUTS = {
    Maitri: [
        { id: "MOD-LQ-001", key: "living_quarters", short: "LQ", name: "Living Quarters" },
        { id: "MOD-LAB-001", key: "main_lab", short: "LAB", name: "Main Lab" },
        { id: "MOD-STORAGE-001", key: "storage_module", short: "STR", name: "Storage Bay" },
        { id: "HVAC-001", key: "hvac", short: "HVAC", name: "Climate Control" },
    ],
    Bharati: [
        { id: "MOD-LQ-001", key: "living_quarters", short: "LQ", name: "Living Quarters" },
        { id: "MOD-LAB-001", key: "main_lab", short: "LAB", name: "Main Lab" },
        { id: "MOD-STORAGE-001", key: "storage_module", short: "STR", name: "Storage Bay" },
        { id: "HVAC-001", key: "hvac", short: "HVAC", name: "Climate Control" },
    ],
};

const CAMERA_CONFIGS = {
    Bharati: { position: [14, 10, 14], fov: 45 },
    Maitri: { position: [10, 8, 10], fov: 45 },
};

const MAITRI_PARTITION_CONFIG = {
    height: 0.11, y: -0.1, rotY: 0,
    lwX: -0.43, lwZ: -0.07, lwThick: 0.13, lwLen: 0.44,
    rwX: 0.42, rwZ: -0.06, rwThick: 0.16, rwLen: 0.44,
    spX: 0, spZ: 0.23, spLen: 1, spThick: 0.16,
};

const BHARATI_PARTITION_CONFIG = {
    upX: 0.00, upY: 0.06, upZ: 0.00, upW: 0.99, upH: 0.10, upD: 0.62,
    lowX: 0.10, lowY: -0.09, lowZ: 0.00, lowW: 0.66, lowH: 0.20, lowD: 0.52,
};

const MAITRI_PIPE_TARGET = { x: -6.00, z: -3.40 };
const BHARATI_PIPE_TARGET = { x: 5.10, z: -3.20 };
const BHARATI_DOME_CONFIG = { d1X: -22.30, d1Z: -10.10, d2X: 1.60, d2Z: -21.30 };

const COMPASS_DEGREES = {
    N: 0, NNE: 22.5, NE: 45, ENE: 67.5,
    E: 90, ESE: 112.5, SE: 135, SSE: 157.5,
    S: 180, SSW: 202.5, SW: 225, WSW: 247.5,
    W: 270, WNW: 292.5, NW: 315, NNW: 337.5,
};

const parseWindDirectionDeg = (val) => {
    if (typeof val === "number" && !Number.isNaN(val)) return ((val % 360) + 360) % 360;
    if (typeof val === "string") {
        const upper = val.trim().toUpperCase();
        if (upper in COMPASS_DEGREES) return COMPASS_DEGREES[upper];
        const parsed = Number(upper);
        if (!Number.isNaN(parsed)) return ((parsed % 360) + 360) % 360;
    }
    return 157;
};

const formatVal = (val, decimals = 1) => {
    const num = Number(val);
    return val === undefined || val === null || Number.isNaN(num) ? (0).toFixed(decimals) : num.toFixed(decimals);
};

/**
 * Computes smooth day-by-day Antarctic seasonal freeze/thaw and snowfall
 * across the 6-month day (Sep 21 - Mar 20) and 6-month polar night (Mar 21 - Sep 20).
 */
const getAntarcticSeasonalState = (date = new Date()) => {
    const startOfYear = new Date(date.getFullYear(), 0, 0);
    const dayOfYear = Math.floor((date - startOfYear) / 86400000);
    // +1 at peak Austral Summer (Dec 21, day ~355), -1 at peak Polar Winter (Jun 21, day ~172)
    const seasonPhase = Math.cos(((dayOfYear - 355) / 365) * Math.PI * 2);

    // Smooth day-by-day freeze/thaw: frozen (~0.02) in Polar Night, transitions around equinoxes, open water (~0.92) in mid-summer
    const t = Math.max(0, Math.min(1, (seasonPhase + 0.18) / 0.75));
    const smoothThaw = t * t * (3 - 2 * t);
    const seasonalThaw = 0.02 + smoothThaw * 0.9;

    // Snowfall: light (0.08 - 0.16) during 6-month day, heavier (0.42 - 0.58) during winter / Polar Night
    const winterFactor = (1 - seasonPhase) / 2; // 0 in peak summer, 1 in peak winter
    const seasonalSnow = 0.08 + winterFactor * 0.48;

    return { seasonalThaw, seasonalSnow };
};

const extractModuleTemp = (m) => {
    const raw = m?.thermal_management?.indoor_temperature_c ?? m?.indoor_temperature_c ?? m?.temperature;
    const num = Number(raw);
    return raw !== undefined && raw !== null && !Number.isNaN(num) ? num : null;
};

/**
 * Drives camera micro-shake during extreme katabatic gales and updates spatial Web Audio.
 */
function SceneEffectsController({ windSpeed, audioRef }) {
    const prevOffset = useRef(new THREE.Vector3(0, 0, 0));

    useFrame(({ camera, clock }) => {
        // Remove previous frame's shake offset so OrbitControls remains clean
        camera.position.sub(prevOffset.current);
        prevOffset.current.set(0, 0, 0);

        // Apply katabatic wind buffeting above 55 km/h
        if (windSpeed > 55) {
            const intensity = Math.min(1, (windSpeed - 55) / 100);
            const t = clock.elapsedTime;
            const shakeX = (Math.sin(t * 29.0) * 0.6 + Math.sin(t * 47.0) * 0.4) * 0.11 * intensity;
            const shakeY = (Math.cos(t * 33.0) * 0.6 + Math.sin(t * 53.0) * 0.4) * 0.08 * intensity;
            prevOffset.current.set(shakeX, shakeY, 0);
            camera.position.add(prevOffset.current);
        }

        // Update Web Audio engine with wind speed & proximity to main building
        if (audioRef?.current) {
            const dist = camera.position.length();
            audioRef.current.update({ windSpeed, cameraDistance: dist });
        }
    });

    return null;
}

function Model({ url, viewMode = "normal", isMaitri = false, isBharati = false, outsideTemp, activeCategory, moduleTemps }) {
    const { scene } = useGLTF(url);
    const clonedScene = useMemo(() => scene.clone(), [scene]);
    const isInfra = activeCategory === "Infrastructure";
    const pulseMaterials = useMemo(() => [], []);

    useEffect(() => {
        pulseMaterials.length = 0;
        const createdMaterials = [];
        clonedScene.traverse((node) => {
            if (node.isMesh) {
                if (node.userData.originalMaterial === undefined) {
                    node.userData.originalMaterial = node.material;
                }
                if (viewMode === "xray") {
                    const mat = new THREE.MeshStandardMaterial({
                        color: new THREE.Color(isInfra ? 0x06b6d4 : 0x44aaff),
                        transparent: true,
                        opacity: isInfra ? 0.8 : 0.25,
                        wireframe: !isInfra,
                        emissive: isInfra ? new THREE.Color(0x0891b2) : new THREE.Color(0x000000),
                        emissiveIntensity: isInfra ? 1.0 : 0,
                    });
                    node.material = mat;
                    createdMaterials.push(mat);
                    if (isInfra) pulseMaterials.push(mat);
                } else {
                    node.material = node.userData.originalMaterial;
                }
            }
        });
        return () => createdMaterials.forEach((m) => m.dispose());
    }, [clonedScene, viewMode, isInfra, pulseMaterials]);

    useFrame((state) => {
        if (isInfra && pulseMaterials.length > 0) {
            const pulse = (Math.sin(state.clock.elapsedTime * 2.5) + 1) / 2;
            const opac = 0.2 + pulse * 0.6;
            const emissive = 0.2 + pulse * 1.5;
            for (let i = 0; i < pulseMaterials.length; i++) {
                pulseMaterials[i].opacity = opac;
                pulseMaterials[i].emissiveIntensity = emissive;
            }
        }
    });

    return (
        <group>
            <primitive object={clonedScene} />
            {viewMode === "xray" && isMaitri && (
                <MaitriXray config={MAITRI_PARTITION_CONFIG} outsideTemp={outsideTemp} activeCategory={activeCategory} moduleTemps={moduleTemps} />
            )}
            {viewMode === "xray" && isBharati && (
                <BharatiXray config={BHARATI_PARTITION_CONFIG} outsideTemp={outsideTemp} activeCategory={activeCategory} moduleTemps={moduleTemps} />
            )}
        </group>
    );
}

function ModelLoader() {
    return (
        <Html center>
            <div className="flex items-center gap-2 px-4 py-2 bg-slate-900/90 rounded-full backdrop-blur-md shadow-lg border border-slate-700 whitespace-nowrap">
                <Loader2 className="w-4 h-4 animate-spin text-cyan-400 shrink-0" />
                <span className="text-xs font-bold font-sans text-slate-300 uppercase tracking-wider">Loading 3D Twin...</span>
            </div>
        </Html>
    );
}

export default function FullscreenTopology({ activeStation, modules = [], environment = {}, isDay, onClose }) {
    const [isSidebarVisible, setIsSidebarVisible] = useState(true);
    const [viewMode, setViewMode] = useState("normal");
    const [activeCategory, setActiveCategory] = useState(null);
    const [showLandmarks, setShowLandmarks] = useState(true);

    const liveWindSpeed = Number(environment?.windSpeed) || 24;
    const liveWindDeg = parseWindDirectionDeg(environment?.windDirection);
    const liveOutsideTemp = Number(environment?.outsideTemp) || -22;
    const defaultSun = isDay ? 0.85 : 0.12;
    const { seasonalThaw, seasonalSnow } = useMemo(() => getAntarcticSeasonalState(), []);
    const liveSnow = liveWindSpeed > 65 ? Math.max(0.65, seasonalSnow) : seasonalSnow;

    const [isSimOpen, setIsSimOpen] = useState(false);
    const simPanelRef = useRef(null);
    const [simPreset, setSimPreset] = useState("live");
    const [overrideWindSpeed, setOverrideWindSpeed] = useState(liveWindSpeed);
    const [overrideWindDeg, setOverrideWindDeg] = useState(liveWindDeg);
    const [overrideSnow, setOverrideSnow] = useState(liveSnow);
    const [overrideSun, setOverrideSun] = useState(defaultSun);
    const [overrideThaw, setOverrideThaw] = useState(seasonalThaw);

    const simWindSpeed = simPreset === "live" ? liveWindSpeed : overrideWindSpeed;
    const simWindDeg = simPreset === "live" ? liveWindDeg : overrideWindDeg;
    const simSun = simPreset === "live" ? defaultSun : overrideSun;
    const simSnow = simPreset === "live" ? liveSnow : overrideSnow;
    const simThaw = simPreset === "live" ? seasonalThaw : overrideThaw;

    const audioRef = useRef(null);
    const [isMuted, setIsMuted] = useState(true);
    const [audioVolume, setAudioVolume] = useState(0.6);
    const [isVolumeHovered, setIsVolumeHovered] = useState(false);

    useEffect(() => {
        audioRef.current = new TopologyAudioEngine();
        return () => {
            audioRef.current?.dispose();
            audioRef.current = null;
        };
    }, []);

    const applyPreset = (preset) => {
        audioRef.current?.playClick();
        setSimPreset(preset);
        if (preset === "live") {
            setOverrideWindSpeed(liveWindSpeed);
            setOverrideWindDeg(liveWindDeg);
            setOverrideSun(defaultSun);
            setOverrideSnow(liveSnow);
            setOverrideThaw(seasonalThaw);
        } else if (preset === "katabatic") {
            setOverrideWindSpeed(140); // ~75.6 knots
            setOverrideWindDeg(155);
            setOverrideSnow(0.95);
            setOverrideSun(0.45);
            setOverrideThaw(0.05);
        } else if (preset === "thaw") {
            setOverrideWindSpeed(18);
            setOverrideWindDeg(310);
            setOverrideSnow(0.02);
            setOverrideSun(0.98);
            setOverrideThaw(1.0);
        } else if (preset === "winter") {
            setOverrideWindSpeed(52);
            setOverrideWindDeg(160);
            setOverrideSnow(0.45);
            setOverrideSun(0.24);
            setOverrideThaw(0.03);
        } else if (preset === "polar_day") {
            setOverrideWindSpeed(24);
            setOverrideWindDeg(145);
            setOverrideSnow(0.10);
            setOverrideSun(0.92);
            setOverrideThaw(0.85);
        } else if (preset === "polar_night_mode") {
            setOverrideWindSpeed(42);
            setOverrideWindDeg(175);
            setOverrideSnow(0.55);
            setOverrideSun(0.06);
            setOverrideThaw(0.02);
        } else if (preset === "polar_night") {
            setOverrideWindSpeed(38);
            setOverrideWindDeg(180);
            setOverrideSnow(0.28);
            setOverrideSun(0.04);
            setOverrideThaw(0.05);
        }
    };

    const toggleMute = () => {
        const next = !isMuted;
        setIsMuted(next);
        audioRef.current?.setMuted(next);
        if (!next) {
            audioRef.current?.setVolume(audioVolume);
            audioRef.current?.playClick();
        }
    };

    const handleVolumeChange = (val) => {
        const clamped = Math.max(0, Math.min(1, Number(val)));
        setAudioVolume(clamped);
        if (clamped > 0 && isMuted) {
            setIsMuted(false);
            audioRef.current?.setMuted(false);
        } else if (clamped === 0 && !isMuted) {
            setIsMuted(true);
            audioRef.current?.setMuted(true);
        }
        audioRef.current?.setVolume(clamped);
    };

    const handleVolumeWheel = (e) => {
        e.stopPropagation();
        const delta = e.deltaY < 0 ? 0.05 : -0.05;
        handleVolumeChange(Number((audioVolume + delta).toFixed(2)));
    };

    const handleSliderWheel = (e, current, min, max, step, setter) => {
        e.stopPropagation();
        const rawDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : -e.deltaY;
        if (rawDelta === 0) return;
        const dir = rawDelta > 0 ? 1 : -1;
        const next = Math.max(min, Math.min(max, Number((current + dir * step).toFixed(4))));
        setSimPreset("custom");
        setter(next);
    };

    useEffect(() => {
        if (!isSimOpen) return;
        const handleOutside = (e) => {
            if (simPanelRef.current && !simPanelRef.current.contains(e.target)) {
                setIsSimOpen(false);
            }
        };
        const handleCanvasMiss = () => setIsSimOpen(false);
        window.addEventListener("pointerdown", handleOutside);
        window.addEventListener("close-popovers", handleCanvasMiss);
        return () => {
            window.removeEventListener("pointerdown", handleOutside);
            window.removeEventListener("close-popovers", handleCanvasMiss);
        };
    }, [isSimOpen]);

    useEffect(() => {
        const handleEsc = (e) => { if (e.key === "Escape") onClose(); };
        window.addEventListener("keydown", handleEsc);
        document.body.style.overflow = "hidden";
        return () => {
            window.removeEventListener("keydown", handleEsc);
            document.body.style.overflow = "unset";
        };
    }, [onClose]);

    const currentLayout = STATION_LAYOUTS[activeStation] || STATION_LAYOUTS.Maitri;
    const cameraSettings = CAMERA_CONFIGS[activeStation] || CAMERA_CONFIGS.Maitri;
    const modelUrl = activeStation === "Bharati" ? "/models/bharati.glb" : "/models/maitri.glb";

    // Dynamic Sky, Fog, and Lighting from Sun Elevation & Snow/Whiteout
    const { skyColor, fogColor, fogNear, fogFar, ambientInt, dirInt } = useMemo(() => {
        const nightSky = new THREE.Color("#020617");
        const duskSky = new THREE.Color("#1e293b");
        const daySky = new THREE.Color("#7dd3fc");
        const whiteoutSky = new THREE.Color("#cbd5e1");

        let sky = nightSky.clone();
        if (simSun < 0.4) {
            sky.lerp(duskSky, simSun / 0.4);
        } else {
            sky = duskSky.clone().lerp(daySky, (simSun - 0.4) / 0.6);
        }
        // Blend toward whiteout overcast when snow/blizzard is high
        sky.lerp(whiteoutSky, simSnow * 0.55);

        const fog = sky.clone().lerp(new THREE.Color("#e2e8f0"), simSnow * 0.5);
        const near = Math.max(3, 14 - simSnow * 10);
        const far = Math.max(22, 85 - simSnow * 58);

        return {
            skyColor: `#${sky.getHexString()}`,
            fogColor: `#${fog.getHexString()}`,
            fogNear: near,
            fogFar: far,
            ambientInt: 0.16 + simSun * 0.55,
            dirInt: 0.6 + simSun * 2.1,
        };
    }, [simSun, simSnow]);

    const modulesMap = useMemo(() => {
        const map = new Map();
        modules.forEach((m) => {
            if (m.module_id) map.set(m.module_id, m);
            if (m.id) map.set(m.id, m);
            if (m.name) map.set(m.name.toLowerCase(), m);
        });
        return map;
    }, [modules]);

    const moduleTemps = useMemo(() => {
        const getTemp = (keys) => {
            for (const k of keys) {
                const mod = modulesMap.get(k) || modulesMap.get(k.toLowerCase());
                const temp = extractModuleTemp(mod);
                if (temp !== null) return temp;
            }
            return null;
        };
        const lq = getTemp(["MOD-LQ-001", "living_quarters", "living quarters"]);
        return {
            lq,
            lab: getTemp(["MOD-LAB-001", "main_lab", "main lab"]),
            storage: getTemp(["MOD-STORAGE-001", "storage_module", "storage bay"]),
            hvac: getTemp(["HVAC-001", "hvac", "climate_control", "climate control"]),
        };
    }, [modulesMap]);

    const effectiveKnots = (simWindSpeed / 1.852).toFixed(0);

    return createPortal(
        <div className="fixed inset-0 z-[99999] bg-slate-950 flex flex-col font-sans animate-in fade-in duration-200">
            {/* Top HUD Bar */}
            <div className="absolute top-0 left-0 w-full p-4 sm:p-6 flex justify-between items-start z-50 pointer-events-none">
                <div className="pointer-events-auto flex flex-col items-start gap-3 drop-shadow-lg">
                    <div className="flex flex-wrap items-center gap-3">
                        <div className="relative">
                            <button
                                onClick={() => setIsSidebarVisible(!isSidebarVisible)}
                                className="flex items-center gap-2 text-xl font-bold tracking-tight text-white drop-shadow-md hover:text-cyan-300 transition-colors group bg-slate-900/60 backdrop-blur-md px-4 py-2 rounded-xl border border-white/10 shadow-lg"
                            >
                                <span>{activeStation} Topology</span>
                                <span className={`text-slate-400 group-hover:text-cyan-300 transition-transform duration-300 text-sm ${isSidebarVisible ? "rotate-180" : ""}`}>▼</span>
                            </button>
                            <div className={`absolute top-full left-0 mt-2 w-[260px] sm:w-[280px] transition-all duration-300 origin-top overflow-hidden z-[100] ${isSidebarVisible ? "opacity-100 scale-y-100" : "opacity-0 scale-y-0 pointer-events-none"}`}>
                                <div className="w-full bg-slate-900/90 dark:bg-slate-950/95 backdrop-blur-xl border border-white/20 dark:border-slate-700/50 rounded-xl p-3 shadow-2xl flex flex-col gap-3 max-h-[85vh] overflow-y-auto" style={{ scrollbarWidth: "none" }}>
                                    <div className="flex items-center justify-between bg-black/30 p-1.5 rounded-lg border border-white/10 mb-0.5">
                                        <span className="text-[0.65rem] font-bold text-slate-300">Modules Overview</span>
                                        <span className={`text-[0.6rem] font-mono px-2 py-0.5 rounded-full border ${simPreset === "live" ? "text-cyan-400 bg-cyan-900/30 border-cyan-800/50" : "text-amber-300 bg-amber-900/40 border-amber-700/60"}`}>
                                            {simPreset === "live" ? "LIVE" : "SIM"}
                                        </span>
                                    </div>
                                    <div className="flex flex-col gap-2">
                                        {currentLayout.map((config) => {
                                            const m = modulesMap.get(config.id) || modulesMap.get(config.key) || modulesMap.get(config.name.toLowerCase());
                                            const status = m?.status || "operational";
                                            const clr = STATUS_COLORS[status] || STATUS_COLORS.ok;
                                            const liveTemp = extractModuleTemp(m);
                                            const temp = liveTemp !== null ? formatVal(liveTemp, 1) : "Auto";
                                            return (
                                                <div key={config.id} className="bg-white/5 dark:bg-black/20 border border-white/10 dark:border-white/5 rounded-lg p-2 flex flex-col justify-between overflow-hidden">
                                                    <div className="flex justify-between items-start mb-2">
                                                        <div className="min-w-0 pr-2">
                                                            <h4 className="text-[0.65rem] font-bold text-white truncate drop-shadow-sm">{config.name}</h4>
                                                            <p className="text-[0.55rem] font-semibold uppercase tracking-wider mt-0.5 truncate drop-shadow-sm" style={{ color: clr }}>{status}</p>
                                                        </div>
                                                        <div className="relative flex items-center justify-center w-2.5 h-2.5 shrink-0 mt-0.5">
                                                            {(status === "danger" || status === "fault") && (
                                                                <span className="absolute w-full h-full rounded-full animate-ping opacity-50" style={{ backgroundColor: clr }} />
                                                            )}
                                                            <span className="w-full h-full rounded-full shadow-sm" style={{ backgroundColor: clr }} />
                                                        </div>
                                                    </div>
                                                    <div className="grid grid-cols-2 bg-black/30 dark:bg-black/50 rounded border border-white/5 divide-x divide-white/10 overflow-hidden">
                                                        <div className="flex items-center justify-center gap-1 p-1 whitespace-nowrap overflow-hidden">
                                                            <Thermometer className="w-3 h-3 text-slate-300 shrink-0" />
                                                            <span className="text-[0.65rem] font-mono font-semibold text-slate-100 truncate">
                                                                {temp}{temp !== "Auto" && "°C"}
                                                            </span>
                                                        </div>
                                                        <div className="flex items-center justify-center gap-1 p-1 whitespace-nowrap overflow-hidden">
                                                            <Gauge className="w-3 h-3 text-slate-300 shrink-0" />
                                                            <span className="text-[0.65rem] font-mono font-semibold text-slate-100 truncate flex items-center gap-0.5">
                                                                101.3<span className="text-[0.5rem] text-slate-400 shrink-0">kPa</span>
                                                            </span>
                                                        </div>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                    <div className="mt-1 flex flex-col gap-2 border-t border-white/10 pt-3">
                                        <div className="flex items-center justify-center gap-1.5 text-[0.65rem] font-semibold text-slate-200 bg-black/30 px-2.5 py-1.5 rounded-lg border border-white/10">
                                            <Navigation className="h-3 w-3 text-cyan-400 shrink-0" style={{ transform: `rotate(${simWindDeg}deg)` }} />
                                            <span className="whitespace-nowrap">Wind {formatVal(simWindDeg, 0)}° · {formatVal(simWindSpeed, 1)} km/h ({effectiveKnots} kt)</span>
                                        </div>
                                        <div className="grid grid-cols-2 gap-1.5 text-[0.55rem] font-semibold text-slate-200 bg-black/30 p-2 rounded-lg border border-white/10">
                                            {Object.entries(LEGEND_LABELS).map(([key, label]) => (
                                                <span key={key} className="flex items-center gap-1 whitespace-nowrap">
                                                    <span className="h-1.5 w-1.5 rounded-full shadow-sm shrink-0" style={{ backgroundColor: STATUS_COLORS[key] }} />
                                                    {label}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <span className="font-mono text-xs font-semibold text-cyan-300 bg-cyan-950/80 backdrop-blur-md px-2.5 py-1 rounded-md border border-cyan-800/50">
                            EXT {formatVal(liveOutsideTemp, 1)}°C
                        </span>
                        <div className="flex bg-black/40 backdrop-blur-md p-1 rounded-lg border border-white/10 ml-0 sm:ml-4">
                            <button
                                onClick={() => { setViewMode("normal"); setActiveCategory(null); }}
                                className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all ${viewMode === "normal" ? "bg-cyan-600 text-white shadow-lg" : "text-slate-300 hover:text-white hover:bg-white/10"}`}
                            >
                                Normal View
                            </button>
                            <button
                                onClick={() => { setViewMode("xray"); setActiveCategory(null); }}
                                className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all flex items-center gap-1.5 ${viewMode === "xray" ? "bg-cyan-600 text-white shadow-lg" : "text-slate-300 hover:text-white hover:bg-white/10"}`}
                            >
                                <Layers className="w-3.5 h-3.5" />
                                Structural Diagnostics
                            </button>
                        </div>
                    </div>
                </div>

                {/* Top-Right Controls: X-ray filters, Labels toggle, Audio Engine, Close */}
                <div className="flex items-center gap-2.5 pointer-events-auto">
                    {viewMode === "normal" && (
                        <button
                            type="button"
                            onClick={() => setShowLandmarks((v) => !v)}
                            title={showLandmarks ? "Hide Landmark Tags" : "Show Landmark Tags"}
                            className={`h-9 px-3.5 text-xs font-bold rounded-full border backdrop-blur-md transition-all shadow-lg flex items-center gap-1.5 ${showLandmarks ? "bg-cyan-600/80 text-white border-cyan-400" : "bg-slate-900/70 text-slate-300 border-white/10 hover:bg-slate-800/90 hover:text-white"}`}
                        >
                            <MapPin className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Tags</span>
                        </button>
                    )}
                    {viewMode === "xray" && (
                        <div className="hidden md:flex items-center gap-2">
                            {["Energy", "Infrastructure", "Logistics", "Environment"].map((cat) => (
                                <button
                                    key={cat}
                                    onClick={() => setActiveCategory((prev) => (prev === cat ? null : cat))}
                                    className={`h-9 px-3.5 text-xs font-bold rounded-full border backdrop-blur-md transition-all shadow-lg flex items-center gap-2 ${activeCategory === cat ? "bg-cyan-600/90 text-white border-cyan-400" : "bg-slate-900/70 text-slate-300 border-white/10 hover:bg-slate-800/90 hover:text-white"}`}
                                >
                                    <span>{cat}</span>
                                    {activeCategory === cat && <div className="w-1.5 h-1.5 rounded-full bg-white shadow-[0_0_8px_white] animate-pulse" />}
                                </button>
                            ))}
                        </div>
                    )}

                    {/* Audio Toggle & Hover/Scroll Up-Down Volume */}
                    <div
                        className="relative flex items-center"
                        onMouseEnter={() => setIsVolumeHovered(true)}
                        onMouseLeave={() => setIsVolumeHovered(false)}
                        onWheel={handleVolumeWheel}
                    >
                        <button
                            type="button"
                            onClick={toggleMute}
                            title={isMuted ? "Enable Spatial Soundscape (Scroll to adjust volume)" : `Soundscape ${Math.round(audioVolume * 100)}% (Scroll to adjust)`}
                            aria-label={isMuted ? "Unmute Audio" : "Mute Audio"}
                            className={`h-9 flex items-center justify-center gap-1.5 px-3 rounded-full backdrop-blur-md border shadow-xl transition-colors ${!isMuted ? "bg-slate-900/85 text-cyan-400 border-cyan-500/40" : "bg-slate-900/70 text-slate-400 border-white/10 hover:text-white"}`}
                        >
                            {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                            {!isMuted && (
                                <span className="text-[11px] font-mono font-bold text-cyan-300">
                                    {Math.round(audioVolume * 100)}%
                                </span>
                            )}
                        </button>

                        {isVolumeHovered && (
                            <div className="absolute top-full left-1/2 -translate-x-1/2 pt-2 z-[120]">
                                <div className="flex flex-col items-center gap-1.5 bg-slate-900/95 backdrop-blur-xl border border-white/15 rounded-xl px-2.5 py-3 shadow-2xl">
                                    <span className="text-[10px] font-mono font-bold text-cyan-300">
                                        {isMuted ? "0%" : `${Math.round(audioVolume * 100)}%`}
                                    </span>
                                    <div className="h-24 flex items-center justify-center">
                                        <input
                                            type="range"
                                            min="0"
                                            max="1"
                                            step="0.02"
                                            value={isMuted ? 0 : audioVolume}
                                            onChange={(e) => handleVolumeChange(Number(e.target.value))}
                                            aria-label="Soundscape Volume"
                                            className="w-24 -rotate-90 accent-cyan-400 cursor-pointer h-1.5"
                                        />
                                    </div>
                                    <span className="text-[9px] text-slate-400 whitespace-nowrap">Scroll ⇅</span>
                                </div>
                            </div>
                        )}
                    </div>

                    <button
                        onClick={onClose}
                        aria-label="Close Fullscreen Topology"
                        className="h-9 w-9 flex items-center justify-center bg-slate-900/70 hover:bg-slate-800/90 backdrop-blur-md text-white rounded-full transition-all border border-white/10 shadow-xl"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>
            </div>

            <div ref={simPanelRef} className="absolute bottom-4 right-4 sm:bottom-6 sm:right-6 z-50 pointer-events-auto flex flex-col items-end gap-2">
                <div
                    className={`w-[300px] sm:w-[330px] bg-slate-900/90 backdrop-blur-xl border border-white/15 rounded-2xl p-4 shadow-2xl text-slate-100 flex flex-col gap-3.5 origin-bottom-right transition-all duration-300 ease-out ${
                        isSimOpen
                            ? "opacity-100 scale-100 translate-y-0"
                            : "opacity-0 scale-95 translate-y-3 pointer-events-none"
                    }`}
                >
                    <div className="flex items-center justify-between border-b border-white/10 pb-2">
                        <div className="flex items-center gap-2">
                            <Sliders className="w-4 h-4 text-cyan-400" />
                            <span className="text-xs font-bold uppercase tracking-wider text-white">What-If Simulator</span>
                        </div>
                        <button
                            type="button"
                            onClick={() => applyPreset("live")}
                            className="flex items-center gap-1 text-[10px] font-semibold text-cyan-300 hover:text-cyan-200 bg-cyan-950/60 px-2 py-0.5 rounded border border-cyan-700/40"
                        >
                            <RotateCcw className="w-3 h-3" />
                            Live Sync
                        </button>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                            <button
                                type="button"
                                onClick={() => applyPreset("katabatic")}
                                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold border transition-all flex items-center justify-center gap-1.5 ${simPreset === "katabatic" ? "bg-rose-600/80 border-rose-400 text-white shadow-lg" : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"}`}
                            >
                                <Wind className="w-3.5 h-3.5 shrink-0" />
                                <span>Katabatic</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => applyPreset("thaw")}
                                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold border transition-all flex items-center justify-center gap-1.5 ${simPreset === "thaw" ? "bg-amber-600/80 border-amber-400 text-white shadow-lg" : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"}`}
                            >
                                <Sun className="w-3.5 h-3.5 shrink-0" />
                                <span>Summer Thaw</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => applyPreset("winter")}
                                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold border transition-all flex items-center justify-center gap-1.5 ${simPreset === "winter" ? "bg-sky-600/80 border-sky-400 text-white shadow-lg" : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"}`}
                            >
                                <Snowflake className="w-3.5 h-3.5 shrink-0" />
                                <span>Austral Winter</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => applyPreset("polar_night")}
                                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold border transition-all flex items-center justify-center gap-1.5 ${simPreset === "polar_night" ? "bg-indigo-600/80 border-indigo-400 text-white shadow-lg" : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"}`}
                            >
                                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                                <span>Polar Aurora</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => applyPreset("polar_day")}
                                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold border transition-all flex items-center justify-center gap-1.5 ${simPreset === "polar_day" ? "bg-cyan-600/80 border-cyan-400 text-white shadow-lg" : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"}`}
                            >
                                <Sun className="w-3.5 h-3.5 shrink-0" />
                                <span>Polar Day</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => applyPreset("polar_night_mode")}
                                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold border transition-all flex items-center justify-center gap-1.5 ${simPreset === "polar_night_mode" ? "bg-slate-600/90 border-slate-400 text-white shadow-lg" : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"}`}
                            >
                                <Moon className="w-3.5 h-3.5 shrink-0" />
                                <span>Polar Night</span>
                            </button>
                        </div>

                        {/* Custom Parameter Sliders (supports drag + horizontal/wheel scroll) */}
                        <div className="flex flex-col gap-1.5 text-[11px]">
                            <label
                                onWheel={(e) => handleSliderWheel(e, simWindSpeed, 0, 165, 5, setOverrideWindSpeed)}
                                className="flex flex-col gap-1 rounded-lg px-2 py-1 hover:bg-white/5 transition-colors cursor-ew-resize"
                                title="Drag or scroll to adjust Wind Speed"
                            >
                                <div className="flex justify-between text-slate-300">
                                    <span className="flex items-center gap-1.5"><Wind className="w-3 h-3 text-cyan-400" /> Wind Speed</span>
                                    <span className="font-mono text-cyan-300 font-semibold">{formatVal(simWindSpeed, 0)} km/h ({effectiveKnots} kt)</span>
                                </div>
                                <input
                                    type="range"
                                    min="0"
                                    max="165"
                                    step="1"
                                    value={simWindSpeed}
                                    aria-label="Wind Speed"
                                    onChange={(e) => { setSimPreset("custom"); setOverrideWindSpeed(Number(e.target.value)); }}
                                    className="w-full accent-cyan-400 cursor-pointer h-1.5"
                                />
                            </label>

                            <label
                                onWheel={(e) => handleSliderWheel(e, simWindDeg, 0, 360, 10, setOverrideWindDeg)}
                                className="flex flex-col gap-1 rounded-lg px-2 py-1 hover:bg-white/5 transition-colors cursor-ew-resize"
                                title="Drag or scroll to adjust Wind Direction"
                            >
                                <div className="flex justify-between text-slate-300">
                                    <span className="flex items-center gap-1.5"><Navigation className="w-3 h-3 text-cyan-400" /> Wind Direction</span>
                                    <span className="font-mono text-cyan-300 font-semibold">{formatVal(simWindDeg, 0)}°</span>
                                </div>
                                <input
                                    type="range"
                                    min="0"
                                    max="360"
                                    step="5"
                                    value={simWindDeg}
                                    aria-label="Wind Direction"
                                    onChange={(e) => { setSimPreset("custom"); setOverrideWindDeg(Number(e.target.value)); }}
                                    className="w-full accent-cyan-400 cursor-pointer h-1.5"
                                />
                            </label>

                            <label
                                onWheel={(e) => handleSliderWheel(e, simSnow, 0, 1, 0.04, setOverrideSnow)}
                                className="flex flex-col gap-1 rounded-lg px-2 py-1 hover:bg-white/5 transition-colors cursor-ew-resize"
                                title="Drag or scroll to adjust Snowfall / Whiteout"
                            >
                                <div className="flex justify-between text-slate-300">
                                    <span className="flex items-center gap-1.5"><CloudSnow className="w-3 h-3 text-cyan-400" /> Snow / Whiteout</span>
                                    <span className="font-mono text-cyan-300 font-semibold">{Math.round(simSnow * 100)}%</span>
                                </div>
                                <input
                                    type="range"
                                    min="0"
                                    max="1"
                                    step="0.02"
                                    value={simSnow}
                                    aria-label="Snowfall Intensity"
                                    onChange={(e) => { setSimPreset("custom"); setOverrideSnow(Number(e.target.value)); }}
                                    className="w-full accent-cyan-400 cursor-pointer h-1.5"
                                />
                            </label>

                            <label
                                onWheel={(e) => handleSliderWheel(e, simSun, 0, 1, 0.04, setOverrideSun)}
                                className="flex flex-col gap-1 rounded-lg px-2 py-1 hover:bg-white/5 transition-colors cursor-ew-resize"
                                title="Drag or scroll to adjust Sun Elevation"
                            >
                                <div className="flex justify-between text-slate-300">
                                    <span className="flex items-center gap-1.5"><Moon className="w-3 h-3 text-cyan-400" /> Sun Elevation</span>
                                    <span className="font-mono text-cyan-300 font-semibold">{Math.round(simSun * 100)}%</span>
                                </div>
                                <input
                                    type="range"
                                    min="0"
                                    max="1"
                                    step="0.02"
                                    value={simSun}
                                    aria-label="Sun Elevation"
                                    onChange={(e) => { setSimPreset("custom"); setOverrideSun(Number(e.target.value)); }}
                                    className="w-full accent-cyan-400 cursor-pointer h-1.5"
                                />
                            </label>
                    </div>
                </div>

                <button
                    type="button"
                    onClick={() => { audioRef.current?.playClick(); setIsSimOpen((v) => !v); }}
                    className="flex items-center gap-2 px-4 py-2 rounded-full bg-slate-900/80 hover:bg-slate-800/95 backdrop-blur-md border border-white/15 text-xs font-bold text-white shadow-2xl transition-all"
                >
                    <Sliders className="w-3.5 h-3.5 text-cyan-400" />
                    <span>What-If Simulator</span>
                    <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${isSimOpen ? "rotate-180" : ""}`} />
                </button>
            </div>

            <div className="absolute inset-0 w-full h-full z-10">
                <Canvas
                    key={`fs-${activeStation}`}
                    dpr={[1, 1.5]}
                    camera={cameraSettings}
                    onPointerMissed={() => window.dispatchEvent(new Event("close-popovers"))}
                >
                    <color attach="background" args={[skyColor]} />
                    <fog attach="fog" args={[fogColor, fogNear, fogFar]} />
                    <ambientLight intensity={ambientInt} />
                    <directionalLight position={[10, 20, 10]} intensity={dirInt} color={simSun >= 0.4 ? "#ffffff" : "#cceeff"} />

                    <SceneEffectsController windSpeed={simWindSpeed} audioRef={audioRef} />
                    <SnowParticles windSpeed={simWindSpeed} windDirectionDeg={simWindDeg} snowIntensity={simSnow} />
                    <AuroraAustralis sunElevation={simSun} />

                    <Suspense fallback={<ModelLoader />}>
                        {activeStation === "Bharati" ? (
                            <BharatiEnvironment
                                isDay={simSun >= 0.45}
                                viewMode={viewMode}
                                domeConfig={BHARATI_DOME_CONFIG}
                                pipeTarget={BHARATI_PIPE_TARGET}
                                activeCategory={activeCategory}
                                windSpeed={simWindSpeed}
                                windDirectionDeg={simWindDeg}
                                thawFactor={simThaw}
                                sunElevation={simSun}
                                isFullscreen={showLandmarks}
                            />
                        ) : (
                            <MaitriEnvironment
                                isDay={simSun >= 0.45}
                                pipeTarget={MAITRI_PIPE_TARGET}
                                viewMode={viewMode}
                                activeCategory={activeCategory}
                                windSpeed={simWindSpeed}
                                windDirectionDeg={simWindDeg}
                                thawFactor={simThaw}
                                sunElevation={simSun}
                                isFullscreen={showLandmarks}
                            />
                        )}
                        <group scale={14.45} position={[0, 0.5, 0]}>
                            <Center>
                                <Model
                                    key={modelUrl}
                                    url={modelUrl}
                                    viewMode={viewMode}
                                    isMaitri={activeStation === "Maitri"}
                                    isBharati={activeStation === "Bharati"}
                                    outsideTemp={liveOutsideTemp}
                                    activeCategory={activeCategory}
                                    moduleTemps={moduleTemps}
                                />
                            </Center>
                        </group>
                    </Suspense>
                    <OrbitControls makeDefault autoRotate autoRotateSpeed={0.3} enableDamping maxPolarAngle={Math.PI / 2 - 0.05} minDistance={2} maxDistance={200} />
                </Canvas>
            </div>
        </div>,
        document.body
    );
}
