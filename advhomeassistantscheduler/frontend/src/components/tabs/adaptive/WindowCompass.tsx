import React, { useRef, useState } from 'react';
import { Entity } from '../../../types';

interface WindowCompassProps {
    windowAzimuth: number;
    fovLeft: number;
    fovRight: number;
    minElevation?: number;
    maxElevation?: number;
    sunEntity?: Entity;
    houseRotation?: number;
    customImageUrl?: string | null;
    onChangeAzimuth: (azimuth: number) => void;
}

const DEG_TO_RAD = Math.PI / 180;

const polarToXY = (cx: number, cy: number, r: number, compassDeg: number) => {
    const rad = (compassDeg - 90) * DEG_TO_RAD;
    return {
        x: cx + r * Math.cos(rad),
        y: cy + r * Math.sin(rad),
    };
};

const describeWedge = (cx: number, cy: number, r: number, startDeg: number, spanDeg: number): string => {
    if (spanDeg <= 0) return '';
    if (spanDeg >= 360) {
        return `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`;
    }
    const start = polarToXY(cx, cy, r, startDeg);
    const end = polarToXY(cx, cy, r, startDeg + spanDeg);
    const largeArc = spanDeg > 180 ? 1 : 0;
    return `M ${cx} ${cy} L ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)} Z`;
};

const isAzimuthInFov = (sunAz: number, winAz: number, fovL: number, fovR: number): boolean => {
    if (fovL + fovR >= 360) return true;
    const start = ((winAz - fovL) % 360 + 360) % 360;
    const end = ((winAz + fovR) % 360 + 360) % 360;
    const normSun = ((sunAz % 360) + 360) % 360;
    if (start <= end) {
        return normSun >= start && normSun <= end;
    }
    return normSun >= start || normSun <= end;
};

const cardinalLabel = (deg: number): string => {
    const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    const idx = Math.round((((deg % 360) + 360) % 360) / 22.5) % 16;
    return dirs[idx];
};

