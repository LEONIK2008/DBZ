import { useState } from 'react';
import { ArrowLeft, Check, Eye, ZoomIn, ZoomOut } from 'lucide-react';
import {
  EYE_COLORS,
  HAIR_COLORS,
  OUTFIT_COLORS,
  SKIN_TONES,
  SPECIES_LIST,
  computePowerLevel,
} from '../game/data';
import {
  AccessoryId,
  BeltStyleId,
  BootStyleId,
  BrowStyleId,
  CharacterProfile,
  EyeShapeId,
  FightingStyleId,
  GenderPresentation,
  GloveStyleId,
  HairStyleId,
  OutfitStyleId,
  SpeciesId,
} from '../game/types';

interface CharacterCreatorProps {
  profile: CharacterProfile;
  onPreviewUpdate: (profile: CharacterProfile) => void;
  onConfirm: (profile: CharacterProfile) => void;
  onBack: () => void;
  onSetZoom?: (mode: 'body' | 'face') => void;
  onSetPreviewAnim?: (anim: 'idle' | 'attack1' | 'fly' | 'transform') => void;
}

const HAIR_STYLES: Array<{ id: HairStyleId; label: string }> = [
  { id: 'spiky', label: 'Spiky' },
  { id: 'longspiky', label: 'Long Spiky' },
  { id: 'layered', label: 'Layered' },
  { id: 'medium', label: 'Medium' },
  { id: 'messy', label: 'Messy' },
  { id: 'straight', label: 'Straight' },
  { id: 'curly', label: 'Curly' },
];
const EYE_SHAPES: EyeShapeId[] = ['sharp', 'determined', 'calm', 'fierce'];
const BROW_STYLES: BrowStyleId[] = ['sharp', 'thick', 'arched', 'stern'];
const OUTFITS: OutfitStyleId[] = ['gi', 'armor', 'trench', 'robe', 'cyber'];
const GLOVES: GloveStyleId[] = ['wristwraps', 'fingerless', 'gauntlets', 'bare'];
const BOOTS: BootStyleId[] = ['martial', 'armored', 'cyber', 'wraps'];
const BELTS: BeltStyleId[] = ['sash', 'tactical', 'plated', 'cord'];
const ACCESSORIES: AccessoryId[] = ['none', 'cape', 'halo', 'wings', 'visor', 'scarf'];
const STYLES: FightingStyleId[] = ['brawler', 'striker', 'mystic', 'aerial'];
const GENDERS: GenderPresentation[] = ['masculine', 'feminine', 'androgynous'];

