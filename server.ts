import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Load Firebase projectId (public identifier, never a secret) for ID token audience/issuer verification
let FIREBASE_PROJECT_ID = '';
try {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
    FIREBASE_PROJECT_ID = String(parsed.projectId || '').trim();
  }
} catch (err) {
  console.warn('Could not read firebase-applet-config.json:', err);
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getGoogleSecureTokenCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certsExpiresAt > now && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Failed to fetch Google public certs (${resp.status})`);
  }
  const json = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const match = cc.match(/max-age=(\d+)/i);
  const maxAgeSec = match ? Math.min(86400, Math.max(60, Number(match[1]))) : 3600;
  cachedCerts = json;
  certsExpiresAt = now + maxAgeSec * 1000;
  return cachedCerts;
}

export interface VerifiedAccount {
  uid: string;
  name: string;
  email?: string;
}

function base64UrlToBuffer(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  return Buffer.from(pad ? normalized + '='.repeat(4 - pad) : normalized, 'base64');
}

function sanitizeText(str: unknown, maxLen: number): string {
  if (typeof str !== 'string') return '';
  return str.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

/**
 * Cryptographically verifies a Firebase Auth RS256 ID token against Google's official X.509 certificates.
 * Works on any Firebase project (including Starter Tier) without needing IAM/service account keys.
 */
async function verifyFirebaseIdToken(
  idToken: string,
  expectedProjectId: string
): Promise<VerifiedAccount> {
  if (!expectedProjectId) {
    throw new Error('Server auth configuration is missing projectId.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed sign-in token.');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    name?: string;
    email?: string;
  };
  try {
    header = JSON.parse(base64UrlToBuffer(headerB64).toString('utf8'));
    payload = JSON.parse(base64UrlToBuffer(payloadB64).toString('utf8'));
  } catch {
    throw new Error('Invalid sign-in token encoding.');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Unsupported sign-in token algorithm.');
  }

  let certs = await getGoogleSecureTokenCerts(false);
  let certPem = certs[header.kid];
  if (!certPem) {
    // Key rotation: retry once with fresh certs
    certs = await getGoogleSecureTokenCerts(true);
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new Error('Sign-in token key not recognized.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const sigBuf = base64UrlToBuffer(signatureB64);
  if (!verifier.verify(certPem, sigBuf)) {
    throw new Error('Sign-in token signature verification failed.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== expectedProjectId) {
    throw new Error('Sign-in token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${expectedProjectId}`) {
    throw new Error('Sign-in token issuer mismatch.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('Sign-in token expired. Refreshing session...');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 120) {
    throw new Error('Sign-in token issued in the future.');
  }
  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
    throw new Error('Sign-in token missing user ID.');
  }

  const uid = payload.sub.trim();
  const emailPrefix =
    typeof payload.email === 'string' && payload.email.includes('@')
      ? payload.email.split('@')[0]
      : '';
  const accountName = sanitizeText(payload.name || emailPrefix, 32);
  if (!accountName) {
    throw new Error('Your Google account does not have a valid display name or email.');
  }

  return {
    uid,
    name: accountName,
    email: typeof payload.email === 'string' ? payload.email : undefined,
  };
}

interface PlayerState {
  id: string;
  uid: string;
  name: string;
  species: string;
  area: string;
  level: number;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  vx: number;
  vy: number;
  vz: number;
  flying: boolean;
  boosting: boolean;
  grounded: boolean;
  jumping: boolean;
  anim: string;
  form: string;
  hp: number;
  maxHp: number;
  aether: number;
  maxAether: number;
  appearance: Record<string, unknown>;
  lastSeen: number;
}

interface DestructibleState {
  hp: number;
  maxHp: number;
  stage: number;
  alive: boolean;
  fallDir?: number;
  collapsed?: boolean;
  material?: string;
  lastImpactDir?: [number, number, number];
}

interface RoomChatMessage {
  id: string;
  channel: 'global' | 'room' | 'private';
  roomCode?: string;
  senderId: string;
  senderName: string;
  senderColor: string;
  targetId?: string;
  text: string;
  timestamp: number;
}

interface ShenronRoomState {
  phase: 'hidden' | 'summoning' | 'active' | 'defeated';
  hp: number;
  maxHp: number;
  combatPhase: 1 | 2 | 3;
  arenaX: number;
  arenaY: number;
  arenaZ: number;
  summonAt: number;
  hostClientId: string | null;
}

interface GameRoom {
  code: string;
  name: string;
  hostId: string;
  isPublic: boolean;
  maxPlayers: number;
  area: string;
  players: Map<string, { ws: WebSocket; state: PlayerState }>;
  bossStates: Record<string, { hp: number; maxHp: number; alive: boolean; respawnAt: number }>;
  shenronState: ShenronRoomState;
  destructibleStates: Record<string, DestructibleState>;
  craters: Array<{ x: number; z: number; radius: number; depth: number; color: string; stage?: number; material?: string }>;
  chatHistory: RoomChatMessage[];
  createdAt: number;
  lastActiveAt: number;
}

