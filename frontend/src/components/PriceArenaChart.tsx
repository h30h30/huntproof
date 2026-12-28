import { useMemo, useState } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';
import type { PricePoint, ProbeLogEntry, PublicDemoOrder, ThemeMode } from '../types/huntproof';
import { formatUsd } from '../lib/format';

interface PriceArenaChartProps {
  theme: ThemeMode;
  oraclePriceUsd: number | null;
  spotPriceUsd?: number | null;
  priceHistory: PricePoint[];
  publicDemo: PublicDemoOrder;
  probes: ProbeLogEntry[];
  selectedOrderId?: string | null;
}

interface ChartPoint {
  priceUsd: number;
  timestamp: number;
  label?: string;
  probeId?: string;
}

const WIDTH = 820;
const HEIGHT = 300;
const PAD = { top: 28, right: 78, bottom: 34, left: 24 };

export function PriceArenaChart({
  theme,
  oraclePriceUsd,
  spotPriceUsd = null,
  priceHistory,
  publicDemo,
  probes,
  selectedOrderId,
}: PriceArenaChartProps) {
  const [showPublicStop, setShowPublicStop] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const isDark = theme === 'dark';

  const relevantProbes = useMemo(() => {
    return probes
      .filter((p) => !selectedOrderId || p.orderId === selectedOrderId)
      .slice(0, 12)
      .sort((a, b) => a.timestamp - b.timestamp);
  }, [probes, selectedOrderId]);

  const { series, probeIndexMap } = useMemo(() => {
    const current = oraclePriceUsd ?? 600;
    const points: ChartPoint[] = priceHistory
      .slice(-24)
      .map((p) => ({ priceUsd: p.priceUsd, timestamp: p.timestamp, label: p.label }));

    // Ensure every probe snapshot sits on a matching chronological vertex of the curve
    for (const probe of relevantProbes) {
      const existingIdx = points.findIndex(
        (pt) =>
          !pt.probeId &&
          Math.abs(pt.priceUsd - probe.snapshotPriceUsd) < 0.01 &&
          Math.abs(pt.timestamp - probe.timestamp) < 180_000,
      );
      if (existingIdx >= 0) {
        points[existingIdx] = {
          ...points[existingIdx],
          priceUsd: probe.snapshotPriceUsd,
          label:
            probe.outcome === 'true'
              ? `Probe hit (check #${probe.checkId})`
              : probe.outcome === 'false'
                ? `Probe miss (check #${probe.checkId})`
                : `Probe pending (check #${probe.checkId})`,
          probeId: probe.id,
        };
      } else {
        points.push({
          priceUsd: probe.snapshotPriceUsd,
          timestamp: probe.timestamp,
          label:
            probe.outcome === 'true'
              ? `Probe hit (check #${probe.checkId})`
              : probe.outcome === 'false'
                ? `Probe miss (check #${probe.checkId})`
                : `Probe pending (check #${probe.checkId})`,
          probeId: probe.id,
        });
      }
    }

    // Ensure the live current oracle price terminates the curve cleanly
    const lastTs = points.length > 0 ? Math.max(...points.map((p) => p.timestamp)) : 0;
    if (points.length === 0) {
      points.push(
        { priceUsd: current, timestamp: Date.now() - 120_000, label: 'Baseline' },
        { priceUsd: current, timestamp: Date.now(), label: 'Live oracle' },
      );
    } else if (points.length === 1) {
      points.unshift({
        priceUsd: points[0].priceUsd,
        timestamp: points[0].timestamp - 120_000,
        label: 'Baseline',
      });
    } else {
      const latestPt = points.reduce((best, curr) =>
        curr.timestamp >= best.timestamp ? curr : best,
      );
      if (Math.abs(latestPt.priceUsd - current) > 0.01 || latestPt.probeId) {
        points.push({
          priceUsd: current,
          timestamp: Math.max(Date.now(), lastTs + 1000),
          label: 'Live oracle',
        });
      }
    }

    const sorted = points.sort((a, b) => a.timestamp - b.timestamp).slice(-28);
    const map = new Map<string, number>();
    sorted.forEach((pt, idx) => {
      if (pt.probeId) {
        map.set(pt.probeId, idx);
      }
    });
    return { series: sorted, probeIndexMap: map };
  }, [priceHistory, oraclePriceUsd, relevantProbes]);

  const { minPrice, maxPrice } = useMemo(() => {
    const anchor = spotPriceUsd ?? oraclePriceUsd ?? 600;
    const values = [
      ...series.map((p) => p.priceUsd),
      oraclePriceUsd ?? anchor,
      publicDemo.triggerPriceUsd,
      ...relevantProbes.map((p) => p.snapshotPriceUsd),
      anchor * 0.9,
      anchor * 1.06,
    ];
    if (spotPriceUsd !== null) values.push(spotPriceUsd);
    if (publicDemo.huntedAtPriceUsd !== undefined) values.push(publicDemo.huntedAtPriceUsd);
    const rawLo = Math.min(...values);
    const rawHi = Math.max(...values);
    const pad = Math.max(20, (rawHi - rawLo) * 0.14);
    const lo = Math.max(10, Math.floor((rawLo - pad) / 10) * 10);
    const hi = Math.ceil((rawHi + pad) / 10) * 10;
    return { minPrice: lo, maxPrice: hi <= lo + 20 ? lo + 40 : hi };
  }, [series, oraclePriceUsd, spotPriceUsd, publicDemo, relevantProbes]);

  const chartW = WIDTH - PAD.left - PAD.right;
  const chartH = HEIGHT - PAD.top - PAD.bottom;

  const yOf = (price: number) => {
    const clamped = Math.min(maxPrice, Math.max(minPrice, price));
    const ratio = (clamped - minPrice) / Math.max(1, maxPrice - minPrice);
    return PAD.top + chartH * (1 - ratio);
  };

  // Blend chronological timestamps with index spacing so close probes stay readable
  const xCoords = useMemo(() => {
    const n = series.length;
    if (n <= 1) return [PAD.left + chartW / 2];
    const minTs = series[0].timestamp;
    const maxTs = series[n - 1].timestamp;
    const span = maxTs - minTs;
    const even = (i: number) => PAD.left + (i / (n - 1)) * chartW;
    if (span <= 0) return series.map((_, i) => even(i));
    return series.map((pt, i) => {
      const timePos = PAD.left + ((pt.timestamp - minTs) / span) * chartW;
      return timePos * 0.45 + even(i) * 0.55;
    });
  }, [series, chartW]);

  const yTicks = useMemo(() => {
    const ticks: number[] = [];
    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      ticks.push(Math.round(minPrice + ((maxPrice - minPrice) / steps) * i));
    }
    return ticks;
  }, [minPrice, maxPrice]);

  const pathD = series
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xCoords[i].toFixed(1)} ${yOf(pt.priceUsd).toFixed(1)}`)
    .join(' ');

  const areaD = `${pathD} L ${xCoords[series.length - 1].toFixed(1)} ${(PAD.top + chartH).toFixed(1)} L ${xCoords[0].toFixed(1)} ${(PAD.top + chartH).toFixed(1)} Z`;

  // Encrypted zone band: shade logically below the lowest NOT TRIGGERED probe
  const falseProbes = relevantProbes
    .filter((p) => p.outcome === 'false')
    .map((p) => p.snapshotPriceUsd);
  const currentUsd = oraclePriceUsd ?? 600;
  const bandTopPrice =
    falseProbes.length > 0
      ? Math.min(...falseProbes) - 8
      : Math.min(currentUsd - 20, 565);
  const bandBottomPrice = Math.max(minPrice + 12, bandTopPrice - 72);
  const bandTopY = Math.min(PAD.top + chartH - 42, Math.max(PAD.top + 8, yOf(bandTopPrice)));
  const bandBottomY = Math.min(
    PAD.top + chartH - 4,
    Math.max(bandTopY + 42, yOf(bandBottomPrice)),
  );
  const bandHeight = bandBottomY - bandTopY;

  const strokePrimary = isDark ? '#F5F5F4' : '#0A0A0A';
  const gridStroke = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(10,10,10,0.08)';
  const labelInk = isDark ? '#A1A1AA' : '#6B7280';
  const dangerInk = isDark ? '#F87171' : '#B91C1C';
  const successInk = isDark ? '#4ADE80' : '#15803D';
  const insetFill = isDark ? '#141416' : '#FFFFFF';

  const activePoint = hoverIdx !== null ? series[hoverIdx] : null;
  const currentY = yOf(currentUsd);
  const publicStopY = yOf(publicDemo.triggerPriceUsd);
  const showSpotRefLine =
    spotPriceUsd !== null && Math.abs(spotPriceUsd - currentUsd) / Math.max(1, spotPriceUsd) > 0.01;
  const spotRefY = spotPriceUsd !== null ? yOf(spotPriceUsd) : null;

  // Build probe dot placements locked strictly onto the oracle curve vertices
  const probePlacements = useMemo(() => {
    const raw = relevantProbes
      .map((probe) => {
        const idx = probeIndexMap.get(probe.id);
        if (idx === undefined) return null;
        return {
          probe,
          x: xCoords[idx],
          y: yOf(probe.snapshotPriceUsd),
        };
      })
      .filter((item): item is { probe: ProbeLogEntry; x: number; y: number } => item !== null);

    // Choose non-colliding label offsets (away from red publicStopY and neighbors)
    const placedLabels: { x: number; y: number }[] = [];
    return raw.map((item) => {
      const labelText =
        item.probe.outcome === 'true'
          ? `HIT $${Math.round(item.probe.snapshotPriceUsd)}`
          : item.probe.outcome === 'false'
            ? `MISS $${Math.round(item.probe.snapshotPriceUsd)}`
            : 'PENDING';
      const pillW = Math.max(58, labelText.length * 6.8 + 14);
      const pillH = 18;
      const clampedCenterX = Math.min(
        WIDTH - PAD.right - pillW / 2 - 4,
        Math.max(PAD.left + pillW / 2 + 4, item.x),
      );

      const candidates = [
        item.y - 26, // well above dot
        item.y + 10, // cleanly below dot
        item.y - 44, // higher fallback
        item.y + 28, // lower fallback
      ].filter((topY) => topY >= PAD.top + 2 && topY + pillH <= PAD.top + chartH - 2);

      const scoreCandidate = (topY: number) => {
        const midY = topY + pillH / 2;
        let penalty = 0;
        // Strongly avoid crossing the red dashed public stop line
        if (showPublicStop && Math.abs(midY - publicStopY) < 15) {
          penalty += 500;
        }
        // Avoid crossing the PUBLIC <= $... tag at right side
        if (
          showPublicStop &&
          clampedCenterX + pillW / 2 > WIDTH - PAD.right - 156 &&
          Math.abs(midY - Math.max(PAD.top + 11, publicStopY - 14)) < 16
        ) {
          penalty += 400;
        }
        // Avoid colliding with previously placed probe labels
        for (const other of placedLabels) {
          if (Math.abs(clampedCenterX - other.x) < pillW && Math.abs(midY - other.y) < pillH + 4) {
            penalty += 300;
          }
        }
        // Slight preference for placing HIT below / MISS above for visual clarity
        if (item.probe.outcome === 'true' && topY < item.y) penalty += 12;
        if (item.probe.outcome === 'false' && topY > item.y) penalty += 12;
        return penalty;
      };

      const bestTopY =
        candidates.length > 0
          ? candidates.reduce((best, cand) =>
              scoreCandidate(cand) < scoreCandidate(best) ? cand : best,
            )
          : Math.max(PAD.top + 2, item.y - 24);

      placedLabels.push({ x: clampedCenterX, y: bestTopY + pillH / 2 });
      return {
        ...item,
        labelText,
        pillW,
        pillH,
        pillX: clampedCenterX - pillW / 2,
        pillY: bestTopY,
        labelCenterX: clampedCenterX,
      };
    });
  }, [relevantProbes, probeIndexMap, xCoords, showPublicStop, publicStopY, chartH]);

  // Position the opaque "euint64 trigger hidden from hunters" badge clear of lines & probe pills
  const badgePlacement = useMemo(() => {
    const pillW = 256;
    const pillH = 22;
    const leftX = PAD.left + 12;
    const rightX = WIDTH - PAD.right - pillW - 12;
    const topY = bandTopY + 7;
    const bottomY = bandBottomY - pillH - 7;
    const candidates = [
      { x: leftX, y: bottomY },
      { x: leftX, y: topY },
      { x: rightX, y: bottomY },
      { x: rightX, y: topY },
    ];

    const penaltyFor = (x: number, y: number) => {
      const midY = y + pillH / 2;
      let penalty = 0;
      if (showPublicStop && Math.abs(midY - publicStopY) < 18) penalty += 600;
      if (showSpotRefLine && spotRefY !== null && Math.abs(midY - spotRefY) < 18) penalty += 500;
      for (const p of probePlacements) {
        if (
          p.pillX < x + pillW + 8 &&
          p.pillX + p.pillW > x - 8 &&
          p.pillY < y + pillH + 6 &&
          p.pillY + p.pillH > y - 6
        ) {
          penalty += 800;
        }
        if (p.x > x - 12 && p.x < x + pillW + 12 && Math.abs(p.y - midY) < 20) {
          penalty += 350;
        }
      }
      // Prefer left side slightly when tied
      if (x === rightX) penalty += 15;
      return penalty;
    };

    const best = candidates.reduce((acc, cand) =>
      penaltyFor(cand.x, cand.y) < penaltyFor(acc.x, acc.y) ? cand : acc,
    );
    return { x: best.x, y: best.y, width: pillW, height: pillH };
  }, [bandTopY, bandBottomY, showPublicStop, publicStopY, showSpotRefLine, spotRefY, probePlacements]);

  return (
    <div className="hp-card rounded-2xl p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="hp-display text-sm font-semibold text-[var(--text-primary)]">
              Oracle Price &amp; Visibility Map
            </h2>
            <span className="hp-mono rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--warn-ink)]">
              CHAINLINK FEED
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Compare plaintext stop visibility against an encrypted Huntproof trigger band and live probe dots.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPublicStop((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
              showPublicStop
                ? 'border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-ink)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-muted)]'
            }`}
          >
            {showPublicStop ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            <span>Public stop line</span>
          </button>
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--warn-ink)]">
            <Lock className="h-3 w-3" />
            <span>Encrypted zone</span>
          </span>
        </div>
      </div>

      <div className="relative w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)]">
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          className="h-auto w-full select-none"
          role="img"
          aria-label="BNB USD simulated oracle price chart comparing public stop-loss and encrypted shielded range"
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id="hpAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={isDark ? '#FFD208' : '#0A0A0A'} stopOpacity={isDark ? 0.14 : 0.07} />
              <stop offset="100%" stopColor={isDark ? '#FFD208' : '#0A0A0A'} stopOpacity={0} />
            </linearGradient>
            <pattern id="hpShieldHatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="8" stroke="#FFD208" strokeOpacity={isDark ? 0.22 : 0.34} strokeWidth="2.5" />
            </pattern>
          </defs>

          {/* Horizontal Grid + Y Labels (hide tick label if covered by current oracle pill) */}
          {yTicks.map((tick) => {
            const y = yOf(tick);
            const overlapsCurrentPill = Math.abs(y - currentY) < 16;
            return (
              <g key={tick}>
                <line
                  x1={PAD.left}
                  y1={y}
                  x2={WIDTH - PAD.right}
                  y2={y}
                  stroke={gridStroke}
                  strokeDasharray="3 4"
                />
                {!overlapsCurrentPill && (
                  <text
                    x={WIDTH - PAD.right + 10}
                    y={y + 4}
                    fill={labelInk}
                    fontSize="11"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    ${tick}
                  </text>
                )}
              </g>
            );
          })}

          {/* Shielded Encrypted Unknown Zone (shaded below lowest NOT TRIGGERED probe) */}
          <rect
            x={PAD.left}
            y={bandTopY}
            width={chartW}
            height={bandHeight}
            rx={6}
            fill="url(#hpShieldHatch)"
            stroke="#FFD208"
            strokeOpacity={0.48}
            strokeWidth={1}
          />

          {/* Optional Public Exposed Stop-Loss Line */}
          {showPublicStop && (
            <g>
              <line
                x1={PAD.left}
                y1={publicStopY}
                x2={WIDTH - PAD.right}
                y2={publicStopY}
                stroke={dangerInk}
                strokeWidth={1.6}
                strokeDasharray="6 4"
              />
              <rect
                x={WIDTH - PAD.right - 150}
                y={Math.max(PAD.top + 2, publicStopY - 24)}
                width={144}
                height={19}
                rx={5}
                fill={dangerInk}
              />
              <text
                x={WIDTH - PAD.right - 78}
                y={Math.max(PAD.top + 15, publicStopY - 11)}
                textAnchor="middle"
                fill="#FFFFFF"
                fontSize="10"
                fontWeight="600"
                fontFamily="JetBrains Mono, monospace"
              >
                PUBLIC {publicDemo.isStopLoss ? '<=' : '>='} ${publicDemo.triggerPriceUsd}
              </text>
              {publicDemo.hunted && publicDemo.huntedAtPriceUsd !== undefined && (
                <g>
                  <circle
                    cx={WIDTH - PAD.right - 22}
                    cy={yOf(publicDemo.huntedAtPriceUsd)}
                    r={6}
                    fill={dangerInk}
                    stroke={isDark ? '#0A0A0A' : '#FFFFFF'}
                    strokeWidth={2}
                  />
                  <rect
                    x={WIDTH - PAD.right - 132}
                    y={Math.min(PAD.top + chartH - 22, yOf(publicDemo.huntedAtPriceUsd) + 8)}
                    width={108}
                    height={18}
                    rx={4}
                    fill={insetFill}
                    stroke={dangerInk}
                    strokeOpacity={0.7}
                  />
                  <text
                    x={WIDTH - PAD.right - 78}
                    y={Math.min(PAD.top + chartH - 9.5, yOf(publicDemo.huntedAtPriceUsd) + 20.5)}
                    textAnchor="middle"
                    fill={dangerInk}
                    fontSize="10"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    HUNTED ${publicDemo.huntedAtPriceUsd}
                  </text>
                </g>
              )}
            </g>
          )}

          {/* Oracle Price Area & Line */}
          <path d={areaD} fill="url(#hpAreaGrad)" />
          <path
            d={pathD}
            fill="none"
            stroke={strokePrimary}
            strokeWidth={2.2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Live Spot Reference Line (shown when oracle is overridden > 1% from spot) */}
          {showSpotRefLine && spotRefY !== null && spotPriceUsd !== null && (
            <g>
              <line
                x1={PAD.left}
                y1={spotRefY}
                x2={WIDTH - PAD.right}
                y2={spotRefY}
                stroke={successInk}
                strokeWidth={1.3}
                strokeDasharray="4 4"
                opacity={0.85}
              />
              <rect
                x={PAD.left + 8}
                y={Math.max(PAD.top + 2, spotRefY - 21)}
                width={126}
                height={18}
                rx={5}
                fill={insetFill}
                stroke={successInk}
                strokeOpacity={0.75}
              />
              <text
                x={PAD.left + 71}
                y={Math.max(PAD.top + 14.5, spotRefY - 8.5)}
                textAnchor="middle"
                fill={successInk}
                fontSize="9.5"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                SPOT {formatUsd(spotPriceUsd, 0)}
              </text>
            </g>
          )}

          {/* Live Oracle Reference Line */}
          <line
            x1={PAD.left}
            y1={currentY}
            x2={WIDTH - PAD.right}
            y2={currentY}
            stroke="#FFD208"
            strokeWidth={1.2}
            strokeDasharray="2 4"
            opacity={0.9}
          />
          <rect
            x={WIDTH - PAD.right + 4}
            y={currentY - 10}
            width={68}
            height={20}
            rx={6}
            fill="#FFD208"
          />
          <text
            x={WIDTH - PAD.right + 38}
            y={currentY + 4}
            textAnchor="middle"
            fill="#0A0A0A"
            fontSize="10.5"
            fontWeight="700"
            fontFamily="JetBrains Mono, monospace"
          >
            ${Math.round(currentUsd)}
          </text>

          {/* Shielded Zone Label Pill (opaque, always clear of lines & probe pills) */}
          <g>
            <rect
              x={badgePlacement.x}
              y={badgePlacement.y}
              width={badgePlacement.width}
              height={badgePlacement.height}
              rx={6}
              fill={isDark ? '#141416' : '#FFFBEB'}
              stroke="#FFD208"
              strokeOpacity={0.9}
            />
            <text
              x={badgePlacement.x + 12}
              y={badgePlacement.y + 14.5}
              fill={isDark ? '#FFD208' : '#0A0A0A'}
              fontSize="10.5"
              fontWeight="600"
              fontFamily="JetBrains Mono, monospace"
            >
              euint64 trigger hidden from hunters
            </text>
          </g>

          {/* Probe Markers anchored directly onto oracle curve vertices */}
          {probePlacements.map(({ probe, x, y, labelText, pillW, pillH, pillX, pillY, labelCenterX }) => {
            const dotColor =
              probe.outcome === 'true'
                ? successInk
                : probe.outcome === 'false'
                  ? '#FFD208'
                  : labelInk;
            const textColor =
              probe.outcome === 'true'
                ? successInk
                : isDark
                  ? '#FFD208'
                  : '#0A0A0A';
            return (
              <g key={probe.id}>
                <circle
                  cx={x}
                  cy={y}
                  r={6}
                  fill={dotColor}
                  stroke={isDark ? '#0A0A0A' : '#FFFFFF'}
                  strokeWidth={2}
                />
                <rect
                  x={pillX}
                  y={pillY}
                  width={pillW}
                  height={pillH}
                  rx={5}
                  fill={insetFill}
                  stroke={dotColor}
                  strokeWidth={1}
                  strokeOpacity={0.85}
                />
                <text
                  x={labelCenterX}
                  y={pillY + 12.2}
                  textAnchor="middle"
                  fill={textColor}
                  fontSize="9.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {labelText}
                </text>
              </g>
            );
          })}

          {/* Interactive Hover Targets */}
          {series.map((pt, i) => {
            const cx = xCoords[i];
            const cy = yOf(pt.priceUsd);
            const hovered = hoverIdx === i;
            const leftGap = i === 0 ? 18 : (cx - xCoords[i - 1]) / 2;
            const rightGap = i === series.length - 1 ? 18 : (xCoords[i + 1] - cx) / 2;
            return (
              <g key={`${pt.timestamp}-${i}`}>
                <rect
                  x={cx - leftGap}
                  y={PAD.top}
                  width={Math.max(16, leftGap + rightGap)}
                  height={chartH}
                  fill="transparent"
                  onMouseEnter={() => setHoverIdx(i)}
                />
                {(hovered || (i === series.length - 1 && !pt.probeId)) && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={hovered ? 5 : 4}
                    fill="#FFD208"
                    stroke={strokePrimary}
                    strokeWidth={2}
                  />
                )}
              </g>
            );
          })}

          {/* Bottom Axis Labels */}
          <text
            x={PAD.left}
            y={HEIGHT - 10}
            fill={labelInk}
            fontSize="10"
            fontFamily="JetBrains Mono, monospace"
          >
            Chronological oracle &amp; probe curve ({series.length} pts)
          </text>
          <text
            x={WIDTH - PAD.right}
            y={HEIGHT - 10}
            textAnchor="end"
            fill={labelInk}
            fontSize="10"
            fontFamily="JetBrains Mono, monospace"
          >
            {activePoint
              ? `${formatUsd(activePoint.priceUsd)} (${activePoint.label ?? 'tick'})`
              : `Latest: ${formatUsd(currentUsd)}`}
          </text>
        </svg>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px] text-[var(--text-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FFD208] ring-1 ring-[#0A0A0A]/40" />
          <span>Probe miss (triggered: false)</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[var(--success-ink)]" />
          <span>Probe hit (order settled)</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 bg-[var(--danger-ink)]" />
          <span>Public plaintext stop (hunted in 1 move)</span>
        </span>
        {showSpotRefLine && spotPriceUsd !== null && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 border-t border-dashed border-[var(--success-ink)]" />
            <span>Live BNB spot ({formatUsd(spotPriceUsd)})</span>
          </span>
        )}
      </div>
    </div>
  );
}