const FIGHTER_ARCHETYPES: Array<{
  id: string;
  label: string;
  species: SpeciesId;
  style: FightingStyleId;
  hairStyle: HairStyleId;
  outfit: OutfitStyleId;
  accessory: AccessoryId;
  hairColor: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  auraColor: string;
  skinTone: string;
}> = [
  { id: 'solar_warrior', label: 'Solar Warrior', species: 'earthborn', style: 'striker', hairStyle: 'spiky', outfit: 'gi', accessory: 'none', hairColor: '#18181b', primaryColor: '#ea580c', secondaryColor: '#1e3a8a', accentColor: '#facc15', auraColor: '#38bdf8', skinTone: '#f1c29b' },
  { id: 'prince_destruction', label: 'Prince of Ruin', species: 'astral', style: 'brawler', hairStyle: 'longspiky', outfit: 'armor', accessory: 'cape', hairColor: '#0f172a', primaryColor: '#1e293b', secondaryColor: '#3b82f6', accentColor: '#facc15', auraColor: '#a855f7', skinTone: '#e7b993' },
  { id: 'legendary_berserker', label: 'Berserker', species: 'astral', style: 'brawler', hairStyle: 'longspiky', outfit: 'gi', accessory: 'scarf', hairColor: '#09090b', primaryColor: '#15803d', secondaryColor: '#0f172a', accentColor: '#84cc16', auraColor: '#4ade80', skinTone: '#e7b993' },
  { id: 'galactic_tyrant', label: 'Galactic Tyrant', species: 'celestial', style: 'mystic', hairStyle: 'straight', outfit: 'armor', accessory: 'halo', hairColor: '#e2e8f0', primaryColor: '#f8fafc', secondaryColor: '#7e22ce', accentColor: '#e879f9', auraColor: '#c084fc', skinTone: '#e9d5ff' },
  { id: 'mystic_guardian', label: 'Mystic Guardian', species: 'celestial', style: 'aerial', hairStyle: 'layered', outfit: 'robe', accessory: 'cape', hairColor: '#e2e8f0', primaryColor: '#f1f5f9', secondaryColor: '#0369a1', accentColor: '#38bdf8', auraColor: '#7dd3fc', skinTone: '#f5d6c6' },
  { id: 'supreme_martial', label: 'Grandmaster', species: 'earthborn', style: 'striker', hairStyle: 'medium', outfit: 'gi', accessory: 'scarf', hairColor: '#334155', primaryColor: '#b91c1c', secondaryColor: '#0f172a', accentColor: '#fbbf24', auraColor: '#fb923c', skinTone: '#d9a47e' },
  { id: 'shadow_assassin', label: 'Shadow Blade', species: 'astral', style: 'aerial', hairStyle: 'messy', outfit: 'trench', accessory: 'visor', hairColor: '#020617', primaryColor: '#0f172a', secondaryColor: '#334155', accentColor: '#f43f5e', auraColor: '#fb7185', skinTone: '#cbd5e1' },
  { id: 'android_combatant', label: 'Cyber Vanguard', species: 'bioandroid', style: 'striker', hairStyle: 'layered', outfit: 'cyber', accessory: 'visor', hairColor: '#334155', primaryColor: '#0f766e', secondaryColor: '#0f172a', accentColor: '#2dd4bf', auraColor: '#34d399', skinTone: '#cbd5e1' },
];

