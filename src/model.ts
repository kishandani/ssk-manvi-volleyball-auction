export type Position = 'Attacker' | 'Setter' | 'Blocker' | 'Libero' | 'All-rounder';
export type RegistrationStatus = 'pending' | 'approved' | 'rejected';
export type PlayerStatus = 'ready' | 'current' | 'sold' | 'unsold' | 'captain';
export type Role = 'Admin' | 'Captain' | 'Viewer';

export interface Player {
  id: string;
  name: string;
  mobileNumber: string;
  age: number;
  village: string;
  position: Position | '';
  jerseyNumber: number;
  jerseySize: string;
  experience: string;
  photo?: string;
  consent: boolean;
  applicationCaptain: boolean;
  preferredTeamName?: string;
  registrationStatus: RegistrationStatus;
  status: PlayerStatus;
  soldPrice?: number;
  soldTeamId?: string;
  unsoldRound?: number;
}

export interface Team {
  id: string;
  name: string;
  color: string;
  budget: number;
  captainName: string;
  captainPlayerId?: string;
}

export interface AuctionRules {
  startingBudget: number;
  basePrice: number;
  minSquad: number;
  maxSquad: number;
  bidTimerSeconds: number;
  bidStepBelowCr: number;
  bidStepBelow3Cr: number;
  bidStepFrom3Cr: number;
  startAt: string;
}

export interface ChatMessage {
  id: string;
  name: string;
  role: Role;
  text: string;
  at: number;
  emoji?: string;
}

export interface AuctionEvent {
  id: string;
  label: string;
  at: number;
  type: 'bid' | 'sold' | 'unsold' | 'undo';
  playerId?: string;
  teamId?: string;
  amount?: number;
  previousBudget?: number;
}

export interface AuctionState {
  roomCode: string;
  createdAt: number;
  teams: Team[];
  players: Player[];
  rules: AuctionRules;
  registrationOpen: boolean;
  auctionStarted: boolean;
  auctionPaused: boolean;
  auctionLocked: boolean;
  round: number;
  currentPlayerId: string | null;
  currentBid: number;
  leadingTeamId: string | null;
  deadlineAt: number | null;
  pausedSeconds: number | null;
  history: AuctionEvent[];
  chat: ChatMessage[];
}

export interface StoredState extends AuctionState {
  captainPinHashes: Record<string, string>;
  defaultRosterLoaded?: boolean;
}

export interface JoinPayload {
  type: 'JOIN';
  name: string;
  role: 'Captain' | 'Viewer';
  pin?: string;
}

export interface WireMessage {
  type: string;
  [key: string]: unknown;
}

const BASE_PRICE = 2_000_000;
const STARTING_BUDGET = 100_000_000;
const LEGACY_START_AT = '2026-12-26T17:00:00+05:30';
const AUCTION_START_AT = '2026-12-26T20:00:00+05:30';
export const DEFAULT_PLAYER_NAMES = [
  'Shridhar Pawar', 'Laxman Pawar', 'Anil Pawar', 'Kishan Dani', 'Raghavendra Dani',
  'Bhuvan Dani', 'Manjunath Jarthari', 'Vishal Dani', 'Ratan Dani', 'Akash Dani',
  'Ganesh Basude', 'Shree Laxmansa Pawar', 'Srikant Rangrej', 'Raghu Rangrej',
  'Gayas Anna', 'Ranjith', 'Vishwanath Pawar', 'Shivu Pawar', 'Yallappa Rajoli',
  'Gangadhar Pawar', 'Mehgraj Dani', 'Karthik Jarthari (Chinnu)',
] as const;

function normalizePlayerName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function makeDefaultPlayers(): Player[] {
  return DEFAULT_PLAYER_NAMES.map((name, index) => ({
    id: `roster-${String(index + 1).padStart(2, '0')}`,
    name,
    mobileNumber: '',
    age: 0,
    village: '',
    position: '',
    jerseyNumber: 0,
    jerseySize: '',
    experience: '',
    consent: false,
    applicationCaptain: false,
    registrationStatus: 'approved',
    status: 'ready',
  }));
}

export function makeRoomCode(): string {
  return Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, '7');
}

