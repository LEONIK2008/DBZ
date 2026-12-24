import { User } from 'firebase/auth';
import { LogIn, LogOut, Play, Settings, Sparkles, UserCog, Users } from 'lucide-react';
import { CharacterProfile } from '../game/types';
import { MultiplayerStatus } from '../game/multiplayer';

interface TitleScreenProps {
  profile: CharacterProfile;
  user: User | null;
  onlineCount: number;
  mpConnected: boolean;
  mpStatus?: MultiplayerStatus;
  onContinue: () => void;
  onNewGame: () => void;
  onOpenCreator: () => void;
  onOpenMultiplayer: () => void;
  onOpenSettings: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

export function TitleScreen({
  profile,
  user,
  onlineCount,
  mpConnected,
  mpStatus = 'signed_out',
  onContinue,
  onNewGame,
  onOpenCreator,
  onOpenMultiplayer,
  onOpenSettings,
  onSignIn,
  onSignOut,
}: TitleScreenProps) {
  const statusText = !user
    ? 'Sign In for Online'
    : mpConnected
    ? `${onlineCount} Online`
    : mpStatus === 'error'
    ? 'Connection Issue'
    : 'Connecting...';

  return (
    <div className="fixed inset-0 pointer-events-none flex flex-col justify-between p-6 md:p-10 z-20">
      {/* Top Bar: Minimal brand & account action */}
      <div className="flex items-start justify-between gap-4">
        <div className="pointer-events-auto">
          <div className="flex items-center gap-3 text-xs font-medium text-white/90 drop-shadow-[0_1px_6px_rgba(0,0,0,0.65)]">
            <span className="tabular-nums">{statusText}</span>
            <span aria-hidden="true">·</span>
            <span>{profile.name} · Lv.{profile.level}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">PL {profile.powerLevel.toLocaleString()}</span>
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          {user ? (
            <button
              onClick={onSignOut}
              className="dv-panel dv-chamfer-sm px-3.5 py-2 text-xs font-medium text-slate-200 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5 text-sky-400" />
              <span className="max-w-[140px] truncate">{user.displayName || 'Warrior'}</span>
            </button>
          ) : (
            <button
              onClick={onSignIn}
              className="dv-panel dv-chamfer-sm px-3.5 py-2 text-xs font-medium text-white hover:border-sky-400/60 flex items-center gap-2 cursor-pointer transition-colors"
            >
              <LogIn className="w-3.5 h-3.5 text-sky-400" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </div>

      {/* Left-aligned Title Lockup & Menu keeping central hovering warrior 100% clear */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-8">
        <div className="pointer-events-auto max-w-md space-y-5">
          {/* Bespoke Inline SVG Title Crest */}
          <div className="space-y-1.5 drop-shadow-[0_6px_22px_rgba(9,13,22,0.72)]">
            <svg
              viewBox="0 0 420 76"
              className="w-[300px] sm:w-[370px] h-auto"
              role="img"
              aria-label="DRAGONVERSE"
            >
              <defs>
                <linearGradient id="dvGold" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#fef08a" />
                  <stop offset="48%" stopColor="#f59e0b" />
                  <stop offset="100%" stopColor="#ea580c" />
                </linearGradient>
                <linearGradient id="dvEdge" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="100%" stopColor="#38bdf8" />
                </linearGradient>
              </defs>
              <path
                d="M8 66 L396 66 L412 52"
                fill="none"
                stroke="url(#dvEdge)"
                strokeWidth="2.5"
                strokeOpacity="0.8"
              />
              <polygon points="10,10 34,10 20,24 20,44 10,54" fill="url(#dvGold)" />
              <text
                x="44"
                y="50"
                fill="#0b1120"
                stroke="#0b1120"
                strokeWidth="9"
                strokeLinejoin="round"
                fontFamily="Oxanium, sans-serif"
                fontWeight="800"
                fontSize="46"
                letterSpacing="3"
              >
                DRAGONVERSE
              </text>
              <text
                x="44"
                y="50"
                fill="url(#dvGold)"
                fontFamily="Oxanium, sans-serif"
                fontWeight="800"
                fontSize="46"
                letterSpacing="3"
              >
                DRAGONVERSE
              </text>
            </svg>
            <p className="text-sm font-medium text-white/95 pl-1 tracking-wide drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">
              Open-World Aether Fighting RPG
            </p>
          </div>

          {/* Primary Menu Buttons */}
          <div className="flex flex-col gap-2 w-64">
            <button
              onClick={onContinue}
              className="dv-chamfer bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-400 hover:to-orange-500 text-slate-950 font-display font-bold text-base px-5 py-3 flex items-center justify-between shadow-[0_8px_24px_rgba(245,158,11,0.35)] transition-transform active:scale-[0.98] cursor-pointer"
            >
              <span>Continue</span>
              <Play className="w-4 h-4 fill-current" />
            </button>

            <button
              onClick={onNewGame}
              className="dv-panel dv-chamfer-sm hover:border-amber-400/60 text-white font-medium text-sm px-4 py-2.5 flex items-center justify-between transition-colors cursor-pointer"
            >
              <span>New Game</span>
              <Sparkles className="w-4 h-4 text-amber-400" />
            </button>

            <button
              onClick={onOpenCreator}
              className="dv-panel dv-chamfer-sm hover:border-sky-400/60 text-white font-medium text-sm px-4 py-2.5 flex items-center justify-between transition-colors cursor-pointer"
            >
              <span>Character Creation</span>
              <UserCog className="w-4 h-4 text-sky-400" />
            </button>

            <button
              onClick={onOpenMultiplayer}
              className="dv-panel dv-chamfer-sm hover:border-emerald-400/60 text-white font-medium text-sm px-4 py-2.5 flex items-center justify-between transition-colors cursor-pointer"
            >
              <span>Multiplayer</span>
              <Users className="w-4 h-4 text-emerald-400" />
            </button>

            <button
              onClick={onOpenSettings}
              className="dv-panel dv-chamfer-sm hover:border-slate-300/50 text-slate-200 font-medium text-sm px-4 py-2.5 flex items-center justify-between transition-colors cursor-pointer"
            >
              <span>Settings</span>
              <Settings className="w-4 h-4 text-slate-400" />
            </button>
          </div>
        </div>

        {/* Single flat control hint line */}
        <div className="hidden lg:block text-right text-xs font-medium text-white/90 drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]">
          WASD Move · F Fly · Space Ascend · LMB/RMB Attack · R Charge · 1–4 Skills · T Transform
        </div>
      </div>
    </div>
  );
}
