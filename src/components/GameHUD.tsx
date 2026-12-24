import {
  Map,
  MessageSquare,
  Settings,
  User,
  Users,
  Eye,
  Volume2,
  VolumeX,
  Wind,
  Radar,
} from 'lucide-react';
import { ABILITIES, FORM_LIST, QUESTS } from '../game/data';
import { ActivePanel, CharacterProfile, HudSnapshot } from '../game/types';
import { MultiplayerStatus } from '../game/multiplayer';

const HUD_ABILITY_IDS = [
  'energy_sphere',
  'aether_beam',
  'power_strike',
  'rapid_blasts',
  'teleport_dash',
  'energy_shield',
  'ultimate',
] as const;

const COMBO_STAGE_LABELS: Record<number, string> = {
  1: 'JAB',
  2: 'CROSS',
  3: 'SPIN KICK',
  4: 'SKY LAUNCH!',
  5: 'AERIAL PURSUIT!',
  6: 'GROUND FINISHER!',
};

const RATING_COLORS: Record<string, string> = {
  D: 'text-slate-300 border-slate-400/50 bg-slate-900/80',
  C: 'text-sky-300 border-sky-400/60 bg-sky-950/80',
  B: 'text-emerald-300 border-emerald-400/60 bg-emerald-950/80',
  A: 'text-amber-300 border-amber-400/70 bg-amber-950/80',
  S: 'text-orange-300 border-orange-400/80 bg-orange-950/80',
  Z: 'text-rose-200 border-rose-400 bg-rose-950/90 shadow-[0_0_16px_rgba(244,63,94,0.65)]',
};

const SURFACE_BADGE: Record<string, string> = {
  water: 'text-cyan-300',
  mud: 'text-amber-500',
  sand: 'text-yellow-200',
  dirt: 'text-orange-300',
  rock: 'text-slate-300',
  grass: 'text-emerald-300',
};

interface GameHUDProps {
  hud: HudSnapshot;
  profile: CharacterProfile;
  muted: boolean;
  showCrosshair: boolean;
  showPerfMonitor?: boolean;
  roomCode: string | null;
  roomPlayerCount?: number;
  mpStatus?: MultiplayerStatus;
  instinctKeyLabel?: string;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onOpenPanel: (panel: ActivePanel) => void;
  onUseAbility: (slot: number) => void;
  onUseAbilityById?: (id: string) => void;
  onBeamHold?: (active: boolean) => void;
  onGroundRush?: () => void;
  onInstinct?: () => void;
  onTransform: () => void;
  onSummonShenron?: () => void;
}