export function CharacterCreator({
  profile,
  onPreviewUpdate,
  onConfirm,
  onBack,
  onSetZoom,
  onSetPreviewAnim,
}: CharacterCreatorProps) {
  const [draft, setDraft] = useState<CharacterProfile>(() => structuredClone(profile));
  const [tab, setTab] = useState<'origin' | 'face' | 'hair' | 'gear'>('face');
  const [zoom, setZoom] = useState<'body' | 'face'>('body');
  const [previewAnim, setPreviewAnim] = useState<'idle' | 'attack1' | 'fly' | 'transform'>('idle');

  const update = (next: CharacterProfile) => {
    next.powerLevel = computePowerLevel(next);
    setDraft(next);
    onPreviewUpdate(next);
  };

  const setSpecies = (id: SpeciesId) => {
    const sp = SPECIES_LIST.find((s) => s.id === id);
    if (!sp) return;
    update({
      ...draft,
      species: id,
      stats: {
        ...draft.stats,
        strength: sp.bonuses.strength ?? 15,
        defense: sp.bonuses.defense ?? 14,
        aetherPower: sp.bonuses.aetherPower ?? 15,
        flightSpeed: sp.bonuses.flightSpeed ?? 15,
        maxHp: sp.bonuses.maxHp ?? 1100,
        maxAether: sp.bonuses.maxAether ?? 120,
      },
      appearance: {
        ...draft.appearance,
        skinTone: sp.defaultSkin,
        hairColor: sp.defaultHair,
        primaryColor: sp.defaultPrimary,
        secondaryColor: sp.defaultSecondary,
        accentColor: sp.signatureColor,
        auraColor: sp.defaultAura,
        accessory: sp.defaultAccessory,
      },
    });
  };

  const setApp = <K extends keyof CharacterProfile['appearance']>(k: K, v: CharacterProfile['appearance'][K]) => {
    update({ ...draft, appearance: { ...draft.appearance, [k]: v } });
  };

  const switchZoom = (mode: 'body' | 'face') => {
    setZoom(mode);
    onSetZoom?.(mode);
  };

  const switchAnim = (anim: 'idle' | 'attack1' | 'fly' | 'transform') => {
    setPreviewAnim(anim);
    onSetPreviewAnim?.(anim);
  };

  const SwatchRow = ({
    label,
    colors,
    selected,
    onPick,
  }: {
    label: string;
    colors: string[];
    selected: string;
    onPick: (c: string) => void;
  }) => (
    <div className="space-y-1.5">
      <div className="text-xs font-medium text-slate-300">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {colors.map((c) => (
          <button
            key={c}
            onClick={() => onPick(c)}
            className={`w-7 h-7 rounded-sm border transition-transform cursor-pointer ${
              selected.toLowerCase() === c.toLowerCase()
                ? 'border-white scale-110 ring-2 ring-amber-400'
                : 'border-white/25 hover:scale-105'
            }`}
            style={{ backgroundColor: c }}
            aria-label={`${label} ${c}`}
          />
        ))}
      </div>
    </div>
  );

  const selectedSpecies = SPECIES_LIST.find((s) => s.id === draft.species) || SPECIES_LIST[0];

  return (
    <div className="fixed inset-0 pointer-events-none z-30 flex items-stretch justify-between p-3 md:p-5">
      {/* Left: Character Identity & Detailed Customization Panel */}
      <div className="pointer-events-auto dv-panel dv-chamfer w-full max-w-[368px] flex flex-col max-h-full overflow-hidden">
        <div className="p-3.5 border-b border-white/10 flex items-center justify-between">
          <button
            onClick={onBack}
            className="text-slate-300 hover:text-white flex items-center gap-1.5 text-xs font-medium cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>
          <span className="font-display font-bold text-sm text-amber-400">Character Creator</span>
        </div>

        {/* Name Input */}
        <div className="px-4 pt-3 pb-1.5 space-y-1">
          <label className="text-xs font-medium text-slate-300">Warrior Name</label>
          <input
            type="text"
            maxLength={24}
            value={draft.name}
            onChange={(e) => update({ ...draft, name: e.target.value })}
            className="w-full bg-slate-900/90 border border-white/20 focus:border-amber-400 outline-none px-3 py-1.5 text-sm text-white rounded-sm"
            placeholder="Enter warrior name"
          />
        </div>

        {/* Tabs */}
        <div className="px-4 py-2 grid grid-cols-4 gap-1">
          {(['origin', 'face', 'hair', 'gear'] as const).map((t) => (
            <button
              key={t}
              onClick={() => {
                setTab(t);
                if (t === 'face' || t === 'hair') switchZoom('face');
                else switchZoom('body');
              }}
              className={`py-1.5 text-xs font-semibold capitalize rounded-sm transition-colors cursor-pointer ${
                tab === t ? 'bg-amber-500 text-slate-950' : 'bg-slate-800/80 text-slate-300 hover:text-white'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto dv-scroll px-4 pb-4 space-y-3.5">
          {tab === 'origin' && (
            <>
              <div className="space-y-2">
                <div className="text-xs font-medium text-slate-300">Playable Species</div>
                {SPECIES_LIST.map((sp) => (
                  <button
                    key={sp.id}
                    onClick={() => setSpecies(sp.id)}
                    className={`w-full text-left p-2.5 rounded-sm border transition-colors cursor-pointer ${
                      draft.species === sp.id
                        ? 'bg-slate-800/95 border-amber-400 text-white'
                        : 'bg-slate-900/70 border-white/10 text-slate-300 hover:border-white/30'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-display font-bold text-sm">{sp.name}</span>
                      <span className="text-[11px] text-slate-400">{sp.tagline}</span>
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">{sp.description}</p>
                  </button>
                ))}
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-300">Fighting Style</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {STYLES.map((st) => (
                    <button
                      key={st}
                      onClick={() => update({ ...draft, fightingStyle: st })}
                      className={`py-1.5 text-xs font-semibold capitalize rounded-sm border cursor-pointer ${
                        draft.fightingStyle === st
                          ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                          : 'bg-slate-900/70 border-white/10 text-slate-300'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-300">Fighter Archetypes</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {FIGHTER_ARCHETYPES.map((arch) => {
                    const sp = SPECIES_LIST.find((s) => s.id === arch.species);
                    return (
                      <button
                        key={arch.id}
                        onClick={() =>
                          update({
                            ...draft,
                            species: arch.species,
                            fightingStyle: arch.style,
                            stats: sp
                              ? {
                                  ...draft.stats,
                                  strength: sp.bonuses.strength ?? 15,
                                  defense: sp.bonuses.defense ?? 14,
                                  aetherPower: sp.bonuses.aetherPower ?? 15,
                                  flightSpeed: sp.bonuses.flightSpeed ?? 15,
                                  maxHp: sp.bonuses.maxHp ?? 1100,
                                  maxAether: sp.bonuses.maxAether ?? 120,
                                }
                              : draft.stats,
                            appearance: {
                              ...draft.appearance,
                              hairStyle: arch.hairStyle,
                              outfit: arch.outfit,
                              accessory: arch.accessory,
                              hairColor: arch.hairColor,
                              primaryColor: arch.primaryColor,
                              secondaryColor: arch.secondaryColor,
                              accentColor: arch.accentColor,
                              auraColor: arch.auraColor,
                              skinTone: arch.skinTone,
                            },
                          })
                        }
                        className="px-2 py-1.5 text-left rounded-sm border border-white/15 bg-slate-900/75 hover:border-amber-400/70 text-[11px] font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/40"
                          style={{ backgroundColor: arch.auraColor }}
                        />
                        <span className="truncate">{arch.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {tab === 'face' && (
            <>
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-300">Body Frame</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {GENDERS.map((g) => (
                    <button
                      key={g}
                      onClick={() => setApp('gender', g)}
                      className={`py-1.5 text-xs capitalize rounded-sm border cursor-pointer ${
                        draft.appearance.gender === g
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                          : 'bg-slate-900/70 border-white/10 text-slate-300'
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-300">Eye Shape</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {EYE_SHAPES.map((es) => (
                    <button
                      key={es}
                      onClick={() => setApp('eyeShape', es)}
                      className={`py-1.5 text-xs capitalize rounded-sm border cursor-pointer ${
                        (draft.appearance.eyeShape ?? 'fierce') === es
                          ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                          : 'bg-slate-900/70 border-white/10 text-slate-300'
                      }`}
                    >
                      {es}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-300">Eyebrow Style</div>
                <div className="grid grid-cols-4 gap-1">
                  {BROW_STYLES.map((bs) => (
                    <button
                      key={bs}
                      onClick={() => setApp('browStyle', bs)}
                      className={`py-1.5 text-[11px] capitalize rounded-sm border cursor-pointer ${
                        (draft.appearance.browStyle ?? 'sharp') === bs
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                          : 'bg-slate-900/70 border-white/10 text-slate-300'
                      }`}
                    >
                      {bs}
                    </button>
                  ))}
                </div>
              </div>

              <SwatchRow label="Skin Tone" colors={SKIN_TONES} selected={draft.appearance.skinTone} onPick={(c) => setApp('skinTone', c)} />
              <SwatchRow label="Eye Color" colors={EYE_COLORS} selected={draft.appearance.eyeColor} onPick={(c) => setApp('eyeColor', c)} />

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-slate-300">
                    <span>Height</span>
                    <span className="font-mono tabular-nums">{Math.round((draft.appearance.heightScale ?? 1) * 182)}cm</span>
                  </div>
                  <input
                    type="range"
                    min={0.92}
                    max={1.08}
                    step={0.01}
                    value={draft.appearance.heightScale ?? 1.0}
                    onChange={(e) => setApp('heightScale', Number(e.target.value))}
                    className="w-full accent-amber-400"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-slate-300">
                    <span>Build</span>
                    <span className="font-mono tabular-nums">{Math.round((draft.appearance.buildScale ?? 1) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.88}
                    max={1.14}
                    step={0.01}
                    value={draft.appearance.buildScale ?? 1.0}
                    onChange={(e) => setApp('buildScale', Number(e.target.value))}
                    className="w-full accent-sky-400"
                  />
                </div>
              </div>
            </>
          )}

          {tab === 'hair' && (
            <>
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-300">Sculpted 3D Hairstyle</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {HAIR_STYLES.map((hs) => (
                    <button
                      key={hs.id}
                      onClick={() => setApp('hairStyle', hs.id)}
                      className={`py-2 text-xs rounded-sm border cursor-pointer ${
                        draft.appearance.hairStyle === hs.id
                          ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-semibold'
                          : 'bg-slate-900/70 border-white/10 text-slate-300'
                      }`}
                    >
                      {hs.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-xs text-slate-300">
                  <span>Hair Length</span>
                  <span className="font-mono tabular-nums">{Math.round((draft.appearance.hairLength ?? 1) * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.75}
                  max={1.35}
                  step={0.05}
                  value={draft.appearance.hairLength ?? 1.0}
                  onChange={(e) => setApp('hairLength', Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
              </div>

              <SwatchRow label="Hair Color" colors={HAIR_COLORS} selected={draft.appearance.hairColor} onPick={(c) => setApp('hairColor', c)} />
            </>
          )}

          {tab === 'gear' && (
            <>
              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-300">Outfit / Armor</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {OUTFITS.map((o) => (
                    <button
                      key={o}
                      onClick={() => setApp('outfit', o)}
                      className={`py-1.5 text-xs capitalize rounded-sm border cursor-pointer ${
                        draft.appearance.outfit === o
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                          : 'bg-slate-900/70 border-white/10 text-slate-300'
                      }`}
                    >
                      {o}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-300">Gloves & Wrist Wraps</div>
                <div className="grid grid-cols-4 gap-1">
                  {GLOVES.map((g) => (
                    <button
                      key={g}
                      onClick={() => setApp('gloveStyle', g)}
                      className={`py-1.5 text-[10px] capitalize rounded-sm border cursor-pointer ${
                        (draft.appearance.gloveStyle ?? 'wristwraps') === g
                          ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                          : 'bg-slate-900/70 border-white/10 text-slate-300'
                      }`}
                    >
                      {g === 'wristwraps' ? 'Wraps' : g}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <div className="text-xs font-medium text-slate-300">Boots</div>
                  <select
                    value={draft.appearance.bootStyle ?? 'martial'}
                    onChange={(e) => setApp('bootStyle', e.target.value as BootStyleId)}
                    className="w-full bg-slate-900 border border-white/20 px-2 py-1.5 text-xs text-white rounded-sm capitalize"
                  >
                    {BOOTS.map((b) => (
                      <option key={b} value={b} className="capitalize">{b}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <div className="text-xs font-medium text-slate-300">Belt / Sash</div>
                  <select
                    value={draft.appearance.beltStyle ?? 'sash'}
                    onChange={(e) => setApp('beltStyle', e.target.value as BeltStyleId)}
                    className="w-full bg-slate-900 border border-white/20 px-2 py-1.5 text-xs text-white rounded-sm capitalize"
                  >
                    {BELTS.map((b) => (
                      <option key={b} value={b} className="capitalize">{b}</option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={Boolean(draft.appearance.shoulderArmor)}
                  onChange={(e) => setApp('shoulderArmor', e.target.checked)}
                  className="accent-amber-400"
                />
                <span>Equip Shoulder Pauldron Armor</span>
              </label>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-slate-300">Accessory</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {ACCESSORIES.map((acc) => (
                    <button
                      key={acc}
                      onClick={() => setApp('accessory', acc)}
                      className={`py-1.5 text-xs capitalize rounded-sm border cursor-pointer ${
                        draft.appearance.accessory === acc
                          ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                          : 'bg-slate-900/70 border-white/10 text-slate-300'
                      }`}
                    >
                      {acc}
                    </button>
                  ))}
                </div>
              </div>

              <SwatchRow label="Primary Garment" colors={OUTFIT_COLORS} selected={draft.appearance.primaryColor} onPick={(c) => setApp('primaryColor', c)} />
              <SwatchRow label="Secondary Trim" colors={OUTFIT_COLORS} selected={draft.appearance.secondaryColor} onPick={(c) => setApp('secondaryColor', c)} />
              <SwatchRow label="Aura Energy Color" colors={['#38bdf8', '#f59e0b', '#f43f5e', '#10b981', '#a855f7', '#e2e8f0']} selected={draft.appearance.auraColor} onPick={(c) => setApp('auraColor', c)} />
            </>
          )}
        </div>

        <div className="p-3.5 border-t border-white/10 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>{selectedSpecies.name} · Power Level</span>
            <span className="font-mono font-bold text-amber-400 tabular-nums">{draft.powerLevel.toLocaleString()}</span>
          </div>
          <button
            onClick={() => onConfirm({ ...draft, name: draft.name.trim() || 'Kairo' })}
            className="w-full dv-chamfer-sm bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-display font-bold text-sm py-2.5 flex items-center justify-center gap-2 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            <span>Enter DRAGONVERSE</span>
          </button>
        </div>
      </div>

      {/* Right: Camera Zoom, Pose Preview & Species Passives */}
      <div className="hidden md:flex flex-col justify-between items-end gap-3">
        <div className="dv-panel dv-chamfer-sm px-4 py-3 text-right space-y-1">
          <div className="text-xs font-medium text-amber-300">{selectedSpecies.name} Traits</div>
          {selectedSpecies.passives.map((p) => (
            <div key={p} className="text-xs text-slate-300">{p}</div>
          ))}
        </div>

        <div className="pointer-events-auto flex flex-col items-end gap-2">
          <div className="dv-panel dv-chamfer-sm p-1 flex gap-1">
            <button
              onClick={() => switchZoom('body')}
              className={`px-2.5 py-1 text-xs rounded-sm flex items-center gap-1 cursor-pointer ${
                zoom === 'body' ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-200 hover:text-white'
              }`}
            >
              <ZoomOut className="w-3.5 h-3.5" />
              <span>Full Body</span>
            </button>
            <button
              onClick={() => switchZoom('face')}
              className={`px-2.5 py-1 text-xs rounded-sm flex items-center gap-1 cursor-pointer ${
                zoom === 'face' ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-200 hover:text-white'
              }`}
            >
              <ZoomIn className="w-3.5 h-3.5" />
              <span>Face & Hair</span>
            </button>
          </div>

          <div className="dv-panel dv-chamfer-sm p-1 flex gap-1">
            {(
              [
                ['idle', 'Idle'],
                ['attack1', 'Combat'],
                ['fly', 'Flight'],
                ['transform', 'Transform'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => switchAnim(k)}
                className={`px-2 py-1 text-[11px] rounded-sm flex items-center gap-1 cursor-pointer ${
                  previewAnim === k ? 'bg-emerald-400 text-slate-950 font-bold' : 'text-slate-200 hover:text-white'
                }`}
              >
                <Eye className="w-3 h-3" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="text-xs text-white/85 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)]">
            Drag mouse or touch horizontally to rotate 360°
          </div>
        </div>
      </div>
    </div>
  );
}
