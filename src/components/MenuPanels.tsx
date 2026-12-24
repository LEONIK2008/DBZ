import { useEffect, useRef, useState } from 'react';
import {
  Ban,
  Check,
  Copy,
  Link2,
  MapPin,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  ShoppingBag,
  Trash2,
  UserPlus,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ABILITIES,
  BIOMES,
  FORM_LIST,
  GRAPHICS_PRESETS,
  QUESTS,
  SHOP_ITEMS,
  computePowerLevel,
} from '../game/data';
import {
  ActivePanel,
  BiomeId,
  CharacterProfile,
  ChatMessage,
  GraphicsQuality,
  GraphicsSettings,
  NetPlayerState,
  NpcDef,
  RoomSummary,
  SensitivitySettings,
  WeatherId,
} from '../game/types';
import { FriendRecord } from '../lib/firebase';
import { MultiplayerStatus } from '../game/multiplayer';
import { GpuCapabilities } from '../game/gpuProfiler';

interface MenuPanelsProps {
  panel: ActivePanel;
  profile: CharacterProfile;
  npc: NpcDef | null;
  rooms: RoomSummary[];
  currentRoom: RoomSummary | null;
  remotePlayers: NetPlayerState[];
  myPlayerId: string | null;
  accountName: string | null;
  mpStatus: MultiplayerStatus;
  mpError: string | null;
  onlineCount: number;
  messages: ChatMessage[];
  friends: FriendRecord[];
  mutedIds: string[];
  blockedIds: string[];
  isSignedIn: boolean;
  quality: GraphicsQuality;
  graphics: GraphicsSettings;
  gpuCaps: GpuCapabilities | null;
  sensitivity: number;
  sensitivitySettings?: SensitivitySettings;
  timeOfDay: number;
  weatherOverride: WeatherId | null;
  sfxVolume: number;
  ambientVolume: number;
  muted: boolean;
  onClose: () => void;
  onUpdateProfile: (p: CharacterProfile) => void;
  onUseItem: (id: string) => void;
  onBuyItem: (id: string) => void;
  onAcceptQuest: (questId: string) => void;
  onClaimQuest: (questId: string) => void;
  onHealNpc: () => void;
  onTeleport: (id: BiomeId) => void;
  onCreateRoom: (name: string, isPublic: boolean) => void;
  onJoinRoom: (code: string) => void;
  onRefreshRooms: () => void;
  onReconnectMp?: () => void;
  onSendChat: (channel: 'global' | 'room' | 'private', text: string, targetId?: string) => void;
  onToggleMuteUser: (id: string) => void;
  onToggleBlockUser: (id: string) => void;
  onReportUser: (targetId: string, snippet: string) => void;
  onAddFriend: (p: { friendUid: string; friendName: string; friendSpecies: CharacterProfile['species'] }) => void;
  onRemoveFriend: (friendUid: string) => void;
  onSetQuality: (q: GraphicsQuality) => void;
  onUpdateGraphics: (g: GraphicsSettings) => void;
  onSetSensitivity: (s: number) => void;
  onUpdateSensitivity?: (next: SensitivitySettings) => void;
  onSetTimeOfDay: (t: number) => void;
  onSetWeather: (w: WeatherId | null) => void;
  onSetVolumes: (sfx: number, amb: number) => void;
  onToggleMute: () => void;
  onSaveCloud: () => void;
  onSignIn: () => void;
  onReturnTitle: () => void;
}

