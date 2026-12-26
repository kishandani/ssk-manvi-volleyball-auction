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
  position: Position;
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

const seedPlayers = [
  ['Aarav Hegde', 'Attacker', 8, 'Manvi'],
  ['Vihaan Shetty', 'Setter', 4, 'Heggunda'],
  ['Aditya Rao', 'Blocker', 11, 'Kavital'],
  ['Arjun Naik', 'Libero', 2, 'Manvi'],
  ['Ishaan Bhat', 'All-rounder', 7, 'Sirwar'],
  ['Reyansh Acharya', 'Attacker', 9, 'Kavital'],
  ['Krishna Poojary', 'Setter', 5, 'Manvi'],
  ['Samar Joshi', 'Blocker', 12, 'Heggunda'],
  ['Rohan Kulkarni', 'Libero', 1, 'Sirwar'],
  ['Dev Shetty', 'All-rounder', 6, 'Manvi'],
  ['Kabir Rao', 'Attacker', 10, 'Kavital'],
  ['Nirav Hegde', 'Setter', 3, 'Heggunda'],
  ['Yash Naik', 'Blocker', 14, 'Manvi'],
  ['Atharv Bhat', 'Libero', 13, 'Sirwar'],
  ['Om Poojary', 'All-rounder', 15, 'Kavital'],
  ['Siddharth Acharya', 'Attacker', 16, 'Manvi'],
  ['Manav Joshi', 'Setter', 17, 'Heggunda'],
  ['Ritvik Kulkarni', 'Blocker', 18, 'Sirwar'],
  ['Kiaan Shetty', 'Libero', 19, 'Kavital'],
  ['Parth Hegde', 'All-rounder', 20, 'Manvi'],
] as const;

export function makeRoomCode(): string {
  return Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, '7');
}

export function createInitialState(roomCode = makeRoomCode(), samples = true): StoredState {
  const teams: Team[] = [
    { id: 'team-amber', name: 'Manvi Strikers', color: '#f4b544', budget: STARTING_BUDGET, captainName: '' },
    { id: 'team-cyan', name: 'Heggunda Hawks', color: '#49c8d7', budget: STARTING_BUDGET, captainName: '' },
    { id: 'team-violet', name: 'Kavital Kings', color: '#ae83ff', budget: STARTING_BUDGET, captainName: '' },
  ];
  const players: Player[] = samples ? seedPlayers.map(([name, position, jerseyNumber, village], index) => ({
    id: `sample-${index + 1}`,
    name,
    mobileNumber: '',
    age: 18 + (index % 7),
    village,
    position,
    jerseyNumber,
    jerseySize: ['S', 'M', 'L', 'XL'][index % 4],
    experience: `${1 + (index % 6)} years`,
    consent: true,
    applicationCaptain: false,
    registrationStatus: 'approved',
    status: 'ready',
  })) : [];
  return {
    roomCode,
    createdAt: Date.now(),
    teams,
    players,
    rules: {
      startingBudget: STARTING_BUDGET,
      basePrice: BASE_PRICE,
      minSquad: 6,
      maxSquad: 10,
      bidTimerSeconds: 30,
      bidStepBelowCr: 1_000_000,
      bidStepBelow3Cr: 2_500_000,
      bidStepFrom3Cr: 5_000_000,
      startAt: '2026-12-26T17:00:00+05:30',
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

export function loadStoredState(): StoredState | null {
  const roomCode = localStorage.getItem('ssk-auction-active-room');
  if (!roomCode) return null;
  try {
    const raw = localStorage.getItem(`ssk-auction-${roomCode}`);
    if (!raw) return null;
    const state = JSON.parse(raw) as StoredState;
    return state.roomCode === roomCode && Array.isArray(state.players) && Array.isArray(state.teams) &&
      state.teams.length === 3 && state.rules && typeof state.rules.startAt === 'string' &&
      state.captainPinHashes && typeof state.captainPinHashes === 'object'
      ? state
      : null;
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