interface PersistedRoomMeta {
  code: string;
  name: string;
  hostId: string;
  isPublic: boolean;
  maxPlayers: number;
  area: string;
  createdAt: number;
  lastActiveAt: number;
}

interface AuthenticatedClient {
  ws: WebSocket;
  uid: string;
  roomCode: string | null;
  state: PlayerState;
  instinctReadyAt: number;
  instinctUntil: number;
  alive: boolean;
}

const ROOMS_STORE_PATH = path.resolve(__dirname, '.dragonverse-rooms.json');
const ROOM_IDLE_TTL_MS = 24 * 60 * 60 * 1000;
const SHENRON_BOSS_MAX_HP = 45000;

function makeDefaultShenronState(): ShenronRoomState {
  return {
    phase: 'hidden',
    hp: SHENRON_BOSS_MAX_HP,
    maxHp: SHENRON_BOSS_MAX_HP,
    combatPhase: 1,
    arenaX: 0,
    arenaY: 30,
    arenaZ: -20,
    summonAt: 0,
    hostClientId: null,
  };
}

const DEFAULT_BOSSES: Record<string, { hp: number; maxHp: number; alive: boolean; respawnAt: number }> = {
  boss_verdant_warden: { hp: 1800, maxHp: 1800, alive: true, respawnAt: 0 },
  boss_crimson_titan: { hp: 2600, maxHp: 2600, alive: true, respawnAt: 0 },
  boss_chrome_valkyrie: { hp: 3200, maxHp: 3200, alive: true, respawnAt: 0 },
  boss_glacial_sovereign: { hp: 4200, maxHp: 4200, alive: true, respawnAt: 0 },
  boss_sky_archon: { hp: 5600, maxHp: 5600, alive: true, respawnAt: 0 },
};

const INSTINCT_DURATION_MS = 7000;
const INSTINCT_COOLDOWN_MS = 14000;
const INSTINCT_MAX_RANGE = 300;
const INSTINCT_DEFAULT_RANGE = 160;

// Keyed strictly by verified Firebase Auth UID — zero duplicate identities, zero fake bots
const rooms = new Map<string, GameRoom>();
const clients = new Map<string, AuthenticatedClient>();
const globalChatHistory: RoomChatMessage[] = [];

function genCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function makeRoomFromMeta(meta: PersistedRoomMeta): GameRoom {
  return {
    code: meta.code,
    name: meta.name,
    hostId: meta.hostId,
    isPublic: meta.isPublic,
    maxPlayers: meta.maxPlayers,
    area: meta.area,
    players: new Map(),
    bossStates: structuredClone(DEFAULT_BOSSES),
    shenronState: makeDefaultShenronState(),
    destructibleStates: {},
    craters: [],
    chatHistory: [],
    createdAt: meta.createdAt,
    lastActiveAt: meta.lastActiveAt,
  };
}

