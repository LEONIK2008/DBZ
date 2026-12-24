import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  deleteDoc,
  collection,
  query,
  where,
  limit,
  serverTimestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { CharacterProfile, SpeciesId } from '../game/types';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: { providerId?: string | null; email?: string | null }[];
  };
}

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
const googleProvider = new GoogleAuthProvider();

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
    return false;
  }
}

export function subscribeAuth(cb: (user: User | null) => void) {
  return onAuthStateChanged(auth, cb);
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  const u = result.user;
  // Seed private doc silently if not present (isolated PII)
  try {
    const privPath = `users/${u.uid}/private/info`;
    const privRef = doc(db, 'users', u.uid, 'private', 'info');
    await setDoc(
      privRef,
      {
        ownerId: u.uid,
        email: (u.email || '').slice(0, 200),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    void privPath;
  } catch {
    // Non-blocking on initial login if rules reject unverified
  }
  return u;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export interface FriendRecord {
  friendUid: string;
  friendName: string;
  friendSpecies: SpeciesId;
  status: 'accepted' | 'pending';
}

export interface PublicPlayerRecord {
  ownerId: string;
  displayName: string;
  species: SpeciesId;
  level: number;
  powerLevel: number;
  avatarColor: string;
  bio?: string;
}

export async function saveCharacterToCloud(uid: string, profile: CharacterProfile, slotId = 'main'): Promise<void> {
  const savePath = `users/${uid}/saves/${slotId}`;
  const ref = doc(db, 'users', uid, 'saves', slotId);
  try {
    const existing = await getDoc(ref);
    const basePayload = {
      ownerId: uid,
      slotId,
      name: profile.name.slice(0, 28) || 'Warrior',
      species: profile.species,
      level: Math.max(1, Math.min(999, Math.floor(profile.level))),
      xp: Math.max(0, Math.floor(profile.xp)),
      currency: Math.max(0, Math.floor(profile.currency)),
      skillPoints: Math.max(0, Math.floor(profile.skillPoints)),
      currentArea: profile.currentArea,
      appearance: profile.appearance,
      stats: profile.stats,
      quests: profile.questStates,
      inventory: profile.inventory,
      unlockedForms: profile.unlockedForms.slice(0, 12),
      updatedAt: serverTimestamp(),
    };
    if (!existing.exists()) {
      await setDoc(ref, { ...basePayload, createdAt: serverTimestamp() });
    } else {
      await setDoc(ref, basePayload, { merge: true });
    }

    // Update public profile (no PII)
    const pubRef = doc(db, 'users', uid);
    const pubSnap = await getDoc(pubRef);
    const pubPayload = {
      ownerId: uid,
      displayName: profile.name.slice(0, 32) || 'Warrior',
      species: profile.species,
      level: Math.max(1, Math.min(999, Math.floor(profile.level))),
      powerLevel: Math.max(0, Math.floor(profile.powerLevel)),
      avatarColor: profile.appearance.primaryColor.slice(0, 16) || '#ea580c',
      isPublic: true,
      updatedAt: serverTimestamp(),
    };
    if (!pubSnap.exists()) {
      await setDoc(pubRef, { ...pubPayload, createdAt: serverTimestamp() });
    } else {
      await setDoc(pubRef, pubPayload, { merge: true });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, savePath);
  }
}

export async function loadCharacterFromCloud(uid: string, slotId = 'main'): Promise<Partial<CharacterProfile> | null> {
  const savePath = `users/${uid}/saves/${slotId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'saves', slotId));
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      name: d.name,
      species: d.species,
      level: d.level,
      xp: d.xp,
      currency: d.currency,
      skillPoints: d.skillPoints,
      currentArea: d.currentArea,
      appearance: d.appearance,
      stats: d.stats,
      questStates: d.quests,
      inventory: d.inventory,
      unlockedForms: d.unlockedForms,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, savePath);
  }
}

export async function listFriends(uid: string): Promise<FriendRecord[]> {
  const fPath = `users/${uid}/friends`;
  try {
    const q = query(collection(db, 'users', uid, 'friends'), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as FriendRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, fPath);
  }
}

export async function addFriend(uid: string, friend: Omit<FriendRecord, 'status'>): Promise<void> {
  const safeId = friend.friendUid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const fPath = `users/${uid}/friends/${safeId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'friends', safeId), {
      ownerId: uid,
      friendUid: safeId,
      friendName: friend.friendName.slice(0, 32),
      friendSpecies: friend.friendSpecies,
      status: 'accepted',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, fPath);
  }
}

export async function removeFriend(uid: string, friendUid: string): Promise<void> {
  const safeId = friendUid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  const fPath = `users/${uid}/friends/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'friends', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, fPath);
  }
}

export async function listPublicPlayers(): Promise<PublicPlayerRecord[]> {
  const uPath = 'users';
  try {
    const q = query(collection(db, 'users'), where('isPublic', '==', true), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as PublicPlayerRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, uPath);
  }
}

export async function submitReport(uid: string, targetId: string, reason: string, messageSnippet?: string): Promise<void> {
  const id = `rep_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const rPath = `reports/${id}`;
  try {
    await setDoc(doc(db, 'reports', id), {
      reporterId: uid,
      targetId: targetId.slice(0, 128),
      reason: reason.slice(0, 240),
      messageSnippet: (messageSnippet || '').slice(0, 240),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, rPath);
  }
}
