import { ChatMessage, DestructibleNetState, NetPlayerState, RoomSummary } from './types';

export type MultiplayerStatus = 'signed_out' | 'connecting' | 'connected' | 'error';

export interface RemoteBeamEvent {
  id: string;
  active: boolean;
  origin?: [number, number, number];
  direction?: [number, number, number];
  color?: string;
  power?: number;
  hitPoint?: [number, number, number] | null;
}

export interface EnvCraterEvent {
  x: number;
  z: number;
  radius: number;
  depth: number;
  color: string;
  stage?: number;
  material?: string;
}

export interface SafePlayerProfilePayload {
  species: string;
  level: number;
  appearance: Record<string, unknown>;
}

export interface MultiplayerCallbacks {
  onWelcome?: (
    id: string,
    accountName: string,
    online: number,
    rooms: RoomSummary[],
    globalHistory: ChatMessage[]
  ) => void;
  onRoomJoined?: (
    room: RoomSummary,
    players: NetPlayerState[],
    bossStates: Record<string, { hp: number; maxHp: number; alive: boolean }>,
    chatHistory: ChatMessage[],
    destructibleStates?: Record<string, DestructibleNetState>,
    craters?: EnvCraterEvent[],
    shenronState?: {
      phase: 'hidden' | 'summoning' | 'active' | 'defeated';
      hp: number;
      maxHp: number;
      combatPhase: 1 | 2 | 3;
      arenaX: number;
      arenaY: number;
      arenaZ: number;
    }
  ) => void;
  onRoomUpdated?: (room: RoomSummary) => void;
  onRoomList?: (rooms: RoomSummary[], online: number) => void;
  onPlayerJoined?: (player: NetPlayerState) => void;
  onPlayerLeft?: (id: string) => void;
  onPlayerState?: (state: Partial<NetPlayerState> & { id: string }) => void;
  onPlayerProfile?: (id: string, player: NetPlayerState) => void;
  onCombatEvent?: (ev: {
    id: string;
    kind: string;
    abilityId?: string;
    color: string;
    origin?: number[];
    direction?: number[];
    targetId?: string;
    damage?: number;
  }) => void;
  onBossState?: (bossId: string, state: { hp: number; maxHp: number; alive: boolean }) => void;
  onBossDefeated?: (bossId: string, killerName: string) => void;
  onShenronState?: (
    state: {
      phase: 'hidden' | 'summoning' | 'active' | 'defeated';
      hp: number;
      maxHp: number;
      combatPhase: 1 | 2 | 3;
      arenaX: number;
      arenaY: number;
      arenaZ: number;
    },
    summonedBy?: string
  ) => void;
  onShenronAttack?: (ev: {
    kind: 'dragon_thunder' | 'dragon_breath' | 'serpent_storm' | 'dragon_meteor' | 'ancient_roar' | 'divine_explosion';
    origin?: [number, number, number];
    direction?: [number, number, number];
    targets?: Array<[number, number, number]>;
    radius?: number;
    phase: 1 | 2 | 3;
  }) => void;
  onDestructibleState?: (id: string, state: DestructibleNetState, attackerId?: string) => void;
  onEnvCrater?: (ev: EnvCraterEvent) => void;
  onEnvRestore?: (by?: string) => void;
  onRemoteBeam?: (ev: RemoteBeamEvent) => void;
  onInstinctState?: (ev: {
    approved: boolean;
    durationMs: number;
    cooldownMs: number;
    rangeMeters: number;
    remainingMs?: number;
    cooldownRemainingMs?: number;
  }) => void;
  onComboEvent?: (ev: { id: string; name: string; stage: number; rating: string }) => void;
  onChatMessage?: (msg: ChatMessage) => void;
  onRaceEvent?: (ev: { id: string; name: string; event: string; timeMs: number }) => void;
  onLatency?: (ms: number) => void;
  onStatusChange?: (status: MultiplayerStatus, connected: boolean, errorMessage?: string) => void;
  onError?: (message: string) => void;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private cb: MultiplayerCallbacks;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private closedManually = false;
  private authRetryAttempted = false;
  private authRejected = false;
  private tokenProvider: ((forceRefresh?: boolean) => Promise<string | null>) | null = null;
  private pendingRoomCode: string | null = null;
  public myId: string | null = null;
  public accountName: string | null = null;
  public connected = false;
  public status: MultiplayerStatus = 'signed_out';
  public latencyMs = 0;
  public lastProfile: SafePlayerProfilePayload | null = null;

  constructor(callbacks: MultiplayerCallbacks) {
    this.cb = callbacks;
  }