function savePersistedRooms() {
  try {
    const metas: PersistedRoomMeta[] = [];
    for (const r of rooms.values()) {
      if (r.code === 'WORLD1') continue;
      metas.push({
        code: r.code,
        name: r.name,
        hostId: r.hostId,
        isPublic: r.isPublic,
        maxPlayers: r.maxPlayers,
        area: r.area,
        createdAt: r.createdAt,
        lastActiveAt: r.lastActiveAt,
      });
    }
    const tmp = `${ROOMS_STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(metas), 'utf8');
    fs.renameSync(tmp, ROOMS_STORE_PATH);
  } catch (err) {
    console.warn('Could not persist room metadata:', err);
  }
}

function loadPersistedRooms() {
  try {
    if (!fs.existsSync(ROOMS_STORE_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(ROOMS_STORE_PATH, 'utf8')) as unknown;
    if (!Array.isArray(raw)) return;
    const now = Date.now();
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const m = item as Partial<PersistedRoomMeta>;
      const code = sanitizeText(m.code, 12).toUpperCase();
      if (!code || code === 'WORLD1' || rooms.has(code)) continue;
      const lastActiveAt = typeof m.lastActiveAt === 'number' ? m.lastActiveAt : now;
      if (now - lastActiveAt > ROOM_IDLE_TTL_MS) continue;
      rooms.set(
        code,
        makeRoomFromMeta({
          code,
          name: sanitizeText(m.name, 40) || `Realm ${code}`,
          hostId: sanitizeText(m.hostId, 128) || 'server',
          isPublic: m.isPublic !== false,
          maxPlayers: Math.max(2, Math.min(32, Number(m.maxPlayers) || 12)),
          area: sanitizeText(m.area, 24) || 'verdant',
          createdAt: typeof m.createdAt === 'number' ? m.createdAt : now,
          lastActiveAt,
        })
      );
    }
  } catch (err) {
    console.warn('Could not load persisted rooms:', err);
  }
}

function getOrCreateHubRoom(): GameRoom {
  if (!rooms.has('WORLD1')) {
    rooms.set(
      'WORLD1',
      makeRoomFromMeta({
        code: 'WORLD1',
        name: 'Verdant Central Realm',
        hostId: 'server',
        isPublic: true,
        maxPlayers: 32,
        area: 'verdant',
        createdAt: Date.now(),
        lastActiveAt: Date.now(),
      })
    );
  }
  return rooms.get('WORLD1')!;
}

getOrCreateHubRoom();
loadPersistedRooms();

function sanitizeAppearance(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object') return {};
  const src = input as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const stringKeys = [
    'gender',
    'skinTone',
    'hairStyle',
    'hairColor',
    'eyeColor',
    'outfit',
    'primaryColor',
    'secondaryColor',
    'accentColor',
    'accessory',
    'auraColor',
  ];
  for (const key of stringKeys) {
    if (typeof src[key] === 'string') {
      out[key] = sanitizeText(src[key], 24);
    }
  }
  if (typeof src.faceIndex === 'number' && Number.isFinite(src.faceIndex)) {
    out.faceIndex = Math.max(0, Math.min(20, Math.floor(src.faceIndex)));
  }
  return out;
}

function computeDestructibleStage(hp: number, maxHp: number): number {
  if (hp <= 0) return 3;
  const pct = hp / Math.max(1, maxHp);
  if (pct <= 0.38) return 2;
  if (pct < 0.85) return 1;
  return 0;
}

function safeSend(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(room: GameRoom, payload: unknown, excludeUid?: string) {
  const raw = JSON.stringify(payload);
  for (const [uid, entry] of room.players) {
    if (uid === excludeUid) continue;
    if (entry.ws.readyState === WebSocket.OPEN) {
      entry.ws.send(raw);
    }
  }
}

function broadcastGlobal(payload: unknown) {
  const raw = JSON.stringify(payload);
  for (const entry of clients.values()) {
    if (entry.ws.readyState === WebSocket.OPEN) {
      entry.ws.send(raw);
    }
  }
}

function roomSummary(room: GameRoom) {
  return {
    code: room.code,
    name: room.name,
    hostId: room.hostId,
    isPublic: room.isPublic,
    maxPlayers: room.maxPlayers,
    area: room.area,
    playerCount: room.players.size,
  };
}

function listPublicRooms() {
  return Array.from(rooms.values())
    .filter((r) => r.isPublic)
    .sort((a, b) => (a.code === 'WORLD1' ? -1 : b.code === 'WORLD1' ? 1 : b.players.size - a.players.size))
    .map((r) => roomSummary(r))
    .slice(0, 30);
}

function broadcastRoomList() {
  broadcastGlobal({ type: 'room:list', rooms: listPublicRooms(), onlineCount: clients.size });
}

function leaveCurrentRoom(uid: string) {
  const client = clients.get(uid);
  if (!client || !client.roomCode) return;
  const room = rooms.get(client.roomCode);
  if (room) {
    room.players.delete(uid);
    room.lastActiveAt = Date.now();
    broadcastRoom(room, { type: 'player:left', id: uid });
    if (room.hostId === uid && room.players.size > 0) {
      room.hostId = room.players.keys().next().value ?? 'server';
    }
    if (room.players.size > 0) {
      broadcastRoom(room, { type: 'room:updated', room: roomSummary(room) });
    }
  }
  client.roomCode = null;
}

function joinRoom(uid: string, room: GameRoom): boolean {
  const client = clients.get(uid);
  if (!client) return false;
  if (room.players.size >= room.maxPlayers && !room.players.has(uid)) {
    safeSend(client.ws, { type: 'error', message: `Room "${room.code}" is full (${room.maxPlayers}/${room.maxPlayers}).` });
    return false;
  }
  leaveCurrentRoom(uid);
  client.roomCode = room.code;
  room.lastActiveAt = Date.now();
  room.players.set(uid, { ws: client.ws, state: client.state });
  if (room.hostId === 'server' && room.code !== 'WORLD1') {
    room.hostId = uid;
  }

  const playerList = Array.from(room.players.values()).map((p) => p.state);
  safeSend(client.ws, {
    type: 'room:joined',
    room: roomSummary(room),
    players: playerList,
    bossStates: room.bossStates,
    shenronState: room.shenronState,
    destructibleStates: room.destructibleStates,
    craters: room.craters,
    chatHistory: room.chatHistory.slice(-40),
  });
  broadcastRoom(room, { type: 'player:joined', player: client.state }, uid);
  broadcastRoom(room, { type: 'room:updated', room: roomSummary(room) }, uid);
  broadcastRoomList();
  return true;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // REST API for real health & room lookup (zero fake players)
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size, online: clients.size, authEnabled: Boolean(FIREBASE_PROJECT_ID) });
  });

  app.get('/api/rooms', (_req, res) => {
    res.json({ rooms: listPublicRooms(), online: clients.size });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const code = sanitizeText(req.params.code, 16).toUpperCase();
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ ok: false, error: `Room "${code}" not found.` });
      return;
    }
    res.json({ ok: true, room: roomSummary(room) });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  // Periodic boss respawn, Shenron transition, heartbeat & idle room cleanup
  setInterval(() => {
    const now = Date.now();
    for (const [uid, entry] of clients) {
      if (!entry.alive) {
        leaveCurrentRoom(uid);
        clients.delete(uid);
        try {
          entry.ws.terminate();
        } catch {
          // ignore
        }
        broadcastRoomList();
        continue;
      }
      entry.alive = false;
      if (entry.ws.readyState === WebSocket.OPEN) {
        try {
          entry.ws.ping();
        } catch {
          // ignore
        }
      }
    }

    let prunedRooms = false;
    for (const [code, room] of rooms) {
      if (code !== 'WORLD1' && room.players.size === 0 && now - room.lastActiveAt > ROOM_IDLE_TTL_MS) {
        rooms.delete(code);
        prunedRooms = true;
        continue;
      }
      for (const [bossId, bs] of Object.entries(room.bossStates)) {
        if (!bs.alive && bs.respawnAt > 0 && now >= bs.respawnAt) {
          bs.alive = true;
          bs.hp = bs.maxHp;
          bs.respawnAt = 0;
          broadcastRoom(room, { type: 'boss:state', bossId, state: bs });
        }
      }
      if (room.shenronState.phase === 'summoning' && now - room.shenronState.summonAt >= 6200) {
        room.shenronState.phase = 'active';
        broadcastRoom(room, { type: 'shenron:state', state: room.shenronState });
      } else if (room.shenronState.phase === 'defeated' && now - room.shenronState.summonAt >= 5000) {
        room.shenronState = makeDefaultShenronState();
        broadcastRoom(room, { type: 'shenron:state', state: room.shenronState });
      }
    }
    if (prunedRooms) savePersistedRooms();
  }, 15_000);

  wss.on('connection', (ws) => {
    let authedUid: string | null = null;
    let authInFlight = false;

    // Require authentication within 15s so unauthenticated sockets never linger
    const authTimeout = setTimeout(() => {
      if (!authedUid && ws.readyState === WebSocket.OPEN) {
        safeSend(ws, { type: 'auth:required', message: 'Please sign in with Google to join online multiplayer.' });
        try {
          ws.close(4001, 'Authentication required');
        } catch {
          // ignore
        }
      }
    }, 15_000);

    ws.on('pong', () => {
      if (authedUid) {
        const c = clients.get(authedUid);
        if (c && c.ws === ws) c.alive = true;
      }
    });

    ws.on('message', async (rawBuf) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawBuf.toString());
      } catch {
        return;
      }
      const type = String(msg.type || '');

      if (type === 'ping') {
        safeSend(ws, { type: 'pong', t: typeof msg.t === 'number' ? msg.t : Date.now() });
        return;
      }

      // ===== STEP 1: Verify real Firebase Auth ID token before admitting the player =====
      if (type === 'auth') {
        if (authInFlight) return;
        const idToken = typeof msg.idToken === 'string' ? msg.idToken.trim() : '';
        if (!idToken) {
          safeSend(ws, { type: 'auth:error', message: 'Please sign in with Google to join online multiplayer.' });
          return;
        }
        authInFlight = true;
        try {
          const verified = await verifyFirebaseIdToken(idToken, FIREBASE_PROJECT_ID);
          if (ws.readyState !== WebSocket.OPEN) return;

          clearTimeout(authTimeout);
          const uid = verified.uid;
          const prevRoomCode =
            sanitizeText(msg.roomCode, 16).toUpperCase() ||
            clients.get(uid)?.roomCode ||
            'WORLD1';

          // Prevent duplicate identities: cleanly replace any older socket for this same UID
          const existing = clients.get(uid);
          if (existing && existing.ws !== ws) {
            leaveCurrentRoom(uid);
            safeSend(existing.ws, {
              type: 'error',
              message: 'Your account connected from another tab or computer.',
            });
            try {
              existing.ws.close(4002, 'Replaced by newer session');
            } catch {
              // ignore
            }
          }

          authedUid = uid;
          const initAppearance = sanitizeAppearance(msg.appearance);
          const initSpecies = sanitizeText(msg.species, 24) || 'earthborn';
          const initLevel =
            typeof msg.level === 'number' && Number.isFinite(msg.level)
              ? Math.max(1, Math.min(999, Math.floor(msg.level)))
              : 1;

          const playerState: PlayerState = {
            id: uid,
            uid,
            name: verified.name, // Authoritative account name directly from verified token
            species: initSpecies,
            area: 'verdant',
            level: initLevel,
            x: -8,
            y: 34,
            z: 72,
            rx: 0,
            ry: Math.PI,
            rz: 0,
            vx: 0,
            vy: 0,
            vz: 0,
            flying: true,
            boosting: false,
            grounded: false,
            jumping: false,
            anim: 'idle',
            form: 'base',
            hp: 1100,
            maxHp: 1100,
            aether: 120,
            maxAether: 120,
            appearance: initAppearance,
            lastSeen: Date.now(),
          };

          clients.set(uid, {
            ws,
            uid,
            roomCode: null,
            state: playerState,
            instinctReadyAt: 0,
            instinctUntil: 0,
            alive: true,
          });

          safeSend(ws, {
            type: 'welcome',
            id: uid,
            uid,
            accountName: verified.name,
            onlineCount: clients.size,
            rooms: listPublicRooms(),
            globalHistory: globalChatHistory.slice(-40),
          });

          const targetRoom = rooms.get(prevRoomCode) || getOrCreateHubRoom();
          joinRoom(uid, targetRoom);
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Authentication failed.';
          safeSend(ws, { type: 'auth:error', message });
        } finally {
          authInFlight = false;
        }
        return;
      }

      // Gate ALL multiplayer actions strictly behind verified sign-in identity
      if (!authedUid) {
        safeSend(ws, { type: 'auth:required', message: 'Sign in with Google to connect to multiplayer.' });
        return;
      }
      const client = clients.get(authedUid);
      if (!client || client.ws !== ws) return;
      client.alive = true;
      client.state.lastSeen = Date.now();

      if (type === 'player:profile') {
        // NEVER trust client-submitted name or uid — keep the verified account identity!
        if (typeof msg.species === 'string') client.state.species = sanitizeText(msg.species, 24) || client.state.species;
        if (typeof msg.level === 'number' && Number.isFinite(msg.level)) {
          client.state.level = Math.max(1, Math.min(999, Math.floor(msg.level)));
        }
        if (msg.appearance && typeof msg.appearance === 'object') {
          client.state.appearance = sanitizeAppearance(msg.appearance);
        }
        safeSend(ws, { type: 'player:profile', id: authedUid, player: client.state });
        if (client.roomCode) {
          const room = rooms.get(client.roomCode);
          if (room) broadcastRoom(room, { type: 'player:profile', id: authedUid, player: client.state }, authedUid);
        }
        return;
      }

      if (type === 'player:move') {
        const s = client.state;
        const clamp = (v: unknown, min: number, max: number, fallback: number) =>
          typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
        s.x = clamp(msg.x, -1400, 1400, s.x);
        s.y = clamp(msg.y, -50, 700, s.y);
        s.z = clamp(msg.z, -1400, 1400, s.z);
        s.rx = clamp(msg.rx, -Math.PI * 2, Math.PI * 2, s.rx);
        s.ry = clamp(msg.ry, -Math.PI * 4, Math.PI * 4, s.ry);
        s.rz = clamp(msg.rz, -Math.PI * 2, Math.PI * 2, s.rz);
        s.vx = clamp(msg.vx, -260, 260, s.vx);
        s.vy = clamp(msg.vy, -260, 260, s.vy);
        s.vz = clamp(msg.vz, -260, 260, s.vz);
        s.flying = Boolean(msg.flying);
        s.boosting = Boolean(msg.boosting);
        s.grounded = Boolean(msg.grounded);
        s.jumping = Boolean(msg.jumping);
        if (typeof msg.anim === 'string') s.anim = sanitizeText(msg.anim, 32);
        if (typeof msg.form === 'string') s.form = sanitizeText(msg.form, 24);
        if (typeof msg.area === 'string') s.area = sanitizeText(msg.area, 24);
        if (typeof msg.hp === 'number' && Number.isFinite(msg.hp)) s.hp = Math.max(0, Math.min(99999, msg.hp));
        if (typeof msg.maxHp === 'number' && Number.isFinite(msg.maxHp)) s.maxHp = Math.max(1, Math.min(99999, msg.maxHp));
        if (typeof msg.aether === 'number' && Number.isFinite(msg.aether)) s.aether = Math.max(0, Math.min(9999, msg.aether));
        if (typeof msg.maxAether === 'number' && Number.isFinite(msg.maxAether)) s.maxAether = Math.max(1, Math.min(9999, msg.maxAether));

        if (client.roomCode) {
          const room = rooms.get(client.roomCode);
          if (room) {
            room.lastActiveAt = Date.now();
            broadcastRoom(
              room,
              {
                type: 'player:state',
                id: authedUid,
                uid: authedUid,
                name: s.name,
                x: s.x, y: s.y, z: s.z,
                rx: s.rx, ry: s.ry, rz: s.rz,
                vx: s.vx, vy: s.vy, vz: s.vz,
                flying: s.flying, boosting: s.boosting,
                grounded: s.grounded, jumping: s.jumping,
                anim: s.anim, form: s.form, area: s.area,
                hp: s.hp, maxHp: s.maxHp, aether: s.aether, maxAether: s.maxAether,
              },
              authedUid
            );
          }
        }
        return;
      }

      if (type === 'combat:event') {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        const kind = sanitizeText(msg.kind, 32);
        const abilityId = sanitizeText(msg.abilityId, 32);
        const color = sanitizeText(msg.color, 16) || '#38bdf8';
        broadcastRoom(
          room,
          {
            type: 'combat:event',
            id: authedUid,
            kind,
            abilityId,
            color,
            origin: Array.isArray(msg.origin) ? msg.origin.slice(0, 3) : undefined,
            direction: Array.isArray(msg.direction) ? msg.direction.slice(0, 3) : undefined,
            targetId: typeof msg.targetId === 'string' ? sanitizeText(msg.targetId, 128) : undefined,
            damage: typeof msg.damage === 'number' && Number.isFinite(msg.damage) ? Math.min(99999, Math.max(0, msg.damage)) : 0,
          },
          authedUid
        );
        return;
      }

      if (type === 'beam:start' || type === 'beam:update' || type === 'beam:stop') {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        const clampVec = (arr: unknown): [number, number, number] | undefined => {
          if (!Array.isArray(arr) || arr.length !== 3) return undefined;
          const x = Number(arr[0]);
          const y = Number(arr[1]);
          const z = Number(arr[2]);
          if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return undefined;
          return [Math.max(-1800, Math.min(1800, x)), Math.max(-200, Math.min(900, y)), Math.max(-1800, Math.min(1800, z))];
        };
        broadcastRoom(
          room,
          {
            type,
            id: authedUid,
            origin: clampVec(msg.origin),
            direction: clampVec(msg.direction),
            hitPoint: msg.hitPoint ? clampVec(msg.hitPoint) ?? null : null,
            color: typeof msg.color === 'string' ? sanitizeText(msg.color, 16) : undefined,
            power: typeof msg.power === 'number' && Number.isFinite(msg.power) ? Math.max(0.2, Math.min(2.5, msg.power)) : 1,
          },
          authedUid
        );
        return;
      }

      if (type === 'destructible:hit') {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        const id = sanitizeText(msg.id, 64);
        if (!id) return;
        const maxHpRaw = typeof msg.maxHp === 'number' && Number.isFinite(msg.maxHp) ? msg.maxHp : 260;
        const maxHp = Math.max(40, Math.min(5000, Math.round(maxHpRaw)));
        const dmg = typeof msg.damage === 'number' && Number.isFinite(msg.damage) ? Math.max(1, Math.min(800, Math.round(msg.damage))) : 0;
        if (dmg <= 0) return;
        const material = typeof msg.material === 'string' ? sanitizeText(msg.material, 16) : undefined;
        let impactDir: [number, number, number] | undefined;
        if (Array.isArray(msg.impactDir) && msg.impactDir.length === 3) {
          const ix = Number(msg.impactDir[0]);
          const iy = Number(msg.impactDir[1]);
          const iz = Number(msg.impactDir[2]);
          if (Number.isFinite(ix) && Number.isFinite(iy) && Number.isFinite(iz)) {
            const len = Math.hypot(ix, iy, iz) || 1;
            impactDir = [ix / len, iy / len, iz / len];
          }
        }

        let ds = room.destructibleStates[id];
        if (!ds) {
          ds = { hp: maxHp, maxHp, stage: 0, alive: true, material };
          room.destructibleStates[id] = ds;
        }
        if (!ds.alive) return;
        ds.hp = Math.max(0, ds.hp - dmg);
        ds.stage = computeDestructibleStage(ds.hp, ds.maxHp);
        ds.alive = ds.hp > 0;
        if (material) ds.material = material;
        if (impactDir) {
          ds.lastImpactDir = impactDir;
          ds.fallDir = Math.atan2(impactDir[0], impactDir[2]);
        }
        ds.collapsed = !ds.alive;
        broadcastRoom(room, { type: 'destructible:state', id, state: ds, attackerId: authedUid });
        return;
      }

      if (type === 'env:restore') {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        room.destructibleStates = {};
        room.craters = [];
        broadcastRoom(room, { type: 'env:restore', by: client.state.name });
        return;
      }

      if (type === 'env:crater') {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        const x = typeof msg.x === 'number' && Number.isFinite(msg.x) ? Math.max(-1400, Math.min(1400, msg.x)) : null;
        const z = typeof msg.z === 'number' && Number.isFinite(msg.z) ? Math.max(-1400, Math.min(1400, msg.z)) : null;
        if (x === null || z === null) return;
        const radius = typeof msg.radius === 'number' && Number.isFinite(msg.radius) ? Math.max(2.5, Math.min(34, msg.radius)) : 8;
        const depth = typeof msg.depth === 'number' && Number.isFinite(msg.depth) ? Math.max(0.4, Math.min(9.5, msg.depth)) : 2.2;
        const color = typeof msg.color === 'string' ? sanitizeText(msg.color, 16) : '#fb923c';
        const stage = typeof msg.stage === 'number' && Number.isFinite(msg.stage) ? Math.max(1, Math.min(3, Math.round(msg.stage))) : 1;
        const material = typeof msg.material === 'string' ? sanitizeText(msg.material, 16) : undefined;
        let merged = false;
        for (let i = 0; i < room.craters.length; i++) {
          const c = room.craters[i];
          if (Math.hypot(x - c.x, z - c.z) < Math.min(c.radius, radius) * 0.45) {
            c.radius = Math.min(34, Math.max(c.radius, radius) + radius * 0.12);
            c.depth = Math.min(9.5, c.depth + depth * 0.45);
            c.color = color;
            c.stage = Math.max(c.stage ?? 1, stage);
            if (material) c.material = material;
            merged = true;
            break;
          }
        }
        if (!merged) {
          room.craters.push({ x, z, radius, depth, color, stage, material });
          if (room.craters.length > 40) room.craters.shift();
        }
        broadcastRoom(room, { type: 'env:crater', x, z, radius, depth, color, stage, material }, authedUid);
        return;
      }

      if (type === 'instinct:activate') {
        const now = Date.now();
        const requestedRange = typeof msg.rangeMeters === 'number' && Number.isFinite(msg.rangeMeters)
          ? Math.max(40, Math.min(INSTINCT_MAX_RANGE, Math.round(msg.rangeMeters)))
          : INSTINCT_DEFAULT_RANGE;
        if (now < client.instinctReadyAt) {
          safeSend(ws, {
            type: 'instinct:state',
            approved: false,
            durationMs: INSTINCT_DURATION_MS,
            cooldownMs: INSTINCT_COOLDOWN_MS,
            rangeMeters: requestedRange,
            cooldownRemainingMs: client.instinctReadyAt - now,
          });
          return;
        }
        client.instinctUntil = now + INSTINCT_DURATION_MS;
        client.instinctReadyAt = now + INSTINCT_COOLDOWN_MS;
        safeSend(ws, {
          type: 'instinct:state',
          approved: true,
          durationMs: INSTINCT_DURATION_MS,
          cooldownMs: INSTINCT_COOLDOWN_MS,
          rangeMeters: requestedRange,
          remainingMs: INSTINCT_DURATION_MS,
          cooldownRemainingMs: INSTINCT_COOLDOWN_MS,
        });
        return;
      }

      if (type === 'combo:event' && client.roomCode) {
        const room = rooms.get(client.roomCode);
        if (room) {
          broadcastRoom(
            room,
            {
              type: 'combo:event',
              id: authedUid,
              name: client.state.name,
              stage: Math.max(1, Math.min(12, Math.floor(Number(msg.stage) || 1))),
              rating: sanitizeText(msg.rating, 4) || 'D',
            },
            authedUid
          );
        }
        return;
      }

      if (type === 'shenron:summon') {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        if (room.shenronState.phase !== 'hidden') {
          safeSend(ws, { type: 'shenron:state', state: room.shenronState });
          return;
        }
        const ax = typeof msg.arenaX === 'number' && Number.isFinite(msg.arenaX) ? Math.max(-1600, Math.min(1600, msg.arenaX)) : client.state.x;
        const ay = typeof msg.arenaY === 'number' && Number.isFinite(msg.arenaY) ? Math.max(0, Math.min(400, msg.arenaY)) : client.state.y;
        const az = typeof msg.arenaZ === 'number' && Number.isFinite(msg.arenaZ) ? Math.max(-1600, Math.min(1600, msg.arenaZ)) : client.state.z;
        room.shenronState = {
          phase: 'summoning',
          hp: SHENRON_BOSS_MAX_HP,
          maxHp: SHENRON_BOSS_MAX_HP,
          combatPhase: 1,
          arenaX: ax,
          arenaY: ay,
          arenaZ: az,
          summonAt: Date.now(),
          hostClientId: authedUid,
        };
        broadcastRoom(room, { type: 'shenron:state', state: room.shenronState, summonedBy: client.state.name });
        return;
      }

      if (type === 'shenron:attack') {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room || room.shenronState.phase !== 'active') return;
        const kind = sanitizeText(msg.kind, 32);
        const allowed = new Set(['dragon_thunder', 'dragon_breath', 'serpent_storm', 'dragon_meteor', 'ancient_roar', 'divine_explosion']);
        if (!allowed.has(kind)) return;
        broadcastRoom(
          room,
          {
            type: 'shenron:attack',
            kind,
            origin: Array.isArray(msg.origin) ? msg.origin.slice(0, 3) : undefined,
            direction: Array.isArray(msg.direction) ? msg.direction.slice(0, 3) : undefined,
            targets: Array.isArray(msg.targets) ? msg.targets.slice(0, 12) : undefined,
            radius: typeof msg.radius === 'number' && Number.isFinite(msg.radius) ? Math.max(10, Math.min(300, msg.radius)) : 120,
            phase: room.shenronState.combatPhase,
          },
          authedUid
        );
        return;
      }

      if (type === 'boss:hit') {
        if (!client.roomCode) return;
        const room = rooms.get(client.roomCode);
        if (!room) return;
        const bossId = sanitizeText(msg.bossId, 64);
        const dmg = typeof msg.damage === 'number' && Number.isFinite(msg.damage) ? Math.max(0, Math.min(5000, msg.damage)) : 0;
        if (bossId === 'shenron_boss') {
          if (room.shenronState.phase !== 'active') return;
          room.shenronState.hp = Math.max(0, room.shenronState.hp - dmg);
          const ratio = room.shenronState.hp / room.shenronState.maxHp;
          room.shenronState.combatPhase = ratio <= 0.33 ? 3 : ratio <= 0.66 ? 2 : 1;
          if (room.shenronState.hp <= 0) {
            room.shenronState.phase = 'defeated';
            room.shenronState.summonAt = Date.now();
            broadcastRoom(room, { type: 'boss:defeated', bossId: 'shenron_boss', killerName: client.state.name });
          }
          broadcastRoom(room, { type: 'shenron:state', state: room.shenronState });
          return;
        }
        const bs = room.bossStates[bossId];
        if (!bs || !bs.alive) return;
        bs.hp = Math.max(0, bs.hp - dmg);
        if (bs.hp <= 0) {
          bs.alive = false;
          bs.respawnAt = Date.now() + 45_000;
          broadcastRoom(room, { type: 'boss:defeated', bossId, killerName: client.state.name });
        }
        broadcastRoom(room, { type: 'boss:state', bossId, state: bs });
        return;
      }

      if (type === 'room:list') {
        safeSend(ws, { type: 'room:list', rooms: listPublicRooms(), onlineCount: clients.size });
        return;
      }

      if (type === 'room:create') {
        let code = genCode();
        while (rooms.has(code)) code = genCode();
        const name = sanitizeText(msg.name, 40) || `${client.state.name}'s Realm`;
        const isPublic = msg.isPublic !== false;
        const area = sanitizeText(msg.area, 24) || 'verdant';
        const now = Date.now();
        const room = makeRoomFromMeta({
          code,
          name,
          hostId: authedUid,
          isPublic,
          maxPlayers: Math.max(2, Math.min(32, Number(msg.maxPlayers) || 12)),
          area,
          createdAt: now,
          lastActiveAt: now,
        });
        rooms.set(code, room);
        savePersistedRooms();
        joinRoom(authedUid, room);
        return;
      }

      if (type === 'room:join') {
        const code = sanitizeText(msg.code, 16).toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          safeSend(ws, { type: 'error', message: `Room "${code}" not found.` });
          return;
        }
        joinRoom(authedUid, room);
        return;
      }

      if (type === 'chat:send') {
        const text = sanitizeText(msg.text, 240);
        if (!text) return;
        const channel = (msg.channel === 'global' || msg.channel === 'private' ? msg.channel : 'room') as 'global' | 'room' | 'private';
        const senderColor = sanitizeText(msg.senderColor, 16) || '#38bdf8';
        const chatMsg: RoomChatMessage = {
          id: crypto.randomUUID().slice(0, 10),
          channel,
          roomCode: client.roomCode || undefined,
          senderId: authedUid,
          senderName: client.state.name,
          senderColor,
          targetId: typeof msg.targetId === 'string' ? sanitizeText(msg.targetId, 128) : undefined,
          text,
          timestamp: Date.now(),
        };

        if (channel === 'global') {
          globalChatHistory.push(chatMsg);
          if (globalChatHistory.length > 80) globalChatHistory.shift();
          broadcastGlobal({ type: 'chat:message', message: chatMsg });
        } else if (channel === 'private' && chatMsg.targetId) {
          const target = clients.get(chatMsg.targetId);
          safeSend(ws, { type: 'chat:message', message: chatMsg });
          if (target) safeSend(target.ws, { type: 'chat:message', message: chatMsg });
        } else if (client.roomCode) {
          const room = rooms.get(client.roomCode);
          if (room) {
            room.chatHistory.push(chatMsg);
            if (room.chatHistory.length > 80) room.chatHistory.shift();
            broadcastRoom(room, { type: 'chat:message', message: chatMsg });
          }
        }
        return;
      }

      if (type === 'race:event' && client.roomCode) {
        const room = rooms.get(client.roomCode);
        if (room) {
          broadcastRoom(room, {
            type: 'race:event',
            id: authedUid,
            name: client.state.name,
            event: sanitizeText(msg.event, 32),
            timeMs: typeof msg.timeMs === 'number' ? Math.max(0, Math.min(3600000, msg.timeMs)) : 0,
          });
        }
      }
    });

    const cleanupSocket = () => {
      clearTimeout(authTimeout);
      if (authedUid && clients.get(authedUid)?.ws === ws) {
        leaveCurrentRoom(authedUid);
        clients.delete(authedUid);
        broadcastRoomList();
      }
    };

    ws.on('close', cleanupSocket);
    ws.on('error', cleanupSocket);
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`DRAGONVERSE server listening on http://localhost:${PORT} (Firebase Auth: ${FIREBASE_PROJECT_ID || 'unconfigured'})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
