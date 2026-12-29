import { forwardFromHeading } from '../core/Math2D';
import type { Simulation } from '../core/Simulation';

/**
 * Renders the player/leader directional marker (forward cone + arrowhead) on the strategic SVG map.
 * Map coordinates: +X is right (+sx), +Z is up (-sy).
 */
function renderPlayerMarkerSvg(cx: number, cy: number, facing: number, scale = 1): string {
  const fwd = forwardFromHeading(facing);
  // Convert world forward (fx, fz) to SVG screen vector (sx, sy) where +Z is up (-sy)
  const sx = fwd.x;
  const sy = -fwd.z;
  // SVG rotation angle in degrees where 0 deg points straight up (0, -1)
  const angleDeg = (Math.atan2(sx, -sy) * 180) / Math.PI;

  const coneLen = 17 * scale;
  const coneHalfW = 9.5 * scale;
  const tipY = -7.5 * scale;
  const backY = 5.5 * scale;
  const wingX = 5.2 * scale;
  const notchY = 2.6 * scale;

  return `
    <g transform="translate(${cx.toFixed(1)}, ${cy.toFixed(1)}) rotate(${angleDeg.toFixed(1)})">
      <path d="M 0 0 L ${(-coneHalfW).toFixed(1)} ${(-coneLen).toFixed(1)} A ${coneLen.toFixed(1)} ${coneLen.toFixed(1)} 0 0 1 ${coneHalfW.toFixed(1)} ${(-coneLen).toFixed(1)} Z" fill="rgba(250,204,21,0.28)" stroke="rgba(250,204,21,0.55)" stroke-width="0.9"/>
      <polygon points="0,${tipY.toFixed(1)} ${wingX.toFixed(1)},${backY.toFixed(1)} 0,${notchY.toFixed(1)} ${(-wingX).toFixed(1)},${backY.toFixed(1)}" fill="#facc15" stroke="#0f172a" stroke-width="${(1.3 * scale).toFixed(1)}" stroke-linejoin="round"/>
    </g>
  `;
}

/**
 * Renders a compact SVG tactical minimap for CombatHUD (Section 15.4).
 * Shows 120x120m field, B/W/E/H node polarity/states, reversal ring, waypoint, and Leader position.
 */
export function renderMiniMapSvg(sim: Simulation): string {
  if (sim.gameMode !== 'operation') return '';
  const half = sim.operation.opConfig.arenaHalfSize;
  const size = 136;
  const toMapX = (wx: number) => ((wx + half) / (half * 2)) * size;
  // North (+Z) is top on the strategic map (Section 22.2 diagram)
  const toMapY = (wz: number) => ((half - wz) / (half * 2)) * size;

  const leader = sim.getLeader();
  const rev = sim.operation.reversal.state;

  const revCircle = rev.active
    ? `<circle cx="${toMapX(rev.center.x).toFixed(1)}" cy="${toMapY(rev.center.z).toFixed(1)}" r="${((rev.radius / (half * 2)) * size).toFixed(1)}" fill="rgba(56,189,248,0.22)" stroke="#38bdf8" stroke-width="1.5" stroke-dasharray="3 2"/>`
    : '';

  const nodeEls = sim.operation.nodes
    .map((n) => {
      const cx = toMapX(n.position.x).toFixed(1);
      const cy = toMapY(n.position.z).toFixed(1);
      const fill =
        n.state === 'Controlled'
          ? '#38bdf8'
          : n.state === 'Purifying'
            ? '#facc15'
            : n.state === 'Cleared'
              ? '#a3e635'
              : n.kind === 'boss'
                ? '#f43f5e'
                : '#ef4444';
      const isWp = sim.operation.selectedWaypointId === n.nodeId;
      const wpRing = isWp
        ? `<circle cx="${cx}" cy="${cy}" r="10" fill="none" stroke="#fde047" stroke-width="1.5" stroke-dasharray="2 2"/>`
        : '';
      return `
        ${wpRing}
        <circle cx="${cx}" cy="${cy}" r="${n.kind === 'boss' ? 7 : 5.5}" fill="${fill}" stroke="#0f172a" stroke-width="1.2"/>
        <text x="${cx}" y="${(Number(cy) - 8).toFixed(1)}" fill="#e2e8f0" font-size="9" font-weight="700" text-anchor="middle">${n.nodeId}</text>
      `;
    })
    .join('');

  const lx = toMapX(leader.position.x);
  const ly = toMapY(leader.position.z);
  const playerMarker = renderPlayerMarkerSvg(lx, ly, leader.facing, 0.9);

  return `
    <div class="minimap-box">
      <div class="minimap-title">作戦マップ (北↑)</div>
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" class="minimap-svg">
        <rect x="0" y="0" width="${size}" height="${size}" fill="#0b1220" stroke="#334155" stroke-width="1"/>
        <line x1="${size / 2}" y1="0" x2="${size / 2}" y2="${size}" stroke="#1e293b" stroke-width="1"/>
        <line x1="0" y1="${size / 2}" x2="${size}" y2="${size / 2}" stroke="#1e293b" stroke-width="1"/>
        ${revCircle}
        ${nodeEls}
        ${playerMarker}
      </svg>
    </div>
  `;
}

