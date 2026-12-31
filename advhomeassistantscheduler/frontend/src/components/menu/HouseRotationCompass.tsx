import React, { useRef, useState } from 'react';
import { Entity } from '../../types';

interface HouseRotationCompassProps {
    rotationDegrees: number;
    sunEntity?: Entity;
    customImageUrl?: string | null;
    onChangeRotation: (deg: number) => void;
}

const DEG_TO_RAD = Math.PI / 180;

const polarToXY = (cx: number, cy: number, r: number, compassDeg: number) => {
    const rad = (compassDeg - 90) * DEG_TO_RAD;
    return {
        x: cx + r * Math.cos(rad),
        y: cy + r * Math.sin(rad),
    };
};

const normAz = (deg: number) => ((Math.round(deg) % 360) + 360) % 360;

export const HouseRotationCompass: React.FC<HouseRotationCompassProps> = ({
    rotationDegrees,
    sunEntity,
    customImageUrl,
    onChangeRotation,
}) => {
    const svgRef = useRef<SVGSVGElement | null>(null);
    const [dragging, setDragging] = useState(false);

    const cx = 120;
    const cy = 120;
    const outerR = 92;

    const rot = Math.max(-180, Math.min(180, Number(rotationDegrees) || 0));
    const northFacade = normAz(rot);
    const eastFacade = normAz(rot + 90);
    const southFacade = normAz(rot + 180);
    const westFacade = normAz(rot + 270);

    const sunAzAttr = sunEntity?.attributes?.azimuth;
    const sunElAttr = sunEntity?.attributes?.elevation;
    const sunAz = sunAzAttr !== undefined && sunAzAttr !== null && !isNaN(Number(sunAzAttr)) ? Number(sunAzAttr) : null;
    const sunEl = sunElAttr !== undefined && sunElAttr !== null && !isNaN(Number(sunElAttr)) ? Number(sunElAttr) : null;
    const sunPt = sunAz !== null ? polarToXY(cx, cy, outerR + 1, sunAz) : null;
    const frontTip = polarToXY(cx, cy, outerR - 8, northFacade);

    const updateFromClientXY = (clientX: number, clientY: number) => {
        const svg = svgRef.current;
        if (!svg) return;
        const rect = svg.getBoundingClientRect();
        const x = ((clientX - rect.left) / rect.width) * 240;
        const y = ((clientY - rect.top) / rect.height) * 240;
        const dx = x - cx;
        const dy = y - cy;
        if (Math.hypot(dx, dy) < 10) return;
        let angle = (Math.atan2(dy, dx) * (180 / Math.PI) + 90 + 360) % 360;
        if (angle > 180) angle -= 360;
        onChangeRotation(Math.round(angle));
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

    return (
        <div style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            padding: '12px',
            borderRadius: '10px',
            backgroundColor: '#0F172A',
            border: '1px solid #334155',
        }}>
            <svg
                ref={svgRef}
                viewBox="0 0 240 240"
                width="220"
                height="220"
                style={{ cursor: dragging ? 'grabbing' : 'grab', userSelect: 'none', touchAction: 'none' }}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
            >
                <defs>
                    <clipPath id="house-rot-compass-clip">
                        <circle cx={cx} cy={cy} r={outerR - 14} />
                    </clipPath>
                </defs>
                <circle cx={cx} cy={cy} r={outerR} fill="#111827" stroke="#334155" strokeWidth="1.5" />
                <circle cx={cx} cy={cy} r={outerR * 0.65} fill="none" stroke="#1E293B" strokeDasharray="3 3" />

                {/* Degree ticks */}
                {Array.from({ length: 36 }).map((_, idx) => {
                    const deg = idx * 10;
                    const major = deg % 90 === 0;
                    const p1 = polarToXY(cx, cy, outerR, deg);
                    const p2 = polarToXY(cx, cy, outerR - (major ? 8 : 4), deg);
                    return (
                        <line
                            key={deg}
                            x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y}
                            stroke={major ? '#64748B' : '#334155'}
                            strokeWidth={major ? 1.8 : 1}
                        />
                    );
                })}

                {/* True cardinal labels */}
                {[
                    { l: 'N', d: 0 },
                    { l: 'E', d: 90 },
                    { l: 'S', d: 180 },
                    { l: 'W', d: 270 },
                ].map(({ l, d }) => {
                    const p = polarToXY(cx, cy, outerR + 14, d);
                    return (
                        <text
                            key={l}
                            x={p.x}
                            y={p.y}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill={l === 'N' ? '#F8FAFC' : '#94A3B8'}
                            fontSize="12"
                            fontWeight={l === 'N' ? '700' : '600'}
                        >
                            {l}
                        </text>
                    );
                })}

                {/* Front heading line */}
                <line
                    x1={cx} y1={cy} x2={frontTip.x} y2={frontTip.y}
                    stroke="#F59E0B" strokeWidth="2" strokeDasharray="4 3"
                />
                <circle cx={frontTip.x} cy={frontTip.y} r="5" fill="#F59E0B" stroke="#0F172A" strokeWidth="1.5" />

                {/* Rotated house image or geometric footprint */}
                {customImageUrl ? (
                    <g clipPath="url(#house-rot-compass-clip)">
                        <g transform={`rotate(${rot} ${cx} ${cy})`}>
                            <image
                                href={customImageUrl}
                                x={cx - (outerR - 14)}
                                y={cy - (outerR - 14)}
                                width={(outerR - 14) * 2}
                                height={(outerR - 14) * 2}
                                preserveAspectRatio="xMidYMid slice"
                            />
                        </g>
                    </g>
                ) : (
                    <g transform={`rotate(${rot} ${cx} ${cy})`}>
                        <rect
                            x={cx - 26} y={cy - 22} width="52" height="44" rx="5"
                            fill="#1E293B" stroke="#64748B" strokeWidth="2"
                        />
                        {/* Highlighted North / Front facade */}
                        <line x1={cx - 22} y1={cy - 22} x2={cx + 22} y2={cy - 22} stroke="#F59E0B" strokeWidth="4" strokeLinecap="round" />
                    </g>
                )}

                {/* Center rotation readout */}
                <rect
                    x={cx - 22} y={cy - 10} width="44" height="20" rx="10"
                    fill="rgba(15, 23, 42, 0.82)" stroke="#334155" strokeWidth="1"
                />
                <text
                    x={cx} y={cy + 1}
                    textAnchor="middle" dominantBaseline="central"
                    fill="#F8FAFC" fontSize="11.5" fontWeight="700"
                >
                    {rot > 0 ? `+${rot}°` : `${rot}°`}
                </text>

                {/* Live Sun marker */}
                {sunPt && (
                    <g>
                        <line x1={cx} y1={cy} x2={sunPt.x} y2={sunPt.y} stroke="#FDE047" strokeWidth="1" strokeDasharray="2 3" opacity="0.55" />
                        <circle cx={sunPt.x} cy={sunPt.y} r="7" fill="#FACC15" stroke="#0F172A" strokeWidth="1.5" />
                    </g>
                )}
            </svg>

            <div style={{ fontSize: '12px', color: '#CBD5E1', marginTop: '4px', textAlign: 'center' }}>
                N: <b>{northFacade}°</b> · E: <b>{eastFacade}°</b> · S: <b>{southFacade}°</b> · W: <b>{westFacade}°</b>
            </div>
            {sunAz !== null && sunEl !== null && (
                <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '2px' }}>
                    ☀️ Live Sun: {sunAz.toFixed(0)}° az / {sunEl.toFixed(1)}° elev
                </div>
            )}
            <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>
                Click or drag compass to align house footprint
            </div>
        </div>
    );
};