  private setStatus(status: MultiplayerStatus, errorMessage?: string) {
    this.status = status;
    this.connected = status === 'connected';
    this.cb.onStatusChange?.(status, this.connected, errorMessage);
  }

  public setPendingRoomCode(code: string | null) {
    const clean = (code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    this.pendingRoomCode = clean || null;
  }

  public connect(
    getIdToken: (forceRefresh?: boolean) => Promise<string | null>,
    options?: { initialRoomCode?: string | null; profile?: SafePlayerProfilePayload }
  ) {
    this.tokenProvider = getIdToken;
    if (options?.initialRoomCode !== undefined) {
      this.setPendingRoomCode(options.initialRoomCode);
    }
    if (options?.profile) {
      this.lastProfile = options.profile;
    }

    this.closedManually = false;
    this.authRejected = false;
    this.authRetryAttempted = false;

    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.setStatus('connecting');
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.setStatus('error', 'Unable to reach the multiplayer server.');
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.authRetryAttempted = false;
      void this.sendAuthHandshake(socket, false);
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      const type = String(msg.type || '');

      if (type === 'auth:required') {
        if (!this.authRetryAttempted && this.tokenProvider) {
          this.authRetryAttempted = true;
          void this.sendAuthHandshake(socket, true);
        }
        return;
      }

      if (type === 'auth:error') {
        const message = String(msg.message || 'Sign-in verification failed.');
        if (!this.authRetryAttempted && this.tokenProvider) {
          this.authRetryAttempted = true;
          void this.sendAuthHandshake(socket, true);
          return;
        }
        this.authRejected = true;
        this.myId = null;
        this.accountName = null;
        this.setStatus('error', message);
        this.cb.onError?.(message);
        return;
      }

      if (type === 'welcome') {
        this.myId = String(msg.id || '');
        this.accountName = String(msg.accountName || '');
        this.authRejected = false;
        this.setStatus('connected');
        if (this.pingTimer !== null) clearInterval(this.pingTimer);
        this.pingTimer = window.setInterval(() => {
          if (this.connected) {
            this.send({ type: 'ping', t: Date.now() });
          }
        }, 4000);
        this.send({ type: 'ping', t: Date.now() });
        this.cb.onWelcome?.(
          this.myId,
          this.accountName,
          Number(msg.onlineCount ?? 0),
          (msg.rooms as RoomSummary[]) || [],
          (msg.globalHistory as ChatMessage[]) || []
        );
      } else if (type === 'room:joined') {
        const room = msg.room as RoomSummary;
        this.pendingRoomCode = room?.code || this.pendingRoomCode;
        this.cb.onRoomJoined?.(
          room,
          (msg.players as NetPlayerState[]) || [],
          (msg.bossStates as Record<string, { hp: number; maxHp: number; alive: boolean }>) || {},
          (msg.chatHistory as ChatMessage[]) || [],
          (msg.destructibleStates as Record<string, DestructibleNetState>) || {},
          (msg.craters as EnvCraterEvent[]) || [],
          msg.shenronState as
            | {
                phase: 'hidden' | 'summoning' | 'active' | 'defeated';
                hp: number;
                maxHp: number;
                combatPhase: 1 | 2 | 3;
                arenaX: number;
                arenaY: number;
                arenaZ: number;
              }
            | undefined
        );
      } else if (type === 'room:updated') {
        if (msg.room) {
          this.cb.onRoomUpdated?.(msg.room as RoomSummary);
        }
      } else if (type === 'room:list') {
        this.cb.onRoomList?.((msg.rooms as RoomSummary[]) || [], Number(msg.onlineCount ?? 0));
      } else if (type === 'player:joined') {
        this.cb.onPlayerJoined?.(msg.player as NetPlayerState);
      } else if (type === 'player:left') {
        this.cb.onPlayerLeft?.(String(msg.id));
      } else if (type === 'player:state') {
        this.cb.onPlayerState?.(msg as unknown as Partial<NetPlayerState> & { id: string });
      } else if (type === 'player:profile') {
        this.cb.onPlayerProfile?.(String(msg.id), msg.player as NetPlayerState);
      } else if (type === 'combat:event') {
        this.cb.onCombatEvent?.(
          msg as unknown as {
            id: string;
            kind: string;
            abilityId?: string;
            color: string;
            origin?: number[];
            direction?: number[];
            targetId?: string;
            damage?: number;
          }
        );
      } else if (type === 'boss:state') {
        this.cb.onBossState?.(String(msg.bossId), msg.state as { hp: number; maxHp: number; alive: boolean });
      } else if (type === 'boss:defeated') {
        this.cb.onBossDefeated?.(String(msg.bossId), String(msg.killerName || ''));
      } else if (type === 'shenron:state') {
        this.cb.onShenronState?.(
          msg.state as {
            phase: 'hidden' | 'summoning' | 'active' | 'defeated';
            hp: number;
            maxHp: number;
            combatPhase: 1 | 2 | 3;
            arenaX: number;
            arenaY: number;
            arenaZ: number;
          },
          typeof msg.summonedBy === 'string' ? msg.summonedBy : undefined
        );
      } else if (type === 'shenron:attack') {
        this.cb.onShenronAttack?.(
          msg as unknown as {
            kind: 'dragon_thunder' | 'dragon_breath' | 'serpent_storm' | 'dragon_meteor' | 'ancient_roar' | 'divine_explosion';
            origin?: [number, number, number];
            direction?: [number, number, number];
            targets?: Array<[number, number, number]>;
            radius?: number;
            phase: 1 | 2 | 3;
          }
        );
      } else if (type === 'destructible:state') {
        this.cb.onDestructibleState?.(
          String(msg.id),
          msg.state as DestructibleNetState,
          typeof msg.attackerId === 'string' ? msg.attackerId : undefined
        );
      } else if (type === 'env:crater') {
        this.cb.onEnvCrater?.({
          x: Number(msg.x) || 0,
          z: Number(msg.z) || 0,
          radius: Number(msg.radius) || 8,
          depth: Number(msg.depth) || 2.2,
          color: String(msg.color || '#fb923c'),
          stage: typeof msg.stage === 'number' ? msg.stage : undefined,
          material: typeof msg.material === 'string' ? msg.material : undefined,
        });
      } else if (type === 'env:restore') {
        this.cb.onEnvRestore?.(typeof msg.by === 'string' ? msg.by : undefined);
      } else if (type === 'beam:start' || type === 'beam:update' || type === 'beam:stop') {
        this.cb.onRemoteBeam?.({
          id: String(msg.id),
          active: type !== 'beam:stop',
          origin: msg.origin as [number, number, number] | undefined,
          direction: msg.direction as [number, number, number] | undefined,
          color: typeof msg.color === 'string' ? msg.color : undefined,
          power: typeof msg.power === 'number' ? msg.power : undefined,
          hitPoint: (msg.hitPoint as [number, number, number] | null | undefined) ?? null,
        });
      } else if (type === 'instinct:state') {
        this.cb.onInstinctState?.({
          approved: Boolean(msg.approved),
          durationMs: Number(msg.durationMs || 7000),
          cooldownMs: Number(msg.cooldownMs || 14000),
          rangeMeters: Number(msg.rangeMeters || 160),
          remainingMs: typeof msg.remainingMs === 'number' ? msg.remainingMs : undefined,
          cooldownRemainingMs: typeof msg.cooldownRemainingMs === 'number' ? msg.cooldownRemainingMs : undefined,
        });
      } else if (type === 'combo:event') {
        this.cb.onComboEvent?.({
          id: String(msg.id),
          name: String(msg.name || ''),
          stage: Number(msg.stage || 1),
          rating: String(msg.rating || 'D'),
        });
      } else if (type === 'pong') {
        const sent = Number(msg.t || 0);
        if (sent > 0) {
          this.latencyMs = Math.max(1, Math.min(999, Date.now() - sent));
          this.cb.onLatency?.(this.latencyMs);
        }
      } else if (type === 'chat:message') {
        this.cb.onChatMessage?.(msg.message as ChatMessage);
      } else if (type === 'race:event') {
        this.cb.onRaceEvent?.(msg as unknown as { id: string; name: string; event: string; timeMs: number });
      } else if (type === 'error') {
        this.cb.onError?.(String(msg.message || 'Multiplayer error'));
      }
    };

    socket.onclose = (ev) => {
      if (this.ws !== socket) return;
      this.ws = null;
      if (this.pingTimer !== null) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }

      // 4002 means this same signed-in account opened another active session and replaced this one
      if (ev.code === 4002) {
        this.closedManually = true;
        this.setStatus('error', 'Session moved to another tab or device.');
        this.cb.onError?.('This account connected in another tab or device.');
        return;
      }

      if (this.closedManually) {
        this.setStatus('signed_out');
        return;
      }

      if (this.authRejected || ev.code === 4001) {
        this.setStatus('error', 'Please sign in again to connect online.');
        return;
      }

      this.setStatus('connecting', 'Reconnecting to server...');
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      if (this.ws !== socket) return;
      this.connected = false;
    };
  }

  private async sendAuthHandshake(socket: WebSocket, forceRefresh: boolean) {
    if (!this.tokenProvider) {
      this.authRejected = true;
      this.setStatus('signed_out');
      socket.close(1000);
      return;
    }
    try {
      const idToken = await this.tokenProvider(forceRefresh);
      if (this.ws !== socket || socket.readyState !== WebSocket.OPEN) return;
      if (!idToken) {
        this.authRejected = true;
        this.setStatus('error', 'Unable to read your sign-in session. Please sign in again.');
        socket.close(1000);
        return;
      }
      const payload: Record<string, unknown> = {
        type: 'auth',
        idToken,
      };
      if (this.pendingRoomCode) payload.roomCode = this.pendingRoomCode;
      if (this.lastProfile) {
        payload.species = this.lastProfile.species;
        payload.level = this.lastProfile.level;
        payload.appearance = this.lastProfile.appearance;
      }
      socket.send(JSON.stringify(payload));
    } catch {
      if (this.ws !== socket) return;
      this.authRejected = true;
      this.setStatus('error', 'Failed to verify your sign-in session.');
      socket.close(1000);
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer !== null || this.closedManually || this.authRejected || !this.tokenProvider) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedManually && !this.authRejected && this.tokenProvider) {
        this.connect(this.tokenProvider);
      }
    }, 2500);
  }

  public send(payload: Record<string, unknown>) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.connected) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  public sendProfile(profile: SafePlayerProfilePayload) {
    this.lastProfile = {
      species: profile.species,
      level: profile.level,
      appearance: profile.appearance,
    };
    this.send({ type: 'player:profile', ...this.lastProfile });
  }

  public sendState(state: Record<string, unknown>) {
    this.send({ type: 'player:move', ...state });
  }

  public sendCombat(ev: Record<string, unknown>) {
    this.send({ type: 'combat:event', ...ev });
  }

  public sendBossHit(bossId: string, damage: number) {
    this.send({ type: 'boss:hit', bossId, damage });
  }

  public sendShenronSummon(arenaX: number, arenaY: number, arenaZ: number) {
    this.send({ type: 'shenron:summon', arenaX, arenaY, arenaZ });
  }

  public sendShenronAttack(payload: {
    kind: string;
    origin?: [number, number, number];
    direction?: [number, number, number];
    targets?: Array<[number, number, number]>;
    radius?: number;
    phase: 1 | 2 | 3;
  }) {
    this.send({ type: 'shenron:attack', ...payload });
  }

  public sendDestructibleHit(
    id: string,
    damage: number,
    maxHp: number,
    impactDir?: [number, number, number],
    strength?: number,
    material?: string
  ) {
    this.send({ type: 'destructible:hit', id, damage, maxHp, impactDir, strength, material });
  }

  public sendCrater(x: number, z: number, radius: number, depth: number, color: string, stage?: number, material?: string) {
    this.send({ type: 'env:crater', x, z, radius, depth, color, stage, material });
  }

  public sendEnvRestore() {
    this.send({ type: 'env:restore' });
  }

  public sendBeamStart(origin: [number, number, number], direction: [number, number, number], color: string, power = 1) {
    this.send({ type: 'beam:start', origin, direction, color, power });
  }

  public sendBeamUpdate(origin: [number, number, number], direction: [number, number, number], hitPoint: [number, number, number] | null, power = 1) {
    this.send({ type: 'beam:update', origin, direction, hitPoint, power });
  }

  public sendBeamStop() {
    this.send({ type: 'beam:stop' });
  }

  public sendInstinctActivate(rangeMeters?: number) {
    this.send({ type: 'instinct:activate', rangeMeters });
  }

  public sendComboEvent(stage: number, rating: string) {
    this.send({ type: 'combo:event', stage, rating });
  }

  public sendChat(channel: 'global' | 'room' | 'private', text: string, senderColor: string, targetId?: string) {
    this.send({ type: 'chat:send', channel, text, senderColor, targetId });
  }

  public createRoom(name: string, isPublic: boolean, area: string) {
    this.send({ type: 'room:create', name, isPublic, area });
  }

  public joinRoom(code: string) {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    this.send({ type: 'room:join', code: clean });
  }

  public refreshRooms() {
    this.send({ type: 'room:list' });
  }

  public disconnect() {
    this.closedManually = true;
    this.tokenProvider = null;
    this.myId = null;
    this.accountName = null;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    const prev = this.ws;
    this.ws = null;
    if (prev) {
      try {
        prev.close(1000, 'Signed out');
      } catch {
        // ignore close errors
      }
    }
    this.setStatus('signed_out');
  }
}