export const WindowCompass: React.FC<WindowCompassProps> = ({
    windowAzimuth,
    fovLeft,
    fovRight,
    minElevation = 6,
    maxElevation = 90,
    sunEntity,
    houseRotation = 0,
    customImageUrl,
    onChangeAzimuth,
}) => {
    const svgRef = useRef<SVGSVGElement | null>(null);
    const [dragging, setDragging] = useState(false);

    const cx = 110;
    const cy = 110;
    const outerR = 82;
    const fovR = 76;

    const winAz = ((Number(windowAzimuth) || 0) % 360 + 360) % 360;
    const fL = Math.max(0, Math.min(180, Number(fovLeft) || 0));
    const fR = Math.max(0, Math.min(180, Number(fovRight) || 0));
    const fovStart = ((winAz - fL) % 360 + 360) % 360;
    const fovSpan = Math.min(360, fL + fR);

    const sunAzAttr = sunEntity?.attributes?.azimuth;
    const sunElAttr = sunEntity?.attributes?.elevation;
    const hasSun = sunAzAttr !== undefined && sunAzAttr !== null && !isNaN(Number(sunAzAttr));
    const sunAz = hasSun ? Number(sunAzAttr) : null;
    const sunEl = sunElAttr !== undefined && sunElAttr !== null && !isNaN(Number(sunElAttr)) ? Number(sunElAttr) : null;
    const sunInFov = sunAz !== null ? isAzimuthInFov(sunAz, winAz, fL, fR) : false;
    const sunEleOk = sunEl !== null ? (sunEl >= minElevation && sunEl <= maxElevation) : false;
    const sunActive = sunInFov && sunEleOk;

    const updateFromClientXY = (clientX: number, clientY: number) => {
        const svg = svgRef.current;
        if (!svg) return;
        const rect = svg.getBoundingClientRect();
        const x = ((clientX - rect.left) / rect.width) * 220;
        const y = ((clientY - rect.top) / rect.height) * 220;
        const dx = x - cx;
        const dy = y - cy;
        if (Math.hypot(dx, dy) < 8) return;
        const angle = (Math.atan2(dy, dx) * (180 / Math.PI) + 90 + 360) % 360;
        onChangeAzimuth(Math.round(angle) % 360);
    };

    const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
        updateFromClientXY(e.clientX, e.clientY);
    };

    const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
        if (!dragging) return;
        updateFromClientXY(e.clientX, e.clientY);
    };

    const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
        if (dragging) {
            setDragging(false);
            try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
        }
    };

    const dirTip = polarToXY(cx, cy, fovR - 4, winAz);
    const sunPt = sunAz !== null ? polarToXY(cx, cy, outerR + 1, sunAz) : null;

    return (
        <div style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            padding: '10px 12px',
            borderRadius: '8px',
            backgroundColor: '#0F172A',
            border: '1px solid #334155',
            userSelect: 'none',
        }}>
            <svg
                ref={svgRef}
                viewBox="0 0 220 220"
                width={200}
                height={200}
                style={{ cursor: dragging ? 'grabbing' : 'pointer', touchAction: 'none' }}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                aria-label="Interactive window azimuth compass"
            >
                <defs>
                    <clipPath id="win-compass-house-clip">
                        <circle cx={cx} cy={cy} r={46} />
                    </clipPath>
                </defs>
                {/* Outer compass ring */}
                <circle cx={cx} cy={cy} r={outerR} fill="#1E293B" stroke="#475569" strokeWidth="1.5" />
                <circle cx={cx} cy={cy} r={54} fill="none" stroke="#334155" strokeWidth="1" strokeDasharray="3 3" />

                {/* 24 degree ticks */}
                {Array.from({ length: 24 }).map((_, i) => {
                    const deg = i * 15;
                    const major = deg % 90 === 0;
                    const mid = deg % 45 === 0;
                    const p1 = polarToXY(cx, cy, outerR - (major ? 8 : mid ? 6 : 3), deg);
                    const p2 = polarToXY(cx, cy, outerR, deg);
                    return (
                        <line
                            key={deg}
                            x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y}
                            stroke={major ? '#94A3B8' : '#475569'}
                            strokeWidth={major ? 1.8 : 1}
                        />
                    );
                })}

                {/* FOV Shaded Cone */}
                {fovSpan > 0 && (
                    <path
                        d={describeWedge(cx, cy, fovR, fovStart, fovSpan)}
                        fill={sunActive ? 'rgba(245, 158, 11, 0.28)' : 'rgba(56, 189, 248, 0.22)'}
                        stroke={sunActive ? '#F59E0B' : '#38BDF8'}
                        strokeWidth="1.2"
                        strokeOpacity="0.85"
                    />
                )}

                {/* Window facing center ray */}
                <line
                    x1={cx} y1={cy}
                    x2={dirTip.x} y2={dirTip.y}
                    stroke="#F59E0B"
                    strokeWidth="2"
                    strokeDasharray="4 3"
                />
                <circle cx={dirTip.x} cy={dirTip.y} r="4.5" fill="#F59E0B" stroke="#0F172A" strokeWidth="1.5" />

                {/* Rotated house image or geometric box in center */}
                {customImageUrl ? (
                    <g clipPath="url(#win-compass-house-clip)">
                        <g transform={`rotate(${houseRotation} ${cx} ${cy})`}>
                            <image
                                href={customImageUrl}
                                x={cx - 46}
                                y={cy - 46}
                                width={92}
                                height={92}
                                preserveAspectRatio="xMidYMid slice"
                            />
                        </g>
                    </g>
                ) : (
                    <g transform={`rotate(${winAz} ${cx} ${cy})`}>
                        <rect
                            x={cx - 18} y={cy - 18}
                            width={36} height={36}
                            rx={3}
                            fill="#0F172A"
                            stroke="#64748B"
                            strokeWidth="1.5"
                        />
                        {/* Highlighted window facade edge (top = facing windowAzimuth) */}
                        <line
                            x1={cx - 14} y1={cy - 18}
                            x2={cx + 14} y2={cy - 18}
                            stroke="#F59E0B"
                            strokeWidth="4"
                            strokeLinecap="round"
                        />
                    </g>
                )}
                <rect
                    x={cx - 19} y={cy - 9} width={38} height={18} rx={9}
                    fill="rgba(15, 23, 42, 0.84)" stroke="#334155" strokeWidth="1"
                />
                <text
                    x={cx} y={cy + 3.5}
                    textAnchor="middle"
                    fill="#F8FAFC"
                    fontSize="10.5"
                    fontWeight="700"
                >
                    {Math.round(winAz)}°
                </text>

                {/* Cardinal labels */}
                {[
                    { label: 'N', deg: 0, color: '#F8FAFC', size: 12 },
                    { label: 'E', deg: 90, color: '#CBD5E1', size: 11 },
                    { label: 'S', deg: 180, color: '#CBD5E1', size: 11 },
                    { label: 'W', deg: 270, color: '#CBD5E1', size: 11 },
                ].map(({ label, deg, color, size }) => {
                    const pt = polarToXY(cx, cy, outerR + 15, deg);
                    return (
                        <text
                            key={label}
                            x={pt.x} y={pt.y + 4}
                            textAnchor="middle"
                            fill={color}
                            fontSize={size}
                            fontWeight="700"
                        >
                            {label}
                        </text>
                    );
                })}

                {/* Live Sun indicator */}
                {sunPt && (
                    <g>
                        <line
                            x1={cx} y1={cy}
                            x2={sunPt.x} y2={sunPt.y}
                            stroke={sunActive ? '#FBBF24' : '#94A3B8'}
                            strokeWidth="1"
                            strokeOpacity="0.45"
                            strokeDasharray="2 3"
                        />
                        <circle
                            cx={sunPt.x} cy={sunPt.y}
                            r="8"
                            fill={sunActive ? '#F59E0B' : '#475569'}
                            stroke="#FEF3C7"
                            strokeWidth="1.5"
                        />
                        <text
                            x={sunPt.x} y={sunPt.y + 3.5}
                            textAnchor="middle"
                            fill="#0F172A"
                            fontSize="9"
                            fontWeight="700"
                        >
                            ☀
                        </text>
                    </g>
                )}
            </svg>

            <div style={{ fontSize: '12px', color: '#CBD5E1', textAlign: 'center', marginTop: '2px' }}>
                <strong style={{ color: '#F8FAFC' }}>{Math.round(winAz)}° ({cardinalLabel(winAz)})</strong>
                <span style={{ color: '#94A3B8' }}> · FOV {Math.round(fovStart)}° → {Math.round((winAz + fR) % 360)}°</span>
            </div>
            {sunAz !== null && (
                <div style={{
                    fontSize: '11px',
                    marginTop: '4px',
                    padding: '2px 8px',
                    borderRadius: '10px',
                    backgroundColor: sunActive ? 'rgba(245, 158, 11, 0.2)' : 'rgba(100, 116, 139, 0.2)',
                    color: sunActive ? '#FBBF24' : '#94A3B8',
                    border: `1px solid ${sunActive ? 'rgba(245, 158, 11, 0.5)' : 'rgba(100, 116, 139, 0.35)'}`,
                }}>
                    ☀️ Sun {sunAz.toFixed(0)}°{sunEl !== null ? ` / ${sunEl.toFixed(0)}° elev` : ''} · {sunActive ? 'In FOV' : sunInFov ? 'Outside Elev' : 'Outside FOV'}
                </div>
            )}
            <div style={{ fontSize: '10px', color: '#64748B', marginTop: '3px' }}>
                Click or drag dial to set window direction
            </div>
        </div>
    );
};