export function createInitialState(roomCode = makeRoomCode()): StoredState {
  const teams: Team[] = [
    { id: 'team-amber', name: 'Team 1', color: '#f4b544', budget: STARTING_BUDGET, captainName: '' },
    { id: 'team-cyan', name: 'Team 2', color: '#49c8d7', budget: STARTING_BUDGET, captainName: '' },
    { id: 'team-violet', name: 'Team 3', color: '#ae83ff', budget: STARTING_BUDGET, captainName: '' },
  ];
  return {
    roomCode,
    createdAt: Date.now(),
    teams,
    players: makeDefaultPlayers(),
    defaultRosterLoaded: true,
    rules: {
      startingBudget: STARTING_BUDGET,
      basePrice: BASE_PRICE,
      minSquad: 6,
      maxSquad: 10,
      bidTimerSeconds: 30,
      bidStepBelowCr: 1_000_000,
      bidStepBelow3Cr: 2_500_000,
      bidStepFrom3Cr: 5_000_000,
      startAt: AUCTION_START_AT,
    },
    registrationOpen: true,
    auctionStarted: false,
    auctionPaused: false,
    auctionLocked: false,
    round: 1,
    currentPlayerId: null,
    currentBid: BASE_PRICE,
    leadingTeamId: null,
    deadlineAt: null,
    pausedSeconds: null,
    history: [],
    chat: [],
    captainPinHashes: {},
  };
}

export function publicState(state: StoredState): AuctionState {
  return {
    roomCode: state.roomCode,
    createdAt: state.createdAt,
    teams: state.teams.map(({ id, name, color, budget, captainName, captainPlayerId }) => ({
      id, name, color, budget, captainName, captainPlayerId,
    })),
    players: state.players.map((player) => ({ ...player, mobileNumber: '' })),
    rules: { ...state.rules },
    registrationOpen: state.registrationOpen,
    auctionStarted: state.auctionStarted,
    auctionPaused: state.auctionPaused,
    auctionLocked: state.auctionLocked,
    round: state.round,
    currentPlayerId: state.currentPlayerId,
    currentBid: state.currentBid,
    leadingTeamId: state.leadingTeamId,
    deadlineAt: state.deadlineAt,
    pausedSeconds: state.pausedSeconds,
    history: state.history.slice(-80),
    chat: state.chat.slice(-100),
  };
}

export function getCurrentPlayer(state: AuctionState): Player | undefined {
  return state.players.find((player) => player.id === state.currentPlayerId);
}

export function getTeamRoster(state: AuctionState, teamId: string): Player[] {
  return state.players.filter((player) => player.status === 'sold' && player.soldTeamId === teamId);
}

export function bidStep(amount: number, rules?: AuctionRules): number {
  if (amount < 10_000_000) return rules?.bidStepBelowCr ?? 1_000_000;
  if (amount < 30_000_000) return rules?.bidStepBelow3Cr ?? 2_500_000;
  return rules?.bidStepFrom3Cr ?? 5_000_000;
}

export function maximumBid(state: AuctionState, teamId: string): number {
  const team = state.teams.find((candidate) => candidate.id === teamId);
  if (!team) return 0;
  const rosterSize = getTeamRoster(state, teamId).length;
  if (rosterSize >= state.rules.maxSquad) return 0;
  const minimumSlotsRemaining = Math.max(0, state.rules.minSquad - rosterSize);
  return Math.max(0, team.budget - minimumSlotsRemaining * state.rules.basePrice);
}

export function formatPoints(amount: number): string {
  return new Intl.NumberFormat('en-IN').format(Math.max(0, Math.round(amount)));
}

export function formatCompact(amount: number): string {
  if (amount >= 10_000_000) return `${(amount / 10_000_000).toFixed(amount % 10_000_000 ? 2 : 0)} Cr`;
  if (amount >= 100_000) return `${(amount / 100_000).toFixed(amount % 100_000 ? 1 : 0)} L`;
  return formatPoints(amount);
}

export function saveStoredState(state: StoredState): void {
  localStorage.setItem(`ssk-auction-${state.roomCode}`, JSON.stringify(state));
  localStorage.setItem('ssk-auction-active-room', state.roomCode);
}