export function GameHUD({
  hud,
  profile,
  muted,
  showCrosshair,
  showPerfMonitor,
  roomCode,
  roomPlayerCount = 0,
  mpStatus = 'signed_out',
  instinctKeyLabel = 'I',
  onToggleMute,
  onToggleCamera,
  onOpenPanel,
  onUseAbility,
  onUseAbilityById,
  onBeamHold,
  onGroundRush,
  onInstinct,
  onTransform,
  onSummonShenron,
}: GameHUDProps) {
  const hpPct = Math.max(0, Math.min(100, (hud.hp / Math.max(1, hud.maxHp)) * 100));
  const aetherPct = Math.max(0, Math.min(100, (hud.aether / Math.max(1, hud.maxAether)) * 100));
  const stamPct = Math.max(0, Math.min(100, (hud.stamina / Math.max(1, hud.maxStamina)) * 100));
  const xpPct = Math.max(0, Math.min(100, (hud.xp / Math.max(1, hud.xpToNext)) * 100));
  const activeForm = FORM_LIST.find((f) => f.id === hud.form) || FORM_LIST[0];

  const activeQuest = QUESTS.find((q) => profile.questStates[q.id]?.status === 'active');
  const activeQuestProgress = activeQuest ? profile.questStates[activeQuest.id]?.progress || 0 : 0;

  const beamHeat = Math.max(0, Math.min(100, hud.beamHeat ?? 0));
  const rushCd = hud.groundRushCooldown ?? 0;
  const instCd = hud.instinctCooldown ?? 0;
  const instRem = hud.instinctRemaining ?? 0;
  const showHeatBar = beamHeat > 0.5 || Boolean(hud.beamOverheated) || Boolean(hud.beamActive);

  // Radar minimap projection (radius covers ~190m around player)
  const mapRadius = 56;
  const mapScale = 0.25;

  return (
    <div className="fixed inset-0 pointer-events-none z-10 overflow-hidden">
      {/* Subtle Instinct Vision edge vignette */}
      {hud.instinctActive && (
        <>
          <div
            className="fixed inset-0 pointer-events-none transition-opacity duration-300"
            style={{
              boxShadow: 'inset 0 0 110px rgba(34, 211, 238, 0.32), inset 0 0 28px rgba(56, 189, 248, 0.28)',
            }}
          />
          <div className="fixed top-16 left-1/2 -translate-x-1/2 px-3 py-1 rounded-sm bg-cyan-950/80 border border-cyan-300/60 text-cyan-200 font-mono text-[11px] font-bold tracking-wider flex items-center gap-2 shadow-[0_0_14px_rgba(34,211,238,0.4)]">
            <Radar className="w-3.5 h-3.5 animate-pulse text-cyan-300" />
            <span>INSTINCT VISION · {instRem.toFixed(1)}s</span>
          </div>
        </>
      )}

      {/* Camera-facing 3D-projected Remote Player Nameplates */}
      {(hud.remoteNameplates || []).map((np) => {
        const hpRatio = Math.max(0, Math.min(100, np.hpPct));
        return (
          <div
            key={np.id}
            className="fixed -translate-x-1/2 -translate-y-full pointer-events-none flex flex-col items-center gap-0.5"
            style={{ left: `${np.sx}%`, top: `${np.sy}%` }}
          >
            <div
              className={`px-2 py-0.5 rounded-sm text-[10px] font-semibold whitespace-nowrap flex items-center gap-1.5 backdrop-blur-[2px] border ${
                np.highlighted
                  ? 'bg-cyan-950/85 border-cyan-300/80 text-cyan-100 shadow-[0_0_10px_rgba(34,211,238,0.5)]'
                  : 'bg-slate-950/70 border-white/15 text-slate-100'
              }`}
            >
              <span className="inline-block w-1.5 h-1.5 rounded-full" style={{ backgroundColor: np.color || '#34d399' }} />
              <span className="max-w-[110px] truncate">{np.name}</span>
              <span className="font-mono text-[9px] text-amber-300">Lv.{np.level}</span>
              {np.highlighted && (
                <span className="font-mono text-[9px] text-cyan-300 tabular-nums">{np.distance}m</span>
              )}
              {np.beamActive && (
                <span className="text-[9px] font-mono text-sky-300 animate-pulse">⚡</span>
              )}
            </div>
            <div className="w-16 h-1 bg-slate-950/90 border border-white/20 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-emerald-500 to-lime-300 transition-all duration-100"
                style={{ width: `${hpRatio}%` }}
              />
            </div>
          </div>
        );
      })}

      {/* Floating 3D-projected Damage Numbers */}
      {hud.damages.map((d) => (
        <div
          key={d.id}
          className={`fixed dv-dmg-float font-display font-extrabold tabular-nums drop-shadow-[0_2px_6px_rgba(0,0,0,0.95)] ${
            d.isCrit ? 'text-2xl' : 'text-lg'
          }`}
          style={{ left: d.x, top: d.y, color: d.color }}
        >
          {d.value}
        </div>
      ))}

      {/* Area / Event Banner */}
      {hud.bannerText && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 dv-banner-anim text-center">
          <div className="dv-panel dv-chamfer-sm px-6 py-2">
            <div className="font-display font-bold text-base sm:text-lg text-amber-300 tracking-wide">
              {hud.bannerText}
            </div>
            {hud.bannerSub && <div className="text-xs text-slate-300">{hud.bannerSub}</div>}
          </div>
        </div>
      )}

      {/* Top-Left: Warrior Vitals Cluster */}
      <div className="fixed top-3 left-3 flex flex-col gap-1.5 w-[235px] sm:w-[275px]">
        <div className="dv-panel dv-chamfer px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-baseline gap-2 min-w-0">
              <span className="font-display font-bold text-sm text-white truncate">{profile.name}</span>
              <span className="font-mono text-xs text-amber-400 tabular-nums shrink-0">Lv.{hud.level}</span>
            </div>
            <span className="text-xs font-medium text-sky-300 truncate">{activeForm.name}</span>
          </div>

          {/* Health Bar */}
          <div className="space-y-0.5">
            <div className="h-2.5 w-full bg-slate-900/90 overflow-hidden border border-white/10">
              <div
                className="h-full bg-gradient-to-r from-rose-500 to-emerald-400 transition-all duration-100"
                style={{ width: `${hpPct}%` }}
              />
            </div>
            <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-300">
              <span>HP {hud.hp}/{hud.maxHp}</span>
              <span>PL {hud.powerLevel.toLocaleString()}</span>
            </div>
          </div>

          {/* Aether Bar */}
          <div className="space-y-0.5">
            <div className="h-2.5 w-full bg-slate-900/90 overflow-hidden border border-white/10">
              <div
                className="h-full transition-all duration-100"
                style={{ width: `${aetherPct}%`, background: `linear-gradient(90deg, ${activeForm.auraColor}, #e0f2fe)` }}
              />
            </div>
            <div className="flex justify-between text-[10px] font-mono tabular-nums text-sky-200/90">
              <span>EN {hud.aether}/{hud.maxAether}</span>
              <span>PWR ×{activeForm.statMult.toFixed(1)} · SIZE ×{activeForm.powerScale.toFixed(1)}</span>
            </div>
          </div>

          {/* Stamina + XP Thin Strips */}
          <div className="grid grid-cols-2 gap-1.5">
            <div className="h-1 bg-slate-900 overflow-hidden">
              <div className="h-full bg-amber-400" style={{ width: `${stamPct}%` }} />
            </div>
            <div className="h-1 bg-slate-900 overflow-hidden">
              <div className="h-full bg-sky-400" style={{ width: `${xpPct}%` }} />
            </div>
          </div>
        </div>

        {/* Active Quest Tracker */}
        {activeQuest && (
          <div className="dv-panel-light dv-chamfer-sm px-3 py-1.5 text-xs">
            <div className="flex items-center justify-between text-amber-300 font-semibold">
              <span className="truncate">{activeQuest.title}</span>
              <span className="font-mono tabular-nums ml-2">
                {activeQuestProgress}/{activeQuest.targetCount}
              </span>
            </div>
            <div className="text-[11px] text-slate-300 truncate">{activeQuest.description}</div>
          </div>
        )}

        {/* 7 Hidden Dragon Balls Tracker + Summon Shenron Button */}
        {hud.dragonBalls && hud.dragonBalls.length === 7 && (
          <div className="dv-panel dv-chamfer-sm px-2.5 py-1.5 space-y-1.5 border border-amber-400/35">
            <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider">
              <span className="text-amber-300 font-bold">Dragon Balls</span>
              <span className="text-amber-100 tabular-nums">
                {hud.dragonBalls.filter((b) => b.collected).length}/7
              </span>
            </div>
            <div className="flex items-center justify-between gap-1">
              {hud.dragonBalls.map((b) => (
                <div
                  key={b.id}
                  title={`${b.id}★ — ${b.label}${b.collected ? ' (Collected)' : ''}`}
                  className={`w-6 h-6 rounded-full flex items-center justify-center text-[9px] font-bold border transition-all ${
                    b.collected
                      ? 'bg-gradient-to-br from-yellow-300 via-amber-500 to-orange-600 border-yellow-200 text-red-700 shadow-[0_0_10px_rgba(251,191,36,0.9)] scale-105'
                      : 'bg-slate-900/90 border-slate-700 text-slate-500'
                  }`}
                >
                  {b.id}★
                </div>
              ))}
            </div>
            {hud.canSummonShenron && onSummonShenron && (
              <button
                type="button"
                onClick={onSummonShenron}
                className="pointer-events-auto w-full py-1 text-[11px] font-display font-bold tracking-wider uppercase text-slate-950 bg-gradient-to-r from-amber-300 via-yellow-400 to-emerald-400 hover:brightness-110 transition animate-pulse cursor-pointer"
              >
                Summon Shenron [H]
              </button>
            )}
            {hud.shenronActive && (
              <div className="text-center text-[10px] font-mono font-bold text-emerald-300 uppercase tracking-wider">
                Shenron Awakened!
              </div>
            )}
          </div>
        )}

        {/* Optional Real-Time GPU Performance Monitor (Toggle in Settings or F3) */}
        {showPerfMonitor && hud.perf && (
          <div className="bg-slate-950/90 border border-emerald-400/35 px-2.5 py-2 text-[10px] font-mono tabular-nums text-slate-200 space-y-0.5 leading-tight rounded-sm">
            <div className="flex justify-between gap-2 text-emerald-300 font-bold">
              <span>{hud.perf.fps} FPS</span>
              <span>{hud.perf.frameTimeMs.toFixed(1)} ms</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Draw / Tris</span>
              <span>{hud.perf.drawCalls} / {(hud.perf.triangles / 1000).toFixed(1)}k</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Visible / Assets</span>
              <span>{hud.perf.visibleObjects} / {hud.perf.loadedAssets}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Res / Scale</span>
              <span>{hud.perf.renderWidth}×{hud.perf.renderHeight} ({hud.perf.autoScalePct}%)</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Preset / GL</span>
              <span className="uppercase">{hud.perf.activePreset === 'veryLow' ? 'v-low' : hud.perf.activePreset} · GL{hud.perf.webglVersion}</span>
            </div>
            {hud.perf.activeRigidBodies !== undefined && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Phys / Rip / Crk</span>
                <span>{hud.perf.activeRigidBodies}+{hud.perf.settledDebris ?? 0} / {hud.perf.waterRipples ?? 0} / {hud.perf.crackDecals ?? 0}</span>
              </div>
            )}
            <div className="text-[9px] text-slate-400 truncate" title={hud.perf.gpuLabel}>
              {hud.perf.gpuLabel}
            </div>
          </div>
        )}
      </div>

      {/* Cinematic SHENRON Boss Entry Title Card */}
      {hud.shenronIntro?.active && (
        <div className="fixed inset-x-0 top-1/4 -translate-y-1/2 pointer-events-none flex flex-col items-center justify-center text-center z-30">
          <div className="w-full max-w-2xl px-6 py-5 bg-gradient-to-r from-transparent via-emerald-950/90 to-transparent border-y border-emerald-400/50 shadow-[0_0_60px_rgba(16,185,129,0.45)]">
            <div className="text-[11px] font-mono uppercase tracking-[0.42em] text-emerald-300/95 mb-1">
              {hud.shenronIntro.subtitle}
            </div>
            <div className="font-display font-black text-4xl sm:text-6xl tracking-[0.18em] text-transparent bg-clip-text bg-gradient-to-b from-amber-200 via-emerald-300 to-emerald-500 drop-shadow-[0_4px_24px_rgba(34,197,94,0.85)]">
              SHENRON
            </div>
            <div className="mt-2 h-0.5 w-48 mx-auto bg-gradient-to-r from-transparent via-amber-300 to-transparent opacity-90" />
          </div>
        </div>
      )}

      {/* Top-Center: Active World Boss Bar (Upgraded 3-Phase Frame for SHENRON) */}
      {hud.activeBoss && (
        <div
          className={`fixed top-3 left-1/2 -translate-x-1/2 dv-panel dv-chamfer-sm px-4 py-2 ${
            hud.activeBoss.id === 'shenron_boss'
              ? 'w-[310px] sm:w-[490px] border border-emerald-400/60 bg-slate-950/92 shadow-[0_0_32px_rgba(34,197,94,0.35)]'
              : 'w-[280px] sm:w-[400px]'
          }`}
        >
          <div className="flex items-baseline justify-between gap-2 mb-1">
            <div className="flex items-baseline gap-2 min-w-0">
              <span
                className={`font-display font-bold truncate ${
                  hud.activeBoss.id === 'shenron_boss'
                    ? 'text-base sm:text-lg tracking-wider text-emerald-300 drop-shadow-[0_0_10px_rgba(52,211,153,0.65)]'
                    : 'text-sm text-rose-300'
                }`}
              >
                {hud.activeBoss.name}
              </span>
              {hud.activeBoss.combatPhase && (
                <span className="font-mono text-[10px] px-1.5 py-0.5 bg-emerald-950/90 border border-emerald-400/50 text-amber-300 tracking-wider shrink-0">
                  PHASE {hud.activeBoss.combatPhase === 3 ? 'III' : hud.activeBoss.combatPhase === 2 ? 'II' : 'I'}
                </span>
              )}
            </div>
            <span className="font-mono text-xs text-slate-200 tabular-nums shrink-0">
              {hud.activeBoss.hp.toLocaleString()}/{hud.activeBoss.maxHp.toLocaleString()}
            </span>
          </div>
          <div
            className={`relative h-3 w-full bg-slate-950 overflow-hidden ${
              hud.activeBoss.id === 'shenron_boss' ? 'border border-emerald-400/50' : 'border border-rose-500/40'
            }`}
          >
            <div
              className={`h-full transition-all duration-100 ${
                hud.activeBoss.id === 'shenron_boss'
                  ? hud.activeBoss.combatPhase === 3
                    ? 'bg-gradient-to-r from-red-600 via-amber-500 to-emerald-400'
                    : hud.activeBoss.combatPhase === 2
                    ? 'bg-gradient-to-r from-emerald-600 via-lime-400 to-amber-300'
                    : 'bg-gradient-to-r from-emerald-700 via-emerald-500 to-emerald-300'
                  : 'bg-gradient-to-r from-rose-600 via-orange-500 to-amber-400'
              }`}
              style={{ width: `${Math.max(0, (hud.activeBoss.hp / hud.activeBoss.maxHp) * 100)}%` }}
            />
            {/* 3-phase threshold markers at 33% & 66% */}
            {hud.activeBoss.id === 'shenron_boss' && (
              <>
                <div className="absolute top-0 bottom-0 left-[33%] w-px bg-black/75" />
                <div className="absolute top-0 bottom-0 left-[66%] w-px bg-black/75" />
              </>
            )}
          </div>
          {hud.activeBoss.abilityName && (
            <div className="mt-1 text-center font-mono text-[11px] font-bold tracking-[0.2em] text-amber-300 animate-pulse">
              {hud.activeBoss.abilityName}
            </div>
          )}
        </div>
      )}

      {/* Top-Right: Minimap Radar + Compact Menu Buttons */}
      <div className="fixed top-3 right-3 flex flex-col items-end gap-2">
        <div className="flex items-start gap-2">
          {/* Quick Nav Buttons */}
          <div className="pointer-events-auto flex items-center gap-1 dv-panel dv-chamfer-sm p-1">
            <button onClick={() => onOpenPanel('character')} title="Character (Tab)" className="p-2 text-slate-200 hover:text-amber-300 cursor-pointer">
              <User className="w-4 h-4" />
            </button>
            <button onClick={() => onOpenPanel('map')} title="World Map (M)" className="p-2 text-slate-200 hover:text-sky-300 cursor-pointer">
              <Map className="w-4 h-4" />
            </button>
            <button onClick={() => onOpenPanel('multiplayer')} title="Multiplayer" className="p-2 text-slate-200 hover:text-emerald-300 cursor-pointer">
              <Users className="w-4 h-4" />
            </button>
            <button onClick={() => onOpenPanel('chat')} title="Chat (/ or Enter)" className="p-2 text-slate-200 hover:text-sky-300 cursor-pointer">
              <MessageSquare className="w-4 h-4" />
            </button>
            <button onClick={onToggleCamera} title="Camera Mode (V)" className="p-2 text-slate-200 hover:text-white cursor-pointer">
              <Eye className="w-4 h-4" />
            </button>
            <button onClick={onToggleMute} title="Toggle Audio" className="p-2 text-slate-200 hover:text-white cursor-pointer">
              {muted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <button onClick={() => onOpenPanel('settings')} title="Settings" className="p-2 text-slate-200 hover:text-white cursor-pointer">
              <Settings className="w-4 h-4" />
            </button>
          </div>

          {/* Circular Radar Minimap */}
          <div
            className="hidden sm:block relative rounded-full border border-sky-400/40 bg-[#0b1324]/85 overflow-hidden shadow-lg"
            style={{ width: mapRadius * 2, height: mapRadius * 2 }}
          >
            <svg width={mapRadius * 2} height={mapRadius * 2} className="absolute inset-0">
              <circle cx={mapRadius} cy={mapRadius} r={mapRadius - 12} fill="none" stroke="rgba(148,163,184,0.18)" />
              <line x1={mapRadius} y1={0} x2={mapRadius} y2={mapRadius * 2} stroke="rgba(148,163,184,0.14)" />
              <line x1={0} y1={mapRadius} x2={mapRadius * 2} y2={mapRadius} stroke="rgba(148,163,184,0.14)" />

              {/* NPCs */}
              {hud.npcMarkers.map((n) => {
                const dx = (n.x - hud.playerPos.x) * mapScale;
                const dz = (n.z - hud.playerPos.z) * mapScale;
                if (Math.hypot(dx, dz) > mapRadius - 4) return null;
                return <circle key={n.id} cx={mapRadius + dx} cy={mapRadius + dz} r={2.8} fill="#38bdf8" />;
              })}

              {/* Enemies & Bosses */}
              {hud.enemyMarkers.map((e) => {
                const dx = (e.x - hud.playerPos.x) * mapScale;
                const dz = (e.z - hud.playerPos.z) * mapScale;
                if (Math.hypot(dx, dz) > mapRadius - 4) return null;
                return <circle key={e.id} cx={mapRadius + dx} cy={mapRadius + dz} r={e.isBoss ? 4.2 : 2.5} fill={e.isBoss ? '#f43f5e' : '#fb923c'} />;
              })}

              {/* Remote Multiplayer Warriors */}
              {hud.remoteMarkers.map((r) => {
                const dx = (r.x - hud.playerPos.x) * mapScale;
                const dz = (r.z - hud.playerPos.z) * mapScale;
                if (Math.hypot(dx, dz) > mapRadius - 4) return null;
                return <circle key={r.id} cx={mapRadius + dx} cy={mapRadius + dz} r={hud.instinctActive ? 4.2 : 3.5} fill={hud.instinctActive ? '#22d3ee' : '#4ade80'} stroke="#0b1324" strokeWidth={1} />;
              })}

              {/* Dragon Radar blips for uncollected Dragon Balls */}
              {hud.dragonBalls?.map((b) => {
                if (b.collected) return null;
                const dx = (b.x - hud.playerPos.x) * mapScale;
                const dz = (b.z - hud.playerPos.z) * mapScale;
                const d = Math.hypot(dx, dz);
                const maxD = mapRadius - 5;
                const cx = mapRadius + (d > maxD ? (dx / d) * maxD : dx);
                const cy = mapRadius + (d > maxD ? (dz / d) * maxD : dz);
                return (
                  <circle
                    key={`db_${b.id}`}
                    cx={cx}
                    cy={cy}
                    r={3.2}
                    fill="#fbbf24"
                    stroke="#dc2626"
                    strokeWidth={1.1}
                    opacity={d > maxD ? 0.65 : 0.98}
                  />
                );
              })}

              {/* Local Player Arrow */}
              <polygon
                points={`${mapRadius},${mapRadius - 5} ${mapRadius - 4},${mapRadius + 4} ${mapRadius + 4},${mapRadius + 4}`}
                fill="#facc15"
              />
            </svg>
          </div>
        </div>

        {/* Location, Surface, Flight & Connection Readout */}
        <div className="text-right text-[11px] font-medium text-white/90 drop-shadow-[0_1px_5px_rgba(0,0,0,0.9)] flex flex-wrap justify-end items-center gap-x-2 gap-y-0.5">
          <span>{hud.areaName}</span>
          {hud.surfaceType && (
            <>
              <span>·</span>
              <span className={`uppercase font-mono text-[10px] font-bold ${SURFACE_BADGE[hud.surfaceType] || 'text-slate-300'}`}>
                {hud.surfaceType}
              </span>
            </>
          )}
          <span>·</span>
          <span className="font-mono tabular-nums">{hud.speedKmh} km/h</span>
          <span>·</span>
          <span className="font-mono tabular-nums">Alt {hud.altitude}m</span>
          {hud.flying && Math.abs(hud.verticalSpeed) >= 0.5 && (
            <>
              <span>·</span>
              <span className={`font-mono tabular-nums ${hud.verticalSpeed > 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
                {hud.verticalSpeed > 0 ? `▲ +${hud.verticalSpeed}` : `▼ ${hud.verticalSpeed}`} m/s
              </span>
            </>
          )}
          <span>·</span>
          <span className="inline-flex items-center gap-1 font-mono tabular-nums">
            <span
              className={`inline-block w-1.5 h-1.5 rounded-full ${
                hud.mpConnected
                  ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                  : mpStatus === 'error'
                  ? 'bg-rose-400'
                  : mpStatus === 'connecting'
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-slate-400'
              }`}
            />
            {hud.mpConnected && roomCode ? (
              <>
                {roomCode}
                <span className="text-[10px] text-emerald-300">({roomPlayerCount})</span>
                {typeof hud.netLatencyMs === 'number' && hud.netLatencyMs > 0 && (
                  <span className="text-[10px] text-slate-300">{hud.netLatencyMs}ms</span>
                )}
              </>
            ) : mpStatus === 'connecting' ? (
              'Connecting...'
            ) : mpStatus === 'error' ? (
              'Offline'
            ) : (
              'Sign In'
            )}
          </span>
        </div>
      </div>

      {/* Right Mid: 6-Stage Combo Counter with Style Rating */}
      {hud.combo > 1 && (() => {
        const rating = hud.comboRating || 'D';
        const stage = hud.comboStage || 0;
        const stageLabel = stage > 0 ? COMBO_STAGE_LABELS[stage] : '';
        return (
          <div key={hud.combo} className="fixed right-6 top-1/2 -translate-y-1/2 text-right dv-combo-kick flex flex-col items-end gap-1">
            <div className="flex items-center gap-2">
              <span
                className={`px-2 py-0.5 rounded-sm border font-display font-black text-lg tracking-wider ${
                  RATING_COLORS[rating] || RATING_COLORS.D
                }`}
              >
                {rating}
              </span>
              <div className="font-display font-extrabold text-5xl text-amber-400 tabular-nums drop-shadow-[0_4px_12px_rgba(0,0,0,0.85)]">
                {hud.combo}
              </div>
            </div>
            <div className="font-display font-bold text-xs tracking-widest text-white uppercase drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
              Combo Hits
            </div>
            {stage > 0 && (
              <div className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded-sm border ${
                stage >= 4
                  ? 'bg-amber-950/85 border-amber-400/70 text-amber-200'
                  : 'bg-slate-950/75 border-white/15 text-sky-200'
              }`}>
                STAGE {stage}/6 · {stageLabel}
              </div>
            )}
          </div>
        );
      })()}

      {/* Centered Screen Focus Crosshair (strictly locked to NDC 0,0 viewport center) */}
      {showCrosshair && (() => {
        const aim = hud.aimTarget;
        const isEnemy = aim?.kind === 'enemy';
        const isDest = aim?.kind === 'destructible';
        const isLocked = Boolean(hud.lockedTarget);
        const dotColor = isLocked || isEnemy
          ? 'bg-rose-400 shadow-[0_0_6px_rgba(251,113,133,0.95)]'
          : isDest
            ? 'bg-sky-300 shadow-[0_0_6px_rgba(125,211,252,0.9)]'
            : 'bg-white/95 shadow-[0_0_4px_rgba(0,0,0,0.95)]';
        const tickColor = isLocked || isEnemy
          ? 'bg-rose-400'
          : isDest
            ? 'bg-sky-300'
            : 'bg-white/75';
        const gap = isEnemy || isLocked ? 'w-9 h-9' : 'w-6 h-6';
        return (
          <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center">
            <div className={`relative ${gap} flex items-center justify-center transition-all duration-100`}>
              <span className={`absolute w-1.5 h-1.5 rounded-full ${dotColor}`} />
              <span className={`absolute top-0 w-[1.5px] h-1.5 ${tickColor}`} />
              <span className={`absolute bottom-0 w-[1.5px] h-1.5 ${tickColor}`} />
              <span className={`absolute left-0 h-[1.5px] w-1.5 ${tickColor}`} />
              <span className={`absolute right-0 h-[1.5px] w-1.5 ${tickColor}`} />
              {(isEnemy || isLocked) && (
                <span className="absolute inset-1 border border-rose-400/75 rotate-45 pointer-events-none" />
              )}
            </div>
            {(isEnemy || isDest) && aim && (
              <div
                className={`mt-2 px-2 py-0.5 text-[10px] font-mono tabular-nums whitespace-nowrap bg-slate-950/80 border ${
                  isEnemy ? 'border-rose-400/60 text-rose-200' : 'border-sky-400/50 text-sky-200'
                }`}
              >
                {aim.name} · {aim.distance}m{aim.inMeleeRange ? ' · MELEE' : aim.canHit ? ' · HIT' : ''}
              </div>
            )}
            {!hud.pointerLocked && hud.cameraMode === 'third' && !isEnemy && !isDest && (
              <div className="hidden md:block mt-5 text-[10px] font-medium text-white/75 tracking-wide drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
                Click to focus camera
              </div>
            )}
          </div>
        );
      })()}

      {/* 3D-Projected Lock-On Enemy Target Diamond */}
      {hud.lockedTarget && hud.lockedTarget.onScreen && typeof hud.lockedTarget.sx === 'number' && typeof hud.lockedTarget.sy === 'number' && (
        <div
          className="fixed -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-1"
          style={{ left: hud.lockedTarget.sx, top: hud.lockedTarget.sy }}
        >
          <div className="w-8 h-8 border-2 border-amber-400 rotate-45 shadow-[0_0_10px_rgba(251,191,36,0.55)]" />
          <div className="mt-1 px-2 py-0.5 bg-slate-950/80 border border-amber-400/50 text-[10px] font-mono tabular-nums text-amber-200 whitespace-nowrap">
            {hud.lockedTarget.name} · {hud.lockedTarget.dist}m · L unlock
          </div>
        </div>
      )}

      {/* Nearby NPC Interaction Prompt */}
      {hud.nearbyPrompt && (
        <div className="fixed bottom-28 left-1/2 -translate-x-1/2 dv-panel dv-chamfer-sm px-4 py-1.5 text-xs font-semibold text-amber-300">
          {hud.nearbyPrompt}
        </div>
      )}

      {/* Bottom-Center: 3D-Beveled Action-RPG Ability Portrait Bar + Beam Heat Strip */}
      <div className="hidden lg:flex fixed bottom-3 left-1/2 -translate-x-1/2 flex-col items-center gap-1.5 pointer-events-none">
        {showHeatBar && (
          <div className="w-[260px] bg-slate-950/90 border border-sky-400/50 px-2.5 py-1 rounded-sm shadow-[0_4px_14px_rgba(0,0,0,0.65)]">
            <div className="flex justify-between text-[9px] font-mono font-bold tracking-wider mb-0.5">
              <span className={hud.beamOverheated ? 'text-rose-400 animate-pulse' : 'text-sky-300'}>
                {hud.beamOverheated ? 'BEAM OVERHEATED' : hud.beamActive ? 'CONTINUOUS BEAM' : 'BEAM HEAT'}
              </span>
              <span className="text-slate-200 tabular-nums">{Math.round(beamHeat)}%</span>
            </div>
            <div className="h-1.5 w-full bg-slate-900 overflow-hidden border border-white/10">
              <div
                className={`h-full transition-all duration-75 ${
                  hud.beamOverheated
                    ? 'bg-gradient-to-r from-rose-600 to-amber-400'
                    : beamHeat > 72
                      ? 'bg-gradient-to-r from-amber-400 to-rose-500'
                      : 'bg-gradient-to-r from-sky-400 to-cyan-200'
                }`}
                style={{ width: `${beamHeat}%` }}
              />
            </div>
          </div>
        )}

        <div className="pointer-events-auto flex items-center gap-1.5 dv-panel dv-chamfer px-2.5 py-2 shadow-[0_10px_28px_rgba(0,0,0,0.55)]">
          {HUD_ABILITY_IDS.map((abId, idx) => {
            const ab = ABILITIES.find((a) => a.id === abId);
            if (!ab) return null;
            const isBeam = abId === 'aether_beam';
            const cd = hud.cooldowns[abId] || 0;
            const cdFrac = ab.cooldown > 0 ? Math.min(1, cd / ab.cooldown) : 0;
            const lowKi = hud.aether < ab.cost && !isBeam;
            const beamBlocked = isBeam && (hud.beamOverheated || hud.aether < 5);
            const ready = cd <= 0 && !lowKi && !beamBlocked;
            const isActive = isBeam && Boolean(hud.beamActive);
            const circum = 2 * Math.PI * 22;

            return (
              <button
                key={abId}
                type="button"
                disabled={!ready && !isActive}
                onPointerDown={
                  isBeam
                    ? (e) => {
                        if (e.button !== 0 && e.pointerType === 'mouse') return;
                        e.preventDefault();
                        onBeamHold?.(true);
                      }
                    : (e) => {
                        if (e.button !== 0 && e.pointerType === 'mouse') return;
                        e.preventDefault();
                        if (!ready) return;
                        if (onUseAbilityById) onUseAbilityById(abId);
                        else onUseAbility(idx);
                      }
                }
                onPointerUp={isBeam ? () => onBeamHold?.(false) : undefined}
                onPointerLeave={isBeam ? () => onBeamHold?.(false) : undefined}
                onPointerCancel={isBeam ? () => onBeamHold?.(false) : undefined}
                className={`group relative w-14 h-14 rounded-sm flex items-center justify-center overflow-hidden transition-transform duration-75 active:scale-95 select-none ${
                  isActive
                    ? 'bg-gradient-to-b from-sky-800/90 to-slate-950 border-2 border-cyan-300 shadow-[0_0_16px_rgba(56,189,248,0.65),inset_0_1px_0_rgba(255,255,255,0.45)] -translate-y-0.5 cursor-pointer'
                    : ready
                      ? 'bg-gradient-to-b from-slate-800/95 via-slate-900 to-slate-950 border border-white/30 shadow-[0_4px_10px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.22),inset_0_-2px_6px_rgba(0,0,0,0.65)] hover:border-amber-300 hover:-translate-y-1 hover:shadow-[0_6px_16px_rgba(251,191,36,0.35),inset_0_1px_0_rgba(255,255,255,0.35)] cursor-pointer'
                      : 'bg-gradient-to-b from-slate-900 to-slate-950 border border-white/10 opacity-50 cursor-not-allowed'
                }`}
                title={isBeam ? `${ab.name} · Hold Key ${idx + 1} or button` : `${ab.name} · ${ab.cost} Ki · Key ${idx + 1}`}
              >
                {/* Inner 3D chamfer sheen */}
                <span
                  className="absolute inset-0 pointer-events-none opacity-45"
                  style={{
                    background: `radial-gradient(circle at 50% 18%, ${ab.color}55 0%, transparent 62%)`,
                  }}
                />
                {ab.iconUrl && (
                  <img
                    src={ab.iconUrl}
                    alt={ab.name}
                    className={`relative w-12 h-12 object-contain pointer-events-none select-none transition-transform duration-100 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)] ${
                      ready || isActive ? 'group-hover:scale-110' : 'grayscale'
                    }`}
                    referrerPolicy="no-referrer"
                  />
                )}
                {/* Animated SVG Radial Cooldown Sweep */}
                {cd > 0 && (
                  <div className="absolute inset-0 bg-black/65 flex items-center justify-center">
                    <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 52 52">
                      <circle
                        cx="26"
                        cy="26"
                        r="22"
                        fill="none"
                        stroke={ab.color}
                        strokeWidth="3"
                        strokeDasharray={circum}
                        strokeDashoffset={circum * (1 - cdFrac)}
                      />
                    </svg>
                    <span className="relative font-mono text-xs font-extrabold text-white tabular-nums drop-shadow-[0_1px_4px_rgba(0,0,0,1)]">
                      {cd.toFixed(1)}
                    </span>
                  </div>
                )}
                {/* Keybind pill (top-left) */}
                <span className="absolute top-0.5 left-0.5 px-1 rounded-[2px] bg-slate-950/85 border border-white/15 font-mono text-[9px] font-bold text-slate-200 leading-tight">
                  {idx + 1}
                </span>
                {/* Energy Cost or HOLD tag (bottom-right) */}
                <span
                  className={`absolute bottom-0.5 right-0.5 px-1 rounded-[2px] bg-slate-950/80 font-mono text-[8px] font-bold tabular-nums leading-tight ${
                    beamBlocked || lowKi ? 'text-rose-400' : isBeam ? 'text-cyan-300' : 'text-sky-300'
                  }`}
                >
                  {isBeam ? (hud.beamOverheated ? 'HOT' : 'HOLD') : ab.cost}
                </span>
              </button>
            );
          })}

          <div className="w-px h-10 bg-white/15 mx-0.5" />

          {/* Transformation Portrait */}
          <button
            type="button"
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              e.preventDefault();
              onTransform();
            }}
            className={`group relative w-14 h-14 rounded-sm flex items-center justify-center overflow-hidden transition-transform duration-75 active:scale-95 cursor-pointer ${
              hud.form !== 'base'
                ? 'bg-gradient-to-b from-amber-700/80 to-slate-950 border-2 border-amber-300 shadow-[0_0_16px_rgba(251,191,36,0.55),inset_0_1px_0_rgba(255,255,255,0.4)]'
                : hud.aether >= 20
                  ? 'bg-gradient-to-b from-slate-800 to-slate-950 border border-amber-400/60 shadow-[0_4px_10px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.2)] hover:border-amber-300 hover:-translate-y-1'
                  : 'bg-slate-950/90 border border-white/10 opacity-55'
            }`}
            title="Transformation (Key T)"
          >
            <img
              src="/assets/icons/transformation.png"
              alt="Transformation"
              className="w-12 h-12 object-contain pointer-events-none select-none group-hover:scale-110 transition-transform duration-100 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]"
              referrerPolicy="no-referrer"
            />
            <span className="absolute top-0.5 left-0.5 px-1 rounded-[2px] bg-slate-950/85 border border-amber-400/40 font-mono text-[9px] font-bold text-amber-300 leading-tight">
              T
            </span>
            <span className="absolute bottom-0.5 right-0.5 px-1 rounded-[2px] bg-slate-950/80 font-mono text-[8px] font-bold text-amber-200 leading-tight">
              {hud.form === 'base' ? '20' : 'ON'}
            </span>
          </button>

          {/* Ground Rush Portrait (Key G) */}
          <button
            type="button"
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              e.preventDefault();
              if (rushCd <= 0) onGroundRush?.();
            }}
            disabled={rushCd > 0}
            className={`group relative w-12 h-14 rounded-sm flex flex-col items-center justify-center overflow-hidden transition-transform duration-75 active:scale-95 ${
              hud.groundRushActive
                ? 'bg-gradient-to-b from-emerald-700/85 to-slate-950 border-2 border-emerald-300 shadow-[0_0_14px_rgba(52,211,153,0.6)] cursor-pointer'
                : rushCd <= 0
                  ? 'bg-gradient-to-b from-slate-800 to-slate-950 border border-emerald-400/45 shadow-[0_4px_10px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.2)] hover:border-emerald-300 hover:-translate-y-1 cursor-pointer'
                  : 'bg-slate-950/85 border border-white/10 opacity-60 cursor-not-allowed'
            }`}
            title="Ground Rush (Key G)"
          >
            <Wind className="w-6 h-6 text-emerald-300 drop-shadow-[0_0_8px_rgba(52,211,153,0.6)] group-hover:scale-110 transition-transform" />
            <span className="text-[8px] font-mono font-bold text-emerald-200 mt-0.5 tracking-tight">RUSH</span>
            <span className="absolute top-0.5 left-0.5 px-1 rounded-[2px] bg-slate-950/85 border border-emerald-400/35 font-mono text-[8px] font-bold text-emerald-300 leading-tight">
              G
            </span>
            {rushCd > 0 && (
              <div className="absolute inset-0 bg-black/65 flex items-center justify-center font-mono text-xs font-extrabold text-white tabular-nums">
                {rushCd.toFixed(1)}
              </div>
            )}
          </button>

          {/* Instinct Vision Portrait (Default Key I) */}
          <button
            type="button"
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              e.preventDefault();
              if (instCd <= 0 || hud.instinctActive) onInstinct?.();
            }}
            disabled={instCd > 0 && !hud.instinctActive}
            className={`group relative w-12 h-14 rounded-sm flex flex-col items-center justify-center overflow-hidden transition-transform duration-75 active:scale-95 ${
              hud.instinctActive
                ? 'bg-gradient-to-b from-cyan-700/85 to-slate-950 border-2 border-cyan-300 shadow-[0_0_16px_rgba(34,211,238,0.65)] cursor-pointer'
                : instCd <= 0
                  ? 'bg-gradient-to-b from-slate-800 to-slate-950 border border-cyan-400/45 shadow-[0_4px_10px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.2)] hover:border-cyan-300 hover:-translate-y-1 cursor-pointer'
                  : 'bg-slate-950/85 border border-white/10 opacity-60 cursor-not-allowed'
            }`}
            title={`Instinct Vision (Key ${instinctKeyLabel})`}
          >
            <Radar className={`w-6 h-6 text-cyan-300 drop-shadow-[0_0_8px_rgba(34,211,238,0.65)] ${hud.instinctActive ? 'animate-pulse' : 'group-hover:scale-110 transition-transform'}`} />
            <span className="text-[8px] font-mono font-bold text-cyan-200 mt-0.5 tracking-tight">SENSE</span>
            <span className="absolute top-0.5 left-0.5 px-1 rounded-[2px] bg-slate-950/85 border border-cyan-400/35 font-mono text-[8px] font-bold text-cyan-300 leading-tight">
              {instinctKeyLabel}
            </span>
            {instCd > 0 && !hud.instinctActive && (
              <div className="absolute inset-0 bg-black/65 flex items-center justify-center font-mono text-xs font-extrabold text-white tabular-nums">
                {instCd.toFixed(0)}
              </div>
            )}
          </button>

          {/* Ground / Flight Mode Micro-Indicator */}
          <div className="ml-0.5 pl-2 border-l border-white/15 flex flex-col items-center justify-center text-[9px] font-mono leading-tight text-slate-300">
            <span className={hud.flying ? 'text-emerald-300 font-bold' : 'text-amber-300 font-bold'}>
              {hud.flying ? 'FLY' : 'WALK'}
            </span>
            <span className="text-slate-400">F</span>
          </div>
        </div>
      </div>
    </div>
  );
}