export function MenuPanels(props: MenuPanelsProps) {
  const { panel, profile, onClose } = props;
  const [charTab, setCharTab] = useState<'stats' | 'skills' | 'forms' | 'quests' | 'bag'>('stats');
  const [mpTab, setMpTab] = useState<'rooms' | 'friends' | 'players'>('rooms');
  const [roomName, setRoomName] = useState(`${profile.name}'s Realm`);
  const [roomPublic, setRoomPublic] = useState(true);
  const [joinCode, setJoinCode] = useState('');
  const [chatChannel, setChatChannel] = useState<'room' | 'global' | 'private'>('room');
  const [chatTargetId, setChatTargetId] = useState<string>('');
  const [chatInput, setChatInput] = useState('');
  const [copiedKey, setCopiedKey] = useState<'code' | 'link' | null>(null);
  const chatInputRef = useRef<HTMLInputElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const copyToClipboard = (value: string, key: 'code' | 'link') => {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(value).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    }).catch(() => {});
  };

  useEffect(() => {
    if (panel !== 'chat') return;
    // Focus immediately and again on the next frame so focus reliably lands after pointer-lock exit
    chatInputRef.current?.focus();
    const raf = requestAnimationFrame(() => {
      chatInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [panel]);

  useEffect(() => {
    if (panel !== 'chat') return;
    chatEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [panel, props.messages.length, chatChannel]);

  if (!panel) return null;

  const upgradeStat = (key: 'strength' | 'defense' | 'aetherPower' | 'flightSpeed' | 'maxHp' | 'maxAether') => {
    if (profile.skillPoints <= 0) return;
    const next = structuredClone(profile);
    next.skillPoints -= 1;
    if (key === 'maxHp') next.stats.maxHp += 80;
    else if (key === 'maxAether') next.stats.maxAether += 12;
    else next.stats[key] += 2;
    next.powerLevel = computePowerLevel(next);
    props.onUpdateProfile(next);
  };

  const equipAbility = (abId: string, slot: number) => {
    const next = structuredClone(profile);
    next.equippedAbilityIds[slot] = abId;
    props.onUpdateProfile(next);
  };

  const filteredMessages = props.messages.filter((m) => {
    if (props.blockedIds.includes(m.senderId)) return false;
    if (props.mutedIds.includes(m.senderId)) return false;
    if (chatChannel === 'global') return m.channel === 'global';
    if (chatChannel === 'private') return m.channel === 'private';
    return m.channel === 'room';
  });

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/55 pointer-events-auto">
      <div className="dv-panel dv-chamfer w-full max-w-2xl max-h-[86vh] flex flex-col overflow-hidden text-slate-100">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
          <h2 className="font-display font-bold text-lg text-amber-400 capitalize">
            {panel === 'npc' ? props.npc?.name || 'NPC' : panel === 'map' ? 'World Map & Fast Travel' : panel}
          </h2>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto dv-scroll p-5 space-y-4">
          {/* ===== CHARACTER PANEL ===== */}
          {panel === 'character' && (
            <>
              <div className="flex gap-1 flex-wrap">
                {(['stats', 'skills', 'forms', 'quests', 'bag'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setCharTab(t)}
                    className={`px-3 py-1.5 text-xs font-semibold capitalize rounded-sm cursor-pointer ${
                      charTab === t ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300 hover:text-white'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              {charTab === 'stats' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-sm bg-slate-900/75 p-3 border border-white/10">
                    <div>
                      <div className="font-display font-bold text-white">{profile.name} · Lv.{profile.level}</div>
                      <div className="text-xs text-slate-400 capitalize">{profile.species} · {profile.fightingStyle} style</div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-amber-400 tabular-nums">PL {profile.powerLevel.toLocaleString()}</div>
                      <div className="text-xs text-sky-300 tabular-nums">{profile.skillPoints} Skill Pts · {profile.currency} Zeni</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(
                      [
                        ['strength', 'Strength', profile.stats.strength],
                        ['defense', 'Defense', profile.stats.defense],
                        ['aetherPower', 'Aether Power', profile.stats.aetherPower],
                        ['flightSpeed', 'Flight Speed', profile.stats.flightSpeed],
                        ['maxHp', 'Max Health', profile.stats.maxHp],
                        ['maxAether', 'Max Aether', profile.stats.maxAether],
                      ] as const
                    ).map(([k, label, val]) => (
                      <div key={k} className="flex items-center justify-between bg-slate-900/70 border border-white/10 px-3 py-2">
                        <div>
                          <div className="text-xs text-slate-400">{label}</div>
                          <div className="font-mono font-bold text-base text-white tabular-nums">{val}</div>
                        </div>
                        <button
                          onClick={() => upgradeStat(k)}
                          disabled={profile.skillPoints <= 0}
                          className="p-1.5 bg-amber-500/20 hover:bg-amber-500/35 disabled:opacity-30 text-amber-300 rounded-sm cursor-pointer"
                          title="Spend 1 Skill Point"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {charTab === 'skills' && (
                <div className="space-y-2.5">
                  <div className="text-xs text-slate-400">Assign any unlocked Aether ability to slots 1–4.</div>
                  {ABILITIES.map((ab) => {
                    const locked = profile.level < ab.unlockLevel;
                    return (
                      <div key={ab.id} className="bg-slate-900/70 border border-white/10 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: ab.color }} />
                            <span className="font-display font-bold text-sm text-white">{ab.name}</span>
                            <span className="text-xs text-slate-400 tabular-nums">{ab.cost} Aether · {ab.cooldown}s CD</span>
                          </div>
                          <div className="text-xs text-slate-400 mt-0.5">{ab.description}</div>
                        </div>
                        {locked ? (
                          <span className="text-xs text-rose-400 shrink-0">Unlocks Lv.{ab.unlockLevel}</span>
                        ) : (
                          <div className="flex gap-1 shrink-0">
                            {[0, 1, 2, 3].map((slot) => {
                              const equipped = profile.equippedAbilityIds[slot] === ab.id;
                              return (
                                <button
                                  key={slot}
                                  onClick={() => equipAbility(ab.id, slot)}
                                  className={`w-7 h-7 font-mono text-xs font-bold rounded-sm cursor-pointer ${
                                    equipped ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                                  }`}
                                >
                                  {slot + 1}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {charTab === 'forms' && (
                <div className="space-y-2.5">
                  {FORM_LIST.map((f) => {
                    const unlocked = profile.level >= f.unlockLevel || profile.unlockedForms.includes(f.id);
                    return (
                      <div key={f.id} className="bg-slate-900/70 border border-white/10 p-3 flex items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="w-3 h-3 rounded-full" style={{ backgroundColor: f.auraColor }} />
                            <span className="font-display font-bold text-sm text-white">{f.name}</span>
                            <span className="text-xs font-mono text-amber-400 tabular-nums">×{f.statMult.toFixed(2)}</span>
                          </div>
                          <div className="text-xs text-slate-400 mt-0.5">{f.description}</div>
                        </div>
                        <span className={`text-xs shrink-0 ${unlocked ? 'text-emerald-400' : 'text-slate-500'}`}>
                          {unlocked ? 'Unlocked' : `Lv.${f.unlockLevel}`}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {charTab === 'quests' && (
                <div className="space-y-2.5">
                  {QUESTS.map((q) => {
                    const st = profile.questStates[q.id] || { status: 'available', progress: 0 };
                    const done = st.progress >= q.targetCount && st.status === 'active';
                    return (
                      <div key={q.id} className="bg-slate-900/70 border border-white/10 p-3 flex items-center justify-between gap-3">
                        <div>
                          <div className="font-display font-bold text-sm text-white">{q.title}</div>
                          <div className="text-xs text-slate-400">{q.description}</div>
                          <div className="text-xs text-amber-300 mt-1 tabular-nums">
                            Reward: {q.rewardXp} XP · {q.rewardCurrency} Zeni
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          {st.status === 'completed' ? (
                            <span className="text-xs text-emerald-400 font-semibold">Completed</span>
                          ) : done ? (
                            <button
                              onClick={() => props.onClaimQuest(q.id)}
                              className="px-3 py-1.5 bg-emerald-500 text-slate-950 font-semibold text-xs rounded-sm cursor-pointer"
                            >
                              Claim
                            </button>
                          ) : st.status === 'active' ? (
                            <span className="font-mono text-xs text-sky-300 tabular-nums">{st.progress}/{q.targetCount}</span>
                          ) : (
                            <button
                              onClick={() => props.onAcceptQuest(q.id)}
                              className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/50 text-amber-300 text-xs font-semibold rounded-sm cursor-pointer"
                            >
                              Track
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {charTab === 'bag' && (
                <div className="space-y-2.5">
                  <div className="text-xs text-slate-300 tabular-nums">Currency: {profile.currency} Zeni</div>
                  {SHOP_ITEMS.filter((i) => (profile.inventory[i.id] || 0) > 0).length === 0 ? (
                    <div className="text-sm text-slate-400 py-6 text-center">Your pack is empty. Visit Mira or Nova to buy items.</div>
                  ) : (
                    SHOP_ITEMS.filter((i) => (profile.inventory[i.id] || 0) > 0).map((item) => (
                      <div key={item.id} className="bg-slate-900/70 border border-white/10 p-3 flex items-center justify-between">
                        <div>
                          <div className="text-sm font-semibold text-white">
                            {item.name} <span className="text-xs text-amber-400 font-mono">×{profile.inventory[item.id]}</span>
                          </div>
                          <div className="text-xs text-slate-400">{item.description}</div>
                        </div>
                        {item.category === 'consumable' && (
                          <button
                            onClick={() => props.onUseItem(item.id)}
                            className="px-3 py-1.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs rounded-sm cursor-pointer"
                          >
                            Use
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </>
          )}

          {/* ===== WORLD MAP ===== */}
          {panel === 'map' && (
            <div className="space-y-3">
              <div className="bg-emerald-950/45 border border-emerald-400/30 px-3.5 py-2 text-xs text-emerald-200">
                Single seamless 3.2 km × 3.2 km grassy valley &amp; forest world — fast-travel between scenic landmarks below.
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {BIOMES.map((b) => (
                <div key={b.id} className="bg-slate-900/75 border border-white/10 p-3.5 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="font-display font-bold text-base text-white">{b.name}</span>
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: b.accentColor }} />
                    </div>
                    <div className="text-xs text-sky-300">{b.subtitle}</div>
                    <p className="text-xs text-slate-400 mt-1.5">{b.description}</p>
                  </div>
                  <button
                    onClick={() => {
                      props.onTeleport(b.id);
                      onClose();
                    }}
                    className="w-full py-2 bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-white font-semibold text-xs rounded-sm flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>{profile.currentArea === b.id ? 'Return to Spawn' : 'Travel Here'}</span>
                  </button>
                </div>
              ))}
              </div>
            </div>
          )}

          {/* ===== MULTIPLAYER ===== */}
          {panel === 'multiplayer' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
                <div className="flex gap-1">
                  {(['rooms', 'friends', 'players'] as const).map((t) => (
                    <button
                      key={t}
                      onClick={() => setMpTab(t)}
                      className={`px-3 py-1.5 text-xs font-semibold capitalize rounded-sm cursor-pointer ${
                        mpTab === t ? 'bg-emerald-500 text-slate-950' : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {t}
                      {t === 'players' && props.mpStatus === 'connected' ? ` (${props.remotePlayers.length + 1})` : ''}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2 text-[11px] font-mono">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm border ${
                      props.mpStatus === 'connected'
                        ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-300'
                        : props.mpStatus === 'connecting'
                        ? 'border-amber-400/50 bg-amber-500/15 text-amber-300'
                        : props.mpStatus === 'error'
                        ? 'border-rose-400/50 bg-rose-500/15 text-rose-300'
                        : 'border-slate-500/40 bg-slate-800/80 text-slate-300'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        props.mpStatus === 'connected'
                          ? 'bg-emerald-400'
                          : props.mpStatus === 'connecting'
                          ? 'bg-amber-400 animate-pulse'
                          : props.mpStatus === 'error'
                          ? 'bg-rose-400'
                          : 'bg-slate-400'
                      }`}
                    />
                    {props.mpStatus === 'connected'
                      ? `${props.onlineCount} Online`
                      : props.mpStatus === 'connecting'
                      ? 'Connecting'
                      : props.mpStatus === 'error'
                      ? 'Disconnected'
                      : 'Signed Out'}
                  </span>
                </div>
              </div>

              {!props.isSignedIn ? (
                <div className="bg-slate-900/75 border border-white/10 p-6 text-center space-y-3 rounded-sm">
                  <div className="font-display font-bold text-lg text-white">Sign In for Real Multiplayer</div>
                  <p className="text-sm text-slate-300 max-w-md mx-auto">
                    Connect with your Google account so every player in the world uses their verified account name and ID. No bots or guest clones are shown.
                  </p>
                  <button
                    onClick={props.onSignIn}
                    className="px-5 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm rounded-sm cursor-pointer"
                  >
                    Sign In with Google
                  </button>
                </div>
              ) : props.mpStatus === 'error' ? (
                <div className="bg-rose-950/35 border border-rose-500/40 p-5 text-center space-y-3 rounded-sm">
                  <div className="font-display font-bold text-base text-rose-200">Multiplayer Connection Interrupted</div>
                  <p className="text-xs text-slate-300">{props.mpError || 'Could not verify or reach the multiplayer server.'}</p>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      onClick={() => props.onReconnectMp?.()}
                      className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs rounded-sm inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Reconnect
                    </button>
                    <button
                      onClick={props.onSignIn}
                      className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white font-semibold text-xs rounded-sm cursor-pointer"
                    >
                      Re-Sign In
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {mpTab === 'rooms' && (
                    <div className="space-y-4">
                      <div className="bg-slate-900/75 border border-emerald-500/30 p-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs text-slate-400 flex items-center gap-2">
                            <span>Active Room</span>
                            {props.currentRoom?.hostId && props.currentRoom.hostId === props.myPlayerId && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-400/40">
                                HOST
                              </span>
                            )}
                          </div>
                          <div className="font-display font-bold text-base text-white">
                            {props.currentRoom?.name || 'Connecting to realm...'}
                          </div>
                          {props.currentRoom && (
                            <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                              {props.currentRoom.playerCount}/{props.currentRoom.maxPlayers} real players · {props.currentRoom.isPublic ? 'Public' : 'Private'}
                            </div>
                          )}
                        </div>
                        {props.currentRoom && (
                          <div className="flex flex-col items-end gap-1.5">
                            <div className="font-mono text-sm font-bold text-emerald-400 tabular-nums">
                              Code: {props.currentRoom.code}
                            </div>
                            <div className="flex gap-1.5">
                              <button
                                onClick={() => copyToClipboard(props.currentRoom!.code, 'code')}
                                className="px-2 py-1 bg-slate-800 hover:bg-slate-700 border border-white/15 text-[11px] text-slate-200 rounded-sm inline-flex items-center gap-1 cursor-pointer"
                              >
                                {copiedKey === 'code' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                                {copiedKey === 'code' ? 'Copied' : 'Copy Code'}
                              </button>
                              <button
                                onClick={() => {
                                  const url = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(props.currentRoom!.code)}`;
                                  copyToClipboard(url, 'link');
                                }}
                                className="px-2 py-1 bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/40 text-[11px] text-sky-200 rounded-sm inline-flex items-center gap-1 cursor-pointer"
                              >
                                {copiedKey === 'link' ? <Check className="w-3 h-3 text-emerald-400" /> : <Link2 className="w-3 h-3" />}
                                {copiedKey === 'link' ? 'Copied Link' : 'Invite Link'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Join by Code */}
                      <div className="flex gap-2">
                        <input
                          value={joinCode}
                          onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                          placeholder="Enter Room Code"
                          maxLength={10}
                          className="flex-1 bg-slate-900 border border-white/20 px-3 py-2 text-sm text-white rounded-sm uppercase font-mono"
                        />
                        <button
                          onClick={() => {
                            if (joinCode.trim()) props.onJoinRoom(joinCode.trim());
                          }}
                          disabled={props.mpStatus !== 'connected'}
                          className="px-4 py-2 bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-sm cursor-pointer"
                        >
                          Join
                        </button>
                      </div>

                      {/* Create Room */}
                      <div className="bg-slate-900/70 border border-white/10 p-3 space-y-2">
                        <div className="text-xs font-semibold text-slate-300">Create New Room</div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            value={roomName}
                            onChange={(e) => setRoomName(e.target.value)}
                            maxLength={32}
                            className="flex-1 bg-slate-950 border border-white/20 px-3 py-1.5 text-sm text-white rounded-sm"
                            placeholder="Room Name"
                          />
                          <button
                            onClick={() => setRoomPublic(!roomPublic)}
                            className="px-3 py-1.5 bg-slate-800 border border-white/15 text-xs text-slate-200 rounded-sm cursor-pointer"
                          >
                            {roomPublic ? 'Public' : 'Private'}
                          </button>
                          <button
                            onClick={() => props.onCreateRoom(roomName, roomPublic)}
                            disabled={props.mpStatus !== 'connected'}
                            className="px-4 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs rounded-sm cursor-pointer"
                          >
                            Create
                          </button>
                        </div>
                      </div>

                      {/* Public Rooms List */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-300">Public Realms</span>
                          <button onClick={props.onRefreshRooms} className="text-xs text-sky-400 hover:underline cursor-pointer">
                            Refresh
                          </button>
                        </div>
                        {props.rooms.length === 0 ? (
                          <div className="text-xs text-slate-400 py-3 text-center">No public rooms loaded yet.</div>
                        ) : (
                          props.rooms.map((r) => (
                            <div key={r.code} className="flex items-center justify-between bg-slate-900/70 border border-white/10 px-3 py-2">
                              <div>
                                <div className="text-sm font-semibold text-white">{r.name}</div>
                                <div className="text-xs text-slate-400 font-mono tabular-nums">
                                  {r.code} · {r.playerCount}/{r.maxPlayers} players
                                </div>
                              </div>
                              <button
                                onClick={() => props.onJoinRoom(r.code)}
                                disabled={props.mpStatus !== 'connected'}
                                className="px-3 py-1.5 bg-emerald-500/20 hover:bg-emerald-500/35 disabled:opacity-50 border border-emerald-400/50 text-emerald-300 text-xs font-semibold rounded-sm cursor-pointer"
                              >
                                {props.currentRoom?.code === r.code ? 'Joined' : 'Enter'}
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}

                  {mpTab === 'friends' && (
                    <div className="space-y-3">
                      {props.friends.length === 0 ? (
                        <div className="text-center py-6 text-sm text-slate-400">
                          No friends added yet. Meet real players in a room and add them from the Players tab.
                        </div>
                      ) : (
                        props.friends.map((f) => {
                          const onlineMatch = props.remotePlayers.find((rp) => rp.id === f.friendUid);
                          return (
                            <div key={f.friendUid} className="flex items-center justify-between bg-slate-900/70 border border-white/10 px-3 py-2">
                              <div>
                                <div className="text-sm font-semibold text-white flex items-center gap-2">
                                  <span>{f.friendName}</span>
                                  {onlineMatch && <span className="text-[10px] font-mono text-emerald-400">In Room</span>}
                                </div>
                                <div className="text-xs text-slate-400 capitalize">{f.friendSpecies}</div>
                              </div>
                              <button
                                onClick={() => props.onRemoveFriend(f.friendUid)}
                                className="p-1.5 text-rose-400 hover:bg-rose-500/20 rounded-sm cursor-pointer"
                                title="Remove Friend"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {mpTab === 'players' && (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-slate-300">
                        Connected in {props.currentRoom?.code || 'Room'} ({props.mpStatus === 'connected' ? props.remotePlayers.length + 1 : 0})
                      </div>

                      {props.mpStatus === 'connected' && (
                        <div className="flex items-center justify-between bg-emerald-950/30 border border-emerald-500/35 px-3 py-2">
                          <div>
                            <div className="text-sm font-semibold text-white flex items-center gap-2">
                              <span className="w-2 h-2 rounded-full bg-emerald-400" />
                              <span>{props.accountName || profile.name}</span>
                              <span className="text-[10px] font-mono px-1.5 py-0.5 bg-emerald-500/20 text-emerald-300">YOU</span>
                            </div>
                            <div className="text-xs text-slate-400 capitalize">Lv.{profile.level} · {profile.species} · Verified Account</div>
                          </div>
                        </div>
                      )}

                      {props.remotePlayers.length === 0 ? (
                        <div className="text-sm text-slate-400 py-5 text-center border border-white/5 bg-slate-950/40 rounded-sm">
                          No other signed-in players are in this room yet. Share code{' '}
                          <span className="font-mono text-emerald-300">{props.currentRoom?.code || '—'}</span> so your friend can join!
                        </div>
                      ) : (
                        props.remotePlayers.map((rp) => (
                          <div key={rp.id} className="flex items-center justify-between bg-slate-900/70 border border-white/10 px-3 py-2">
                            <div>
                              <div className="text-sm font-semibold text-white flex items-center gap-2">
                                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                                <span>{rp.name}</span>
                              </div>
                              <div className="text-xs text-slate-400 capitalize">Lv.{rp.level} · {rp.species} · {rp.area}</div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() =>
                                  props.onAddFriend({
                                    friendUid: rp.id,
                                    friendName: rp.name,
                                    friendSpecies: (rp.species as CharacterProfile['species']) || 'earthborn',
                                  })
                                }
                                className="p-1.5 bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-300 rounded-sm cursor-pointer"
                                title="Add Friend"
                              >
                                <UserPlus className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => {
                                  setChatChannel('private');
                                  setChatTargetId(rp.id);
                                }}
                                className="px-2.5 py-1 bg-sky-500/20 hover:bg-sky-500/35 text-sky-300 text-xs rounded-sm cursor-pointer"
                              >
                                Whisper
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {/* ===== CHAT ===== */}
          {panel === 'chat' && (
            <div className="flex flex-col h-[52vh]">
              <div className="flex gap-1 mb-2">
                {(['room', 'global', 'private'] as const).map((ch) => (
                  <button
                    key={ch}
                    onClick={() => setChatChannel(ch)}
                    className={`px-3 py-1 text-xs font-semibold capitalize rounded-sm cursor-pointer ${
                      chatChannel === ch ? 'bg-sky-500 text-slate-950' : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {ch}
                  </button>
                ))}
              </div>

              {chatChannel === 'private' && (
                <select
                  value={chatTargetId}
                  onChange={(e) => setChatTargetId(e.target.value)}
                  className="mb-2 bg-slate-900 border border-white/20 px-2 py-1.5 text-xs text-white rounded-sm"
                >
                  <option value="">Select warrior in room...</option>
                  {props.remotePlayers.map((rp) => (
                    <option key={rp.id} value={rp.id}>{rp.name}</option>
                  ))}
                </select>
              )}

              <div className="flex-1 overflow-y-auto dv-scroll bg-slate-950/80 border border-white/10 p-3 space-y-2 rounded-sm">
                {filteredMessages.length === 0 ? (
                  <div className="text-xs text-slate-500 text-center py-8">No messages yet in {chatChannel} chat.</div>
                ) : (
                  filteredMessages.map((m) => (
                    <div key={m.id} className="group flex items-start justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-semibold mr-1.5" style={{ color: m.senderColor }}>{m.senderName}</span>
                        <span className="text-slate-200 break-words">{m.text}</span>
                        <span className="ml-2 text-[10px] text-slate-500 font-mono">
                          {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <div className="opacity-0 group-hover:opacity-100 flex items-center gap-1.5 shrink-0">
                        <button onClick={() => props.onToggleMuteUser(m.senderId)} title="Mute" className="text-slate-400 hover:text-amber-300 cursor-pointer">
                          <VolumeX className="w-3.5 h-3.5" />
                        </button>
                        <button onClick={() => props.onToggleBlockUser(m.senderId)} title="Block" className="text-slate-400 hover:text-orange-400 cursor-pointer">
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                        <button onClick={() => props.onReportUser(m.senderId, m.text)} title="Report" className="text-slate-400 hover:text-rose-400 cursor-pointer">
                          <ShieldAlert className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
                <div ref={chatEndRef} />
              </div>

              {(props.mutedIds.length > 0 || props.blockedIds.length > 0) && (
                <div className="flex flex-wrap gap-2 mt-1.5 text-[11px] text-slate-400">
                  {props.mutedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => props.mutedIds.forEach((id) => props.onToggleMuteUser(id))}
                      className="text-amber-300 hover:underline cursor-pointer"
                    >
                      Unmute all ({props.mutedIds.length})
                    </button>
                  )}
                  {props.blockedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => props.blockedIds.forEach((id) => props.onToggleBlockUser(id))}
                      className="text-orange-300 hover:underline cursor-pointer"
                    >
                      Unblock all ({props.blockedIds.length})
                    </button>
                  )}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!chatInput.trim()) return;
                  props.onSendChat(chatChannel, chatInput.trim(), chatTargetId || undefined);
                  setChatInput('');
                }}
                className="flex gap-2 mt-2"
              >
                <input
                  ref={chatInputRef}
                  autoFocus
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  maxLength={200}
                  placeholder={`Message ${chatChannel}... (Esc to close)`}
                  className="flex-1 bg-slate-900 border border-white/20 px-3 py-2 text-sm text-white rounded-sm outline-none focus:border-sky-400"
                />
                <button
                  type="submit"
                  className="px-4 py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs rounded-sm flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send</span>
                </button>
              </form>
            </div>
          )}

          {/* ===== NPC DIALOGUE & SHOP ===== */}
          {panel === 'npc' && props.npc && (
            <div className="space-y-4">
              <div className="bg-slate-900/75 border border-white/10 p-4 space-y-2">
                <div className="text-xs text-sky-300 font-medium">{props.npc.role}</div>
                <p className="text-sm text-white font-medium">"{props.npc.greeting}"</p>
                {props.npc.dialogue.map((line, i) => (
                  <p key={i} className="text-xs text-slate-300">{line}</p>
                ))}
              </div>

              {props.npc.isTrainer && (
                <button
                  onClick={props.onHealNpc}
                  className="w-full py-2.5 bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/50 text-emerald-200 font-semibold text-sm rounded-sm cursor-pointer"
                >
                  Rest & Restore HP / Aether
                </button>
              )}

              {props.npc.questId && (
                <button
                  onClick={() => props.onAcceptQuest(props.npc!.questId!)}
                  className="w-full py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm rounded-sm cursor-pointer"
                >
                  Accept / Track Quest
                </button>
              )}

              {props.npc.hasShop && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
                    <span className="flex items-center gap-1.5"><ShoppingBag className="w-4 h-4 text-amber-400" /> Supplies & Gear</span>
                    <span className="font-mono text-amber-400 tabular-nums">{profile.currency} Zeni</span>
                  </div>
                  {SHOP_ITEMS.map((item) => (
                    <div key={item.id} className="bg-slate-900/70 border border-white/10 p-3 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-white">{item.name}</div>
                        <div className="text-xs text-slate-400">{item.description}</div>
                      </div>
                      <button
                        onClick={() => props.onBuyItem(item.id)}
                        disabled={profile.currency < item.price}
                        className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-mono font-bold text-xs rounded-sm cursor-pointer shrink-0"
                      >
                        {item.price} Z
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ===== SETTINGS ===== */}
          {panel === 'settings' && (
            <div className="space-y-4">
              {props.gpuCaps && (
                <div className="bg-slate-900/75 border border-white/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs rounded-sm">
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate">
                      GPU: <span className="text-sky-300 font-mono">{props.gpuCaps.gpuLabel}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono">
                      WebGL {props.gpuCaps.webglVersion} · Max Tex {props.gpuCaps.maxTextureSize}px
                      {props.gpuCaps.isLegacyGpu ? ' · Legacy GPU Mode' : ''}
                    </div>
                    {props.gpuCaps.warnings.length > 0 && (
                      <div className="text-[11px] text-amber-300 mt-0.5">{props.gpuCaps.warnings[0]}</div>
                    )}
                  </div>
                  <button
                    onClick={() =>
                      props.onUpdateGraphics({
                        ...GRAPHICS_PRESETS[props.gpuCaps!.recommendedPreset],
                        showCrosshair: props.graphics.showCrosshair,
                        showPerfMonitor: props.graphics.showPerfMonitor,
                      })
                    }
                    className="px-3 py-1.5 bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/50 text-emerald-200 font-semibold text-xs rounded-sm cursor-pointer shrink-0"
                  >
                    Use Recommended ({props.gpuCaps.recommendedPreset === 'medium' ? 'Balanced' : props.gpuCaps.recommendedPreset === 'high' || props.gpuCaps.recommendedPreset === 'ultra' ? 'Quality' : 'Performance'})
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-300">Graphics Mode</div>
                  <div className="flex flex-wrap gap-1">
                    {([
                      ['low', 'Performance'],
                      ['medium', 'Balanced'],
                      ['high', 'Quality'],
                    ] as Array<[GraphicsQuality, string]>).map(([q, label]) => (
                      <button
                        key={q}
                        onClick={() =>
                          props.onUpdateGraphics({
                            ...GRAPHICS_PRESETS[q],
                            showCrosshair: props.graphics.showCrosshair,
                            showPerfMonitor: props.graphics.showPerfMonitor,
                          })
                        }
                        className={`flex-1 py-1.5 px-2 text-xs font-medium rounded-sm cursor-pointer ${
                          props.graphics.preset === q || (q === 'low' && props.graphics.preset === 'veryLow')
                            ? 'bg-amber-500 text-slate-950 font-bold'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-300">Weather</div>
                  <select
                    value={props.weatherOverride || 'auto'}
                    onChange={(e) => props.onSetWeather(e.target.value === 'auto' ? null : (e.target.value as WeatherId))}
                    className="w-full bg-slate-900 border border-white/20 px-3 py-1.5 text-xs text-white rounded-sm"
                  >
                    <option value="auto">Valley Default (Clear)</option>
                    <option value="clear">Clear Skies</option>
                    <option value="storm">Light Mist / Rain</option>
                    <option value="snow">Flurry Drift</option>
                  </select>
                </div>
              </div>

              {/* Granular Graphics Settings */}
              <div className="bg-slate-900/65 border border-white/10 p-3.5 space-y-3 rounded-sm">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-slate-300">
                      <span>Render Scale</span>
                      <span className="font-mono tabular-nums">{Math.round(props.graphics.renderScale * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.6}
                      max={1.25}
                      step={0.05}
                      value={props.graphics.renderScale}
                      onChange={(e) => props.onUpdateGraphics({ ...props.graphics, renderScale: Number(e.target.value) })}
                      className="w-full accent-amber-400"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-slate-300">
                      <span>Grass Density</span>
                      <span className="font-mono tabular-nums">{Math.round((props.graphics.grassDensity ?? props.graphics.vegetationDensity) * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={1.0}
                      step={0.05}
                      value={props.graphics.grassDensity ?? props.graphics.vegetationDensity}
                      onChange={(e) => props.onUpdateGraphics({ ...props.graphics, grassDensity: Number(e.target.value) })}
                      className="w-full accent-emerald-400"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-slate-300">
                      <span>Particle Density</span>
                      <span className="font-mono tabular-nums">{Math.round((props.graphics.particleDensity ?? 0.7) * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.25}
                      max={1.0}
                      step={0.05}
                      value={props.graphics.particleDensity ?? 0.7}
                      onChange={(e) => props.onUpdateGraphics({ ...props.graphics, particleDensity: Number(e.target.value) })}
                      className="w-full accent-amber-400"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs text-slate-300">
                      <span>Draw Distance</span>
                      <span className="font-mono tabular-nums">{props.graphics.drawDistance}m</span>
                    </div>
                    <input
                      type="range"
                      min={600}
                      max={3600}
                      step={100}
                      value={props.graphics.drawDistance}
                      onChange={(e) => props.onUpdateGraphics({ ...props.graphics, drawDistance: Number(e.target.value) })}
                      className="w-full accent-sky-400"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="text-xs text-slate-300">Shadow Quality</div>
                    <select
                      value={props.graphics.shadowQuality}
                      onChange={(e) =>
                        props.onUpdateGraphics({
                          ...props.graphics,
                          shadowQuality: e.target.value as GraphicsSettings['shadowQuality'],
                        })
                      }
                      className="w-full bg-slate-950 border border-white/20 px-2.5 py-1.5 text-xs text-white rounded-sm"
                    >
                      <option value="off">Off</option>
                      <option value="low">Low (512)</option>
                      <option value="medium">Medium (1024)</option>
                      <option value="high">High (2048)</option>
                      <option value="ultra">Ultra (4096)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <div className="text-xs text-slate-300">Texture Quality</div>
                    <select
                      value={props.graphics.textureQuality}
                      onChange={(e) =>
                        props.onUpdateGraphics({
                          ...props.graphics,
                          textureQuality: e.target.value as GraphicsSettings['textureQuality'],
                        })
                      }
                      className="w-full bg-slate-950 border border-white/20 px-2.5 py-1.5 text-xs text-white rounded-sm"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <div className="text-xs text-slate-300">Effects Quality</div>
                    <select
                      value={props.graphics.effectsQuality}
                      onChange={(e) =>
                        props.onUpdateGraphics({
                          ...props.graphics,
                          effectsQuality: e.target.value as GraphicsSettings['effectsQuality'],
                        })
                      }
                      className="w-full bg-slate-950 border border-white/20 px-2.5 py-1.5 text-xs text-white rounded-sm"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <div className="flex justify-between text-xs text-slate-300">
                      <span>Character Ink Outline</span>
                      <span className="font-mono tabular-nums">{Math.round(props.graphics.outlineStrength * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1.6}
                      step={0.05}
                      value={props.graphics.outlineStrength}
                      onChange={(e) => props.onUpdateGraphics({ ...props.graphics, outlineStrength: Number(e.target.value) })}
                      className="w-full accent-slate-200"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-x-5 gap-y-2 pt-1 text-xs text-slate-200">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={props.graphics.antiAliasing}
                      onChange={(e) => props.onUpdateGraphics({ ...props.graphics, antiAliasing: e.target.checked })}
                      className="accent-amber-400"
                    />
                    <span>Anti-Aliasing</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={props.graphics.ambientOcclusion}
                      onChange={(e) => props.onUpdateGraphics({ ...props.graphics, ambientOcclusion: e.target.checked })}
                      className="accent-amber-400"
                    />
                    <span>Ambient Occlusion</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={props.graphics.autoAdjust}
                      onChange={(e) => props.onUpdateGraphics({ ...props.graphics, autoAdjust: e.target.checked })}
                      className="accent-emerald-400"
                    />
                    <span>Auto-Adjust Performance</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={props.graphics.showPerfMonitor}
                      onChange={(e) => props.onUpdateGraphics({ ...props.graphics, showPerfMonitor: e.target.checked })}
                      className="accent-sky-400"
                    />
                    <span>Performance Monitor (F3)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={props.graphics.showCrosshair}
                      onChange={(e) => props.onUpdateGraphics({ ...props.graphics, showCrosshair: e.target.checked })}
                      className="accent-amber-400"
                    />
                    <span>Focus Crosshair</span>
                  </label>
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-xs text-slate-300">
                  <span>Time of Day</span>
                  <span className="font-mono tabular-nums">{Math.round(props.timeOfDay * 24)}:00</span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={0.95}
                  step={0.01}
                  value={props.timeOfDay}
                  onChange={(e) => props.onSetTimeOfDay(Number(e.target.value))}
                  className="w-full accent-amber-400"
                />
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-xs text-slate-300">
                  <span>Camera Sensitivity</span>
                  <span className="font-mono tabular-nums">{(props.sensitivity * 1000).toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min={0.002}
                  max={0.009}
                  step={0.0005}
                  value={props.sensitivity}
                  onChange={(e) => props.onSetSensitivity(Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-slate-300">
                    <span>SFX Volume</span>
                    <span className="font-mono tabular-nums">{Math.round(props.sfxVolume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={props.sfxVolume}
                    onChange={(e) => props.onSetVolumes(Number(e.target.value), props.ambientVolume)}
                    className="w-full accent-emerald-400"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs text-slate-300">
                    <span>Ambient Wind</span>
                    <span className="font-mono tabular-nums">{Math.round(props.ambientVolume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={props.ambientVolume}
                    onChange={(e) => props.onSetVolumes(props.sfxVolume, Number(e.target.value))}
                    className="w-full accent-emerald-400"
                  />
                </div>
              </div>

              {props.sensitivitySettings && props.onUpdateSensitivity && (
                <div className="bg-slate-900/65 border border-white/10 p-3.5 space-y-3 rounded-sm">
                  <div className="text-xs font-semibold text-sky-300 tracking-wide">
                    Camera, Controls &amp; Instinct Vision
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-slate-300">
                        <span>Mouse Sensitivity</span>
                        <span className="font-mono tabular-nums">{Math.round(props.sensitivitySettings.mouseSensitivity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.3}
                        max={2.4}
                        step={0.05}
                        value={props.sensitivitySettings.mouseSensitivity}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            mouseSensitivity: Number(e.target.value),
                          })
                        }
                        className="w-full accent-sky-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-slate-300">
                        <span>Vertical Sensitivity</span>
                        <span className="font-mono tabular-nums">{Math.round(props.sensitivitySettings.verticalSensitivity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.3}
                        max={2.4}
                        step={0.05}
                        value={props.sensitivitySettings.verticalSensitivity}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            verticalSensitivity: Number(e.target.value),
                          })
                        }
                        className="w-full accent-sky-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-slate-300">
                        <span>Camera Distance</span>
                        <span className="font-mono tabular-nums">{props.sensitivitySettings.cameraDistance.toFixed(1)}m</span>
                      </div>
                      <input
                        type="range"
                        min={4.5}
                        max={16}
                        step={0.5}
                        value={props.sensitivitySettings.cameraDistance}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            cameraDistance: Number(e.target.value),
                          })
                        }
                        className="w-full accent-sky-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-slate-300">
                        <span>Camera Smoothing</span>
                        <span className="font-mono tabular-nums">{Math.round(props.sensitivitySettings.cameraSmoothing * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={props.sensitivitySettings.cameraSmoothing}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            cameraSmoothing: Number(e.target.value),
                          })
                        }
                        className="w-full accent-sky-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-slate-300">
                        <span>Lock-On Strength</span>
                        <span className="font-mono tabular-nums">{Math.round(props.sensitivitySettings.lockOnStrength * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={props.sensitivitySettings.lockOnStrength}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            lockOnStrength: Number(e.target.value),
                          })
                        }
                        className="w-full accent-amber-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-slate-300">
                        <span>Mobile Joystick Sens</span>
                        <span className="font-mono tabular-nums">{Math.round(props.sensitivitySettings.mobileJoystickSensitivity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={1.8}
                        step={0.05}
                        value={props.sensitivitySettings.mobileJoystickSensitivity}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            mobileJoystickSensitivity: Number(e.target.value),
                          })
                        }
                        className="w-full accent-emerald-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-slate-300">
                        <span>Mobile Touch Look</span>
                        <span className="font-mono tabular-nums">{Math.round(props.sensitivitySettings.mobileTouchSensitivity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.4}
                        max={2.2}
                        step={0.05}
                        value={props.sensitivitySettings.mobileTouchSensitivity}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            mobileTouchSensitivity: Number(e.target.value),
                          })
                        }
                        className="w-full accent-emerald-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="text-xs text-slate-300">Instinct Vision Key</div>
                      <select
                        value={props.sensitivitySettings.instinctKey}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            instinctKey: e.target.value,
                          })
                        }
                        className="w-full bg-slate-950 border border-white/20 px-2.5 py-1.5 text-xs text-white rounded-sm"
                      >
                        <option value="KeyI">I</option>
                        <option value="KeyU">U</option>
                        <option value="KeyO">O</option>
                        <option value="KeyH">H</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-slate-300">
                        <span>Instinct Range</span>
                        <span className="font-mono tabular-nums">{props.sensitivitySettings.instinctRange}m</span>
                      </div>
                      <input
                        type="range"
                        min={40}
                        max={300}
                        step={10}
                        value={props.sensitivitySettings.instinctRange}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            instinctRange: Number(e.target.value),
                          })
                        }
                        className="w-full accent-cyan-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-slate-300">
                        <span>Instinct Duration</span>
                        <span className="font-mono tabular-nums">{props.sensitivitySettings.instinctDuration}s</span>
                      </div>
                      <input
                        type="range"
                        min={3}
                        max={12}
                        step={1}
                        value={props.sensitivitySettings.instinctDuration}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            instinctDuration: Number(e.target.value),
                          })
                        }
                        className="w-full accent-cyan-400"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-slate-300">
                        <span>Master Volume</span>
                        <span className="font-mono tabular-nums">{Math.round(props.sensitivitySettings.masterVolume * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={props.sensitivitySettings.masterVolume}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            masterVolume: Number(e.target.value),
                          })
                        }
                        className="w-full accent-emerald-400"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-5 gap-y-2 pt-1 text-xs text-slate-200">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={props.sensitivitySettings.invertY}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            invertY: e.target.checked,
                          })
                        }
                        className="accent-sky-400"
                      />
                      <span>Invert Y Axis</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={props.sensitivitySettings.cameraShake}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            cameraShake: e.target.checked,
                          })
                        }
                        className="accent-amber-400"
                      />
                      <span>Camera Shake</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={props.sensitivitySettings.showNameplates}
                        onChange={(e) =>
                          props.onUpdateSensitivity!({
                            ...props.sensitivitySettings!,
                            showNameplates: e.target.checked,
                          })
                        }
                        className="accent-cyan-400"
                      />
                      <span>Overhead Nameplates</span>
                    </label>
                  </div>
                </div>
              )}

              <div className="bg-slate-900/70 border border-white/10 p-3 text-xs text-slate-300 space-y-1">
                <div className="font-semibold text-white mb-1">Desktop Controls</div>
                <div>Click Canvas: Focus Camera · WASD: Move · LMB/J: 6-Stage Combo · RMB/K: Heavy Strike</div>
                <div>Space: Jump / Ascend · Ctrl / C: Descend · Shift: Dash / Boost · F: Flight Toggle · G: Ground Rush</div>
                <div>Q: Block · X: Dodge · R: Charge Aether · T: Transform · L: Lock-On · V: 1st/3rd Cam · {props.sensitivitySettings ? props.sensitivitySettings.instinctKey.replace('Key', '') : 'I'}: Instinct Vision</div>
                <div>1: Blast · Hold 2: Energy Beam · 3–7: Abilities · E: Interact NPC · Tab: Character · M: Map · Enter: Chat</div>
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                <button
                  onClick={props.onSaveCloud}
                  className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs rounded-sm flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{props.isSignedIn ? 'Save to Cloud' : 'Save Locally'}</span>
                </button>
                <button
                  onClick={props.onToggleMute}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium rounded-sm cursor-pointer"
                >
                  {props.muted ? 'Unmute Audio' : 'Mute Audio'}
                </button>
                <button
                  onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium rounded-sm cursor-pointer"
                >
                  Fullscreen
                </button>
                <button
                  onClick={props.onReturnTitle}
                  className="px-4 py-2 bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-200 text-xs font-semibold rounded-sm cursor-pointer ml-auto"
                >
                  Main Menu
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