export function migrateLegacyRoom(state: StoredState): {
  state: StoredState;
  removedCount: number;
  resetTeamCount: number;
  updatedStartTime: boolean;
  addedRosterCount: number;
  seededRoster: boolean;
} {
  const demoPlayers = state.players.filter((player) => player.id.startsWith('sample-'));
  const demoIds = new Set(demoPlayers.map((player) => player.id));
  const legacyTeamNames: Record<string, string> = {
    'team-amber': 'Manvi Strikers',
    'team-cyan': 'Heggunda Hawks',
    'team-violet': 'Kavital Kings',
  };
  const resetTeamCount = state.teams.filter((team) => team.name === legacyTeamNames[team.id]).length;
  const updatedStartTime = state.rules.startAt === LEGACY_START_AT;
  const seededRoster = state.defaultRosterLoaded !== true;
  const existingNames = new Set(state.players.map((player) => normalizePlayerName(player.name)));
  const addedPlayers = seededRoster
    ? makeDefaultPlayers().filter((player) => !existingNames.has(normalizePlayerName(player.name)))
    : [];
  if (demoPlayers.length === 0 && resetTeamCount === 0 && !updatedStartTime && !seededRoster) {
    return { state, removedCount: 0, resetTeamCount: 0, updatedStartTime: false, addedRosterCount: 0, seededRoster: false };
  }

  const refunds = new Map<string, number>();
  for (const player of demoPlayers) {
    if (player.status === 'sold' && player.soldTeamId && player.soldPrice) {
      refunds.set(player.soldTeamId, (refunds.get(player.soldTeamId) || 0) + player.soldPrice);
    }
  }
  const currentWasDemo = state.currentPlayerId !== null && demoIds.has(state.currentPlayerId);
  const captainTeamIds = new Set(
    state.teams.filter((team) => team.captainPlayerId && demoIds.has(team.captainPlayerId)).map((team) => team.id),
  );
  return {
    removedCount: demoPlayers.length,
    resetTeamCount,
    updatedStartTime,
    addedRosterCount: addedPlayers.length,
    seededRoster,
    state: {
      ...state,
      defaultRosterLoaded: true,
      rules: updatedStartTime ? { ...state.rules, startAt: AUCTION_START_AT } : state.rules,
      teams: state.teams.map((team, index) => {
        const migrated = {
          ...team,
          name: team.name === legacyTeamNames[team.id] ? `Team ${index + 1}` : team.name,
          budget: team.budget + (refunds.get(team.id) || 0),
        };
        return captainTeamIds.has(team.id)
          ? { ...migrated, captainName: '', captainPlayerId: undefined }
          : migrated;
      }),
      captainPinHashes: Object.fromEntries(
        Object.entries(state.captainPinHashes).filter(([teamId]) => !captainTeamIds.has(teamId)),
      ),
      players: [...state.players.filter((player) => !demoIds.has(player.id)), ...addedPlayers],
      history: state.history.filter((event) => !event.playerId || !demoIds.has(event.playerId)),
      ...(currentWasDemo ? {
        currentPlayerId: null,
        currentBid: state.rules.basePrice,
        leadingTeamId: null,
        deadlineAt: null,
        auctionLocked: false,
        auctionPaused: false,
        pausedSeconds: null,
      } : {}),
    },
  };
}

export function loadStoredState(): StoredState | null {
  const roomCode = localStorage.getItem('ssk-auction-active-room');
  if (!roomCode) return null;
  try {
    const raw = localStorage.getItem(`ssk-auction-${roomCode}`);
    if (!raw) return null;
    const state = JSON.parse(raw) as StoredState;
    if (state.roomCode !== roomCode || !Array.isArray(state.players) || !Array.isArray(state.teams) ||
        state.teams.length !== 3 || !state.rules || typeof state.rules.startAt !== 'string' ||
        !state.captainPinHashes || typeof state.captainPinHashes !== 'object') {
      return null;
    }
    const migrated = migrateLegacyRoom(state);
    if (migrated.removedCount > 0 || migrated.resetTeamCount > 0 || migrated.updatedStartTime || migrated.seededRoster) {
      saveStoredState(migrated.state);
      localStorage.setItem(
        'ssk-auction-demo-cleanup',
        `${migrated.removedCount}:${migrated.resetTeamCount}:${Number(migrated.updatedStartTime)}:${migrated.addedRosterCount}`,
      );
    }
    return migrated.state;
  } catch {
    return null;
  }
}

export async function hashPin(pin: string): Promise<string> {
  const bytes = new TextEncoder().encode(pin);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function registrationLink(roomCode: string): string {
  return `${window.location.origin}${window.location.pathname}#/register?room=${encodeURIComponent(roomCode)}`;
}

export function joinLink(roomCode: string): string {
  return `${window.location.origin}${window.location.pathname}#/join?room=${encodeURIComponent(roomCode)}`;
}
