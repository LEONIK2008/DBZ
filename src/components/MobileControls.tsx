import React, { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Shield, Swords, Wind } from 'lucide-react';
import { ABILITIES } from '../game/data';

const MOBILE_ABILITY_IDS = [
  'energy_sphere',
  'aether_beam',
  'power_strike',
  'rapid_blasts',
  'teleport_dash',
  'energy_shield',
  'ultimate',
] as const;

interface MobileControlsProps {
  flying: boolean;
  aether?: number;
  cooldowns?: Record<string, number>;
  groundRushCooldown?: number;
  instinctCooldown?: number;
  instinctActive?: boolean;
  onMove: (x: number, y: number) => void;
  onCameraDelta: (dx: number, dy: number) => void;
  onLight: () => void;
  onHeavy: () => void;
  onToggleFlight: () => void;
  onDodge: () => void;
  onLockOn: () => void;
  onTransform: () => void;
  onGroundRush?: () => void;
  onInstinct?: () => void;
  onHold: (action: string, active: boolean) => void;
  onUseAbility: (slot: number) => void;
  onUseAbilityById?: (id: string) => void;
}

export function MobileControls({
  flying,
  aether = 100,
  cooldowns = {},
  groundRushCooldown = 0,
  instinctCooldown = 0,
  instinctActive = false,
  onMove,
  onCameraDelta,
  onLight,
  onHeavy,
  onToggleFlight,
  onDodge,
  onLockOn,
  onTransform,
  onGroundRush,
  onInstinct,
  onHold,
  onUseAbility,
  onUseAbilityById,
}: MobileControlsProps) {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const joyId = useRef<number | null>(null);
  const joyOrigin = useRef<{ x: number; y: number } | null>(null);
  const camId = useRef<number | null>(null);
  const camLast = useRef<{ x: number; y: number } | null>(null);

  const handleJoyStart = (e: React.TouchEvent) => {
    if (joyId.current !== null) return;
    const t = e.changedTouches[0];
    joyId.current = t.identifier;
    joyOrigin.current = { x: t.clientX, y: t.clientY };
  };
  const handleJoyMove = (e: React.TouchEvent) => {
    if (joyId.current === null || !joyOrigin.current) return;
    const touch = Array.from(e.changedTouches).find((t) => t.identifier === joyId.current);
    if (!touch) return;
    const maxR = 44;
    const dx = touch.clientX - joyOrigin.current.x;
    const dy = touch.clientY - joyOrigin.current.y;
    const d = Math.hypot(dx, dy);
    const clampedX = d > maxR ? (dx / d) * maxR : dx;
    const clampedY = d > maxR ? (dy / d) * maxR : dy;
    setKnob({ x: clampedX, y: clampedY });
    onMove(clampedX / maxR, clampedY / maxR);
  };
  const handleJoyEnd = (e: React.TouchEvent) => {
    if (joyId.current === null) return;
    const ended = Array.from(e.changedTouches).some((t) => t.identifier === joyId.current);
    if (!ended) return;
    joyId.current = null;
    joyOrigin.current = null;
    setKnob({ x: 0, y: 0 });
    onMove(0, 0);
  };

  const handleCamStart = (e: React.TouchEvent) => {
    if (camId.current !== null) return;
    const t = e.changedTouches[0];
    camId.current = t.identifier;
    camLast.current = { x: t.clientX, y: t.clientY };
  };
  const handleCamMove = (e: React.TouchEvent) => {
    if (camId.current === null || !camLast.current) return;
    const touch = Array.from(e.changedTouches).find((t) => t.identifier === camId.current);
    if (!touch) return;
    onCameraDelta(touch.clientX - camLast.current.x, touch.clientY - camLast.current.y);
    camLast.current = { x: touch.clientX, y: touch.clientY };
  };
  const handleCamEnd = (e: React.TouchEvent) => {
    if (camId.current === null) return;
    const ended = Array.from(e.changedTouches).some((t) => t.identifier === camId.current);
    if (!ended) return;
    camId.current = null;
    camLast.current = null;
  };

  const bindHold = (action: string) => ({
    onTouchStart: (e: React.TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();
      onHold(action, true);
    },
    onTouchEnd: (e: React.TouchEvent) => {
      e.preventDefault();
      onHold(action, false);
    },
    onTouchCancel: () => onHold(action, false),
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'touch') return;
      onHold(action, true);
    },
    onPointerUp: () => onHold(action, false),
    onPointerCancel: () => onHold(action, false),
    onPointerLeave: () => onHold(action, false),
  });

  const bindTap = (action: () => void) => ({
    onTouchStart: (e: React.TouchEvent) => {
      e.preventDefault();
      e.stopPropagation();
      action();
    },
    onPointerDown: (e: React.PointerEvent) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      action();
    },
  });

  return (
    <div className="lg:hidden fixed inset-0 pointer-events-none z-20 select-none touch-none">
      {/* Right-half touch camera drag pad */}
      <div
        className="absolute right-0 top-14 bottom-40 left-1/2 pointer-events-auto"
        onTouchStart={handleCamStart}
        onTouchMove={handleCamMove}
        onTouchEnd={handleCamEnd}
        onTouchCancel={handleCamEnd}
      />

      {/* Left Virtual Directional Joystick */}
      <div
        className="pointer-events-auto absolute bottom-5 left-5 w-28 h-28 rounded-full border-2 border-white/25 bg-slate-950/50 flex items-center justify-center"
        onTouchStart={handleJoyStart}
        onTouchMove={handleJoyMove}
        onTouchEnd={handleJoyEnd}
        onTouchCancel={handleJoyEnd}
      >
        <div
          className="w-12 h-12 rounded-full bg-amber-400/80 border border-white/60 shadow-lg"
          style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
        />
      </div>

      {/* Ground (Sprint + Jump) / Flight (Ascend + Descend + Boost) Cluster */}
      <div className="pointer-events-auto absolute bottom-36 left-5 flex items-center gap-2">
        {flying ? (
          <>
            <button
              {...bindHold('jump')}
              className="w-12 h-12 rounded-full bg-emerald-500/45 border border-emerald-200/80 text-white flex flex-col items-center justify-center text-[10px] font-bold active:scale-95"
              aria-label="Ascend"
            >
              <ArrowUp className="w-4 h-4" />
              <span>Up</span>
            </button>
            <button
              {...bindHold('descend')}
              className="w-12 h-12 rounded-full bg-sky-500/45 border border-sky-200/80 text-white flex flex-col items-center justify-center text-[10px] font-bold active:scale-95"
              aria-label="Descend"
            >
              <ArrowDown className="w-4 h-4" />
              <span>Down</span>
            </button>
            <button
              {...bindHold('boost')}
              className="px-3 h-10 rounded-full bg-amber-500/45 border border-amber-200/80 text-[11px] font-bold text-white active:scale-95"
              aria-label="Flight Boost"
            >
              Boost
            </button>
          </>
        ) : (
          <>
            <button
              {...bindHold('jump')}
              className="w-12 h-12 rounded-full bg-emerald-500/45 border border-emerald-200/80 text-white flex flex-col items-center justify-center text-[10px] font-bold active:scale-95"
              aria-label="Jump"
            >
              <ArrowUp className="w-4 h-4" />
              <span>Jump</span>
            </button>
            <button
              {...bindHold('boost')}
              className="px-3.5 h-10 rounded-full bg-amber-500/45 border border-amber-200/80 text-[11px] font-bold text-white active:scale-95"
              aria-label="Sprint"
            >
              Sprint
            </button>
          </>
        )}
      </div>

      {/* Right Action Cluster */}
      <div className="pointer-events-auto absolute bottom-4 right-4 flex flex-col items-end gap-2">
        {/* Top rows: Real Illustrated PNG Ability Icons */}
        <div className="grid grid-cols-4 gap-1.5">
          {MOBILE_ABILITY_IDS.map((abId, idx) => {
            const ab = ABILITIES.find((a) => a.id === abId);
            if (!ab) return null;
            const isBeam = abId === 'aether_beam';
            const cd = cooldowns[abId] || 0;
            const ready = cd <= 0 && (isBeam ? aether >= 5 : aether >= ab.cost);
            return (
              <button
                key={abId}
                {...(isBeam
                  ? bindHold('beam')
                  : bindTap(() => {
                      if (!ready) return;
                      if (onUseAbilityById) onUseAbilityById(abId);
                      else onUseAbility(idx);
                    }))}
                aria-label={ab.name}
                className={`relative w-11 h-11 rounded-sm border overflow-hidden flex items-center justify-center active:scale-90 ${
                  ready
                    ? isBeam
                      ? 'bg-sky-950/85 border-cyan-300/70'
                      : 'bg-slate-950/85 border-white/35'
                    : 'bg-slate-950/70 border-white/10 opacity-50'
                }`}
              >
                {ab.iconUrl && (
                  <img
                    src={ab.iconUrl}
                    alt={ab.name}
                    className={`w-10 h-10 object-contain pointer-events-none ${ready ? '' : 'grayscale'}`}
                    referrerPolicy="no-referrer"
                  />
                )}
                {cd > 0 && (
                  <span className="absolute inset-0 bg-black/65 flex items-center justify-center font-mono text-[11px] font-bold text-white tabular-nums">
                    {cd.toFixed(0)}
                  </span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            {...bindTap(onTransform)}
            aria-label="Transformation"
            className="relative w-11 h-11 rounded-sm border border-amber-300/75 bg-amber-950/70 overflow-hidden flex items-center justify-center active:scale-90"
          >
            <img
              src="/assets/icons/transformation.png"
              alt="Transformation"
              className="w-10 h-10 object-contain pointer-events-none"
              referrerPolicy="no-referrer"
            />
          </button>
        </div>

        {/* Middle row: Rush / Sense / Flight / Charge / Lock */}
        <div className="flex gap-1.5">
          <button
            type="button"
            {...bindTap(() => {
              if (groundRushCooldown <= 0) onGroundRush?.();
            })}
            className={`px-2.5 h-10 rounded-full border text-[11px] font-bold active:scale-95 ${
              groundRushCooldown > 0
                ? 'bg-slate-900/60 border-white/10 text-slate-400'
                : 'bg-emerald-500/45 border-emerald-300/70 text-emerald-100'
            }`}
          >
            {groundRushCooldown > 0 ? `${groundRushCooldown.toFixed(0)}s` : 'Rush'}
          </button>
          <button
            type="button"
            {...bindTap(() => {
              if (instinctCooldown <= 0 || instinctActive) onInstinct?.();
            })}
            className={`px-2.5 h-10 rounded-full border text-[11px] font-bold active:scale-95 ${
              instinctActive
                ? 'bg-cyan-500/65 border-cyan-200 text-white'
                : instinctCooldown > 0
                  ? 'bg-slate-900/60 border-white/10 text-slate-400'
                  : 'bg-cyan-600/40 border-cyan-300/70 text-cyan-100'
            }`}
          >
            {instinctActive ? 'ON' : instinctCooldown > 0 ? `${instinctCooldown.toFixed(0)}s` : 'Sense'}
          </button>
          <button
            type="button"
            {...bindTap(onToggleFlight)}
            className={`px-3 h-10 rounded-full border text-xs font-bold flex items-center gap-1 active:scale-95 ${
              flying ? 'bg-emerald-500/55 border-emerald-200 text-white' : 'bg-slate-900/75 border-white/30 text-slate-200'
            }`}
          >
            <Wind className="w-3.5 h-3.5" />
            <span>{flying ? 'Land' : 'Fly'}</span>
          </button>
          <button
            type="button"
            {...bindHold('charge')}
            className="px-3 h-10 rounded-full bg-sky-500/40 border border-sky-300/60 text-xs font-bold text-white active:scale-95"
          >
            Ki
          </button>
          <button
            type="button"
            {...bindTap(onLockOn)}
            className="px-2.5 h-10 rounded-full bg-slate-900/75 border border-white/30 text-xs font-bold text-white active:scale-95"
          >
            Lock
          </button>
        </div>

        {/* Bottom row: Guard / Dodge / Heavy / Light */}
        <div className="flex items-end gap-2">
          <button
            type="button"
            {...bindHold('block')}
            className="w-12 h-12 rounded-full bg-slate-900/75 border border-white/30 text-slate-200 flex items-center justify-center active:scale-95"
          >
            <Shield className="w-5 h-5" />
          </button>
          <button
            type="button"
            {...bindTap(onDodge)}
            className="w-12 h-12 rounded-full bg-slate-900/75 border border-white/30 text-[11px] font-bold text-white active:scale-95"
          >
            Dash
          </button>
          <button
            type="button"
            {...bindTap(onHeavy)}
            className="w-14 h-14 rounded-full bg-orange-500/70 border border-orange-200 text-xs font-bold text-white active:scale-95"
          >
            HVY
          </button>
          <button
            type="button"
            {...bindTap(onLight)}
            className="w-16 h-16 rounded-full bg-amber-500/85 border-2 border-amber-100 text-slate-950 font-bold flex items-center justify-center active:scale-95"
          >
            <Swords className="w-6 h-6" />
          </button>
        </div>
      </div>
    </div>
  );
}