/**
 * Renders the Strategy Map tab inside CommandPause (Section 15.4 & 22.5):
 * - Samples the exact same MagiField on a 24x24 grid with color + pattern/sign legend.
 * - Shows node states, guard counts, selected node estimate, waypoint button, and Reversal reservation.
 */
export function renderStrategyMapTab(sim: Simulation): string {
  const op = sim.operation;
  const half = op.opConfig.arenaHalfSize;
  const gridN = 20;
  const mapPx = 280;
  const cellPx = mapPx / gridN;
  const tick = sim.clock.simTick;

  let cellsSvg = '';
  for (let gy = 0; gy < gridN; gy++) {
    for (let gx = 0; gx < gridN; gx++) {
      const wx = -half + ((gx + 0.5) / gridN) * (half * 2);
      const wz = half - ((gy + 0.5) / gridN) * (half * 2);
      const s = op.sampleAt({ x: wx, z: wz }, tick);
      let fill = 'rgba(148,163,184,0.12)';
      if (s.net > 0.15) {
        const a = (0.18 + s.net * 0.45).toFixed(2);
        fill = `rgba(56,189,248,${a})`;
      } else if (s.net < -0.15) {
        const a = (0.18 + Math.abs(s.net) * 0.5).toFixed(2);
        fill = `rgba(239,68,68,${a})`;
      }
      cellsSvg += `<rect x="${(gx * cellPx).toFixed(1)}" y="${(gy * cellPx).toFixed(1)}" width="${cellPx.toFixed(1)}" height="${cellPx.toFixed(1)}" fill="${fill}"/>`;
    }
  }

  const toX = (wx: number) => ((wx + half) / (half * 2)) * mapPx;
  const toY = (wz: number) => ((half - wz) / (half * 2)) * mapPx;

  const rev = op.reversal.state;
  const revCircle = rev.active
    ? `<circle cx="${toX(rev.center.x).toFixed(1)}" cy="${toY(rev.center.z).toFixed(1)}" r="${((rev.radius / (half * 2)) * mapPx).toFixed(1)}" fill="rgba(56,189,248,0.22)" stroke="#38bdf8" stroke-width="2" stroke-dasharray="4 3"/>`
    : '';

  const nodePins = op.nodes
    .map((n) => {
      const cx = toX(n.position.x).toFixed(1);
      const cy = toY(n.position.z).toFixed(1);
      const selected = sim.commandController.selectedNodeId === n.nodeId;
      const isWp = op.selectedWaypointId === n.nodeId;
      const fill =
        n.state === 'Controlled'
          ? '#38bdf8'
          : n.state === 'Purifying'
            ? '#facc15'
            : n.state === 'Cleared'
              ? '#a3e635'
              : '#f43f5e';
      const sign = n.state === 'Controlled' ? '+' : '−';
      return `
        <g data-action="select-node" data-id="${n.nodeId}" style="cursor:pointer;">
          ${isWp ? `<circle cx="${cx}" cy="${cy}" r="16" fill="none" stroke="#fde047" stroke-width="2" stroke-dasharray="3 2"/>` : ''}
          <circle cx="${cx}" cy="${cy}" r="${selected ? 12 : 9}" fill="${fill}" stroke="${selected ? '#fff' : '#0f172a'}" stroke-width="${selected ? 2.5 : 1.5}"/>
          <text x="${cx}" y="${(Number(cy) + 3.5).toFixed(1)}" fill="#0f172a" font-size="10" font-weight="900" text-anchor="middle">${n.nodeId}${sign}</text>
        </g>
      `;
    })
    .join('');

  const leader = sim.getLeader();
  const lx = toX(leader.position.x);
  const ly = toY(leader.position.z);
  const playerMarker = renderPlayerMarkerSvg(lx, ly, leader.facing, 1.25);

  const selectedNode = op.getNode(sim.commandController.selectedNodeId) ?? op.nodes[0];
  const nodeSample = op.sampleAt(selectedNode.position, tick);
  const nodeSnap = op.activation.snapshots.get(selectedNode.nodeId);
  const aliveGuards = nodeSnap ? nodeSnap.records.filter((r) => !r.defeated).length : 0;

  // Reversal eligibility at current leader position
  const leaderSample = op.sampleAt(leader.position, tick);
  const revVal = op.reversal.validate(
    leaderSample,
    sim.commandEnergy.value,
    sim.config.flags.unlimitedEnergy,
    op.strategyEnvironmentEnabled,
    tick,
    sim.config.tickRate,
    op.opConfig,
  );
  const revPreviewSample = op.magiField.sample(
    leader.position,
    tick,
    {
      active: true,
      center: leader.position,
      radius: op.opConfig.reversalRadius,
      conversionFraction: op.opConfig.reversalConversionFraction,
    },
    op.strategyEnvironmentEnabled,
  );
  const revCd = op.reversal.getCooldownRemainingSec(tick, sim.config.tickRate);
  const revRem = op.reversal.getDurationRemainingSec(tick, sim.config.tickRate);

  const nodeButtons = op.nodes
    .map((n) => {
      const sel = sim.commandController.selectedNodeId === n.nodeId ? 'selected' : '';
      return `<button class="pick-chip ${sel}" data-action="select-node" data-id="${n.nodeId}"><span>${n.nodeId}: ${n.name}</span><span>${n.state}</span></button>`;
    })
    .join('');

  return `
    <div class="strategy-panel">
      <div class="strategy-map-col">
        <div class="dock-heading">マギ勢力圏マップ (120×120m • 青(+)=正優勢 / 赤(−)=負優勢)</div>
        <svg width="${mapPx}" height="${mapPx}" viewBox="0 0 ${mapPx} ${mapPx}" class="strategy-svg">
          ${cellsSvg}
          ${revCircle}
          ${nodePins}
          ${playerMarker}
        </svg>
        <div class="strategy-legend">
          <span class="leg-pos">■ 正優勢(+) 回復↑/消費↓</span>
          <span class="leg-neg">■ 負優勢(−) 回復↓/消費↑</span>
          <span class="leg-you">▲ 自レギオン(向き)</span>
        </div>
      </div>

      <div class="strategy-info-col">
        <div class="dock-heading">拠点選択 [W/S・↑/↓]</div>
        <div class="chip-row" style="margin-bottom:8px;">${nodeButtons}</div>

        <div class="strategy-card">
          <strong>${selectedNode.name} (${selectedNode.state})</strong>
          <div>守備敵残数: ${aliveGuards}体</div>
          <div>地点マギ M = ${nodeSample.net.toFixed(2)} (${nodeSample.regionLabel})</div>
          <div>見込回復: ${(2.0 * nodeSample.recoveryMultiplier).toFixed(2)}/s • 消費倍率: ×${nodeSample.costMultiplier.toFixed(2)}</div>
          <button class="btn-secondary" style="margin-top:6px;width:100%;" data-action="set-waypoint" data-id="${selectedNode.nodeId}">
            目的マーカーに設定 [Space / ×]
          </button>
        </div>

        <div class="strategy-card" style="margin-top:8px;">
          <strong>一時反転 (現在地点 / 固定費 ${op.opConfig.reversalCost} • 10秒 • 半径18m)</strong>
          <div>現在生N = ${leaderSample.rawN.toFixed(2)} (必要 ≥ ${op.opConfig.reversalMinRawN})</div>
          <div>反転見込: M ${leaderSample.net.toFixed(2)} → ${revPreviewSample.net.toFixed(2)} (消費 ×${revPreviewSample.costMultiplier.toFixed(2)})</div>
          ${rev.active ? `<div class="q-note">反転展開中: 残 ${revRem.toFixed(1)}s</div>` : ''}
          ${revCd > 0.05 && !rev.active ? `<div class="q-warn">再使用CD: 残 ${revCd.toFixed(1)}s</div>` : ''}
          ${!revVal.ok && !rev.active ? `<div class="q-warn">${revVal.reason}</div>` : ''}
          ${op.reversal.pendingConfirmed ? `<div class="q-note">★ 反転予約確定済（Shift離すと発動）</div>` : ''}
          <div style="display:flex;gap:6px;margin-top:6px;">
            <button class="btn-confirm" data-action="confirm-reversal" ${!revVal.ok ? 'disabled' : ''}>反転予約確定</button>
            <button class="btn-cancel" data-action="cancel-reversal">予約取消</button>
          </div>
        </div>
      </div>
    </div>
  `;
}
