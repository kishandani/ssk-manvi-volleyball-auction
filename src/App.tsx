import type * as React from 'react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import Peer, { type DataConnection } from 'peerjs';
import QRCode from 'qrcode';
import {
  Activity, ArrowLeft, Check, CheckCircle2, ChevronRight, CircleHelp, Clock3, Copy,
  Crown, Download, FileUp, ImagePlus, LockKeyhole, Menu, MessageCircle, Minus, Pause, Play,
  Plus, Radio, RefreshCw, RotateCcw, Share2, ShieldCheck, Sparkles, Trash2, Trophy, Upload,
  Users, Volleyball, X, Zap,
} from 'lucide-react';
import {
  bidStep, createInitialState, formatCompact, formatPoints, getCurrentPlayer, getTeamRoster,
  hashPin, joinLink, loadStoredState, maximumBid, migrateLegacyRoom, publicState, registrationLink,
  saveStoredState,
  type AuctionEvent, type AuctionState, type ChatMessage, type Player, type Position,
  type Role, type StoredState, type Team, type WireMessage,
} from './model';

const POSITIONS: Position[] = ['Attacker', 'Setter', 'Blocker', 'Libero', 'All-rounder'];
const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const EMOJIS = ['🏐', '🔥', '👏', '💪', '🎉'];
const STORAGE_DRAFT = 'ssk-auction-registration-draft';
const STORAGE_PENDING = 'ssk-auction-pending-registration';
const STORAGE_PENDING_ROOM = 'ssk-auction-pending-registration-room';
const MAX_PHOTO_BYTES = 30 * 1024;
const IST_OFFSET_MINUTES = 330;

interface ConnectionSession {
  name: string;
  role: 'Captain' | 'Viewer';
  teamId?: string;
  lastChatAt: number;
}

interface RegistrationForm {
  name: string;
  mobileNumber: string;
  age: string;
  village: string;
  position: Position;
  jerseyNumber: string;
  jerseySize: string;
  experience: string;
  photo?: string;
  consent: boolean;
  applicationCaptain: boolean;
  preferredTeamName: string;
}

const blankRegistration: RegistrationForm = {
  name: '', mobileNumber: '', age: '', village: '', position: 'Attacker', jerseyNumber: '',
  jerseySize: 'M', experience: '', consent: false, applicationCaptain: false, preferredTeamName: '',
};

function peerId(roomCode: string): string {
  return `ssk-manvi-${roomCode.toLowerCase()}`;
}

function makeId(prefix = 'item'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function normalizedMobile(mobile: string): string {
  return mobile.replace(/\D/g, '').slice(-10);
}

function normalizedName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function toIstDateTimeInput(value: string): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return '';
  return new Date(timestamp + IST_OFFSET_MINUTES * 60_000).toISOString().slice(0, 16);
}

function fromIstDateTimeInput(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(`${value}:00+05:30`);
  if (!Number.isFinite(timestamp)) return null;
  const canonical = new Date(timestamp).toISOString();
  return toIstDateTimeInput(canonical) === value ? canonical : null;
}

function formatAuctionStart(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Start time not set';
  const day = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short',
  }).format(date);
  const time = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(date);
  return `${day} · ${time} IST`;
}

function remainingSeconds(state: AuctionState, now: number): number | null {
  if (!state.deadlineAt || state.auctionPaused || state.auctionLocked) return null;
  return Math.max(0, Math.ceil((state.deadlineAt - now) / 1000));
}

function formatTimer(seconds: number | null): string {
  if (seconds === null) return '—';
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function makeEvent(label: string, type: AuctionEvent['type'], details: Partial<AuctionEvent> = {}): AuctionEvent {
  return { id: makeId('event'), label, type, at: Date.now(), ...details };
}

function Countdown({ target }: { target: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((Date.parse(target) - now) / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return (
    <div className="countdown" aria-label="Auction start countdown">
      {[['DAYS', days], ['HRS', hours], ['MIN', minutes], ['SEC', remainder]].map(([label, value]) => (
        <div className="countdown-cell" key={label}>
          <strong>{String(value).padStart(2, '0')}</strong><span>{label}</span>
        </div>
      ))}
    </div>
  );
}

function App() {
  const location = useLocation();
  const [hostState, setHostState] = useState<StoredState | null>(() => loadStoredState());
  const hostRef = useRef<StoredState | null>(hostState);
  const [auction, setAuction] = useState<AuctionState | null>(() => hostState ? publicState(hostState) : null);
  const [peerReady, setPeerReady] = useState(false);
  const [peerError, setPeerError] = useState('');
  const [clientConnection, setClientConnection] = useState<DataConnection | null>(null);
  const clientPeerRef = useRef<Peer | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const autoReconnectRef = useRef(false);
  const hostPeerRef = useRef<Peer | null>(null);
  const hostConnections = useRef(new Map<string, { connection: DataConnection; session?: ConnectionSession }>());
  const [clientIdentity, setClientIdentity] = useState<{ name: string; role: Role; teamId?: string } | null>(null);
  const [networkBusy, setNetworkBusy] = useState(false);
  const [activeTab, setActiveTab] = useState('auction');
  const [now, setNow] = useState(Date.now());
  const [notice, setNotice] = useState('');
  const [joinForm, setJoinForm] = useState({ room: '', name: '', role: 'Viewer' as 'Captain' | 'Viewer', pin: '' });
  const [showChat, setShowChat] = useState(true);
  const [chatInput, setChatInput] = useState('');
  const [emoji, setEmoji] = useState('');
  const [registration, setRegistration] = useState<RegistrationForm>(() => {
    try {
      return { ...blankRegistration, ...JSON.parse(localStorage.getItem(STORAGE_DRAFT) || '{}') } as RegistrationForm;
    } catch {
      return blankRegistration;
    }
  });
  const [registrationMessage, setRegistrationMessage] = useState('');
  const [registrationBusy, setRegistrationBusy] = useState(false);
  const registrationBusyRef = useRef(false);
  const [captainPins, setCaptainPins] = useState<Record<string, string>>({});
  const [editingPlayer, setEditingPlayer] = useState<string | null>(null);
  const [editFields, setEditFields] = useState<Partial<Player>>({});
  const [qrData, setQrData] = useState('');
  const [showShare, setShowShare] = useState(false);
  const [registrationQr, setRegistrationQr] = useState('');
  const [joinQr, setJoinQr] = useState('');
  const [hostRetry, setHostRetry] = useState(0);
  const registrationParams = new URLSearchParams(location.search);
  const registrationRoom = registrationParams.get('room')?.toUpperCase() || '';
  const isRegistration = location.pathname === '/register';
  const isHost = Boolean(hostState);
  const isConnected = isHost ? peerReady : Boolean(clientIdentity && clientConnection?.open);
  const currentPlayer = auction ? getCurrentPlayer(auction) : undefined;
  const localTeam = clientIdentity?.role === 'Captain'
    ? auction?.teams.find((team) => team.id === clientIdentity.teamId)
    : undefined;
  const localTeamRoster = localTeam && auction ? getTeamRoster(auction, localTeam.id) : [];
  const nextBidAmount = auction
    ? auction.leadingTeamId
      ? auction.currentBid + bidStep(auction.currentBid, auction.rules)
      : auction.rules.basePrice
    : 0;
  const canStartAuction = Boolean(hostState && hostState.teams.length === 3 &&
    hostState.teams.every((team) => team.captainPlayerId && team.captainName.trim() && hostState.captainPinHashes[team.id]));
  const canLocalBid = Boolean(
    !isHost && clientIdentity?.role === 'Captain' && localTeam && auction?.auctionStarted &&
    !auction.auctionPaused && !auction.auctionLocked && auction.currentPlayerId &&
    auction.leadingTeamId !== localTeam.id && nextBidAmount <= maximumBid(auction, localTeam.id) &&
    remainingSeconds(auction, now) !== 0,
  );

  registrationBusyRef.current = registrationBusy;
  useEffect(() => { hostRef.current = hostState; }, [hostState]);
  useEffect(() => {
    if (!isRegistration) return;
    try {
      localStorage.setItem(STORAGE_DRAFT, JSON.stringify(registration));
    } catch {
      setRegistrationMessage('This phone could not save your draft. Keep this page open and copy your details before leaving.');
    }
  }, [isRegistration, registration]);
  useEffect(() => {
    const cleanup = localStorage.getItem('ssk-auction-demo-cleanup');
    if (!cleanup) return;
    localStorage.removeItem('ssk-auction-demo-cleanup');
    const [removedCount = 0, resetTeamCount = 0, updatedStartTime = 0, addedRosterCount = 0] = cleanup.split(':').map(Number);
    const changes = [
      removedCount > 0 ? `removed ${removedCount} demo players` : '',
      resetTeamCount > 0 ? `reset ${resetTeamCount} old demo team names` : '',
      updatedStartTime > 0 ? 'updated the scheduled start to 8:00 PM IST' : '',
      addedRosterCount > 0 ? `added ${addedRosterCount} players from the supplied roster` : '',
    ].filter(Boolean);
    if (changes.length > 0) setNotice(`This saved room was cleaned up: ${changes.join(' and ')}. Your registrations were kept.`);
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (hostState && hostState.deadlineAt && !hostState.auctionPaused && !hostState.auctionLocked &&
        hostState.deadlineAt <= Date.now()) {
      updateHost((state) => ({
        ...state, auctionLocked: true, deadlineAt: null,
      }));
    }
    // The deadline is intentionally evaluated against the host device's clock.
  }, [hostState?.deadlineAt, hostState?.auctionPaused, hostState?.auctionLocked, now]);

  const publishHostState = useCallback((next: StoredState) => {
    hostRef.current = next;
    setHostState(next);
    setAuction(publicState(next));
    saveStoredState(next);
    for (const entry of hostConnections.current.values()) {
      if (entry.session && entry.connection.open) entry.connection.send({ type: 'STATE', state: publicState(next) });
    }
  }, []);

  const updateHost = useCallback((updater: (state: StoredState) => StoredState) => {
    const current = hostRef.current;
    if (!current) return;
    publishHostState(updater(current));
  }, [publishHostState]);

  const closeHostPeer = useCallback(() => {
    hostPeerRef.current?.destroy();
    hostPeerRef.current = null;
    hostConnections.current.clear();
    setPeerReady(false);
  }, []);

  useEffect(() => {
    if (!hostState) return;
    let disposed = false;
    setPeerError('');
    const peer = new Peer(peerId(hostState.roomCode), { debug: 0 });
    hostPeerRef.current = peer;
    peer.on('open', () => {
      if (disposed) return;
      setPeerReady(true);
      setPeerError('');
    });
    peer.on('connection', (connection) => {
      hostConnections.current.set(connection.peer, { connection });
      connection.on('data', async (raw) => {
        if (!raw || typeof raw !== 'object') return;
        const message = raw as WireMessage;
        const entry = hostConnections.current.get(connection.peer);
        if (!entry) return;
        if (message.type === 'JOIN') {
          const name = typeof message.name === 'string' ? message.name.trim().slice(0, 32) : '';
          if (!name) {
            connection.send({ type: 'AUTH_FAIL', message: 'Enter your name to join.' });
            return;
          }
          const role = message.role === 'Captain' ? 'Captain' : 'Viewer';
          let teamId: string | undefined;
          if (role === 'Captain') {
            const pin = typeof message.pin === 'string' ? message.pin : '';
            const pinHash = await hashPin(pin);
            teamId = Object.entries(hostRef.current?.captainPinHashes || {})
              .find(([, storedHash]) => storedHash === pinHash)?.[0];
            if (!teamId || !hostRef.current?.teams.some((team) => team.id === teamId)) {
              connection.send({ type: 'AUTH_FAIL', message: 'That captain PIN was not recognised.' });
              return;
            }
          }
          entry.session = { name, role, teamId, lastChatAt: 0 };
          connection.send({ type: 'AUTH_OK', identity: { name, role, teamId } });
          connection.send({ type: 'STATE', state: publicState(hostRef.current!) });
          return;
        }
        if (message.type === 'REGISTER_SUBMIT') {
          if (!entry.session) {
            connection.send({ type: 'REGISTER_FAIL', message: 'Join the room before submitting a registration.' });
            return;
          }
          const form = message.player as Player | undefined;
          if (!form || typeof form.name !== 'string' || typeof form.mobileNumber !== 'string') {
            connection.send({ type: 'REGISTER_FAIL', message: 'Registration details are incomplete.' });
            return;
          }
          const result = saveRegistration(form);
          connection.send(result.ok
            ? { type: 'REGISTERED', message: result.message }
            : { type: 'REGISTER_FAIL', message: result.message });
          return;
        }
        if (!entry.session) {
          connection.send({ type: 'ERROR', message: 'Join the room before sending an action.' });
          return;
        }
        if (message.type === 'CHAT') {
          const text = typeof message.text === 'string' ? message.text.trim().slice(0, 180) : '';
          if (!text) return;
          if (Date.now() - entry.session.lastChatAt < 900) {
            connection.send({ type: 'ERROR', message: 'Please slow down before sending another message.' });
            return;
          }
          entry.session.lastChatAt = Date.now();
          appendChat({ name: entry.session.name, role: entry.session.role, text, emoji: typeof message.emoji === 'string' ? message.emoji : '' });
          return;
        }
        if (message.type === 'BID') {
          if (entry.session.role !== 'Captain' || !entry.session.teamId) {
            connection.send({ type: 'ERROR', message: 'Only an authenticated captain can bid.' });
            return;
          }
          placeBid(entry.session.teamId, connection);
        }
      });
      connection.on('close', () => hostConnections.current.delete(connection.peer));
      connection.on('error', () => hostConnections.current.delete(connection.peer));
    });
    peer.on('error', (error) => {
      if (disposed) return;
      setPeerReady(false);
      setPeerError(error.type === 'unavailable-id'
        ? 'The room is reconnecting after a refresh. Retrying shortly…'
        : `Connection issue: ${error.message || error.type}`);
      if (error.type === 'unavailable-id') {
        window.setTimeout(() => {
          if (!disposed) {
            peer.destroy();
            if (hostPeerRef.current === peer) hostPeerRef.current = null;
            setPeerReady(false);
            setHostRetry((retry) => retry + 1);
          }
        }, 1800);
      }
    });
    return () => {
      disposed = true;
      if (hostPeerRef.current === peer) {
        peer.destroy();
        hostPeerRef.current = null;
      }
    };
  // Reconnect only when a room is created/restored or the broker releases an ID.
  }, [hostState?.roomCode, hostRetry]);

  const saveRegistration = useCallback((form: Player): { ok: boolean; message: string } => {
    const current = hostRef.current;
    if (!current) return { ok: false, message: 'The host is not online. Save these details and retry.' };
    const mobile = normalizedMobile(form.mobileNumber);
    if (mobile.length !== 10) return { ok: false, message: 'Enter a valid 10-digit mobile number.' };
    const existing = current.players.find((player) => player.id === form.id);
    if (existing && normalizedMobile(existing.mobileNumber) === mobile) {
      return { ok: true, message: 'Registered. The host has received your application.' };
    }
    if (!current.registrationOpen) return { ok: false, message: 'Registration is currently closed.' };
    if (!form.consent || !form.name?.trim() || !form.village?.trim() ||
        !Number.isInteger(form.age) || form.age < 13 || form.age > 60 ||
        !POSITIONS.some((position) => position === form.position) || !Number.isInteger(form.jerseyNumber) ||
        form.jerseyNumber < 0 || form.jerseyNumber > 99 || !SIZES.includes(form.jerseySize) ||
        !form.experience?.trim() || (form.applicationCaptain && !form.preferredTeamName?.trim())) {
      return { ok: false, message: 'Registration details are invalid or consent is missing.' };
    }
    if (form.photo) {
      const encoded = form.photo.split(',')[1] || '';
      try {
        if (!form.photo.startsWith('data:image/') || atob(encoded).length > MAX_PHOTO_BYTES) {
          return { ok: false, message: 'Photo must be an image under 30 KB.' };
        }
      } catch {
        return { ok: false, message: 'The photo data could not be validated.' };
      }
    }
    if (current.players.some((player) => normalizedMobile(player.mobileNumber) === mobile)) {
      return { ok: false, message: 'This mobile number is already registered.' };
    }
    const saved: Player = {
      ...form,
      id: /^applicant-[a-z0-9-]+$/i.test(form.id) ? form.id : makeId('player'),
      mobileNumber: mobile,
      registrationStatus: 'pending',
      status: 'ready',
    };
    publishHostState({ ...current, players: [...current.players, saved] });
    return { ok: true, message: 'Registered. The host has received your application.' };
  }, [publishHostState]);

  const appendChat = useCallback((details: Omit<ChatMessage, 'id' | 'at'>) => {
    updateHost((state) => {
      const nextChat: ChatMessage = { ...details, id: makeId('chat'), at: Date.now() };
      return { ...state, chat: [...state.chat, nextChat].slice(-100) };
    });
  }, [updateHost]);

  const placeBid = useCallback((teamId: string, connection?: DataConnection) => {
    const state = hostRef.current;
    if (!state || !state.auctionStarted || state.auctionPaused || state.auctionLocked ||
        !state.currentPlayerId || !state.deadlineAt || state.deadlineAt <= Date.now()) {
      connection?.send({ type: 'ERROR', message: 'Bidding is locked right now.' });
      return;
    }
    if (state.leadingTeamId === teamId) {
      connection?.send({ type: 'ERROR', message: 'Your team is already leading. Wait to be outbid.' });
      return;
    }
    const team = state.teams.find((candidate) => candidate.id === teamId);
    const amount = state.leadingTeamId
      ? state.currentBid + bidStep(state.currentBid, state.rules)
      : state.rules.basePrice;
    if (!team || amount > maximumBid(state, teamId)) {
      connection?.send({ type: 'ERROR', message: 'That bid would exceed your available points or squad reserve.' });
      return;
    }
    const nextDeadline = state.deadlineAt - Date.now() <= 15_000
      ? Date.now() + 15_000
      : state.deadlineAt;
    const event = makeEvent(`${team.name} bid ${formatCompact(amount)}`, 'bid', {
      playerId: state.currentPlayerId!, teamId, amount,
    });
    publishHostState({
      ...state,
      currentBid: amount,
      leadingTeamId: teamId,
      deadlineAt: nextDeadline,
      history: [...state.history, event].slice(-80),
    });
  }, [publishHostState]);

  const connectClient = useCallback((room: string, name: string, role: 'Captain' | 'Viewer', pin = '', automatic = false) => {
    const normalizedRoom = room.trim().toUpperCase();
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
    if (!automatic) autoReconnectRef.current = false;
    if (!/^[A-Z0-9]{4,10}$/.test(normalizedRoom)) {
      setPeerError('Enter the 4–10 character room code shown by the host.');
      return;
    }
    if (!name.trim()) {
      setPeerError('Enter your name.');
      return;
    }
    if (role === 'Captain' && pin.trim().length < 4) {
      setPeerError('Enter the captain PIN given to you by the host.');
      return;
    }
    setNetworkBusy(true);
    setPeerError('');
    clientPeerRef.current?.destroy();
    const peer = new Peer({ debug: 0 });
    clientPeerRef.current = peer;
    peer.on('open', () => {
      const connection = peer.connect(peerId(normalizedRoom), { reliable: true });
      setClientConnection(connection);
      connection.on('open', () => connection.send({ type: 'JOIN', name: name.trim(), role, pin }));
      connection.on('data', (raw) => {
        if (!raw || typeof raw !== 'object') return;
        const message = raw as WireMessage;
        if (message.type === 'AUTH_OK') {
          const identity = message.identity as { name: string; role: Role; teamId?: string };
          autoReconnectRef.current = true;
          setClientIdentity(identity);
          setJoinForm((form) => ({ ...form, pin: '' }));
          setPeerError('');
          setNetworkBusy(false);
        } else if (message.type === 'AUTH_FAIL' || message.type === 'ERROR') {
          if (message.type === 'AUTH_FAIL') autoReconnectRef.current = false;
          setPeerError(String(message.message || 'Unable to join the room.'));
          setNetworkBusy(false);
        } else if (message.type === 'STATE') {
          setAuction(message.state as AuctionState);
        } else if (message.type === 'REGISTERED') {
          setRegistrationMessage(String(message.message));
          setRegistrationBusy(false);
          localStorage.removeItem(STORAGE_PENDING);
        } else if (message.type === 'REGISTER_FAIL') {
          setRegistrationMessage(String(message.message));
          setRegistrationBusy(false);
        }
      });
      connection.on('error', (error) => {
        setPeerError(`Could not connect to room: ${error.message}`);
        setNetworkBusy(false);
      });
      connection.on('close', () => {
        setClientIdentity(null);
        setPeerError('Connection to the host was lost. Reconnecting…');
        setNetworkBusy(false);
        if (autoReconnectRef.current) {
          reconnectTimerRef.current = window.setTimeout(() => connectClient(normalizedRoom, name, role, pin, true), 2500);
        }
      });
    });
    peer.on('error', (error) => {
      setPeerError(error.type === 'peer-unavailable'
        ? 'Room not found or the host is offline. Check the code and try again.'
        : `Connection issue: ${error.message || error.type}`);
      setNetworkBusy(false);
      if (autoReconnectRef.current) {
        reconnectTimerRef.current = window.setTimeout(() => connectClient(normalizedRoom, name, role, pin, true), 2500);
      }
    });
  }, []);

  useEffect(() => () => {
    autoReconnectRef.current = false;
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
    clientPeerRef.current?.destroy();
    closeHostPeer();
  }, [closeHostPeer]);

  useEffect(() => {
    if (auction && auction.roomCode && !joinForm.room) setJoinForm((form) => ({ ...form, room: auction.roomCode }));
  }, [auction?.roomCode]);

  useEffect(() => {
    if (!hostState || !auction) return;
    const countdown = Math.max(0, Date.parse(auction.rules.startAt) - now);
    document.title = countdown > 0 && !auction.auctionStarted
      ? `${Math.ceil(countdown / 1000)}s · SSK Auction`
      : 'SSK Manvi Volleyball Auction';
  }, [auction, hostState, now]);

  useEffect(() => {
    if (!auction?.roomCode) return;
    QRCode.toDataURL(registrationLink(auction.roomCode), { margin: 1, width: 240, color: { dark: '#111827', light: '#ffffff' } })
      .then(setQrData)
      .catch(() => setQrData(''));
  }, [auction?.roomCode]);

  useEffect(() => {
    if (!registrationRoom) {
      setRegistrationQr('');
      return;
    }
    QRCode.toDataURL(registrationLink(registrationRoom), { margin: 1, width: 150, color: { dark: '#111827', light: '#ffffff' } })
      .then(setRegistrationQr)
      .catch(() => setRegistrationQr(''));
  }, [registrationRoom]);

  useEffect(() => {
    if (!auction?.roomCode) {
      setJoinQr('');
      return;
    }
    QRCode.toDataURL(joinLink(auction.roomCode), { margin: 1, width: 240, color: { dark: '#111827', light: '#ffffff' } })
      .then(setJoinQr)
      .catch(() => setJoinQr(''));
  }, [auction?.roomCode]);

  useEffect(() => {
    if (!isRegistration && registrationRoom) {
      setJoinForm((form) => ({ ...form, room: registrationRoom }));
    }
  }, [isRegistration, registrationRoom]);

  const startHost = () => {
    const state = createInitialState();
    publishHostState(state);
    setActiveTab('admin');
    setNotice(`Room ${state.roomCode} is ready with ${state.players.length} players. Select team captains and save their PINs in Admin.`);
  };

  const sendMessage = (message: WireMessage) => {
    if (isHost) return;
    if (clientConnection?.open) clientConnection.send(message);
  };

  const sendChat = (event: FormEvent) => {
    event.preventDefault();
    const text = chatInput.trim().slice(0, 180);
    if (!text || (!clientIdentity && !isHost)) return;
    if (isHost) appendChat({ name: 'Auction Admin', role: 'Admin', text, emoji });
    else sendMessage({ type: 'CHAT', text, emoji });
    setChatInput('');
    setEmoji('');
  };

  const submitBid = () => {
    if (isHost && clientIdentity?.teamId) placeBid(clientIdentity.teamId);
    else sendMessage({ type: 'BID' });
  };

  const pickNextPlayer = () => {
    if (!hostState) return;
    let candidate = hostState.players.find((player) => player.registrationStatus === 'approved' && player.status === 'ready');
    if (!candidate && hostState.round === 1 && hostState.players.some((player) => player.status === 'unsold' && player.unsoldRound === 1)) {
      setNotice('Round 1 is complete. Use “Start second round” to bring unsold players back.');
      return;
    }
    if (!candidate && hostState.round === 2) {
      setNotice('All registered players have been processed.');
      return;
    }
    if (!candidate) {
      setNotice('No approved players are ready. Approve registrations first.');
      return;
    }
    updateHost((state) => ({
      ...state,
      currentPlayerId: candidate!.id,
      currentBid: state.rules.basePrice,
      leadingTeamId: null,
      auctionLocked: false,
      auctionPaused: false,
      deadlineAt: Date.now() + state.rules.bidTimerSeconds * 1000,
      pausedSeconds: null,
      players: state.players.map((player) => player.id === candidate!.id ? { ...player, status: 'current' } : player),
    }));
    setActiveTab('auction');
    setNotice(`${candidate.name} is up for auction.`);
  };

  const confirmResult = (sold: boolean) => {
    if (!hostState || !currentPlayer) return;
    if (sold && !hostState.leadingTeamId) {
      setNotice('No team has bid yet. Mark this player Unsold instead.');
      return;
    }
    const team = sold ? hostState.teams.find((candidate) => candidate.id === hostState.leadingTeamId) : undefined;
    if (sold && (!team || team.budget < hostState.currentBid)) return;
    const event = sold
      ? makeEvent(`${currentPlayer.name} SOLD to ${team!.name} for ${formatCompact(hostState.currentBid)}`, 'sold', {
        playerId: currentPlayer.id, teamId: team!.id, amount: hostState.currentBid, previousBudget: team!.budget,
      })
      : makeEvent(`${currentPlayer.name} unsold in round ${hostState.round}`, 'unsold', {
        playerId: currentPlayer.id,
      });
    updateHost((state) => ({
      ...state,
      teams: sold ? state.teams.map((candidate) => candidate.id === team!.id
        ? { ...candidate, budget: candidate.budget - state.currentBid }
        : candidate) : state.teams,
      players: state.players.map((player) => player.id === currentPlayer.id ? {
        ...player,
        status: sold ? 'sold' : 'unsold',
        soldPrice: sold ? state.currentBid : undefined,
        soldTeamId: sold ? team!.id : undefined,
        unsoldRound: sold ? undefined : state.round,
      } : player),
      currentPlayerId: null,
      currentBid: state.rules.basePrice,
      leadingTeamId: null,
      deadlineAt: null,
      auctionLocked: false,
      auctionPaused: false,
      history: [...state.history, event].slice(-80),
    }));
    if (sold) setNotice(`${currentPlayer.name} SOLD! ${team!.name} wins the player.`);
  };

  const pauseAuction = () => {
    if (!hostState) return;
    if (hostState.auctionPaused) {
      const seconds = hostState.pausedSeconds ?? hostState.rules.bidTimerSeconds;
      updateHost((state) => ({ ...state, auctionPaused: false, auctionLocked: false, pausedSeconds: null, deadlineAt: Date.now() + seconds * 1000 }));
    } else {
      const seconds = Math.max(0, Math.ceil(((hostState.deadlineAt || Date.now()) - Date.now()) / 1000));
      updateHost((state) => ({ ...state, auctionPaused: true, auctionLocked: true, pausedSeconds: seconds, deadlineAt: null }));
    }
  };

  const beginSecondRound = () => {
    const unsold = hostState?.players.filter((player) => player.status === 'unsold' && player.unsoldRound === 1) || [];
    if (!hostState || unsold.length === 0) {
      setNotice('There are no round-one unsold players to return.');
      return;
    }
    updateHost((state) => ({ ...state, round: 2, players: state.players.map((player) =>
      player.status === 'unsold' && player.unsoldRound === 1 ? { ...player, status: 'ready' } : player) }));
    setNotice(`${unsold.length} unsold player${unsold.length === 1 ? '' : 's'} returned for round 2.`);
  };

  const undoSale = () => {
    if (!hostState) return;
    const sale = [...hostState.history].reverse().find((event) => event.type === 'sold');
    if (!sale?.playerId || !sale.teamId || typeof sale.amount !== 'number') {
      setNotice('There is no completed sale to undo.');
      return;
    }
    if (hostState.players.find((player) => player.id === sale.playerId)?.status !== 'sold') {
      setNotice('The latest sale has already been undone.');
      return;
    }
    updateHost((state) => ({
      ...state,
      teams: state.teams.map((team) => team.id === sale.teamId
        ? { ...team, budget: team.budget + sale.amount! }
        : team),
      players: state.players.map((player) => player.id === sale.playerId
        ? { ...player, status: 'ready', soldTeamId: undefined, soldPrice: undefined, unsoldRound: undefined }
        : player),
      history: [...state.history, makeEvent(`Undo sale: ${state.players.find((p) => p.id === sale.playerId)?.name || 'player'}`, 'undo')],
    }));
    setNotice('The last sale was undone and the player is back in the auction pool.');
  };

  const approvePlayer = (player: Player, status: 'approved' | 'rejected') => {
    updateHost((state) => {
      const captainTeamIds = state.teams.filter((team) => team.captainPlayerId === player.id).map((team) => team.id);
      return {
        ...state,
        teams: status === 'rejected' ? state.teams.map((team) => captainTeamIds.includes(team.id)
          ? { ...team, captainName: '', captainPlayerId: undefined }
          : team) : state.teams,
        captainPinHashes: status === 'rejected'
          ? Object.fromEntries(Object.entries(state.captainPinHashes).filter(([teamId]) => !captainTeamIds.includes(teamId)))
          : state.captainPinHashes,
        players: state.players.map((candidate) => candidate.id === player.id
        ? {
          ...candidate,
          registrationStatus: status,
          applicationCaptain: status === 'approved' ? candidate.applicationCaptain : false,
          status: status === 'approved' && candidate.applicationCaptain ? 'captain' : candidate.status,
        }
        : candidate),
      };
    });
    setNotice(`${player.name} ${status}.`);
  };

  const convertApplicant = (player: Player) => {
    updateHost((state) => ({
      ...state,
      players: state.players.map((candidate) => candidate.id === player.id
        ? { ...candidate, applicationCaptain: false, registrationStatus: 'approved', status: 'ready' }
        : candidate),
    }));
    setNotice(`${player.name} approved as a player.`);
  };

  const selectCaptain = (player: Player, team: Team) => {
    if (!hostState) return;
    const targetTeam = hostState.teams.find((candidate) => candidate.id === team.id);
    if (targetTeam?.captainPlayerId === player.id) return;
    const previousTeam = hostState.teams.find((candidate) => candidate.captainPlayerId === player.id);
    const currentlySelected = hostState.teams.filter((candidate) => candidate.captainPlayerId).length;
    if (!targetTeam?.captainPlayerId && !previousTeam && currentlySelected >= 3) {
      setNotice('Exactly 3 captains can be selected. Remove a selection before choosing another.');
      return;
    }
    const pinTeamIdsToClear = new Set([team.id, ...(previousTeam ? [previousTeam.id] : [])]);
    const replacedCaptainId = targetTeam?.captainPlayerId;
    updateHost((state) => ({
      ...state,
      teams: state.teams.map((candidate) => candidate.id === team.id
        ? { ...candidate, captainName: player.name, captainPlayerId: player.id }
        : candidate.captainPlayerId === player.id
          ? { ...candidate, captainName: '', captainPlayerId: undefined }
          : candidate),
      captainPinHashes: Object.fromEntries(
        Object.entries(state.captainPinHashes).filter(([teamId]) => !pinTeamIdsToClear.has(teamId)),
      ),
      players: state.players.map((candidate) => candidate.id === player.id
        ? { ...candidate, registrationStatus: 'approved', applicationCaptain: true, status: 'captain' }
        : candidate.id === replacedCaptainId
          ? { ...candidate, status: 'ready' } : candidate),
    }));
    setNotice(`${player.name} assigned as captain of ${team.name}. Set a new PIN for this captain.`);
  };

  const clearCaptain = (team: Team) => {
    if (!hostState || !team.captainName) return;
    updateHost((state) => ({
      ...state,
      teams: state.teams.map((candidate) => candidate.id === team.id
        ? { ...candidate, captainName: '', captainPlayerId: undefined }
        : candidate),
      captainPinHashes: Object.fromEntries(
        Object.entries(state.captainPinHashes).filter(([teamId]) => teamId !== team.id),
      ),
      players: state.players.map((player) => player.id === team.captainPlayerId
        ? { ...player, status: 'ready' }
        : player),
    }));
    setNotice(`Captain removed from ${team.name}. Assign a captain and set a new PIN before starting.`);
  };

  const setCaptainPin = async (teamId: string) => {
    const pin = captainPins[teamId]?.trim() || '';
    if (pin.length < 4 || pin.length > 12 || !/^\d+$/.test(pin)) {
      setNotice('Captain PINs must be 4–12 digits.');
      return;
    }
    const hashed = await hashPin(pin);
    if (Object.entries(hostRef.current?.captainPinHashes || {}).some(([id, saved]) => id !== teamId && saved === hashed)) {
      setNotice('Each team must have a unique captain PIN.');
      return;
    }
    updateHost((state) => ({ ...state, captainPinHashes: { ...state.captainPinHashes, [teamId]: hashed } }));
    setCaptainPins((pins) => ({ ...pins, [teamId]: '' }));
    setNotice('Captain PIN saved on this host. It is not included in room updates.');
  };

  const saveTeamName = (teamId: string, name: string) => updateHost((state) => ({
    ...state, teams: state.teams.map((team) => team.id === teamId ? { ...team, name: name.trim().slice(0, 28) || team.name } : team),
  }));

  const saveRule = (field: keyof AuctionState['rules'], value: string) => {
    if (!hostState) return;
    const numericFields: (keyof AuctionState['rules'])[] = [
      'startingBudget', 'basePrice', 'minSquad', 'maxSquad', 'bidTimerSeconds',
      'bidStepBelowCr', 'bidStepBelow3Cr', 'bidStepFrom3Cr',
    ];
    const next: string | number = numericFields.includes(field) ? Number(value) : value;
    if (typeof next === 'number' && (!Number.isInteger(next) || !Number.isFinite(next) || next <= 0)) return;
    if ((field === 'minSquad' || field === 'maxSquad') && Number(next) > 10) return;
    if (field === 'minSquad' && Number(next) > hostState.rules.maxSquad) return;
    if (field === 'maxSquad' && Number(next) < hostState.rules.minSquad) return;
    if (field === 'bidTimerSeconds' && (Number(next) < 15 || Number(next) > 120)) return;
    updateHost((state) => ({
      ...state,
      teams: field === 'startingBudget'
        ? state.teams.map((team) => ({
          ...team,
          budget: Math.max(0, team.budget + Number(next) - state.rules.startingBudget),
        }))
        : state.teams,
      rules: { ...state.rules, [field]: next },
    }));
  };

  const saveEditedPlayer = (playerId: string) => {
    const current = hostRef.current;
    const existing = current?.players.find((player) => player.id === playerId);
    if (!current || !existing) return;
    const name = String(editFields.name ?? existing.name).trim();
    const mobileInput = String(editFields.mobileNumber ?? existing.mobileNumber).trim();
    const mobile = normalizedMobile(mobileInput);
    const age = Number(editFields.age ?? existing.age);
    const jerseyNumber = Number(editFields.jerseyNumber ?? existing.jerseyNumber);
    if (!name) {
      setNotice('Player name cannot be empty.');
      return;
    }
    if (mobileInput && mobile.length !== 10) {
      setNotice('Enter a valid 10-digit mobile number or leave it blank.');
      return;
    }
    if (mobile && current.players.some((player) =>
      player.id !== playerId && normalizedMobile(player.mobileNumber) === mobile)) {
      setNotice('That mobile number belongs to another registration.');
      return;
    }
    if (age !== 0 && (!Number.isInteger(age) || age < 13 || age > 60)) {
      setNotice('Age must be blank or between 13 and 60.');
      return;
    }
    if (!Number.isInteger(jerseyNumber) || jerseyNumber < 0 || jerseyNumber > 99) {
      setNotice('Jersey number must be between 0 and 99.');
      return;
    }
    updateHost((state) => ({
      ...state,
      teams: state.teams.map((team) => team.captainPlayerId === playerId
        ? { ...team, captainName: name }
        : team),
      players: state.players.map((player) => player.id === playerId
        ? { ...player, ...editFields, name, age, jerseyNumber, mobileNumber: mobile }
        : player),
    }));
    setEditingPlayer(null);
    setEditFields({});
    setNotice('Player details updated.');
  };

  const addManualPlayer = () => {
    const name = window.prompt('Enter the player name:')?.trim();
    if (!name) return;
    const current = hostRef.current;
    if (current?.players.some((player) => normalizedName(player.name) === normalizedName(name))) {
      setNotice(`${name} is already in the player list.`);
      return;
    }
    const player: Player = {
      id: makeId('manual'),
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
    };
    updateHost((state) => ({ ...state, players: [...state.players, player] }));
    setEditingPlayer(player.id);
    setEditFields(player);
    setNotice(`${name} added to the player list.`);
  };

  const deletePlayer = (player: Player) => {
    const current = hostRef.current;
    if (!current) return;
    if (player.status === 'sold' || player.status === 'current') {
      setNotice('A sold player must be restored, or the current player must be resolved, before they can be removed.');
      return;
    }
    if (current.auctionStarted && player.status === 'captain') {
      setNotice('A captain cannot be removed after the auction has started.');
      return;
    }
    if (!window.confirm(`Remove ${player.name} from this auction?`)) return;
    const captainTeamIds = current.teams
      .filter((team) => team.captainPlayerId === player.id)
      .map((team) => team.id);
    updateHost((state) => ({
      ...state,
      teams: state.teams.map((team) => captainTeamIds.includes(team.id)
        ? { ...team, captainName: '', captainPlayerId: undefined }
        : team),
      captainPinHashes: Object.fromEntries(
        Object.entries(state.captainPinHashes).filter(([teamId]) => !captainTeamIds.includes(teamId)),
      ),
      players: state.players.filter((candidate) => candidate.id !== player.id),
      history: state.history.filter((event) => event.playerId !== player.id),
    }));
    setNotice(`${player.name} removed from the player list.`);
  };

  const shareRoom = async () => {
    if (!auction) return;
    const url = registrationLink(auction.roomCode);
    try {
      if (navigator.share) await navigator.share({ title: 'SSK Manvi Volleyball Auction', text: `Join room ${auction.roomCode}`, url });
      else await navigator.clipboard.writeText(url);
      setNotice('Registration link shared or copied.');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setNotice('Could not share automatically. Copy the link from the registration panel.');
    }
  };

  const shareJoinRoom = async () => {
    if (!auction) return;
    const url = joinLink(auction.roomCode);
    try {
      if (navigator.share) await navigator.share({ title: 'Join the SSK Manvi Volleyball Auction', text: `Join auction room ${auction.roomCode}`, url });
      else await navigator.clipboard.writeText(url);
      setNotice('Live room link shared or copied.');
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setNotice('Could not share automatically. Copy the live room link from the invite panel.');
    }
  };

  const copyText = async (text: string, success: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(success);
    } catch {
      setNotice('Clipboard access is unavailable. Select and copy the text manually.');
    }
  };

  const exportBackup = () => {
    if (!hostState) return;
    downloadFile(`ssk-auction-${hostState.roomCode}-backup.json`, JSON.stringify(hostState, null, 2), 'application/json');
  };

  const exportResults = () => {
    if (!auction) return;
    const rows = [['Player', 'Village', 'Position', 'Team', 'Price', 'Status']];
    auction.players.forEach((player) => {
      const team = auction.teams.find((candidate) => candidate.id === player.soldTeamId);
      rows.push([player.name, player.village, player.position, team?.name || '', player.soldPrice ? String(player.soldPrice) : '', player.status]);
    });
    const csv = rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',')).join('\r\n');
    downloadFile(`ssk-auction-${auction.roomCode}-results.csv`, csv, 'text/csv;charset=utf-8');
  };

  const importBackup = async (file?: File) => {
    if (!file) return;
    try {
      const imported = JSON.parse(await file.text()) as StoredState;
      if (!imported || typeof imported.roomCode !== 'string' || !Array.isArray(imported.teams) ||
          imported.teams.length !== 3 || !Array.isArray(imported.players) || !imported.rules ||
          !Array.isArray(imported.history) || !imported.captainPinHashes ||
          typeof imported.captainPinHashes !== 'object' || !imported.rules.startAt ||
          !Number.isFinite(imported.rules.startingBudget) || !Number.isFinite(imported.rules.basePrice)) {
        throw new Error('Backup file is missing required auction data.');
      }
      const migrated = migrateLegacyRoom(imported);
      publishHostState(migrated.state);
      const changes = [
        migrated.removedCount > 0 ? `removed ${migrated.removedCount} demo players` : '',
        migrated.resetTeamCount > 0 ? `reset ${migrated.resetTeamCount} old demo team names` : '',
        migrated.updatedStartTime ? 'updated the scheduled start to 8:00 PM IST' : '',
        migrated.addedRosterCount > 0 ? `added ${migrated.addedRosterCount} players from the supplied roster` : '',
      ].filter(Boolean);
      setNotice(changes.length > 0
        ? `Backup restored; ${changes.join(' and ')}. Real registrations were kept.`
        : `Backup for room ${imported.roomCode} restored on this device.`);
    } catch (error) {
      setNotice(error instanceof Error ? `Import failed: ${error.message}` : 'Import failed: invalid JSON backup.');
    }
  };

  const clearAllData = () => {
    if (!hostState || !window.confirm(`Permanently clear all data for room ${hostState.roomCode} from this phone? This cannot be undone.`)) return;
    closeHostPeer();
    Object.keys(localStorage).filter((key) =>
      key.startsWith('ssk-auction-') || key === STORAGE_DRAFT || key === STORAGE_PENDING)
      .forEach((key) => localStorage.removeItem(key));
    hostRef.current = null;
    setHostState(null);
    setAuction(null);
    setClientIdentity(null);
    setActiveTab('auction');
    setNotice('All auction data was cleared from this phone.');
  };

  const sendPendingRegistration = (form: Player, room: string) => {
    if (!navigator.onLine) {
      setRegistrationBusy(false);
      setRegistrationMessage('Saved on this phone. It is not registered yet; the app will retry when you are online.');
      return;
    }
    setRegistrationBusy(true);
    setRegistrationMessage('Sending your application to the host…');
    clientPeerRef.current?.destroy();
    let peer: Peer;
    try {
      peer = new Peer({ debug: 0 });
    } catch {
      setRegistrationBusy(false);
      setRegistrationMessage('Saved on this phone, not registered yet. This browser could not connect; retry or copy your details.');
      return;
    }
    clientPeerRef.current = peer;
    let finished = false;
    let submitted = false;
    const timeout = window.setTimeout(() => markOffline(), 15_000);
    const finish = (message: string, accepted: boolean) => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeout);
      localStorage.removeItem(STORAGE_PENDING);
      localStorage.removeItem(STORAGE_PENDING_ROOM);
      if (accepted) localStorage.removeItem(STORAGE_DRAFT);
      setRegistrationMessage(message);
      setRegistrationBusy(false);
      if (clientPeerRef.current === peer) clientPeerRef.current = null;
      peer.destroy();
    };
    const markOffline = () => {
      if (finished) return;
      finished = true;
      window.clearTimeout(timeout);
      setRegistrationBusy(false);
      setRegistrationMessage('Saved on this phone, not registered yet. The app will retry while open; you can also Retry or Copy details.');
      if (clientPeerRef.current === peer) clientPeerRef.current = null;
      peer.destroy();
    };
    peer.on('open', () => {
      const connection = peer.connect(peerId(room), { reliable: true });
      connection.on('open', () => connection.send({ type: 'JOIN', name: form.name, role: 'Viewer' }));
      connection.on('data', (raw) => {
        if (!raw || typeof raw !== 'object') return;
        const message = raw as WireMessage;
        if (message.type === 'AUTH_OK' && !submitted) {
          submitted = true;
          connection.send({ type: 'REGISTER_SUBMIT', player: form });
        } else if (message.type === 'REGISTERED') {
          finish(String(message.message), true);
        } else if (message.type === 'REGISTER_FAIL' || message.type === 'AUTH_FAIL') {
          finish(String(message.message || 'The host could not accept this registration.'), false);
        }
      });
      connection.on('error', markOffline);
      connection.on('close', () => {
        if (!finished) markOffline();
      });
    });
    peer.on('error', markOffline);
  };

  const submitRegistration = (event: FormEvent) => {
    event.preventDefault();
    setRegistrationMessage('');
    if (!registrationRoom) {
      setRegistrationMessage('Open the registration link shared by the host. It contains the room code.');
      return;
    }
    if (!registration.consent) {
      setRegistrationMessage('Consent is required to submit your player details.');
      return;
    }
    if (!/^\d{10}$/.test(normalizedMobile(registration.mobileNumber))) {
      setRegistrationMessage('Enter a valid 10-digit mobile number.');
      return;
    }
    if (!registration.name.trim() || !registration.village.trim() || !registration.age || !registration.jerseyNumber || !registration.experience.trim()) {
      setRegistrationMessage('Complete all required fields before submitting.');
      return;
    }
    if (registration.applicationCaptain && !registration.preferredTeamName.trim()) {
      setRegistrationMessage('Add your preferred team name for a captain application.');
      return;
    }
    const form: Player = {
      ...registration,
      id: makeId('applicant'),
      name: registration.name.trim(),
      mobileNumber: normalizedMobile(registration.mobileNumber),
      age: Number(registration.age),
      jerseyNumber: Number(registration.jerseyNumber),
      registrationStatus: 'pending',
      status: 'ready',
    };
    try {
      localStorage.setItem(STORAGE_PENDING, JSON.stringify(form));
      localStorage.setItem(STORAGE_PENDING_ROOM, registrationRoom);
    } catch {
      setRegistrationMessage('This phone could not save the application for offline retry. Keep this page open and copy your details if the host is unavailable.');
      return;
    }
    sendPendingRegistration(form, registrationRoom);
  };

  const retryRegistration = () => {
    let saved: Player;
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_PENDING) || 'null') as Player;
    } catch {
      setRegistrationMessage('Saved form could not be read. Copy the details or fill in the form again.');
      return;
    }
    if (!saved) return;
    const savedRoom = localStorage.getItem(STORAGE_PENDING_ROOM) || registrationRoom;
    if (!savedRoom) {
      setRegistrationMessage('Open the original registration link with its room code to retry this application.');
      return;
    }
    if (savedRoom !== registrationRoom) {
      setRegistrationMessage(`This saved application belongs to room ${savedRoom}. Open its registration link to retry.`);
      return;
    }
    localStorage.setItem(STORAGE_PENDING_ROOM, savedRoom);
    setRegistration({
      name: saved.name,
      mobileNumber: saved.mobileNumber,
      age: String(saved.age),
      village: saved.village,
      position: POSITIONS.find((position) => position === saved.position) || 'Attacker',
      jerseyNumber: String(saved.jerseyNumber),
      jerseySize: saved.jerseySize,
      experience: saved.experience,
      photo: saved.photo,
      consent: saved.consent,
      applicationCaptain: saved.applicationCaptain,
      preferredTeamName: saved.preferredTeamName || '',
    });
    sendPendingRegistration(saved, savedRoom);
  };

  const copyOfflineDetails = () => {
    const pending = localStorage.getItem(STORAGE_PENDING);
    if (pending) void copyText(pending, 'Registration details copied. Share them with the admin to import.');
  };

  useEffect(() => {
    if (!isRegistration || !registrationRoom) return;
    const retryIfReady = () => {
      const savedRoom = localStorage.getItem(STORAGE_PENDING_ROOM) || registrationRoom;
      if (!navigator.onLine || document.visibilityState !== 'visible' || registrationBusyRef.current ||
          !localStorage.getItem(STORAGE_PENDING) || savedRoom !== registrationRoom) return;
      retryRegistration();
    };
    retryIfReady();
    const interval = window.setInterval(retryIfReady, 30_000);
    window.addEventListener('online', retryIfReady);
    document.addEventListener('visibilitychange', retryIfReady);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('online', retryIfReady);
      document.removeEventListener('visibilitychange', retryIfReady);
    };
  }, [isRegistration, registrationRoom]);

  const onPhoto = (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setRegistrationMessage('Choose an image file.');
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setRegistrationMessage('Photo must be under 30 KB. Resize or compress it before uploading.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const photo = String(reader.result);
      setRegistration((form) => ({ ...form, photo }));
      setRegistrationMessage('');
    };
    reader.onerror = () => setRegistrationMessage('The photo could not be read. Try another image.');
    reader.readAsDataURL(file);
  };

  const importRegistrationText = (raw: string) => {
    try {
      const form = JSON.parse(raw) as Player;
      if (!form.name || !form.mobileNumber || !form.position) throw new Error('Missing registration fields.');
      const result = saveRegistration(form);
      setNotice(result.message);
    } catch (error) {
      setNotice(error instanceof Error ? `Could not import registration: ${error.message}` : 'Could not import registration details.');
    }
  };

  const pageTitle = isRegistration ? 'Player registration' : activeTab === 'admin' ? 'Admin console'
    : activeTab === 'teams' ? 'Team line-up' : activeTab === 'players' ? 'Player pool'
      : activeTab === 'results' ? 'Auction results' : 'Live auction';

  if (isRegistration) {
    return (
      <main className="registration-page">
        <div className="registration-top"><Link to="/" className="back-link"><ArrowLeft size={17} /> Live auction</Link><span className="brand-mini"><Volleyball size={17} /> SSK MANVI</span></div>
        <section className="registration-card">
          <div className="eyebrow"><span className="live-dot" /> OFFICIAL PLAYER REGISTRATION</div>
          <h1>Get in the game.</h1>
          <p className="muted">Apply as a player or captain for the SSK Manvi Volleyball Auction.</p>
          <div className="room-chip"><Radio size={15} /> ROOM <b>{registrationRoom || 'CODE REQUIRED'}</b></div>
          {registrationRoom && <div className="registration-share">
            {registrationQr && <img src={registrationQr} alt={`Registration QR code for room ${registrationRoom}`} />}
            <div><b>Bring a teammate along.</b><small>Share this registration page with players or captain applicants.</small><button type="button" className="button secondary" onClick={() => void copyText(registrationLink(registrationRoom), 'Registration link copied.')}><Share2 size={14} /> Share registration link</button></div>
          </div>}
          <form className="registration-form" onSubmit={submitRegistration}>
            <div className="field-grid">
              <label className="field span-2">Full name<input required maxLength={50} value={registration.name} onChange={(e) => setRegistration({ ...registration, name: e.target.value })} placeholder="Your name" /></label>
              <label className="field">Mobile number<input required type="tel" inputMode="numeric" maxLength={10} value={registration.mobileNumber} onChange={(e) => setRegistration({ ...registration, mobileNumber: e.target.value.replace(/\D/g, '') })} placeholder="10-digit number" /></label>
              <label className="field">Age<input required type="number" min="13" max="60" value={registration.age} onChange={(e) => setRegistration({ ...registration, age: e.target.value })} placeholder="Age" /></label>
              <label className="field span-2">Village<input required maxLength={40} value={registration.village} onChange={(e) => setRegistration({ ...registration, village: e.target.value })} placeholder="Village / town" /></label>
              <label className="field">Playing position<select value={registration.position} onChange={(e) => setRegistration({ ...registration, position: e.target.value as Position })}>{POSITIONS.map((position) => <option key={position}>{position}</option>)}</select></label>
              <label className="field">Experience<input required maxLength={40} value={registration.experience} onChange={(e) => setRegistration({ ...registration, experience: e.target.value })} placeholder="e.g. 3 years" /></label>
              <label className="field">Jersey number<input required type="number" min="0" max="99" value={registration.jerseyNumber} onChange={(e) => setRegistration({ ...registration, jerseyNumber: e.target.value })} placeholder="00" /></label>
              <label className="field">Jersey size<select value={registration.jerseySize} onChange={(e) => setRegistration({ ...registration, jerseySize: e.target.value })}>{SIZES.map((size) => <option key={size}>{size}</option>)}</select></label>
            </div>
            <label className="toggle-row"><input type="checkbox" checked={registration.applicationCaptain} onChange={(e) => setRegistration({ ...registration, applicationCaptain: e.target.checked })} /><span><b>Apply to be a captain</b><small>Captain selection is made by the host; captains are not auctioned.</small></span><Crown size={19} /></label>
            {registration.applicationCaptain && <label className="field">Preferred team name<input required maxLength={28} value={registration.preferredTeamName} onChange={(e) => setRegistration({ ...registration, preferredTeamName: e.target.value })} placeholder="Your team name idea" /></label>}
            <label className="photo-upload">
              {registration.photo ? <img src={registration.photo} alt="Player preview" /> : <ImagePlus size={22} />}
              <span><b>{registration.photo ? 'Photo ready' : 'Add a player photo'}</b><small>Optional · image under 30 KB</small></span>
              <input type="file" accept="image/*" onChange={(e) => onPhoto(e.target.files?.[0])} />
            </label>
            {registration.photo && <button className="text-button remove-photo" type="button" onClick={() => setRegistration({ ...registration, photo: undefined })}>Remove photo</button>}
            <label className="consent-row"><input type="checkbox" checked={registration.consent} onChange={(e) => setRegistration({ ...registration, consent: e.target.checked })} /><span>I consent to show my name, photo (if provided), village and playing details to auction participants. My mobile number is visible only to the host/admin.</span></label>
            <button id="registration-submit" className="button primary full-width" disabled={registrationBusy} type="submit">{registrationBusy ? <><RefreshCw className="spin" size={17} /> Sending…</> : <><CheckCircle2 size={18} /> Submit registration</>}</button>
            {registrationMessage && <div className={`inline-message ${registrationMessage.toLowerCase().includes('registered.') ? 'success' : ''}`}>{registrationMessage}</div>}
            {localStorage.getItem(STORAGE_PENDING) && !registrationBusy && !registrationMessage.toLowerCase().includes('registered.') && (
              <div className="offline-actions"><span>Not registered yet. Saved on this phone; it retries while this page is open.</span><button type="button" className="button secondary" onClick={retryRegistration}><RefreshCw size={15} /> Retry</button><button type="button" className="button ghost" onClick={copyOfflineDetails}><Copy size={15} /> Copy details</button></div>
            )}
          </form>
          <p className="privacy-note"><ShieldCheck size={14} /> Your details are sent directly to the auction host. No account or public database.</p>
        </section>
      </main>
    );
  }

  if (!auction) {
    return (
      <main className="entry-screen">
        <div className="entry-glow" />
        <div className="entry-brand"><div className="brand-mark"><Volleyball size={26} /></div><span>SSK <b>MANVI</b></span></div>
        <section className="entry-content">
          <div className="eyebrow"><span className="live-dot" /> THE AUCTION ARENA</div>
          <h1>Every point.<br /><span>Every player.</span></h1>
          <p className="muted">One court. Three teams. A season starts here.</p>
          <div className="entry-card">
            <button className="button primary full-width create-room" onClick={startHost}><Radio size={18} /> Host a new auction <ChevronRight size={17} /></button>
            <div className="divider"><span>OR JOIN A ROOM</span></div>
            <label className="field">Room code<input autoCapitalize="characters" value={joinForm.room} maxLength={10} onChange={(e) => setJoinForm({ ...joinForm, room: e.target.value.toUpperCase() })} placeholder="e.g. A7B2K9" /></label>
            <label className="field">Your name<input maxLength={32} value={joinForm.name} onChange={(e) => setJoinForm({ ...joinForm, name: e.target.value })} placeholder="Name on the scoreboard" /></label>
            <label className="field">Join as<select value={joinForm.role} onChange={(e) => setJoinForm({ ...joinForm, role: e.target.value as 'Captain' | 'Viewer' })}><option value="Viewer">Viewer</option><option value="Captain">Team captain</option></select></label>
            {joinForm.role === 'Captain' && <label className="field">Captain PIN<input type="password" inputMode="numeric" maxLength={12} value={joinForm.pin} onChange={(e) => setJoinForm({ ...joinForm, pin: e.target.value.replace(/\D/g, '') })} placeholder="Given privately by the host" /></label>}
            <button className="button secondary full-width" onClick={() => connectClient(joinForm.room, joinForm.name, joinForm.role, joinForm.pin)} disabled={networkBusy}>
              {networkBusy ? <><RefreshCw className="spin" size={17} /> Connecting…</> : <>Join live room <ChevronRight size={17} /></>}
            </button>
            {peerError && <div className="inline-message error">{peerError}</div>}
          </div>
          <Link className="subtle-link" to={`/register${joinForm.room ? `?room=${joinForm.room}` : ''}`}><Users size={15} /> Register as a player <ChevronRight size={14} /></Link>
          <p className="entry-footnote"><LockKeyhole size={13} /> Auction PINs stay on the host. Room updates use peer-to-peer connection.</p>
        </section>
      </main>
    );
  }

  const teamStats = auction.teams.map((team) => ({
    team, roster: getTeamRoster(auction, team.id),
    next: auction.currentBid + bidStep(auction.currentBid, auction.rules),
    max: maximumBid(auction, team.id),
  }));
  const activeRemaining = remainingSeconds(auction, now);
  const auctionStartsIn = Math.max(0, Date.parse(auction.rules.startAt) - now);
  const registrationPlayers = auction.players.filter((player) => player.id.startsWith('player-') || player.id.startsWith('applicant-'));
  const applicants = registrationPlayers.filter((player) => player.registrationStatus === 'pending');
  const approvedPlayers = auction.players.filter((player) =>
    player.registrationStatus === 'approved' && player.status !== 'captain');
  const playerToEdit = auction.players.find((player) => player.id === editingPlayer);
  const registrationUrl = registrationLink(auction.roomCode);
  const liveJoinUrl = joinLink(auction.roomCode);
  const shareModal = showShare && (
    <div className="modal-scrim" onClick={() => setShowShare(false)}>
      <section className="share-modal" onClick={(e) => e.stopPropagation()}>
        <button className="icon-button modal-close" onClick={() => setShowShare(false)} aria-label="Close"><X size={18} /></button>
        <div className="eyebrow">REGISTRATION LINK</div><h2>Bring your team in.</h2>
        <div className="share-qr-grid">
          <div><b>Join live auction</b>{joinQr && <img className="qr-image" src={joinQr} alt={`Live auction QR code for room ${auction.roomCode}`} />}<p className="muted centered">Enter your name to watch or bid.</p><div className="url-box">{liveJoinUrl}</div><div className="share-actions"><button className="button secondary" onClick={() => void copyText(liveJoinUrl, 'Live room link copied.')}><Copy size={14} /> Copy live link</button><button className="button ghost" onClick={() => void shareJoinRoom()}><Share2 size={14} /> Share live link</button></div></div>
          <div><b>Player registration</b>{qrData && <img className="qr-image" src={qrData} alt={`Registration QR code for room ${auction.roomCode}`} />}<p className="muted centered">Apply as a player or captain.</p><div className="url-box">{registrationUrl}</div><button className="button primary full-width" onClick={() => void shareRoom()}><Share2 size={15} /> Share registration</button></div>
        </div>
        <div className="room-code-large">{auction.roomCode}</div>
      </section>
    </div>
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="brand-button" onClick={() => setActiveTab('auction')} aria-label="Go to auction">
          <span className="brand-mark small"><Volleyball size={19} /></span><span className="brand-word">SSK <b>MANVI</b><small>PLAYER AUCTION</small></span>
        </button>
        <div className="topbar-right">
          <button className="room-pill" onClick={() => void copyText(auction.roomCode, 'Room code copied.')}><span className={`status-dot ${isConnected ? '' : 'offline'}`} /> {auction.roomCode} <Copy size={12} /></button>
          {clientIdentity && <span className="identity-chip">{clientIdentity.role === 'Captain' ? <Crown size={13} /> : <Users size={13} />}{clientIdentity.name}</span>}
          <button className="share-button" onClick={() => setShowShare(true)}><Share2 size={15} /><span>Invite</span></button>
        </div>
      </header>
      <nav className="tabbar" aria-label="Auction sections">
        {[
          ['auction', <Activity size={16} />, 'Auction'],
          ['teams', <Users size={16} />, 'Teams'],
          ['players', <Volleyball size={16} />, 'Players'],
          ...(isHost ? [['admin', <ShieldCheck size={16} />, 'Admin'] as const] : []),
          ['results', <Trophy size={16} />, 'Results'],
        ].map(([id, icon, label]) => <button key={String(id)} className={`tab ${activeTab === id ? 'active' : ''}`} onClick={() => setActiveTab(String(id))}>{icon}{label}</button>)}
      </nav>

      <div className="page-heading">
        <div><span className="eyebrow">{isHost ? 'HOST CONTROL' : clientIdentity ? 'LIVE ROOM' : 'ROOM PREVIEW'} · {auction.round === 2 ? 'ROUND 02' : 'ROUND 01'}</span><h1>{pageTitle}</h1></div>
        <div className="live-pill"><span className={`status-dot ${isConnected ? '' : 'offline'}`} />{isConnected ? 'CONNECTED' : 'RECONNECTING'}</div>
      </div>
      {peerError && <div className="global-alert"><CircleHelp size={16} />{peerError}<button onClick={() => setPeerError('')} aria-label="Dismiss"><X size={14} /></button></div>}
      {notice && <div className={`toast ${notice.includes('SOLD!') ? 'sold-toast' : ''}`}><CheckCircle2 size={16} />{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={14} /></button></div>}

      <div className={`workspace ${activeTab === 'auction' ? 'auction-workspace' : ''}`}>
        <main className="main-panel">
          {activeTab === 'auction' && (
            <div className="auction-page">
              {!auction.auctionStarted && (
                <section className="lobby-card">
                  <div className="lobby-top"><span className="section-label"><Sparkles size={15} /> AUCTION DAY</span><span className="date-pill">{formatAuctionStart(auction.rules.startAt)}</span></div>
                  <h2>{auctionStartsIn > 0 ? 'The court is almost ready.' : 'The court is yours.'}</h2>
                  <p className="muted">{auctionStartsIn > 0 ? 'Bidding unlocks at the scheduled start time, and the host must press Start.' : 'The scheduled start time has arrived. Waiting for the host to start.'}</p>
                  <Countdown target={auction.rules.startAt} />
                  <div className="lobby-footer"><span><Users size={15} /> {auction.teams.length} teams <i /> {approvedPlayers.length} player pool</span><span><Clock3 size={15} /> {auction.rules.minSquad}–{auction.rules.maxSquad} player squad</span></div>
                  {isHost && <div className="host-lobby-action"><button className="button primary" disabled={auctionStartsIn > 0 || !canStartAuction} onClick={() => {
                    if (!canStartAuction) {
                      setNotice('Assign exactly three captains and save all three PINs in Admin before starting.');
                      return;
                    }
                    updateHost((state) => ({ ...state, auctionStarted: true }));
                    setNotice('Auction is live. Pick the first player in Admin.');
                  }}><Play size={16} /> Start auction</button>{auctionStartsIn > 0 && <small>Start unlocks in {Math.ceil(auctionStartsIn / 60_000)} min</small>}</div>}
                </section>
              )}
              {auction.auctionStarted && (
                <section className="auction-stage">
                  <div className="stage-status"><span className="section-label"><span className="live-dot" /> LIVE AUCTION</span><span className="round-pill">ROUND {auction.round}</span></div>
                  {currentPlayer ? (
                    <>
                      <div className="player-hero">
                        <div className="player-avatar" style={currentPlayer.photo ? { backgroundImage: `url(${currentPlayer.photo})` } : undefined}>
                          {!currentPlayer.photo && <span>{currentPlayer.name.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()}</span>}
                          <div className="jersey-tag">{currentPlayer.jerseyNumber > 0 ? `#${String(currentPlayer.jerseyNumber).padStart(2, '0')}` : '—'}</div>
                        </div>
                        <div className="player-identity">
                          <span className="position-pill">{currentPlayer.position || 'Position not set'}</span>
                          <h2>{currentPlayer.name}</h2>
                          <p>{[currentPlayer.village || 'Village not set', currentPlayer.age > 0 ? `${currentPlayer.age} yrs` : 'Age not set', currentPlayer.experience].filter(Boolean).map((detail, index) => <span key={detail}>{index > 0 && <i />}{detail}</span>)}</p>
                          <span className="jersey-size">{currentPlayer.jerseySize ? `Jersey ${currentPlayer.jerseySize}` : 'Jersey size not set'}</span>
                        </div>
                      </div>
                      <div className="bid-board">
                        <div className="bid-amount"><span className="eyebrow">{auction.leadingTeamId ? 'CURRENT LEADING BID' : 'BASE PRICE'}</span><strong>{formatCompact(auction.currentBid)}</strong><small>{formatPoints(auction.currentBid)} points</small></div>
                        <div className="leading-team" style={{ '--team-color': auction.teams.find((team) => team.id === auction.leadingTeamId)?.color || '#667085' } as React.CSSProperties}>
                          <span className="team-dot" />{auction.leadingTeamId ? auction.teams.find((team) => team.id === auction.leadingTeamId)?.name : 'No bids yet'}
                          {auction.leadingTeamId && <b>LEADING</b>}
                        </div>
                      </div>
                      <div className={`timer-bar ${activeRemaining !== null && activeRemaining <= 10 ? 'urgent' : ''}`}>
                        <div><Clock3 size={17} /><span>{auction.auctionPaused ? 'PAUSED' : auction.auctionLocked ? 'BIDDING LOCKED' : 'TIME LEFT'}</span></div>
                        <strong>{formatTimer(activeRemaining)}</strong>
                        <div className="timer-track"><i style={{ width: `${activeRemaining === null ? 0 : Math.min(100, activeRemaining / auction.rules.bidTimerSeconds * 100)}%` }} /></div>
                      </div>
                      <div className="bid-controls">
                        {clientIdentity?.role === 'Captain' && localTeam && (
                          <button className="bid-button" disabled={!canLocalBid} onClick={submitBid}>
                            <span><Zap size={22} fill="currentColor" /> PLACE BID</span><b>{formatCompact(nextBidAmount)}</b>
                          </button>
                        )}
                        {!clientIdentity && !isHost && <div className="bid-login-prompt">Join as a captain to place a bid.</div>}
                        {isHost && <div className="admin-live-controls">
                          <button className="button secondary" onClick={pauseAuction}><Pause size={15} />{auction.auctionPaused ? 'Resume timer' : 'Pause'}</button>
                          <button className="button sold-button" onClick={() => confirmResult(true)} disabled={!auction.leadingTeamId || !auction.auctionLocked}><Check size={15} /> Confirm sold</button>
                          <button className="button unsold-button" onClick={() => confirmResult(false)} disabled={!auction.auctionLocked}><Minus size={15} /> Mark unsold</button>
                        </div>}
                        {clientIdentity?.role === 'Captain' && localTeam && (
                          <div className="captain-stats">
                            <div><span>POINTS LEFT</span><b style={{ color: localTeam.color }}>{formatCompact(localTeam.budget)}</b></div>
                            <div><span>MAX BID</span><b>{formatCompact(maximumBid(auction, localTeam.id))}</b></div>
                            <div><span>SQUAD</span><b>{localTeamRoster.length}<small> / {auction.rules.maxSquad}</small></b></div>
                          </div>
                        )}
                        {auction.auctionLocked && <div className="lock-banner"><LockKeyhole size={15} />Bidding is locked. The host must confirm Sold or Unsold.</div>}
                      </div>
                    </>
                  ) : (
                    <div className="awaiting-player"><div className="awaiting-icon"><Volleyball size={29} /></div><h2>{approvedPlayers.length ? 'Ready for the next player?' : 'No approved players yet'}</h2><p className="muted">{isHost ? 'Use Admin to put the next player on the block.' : 'The host will bring the next player up shortly.'}</p>{isHost && <button className="button primary" onClick={pickNextPlayer}><Plus size={16} /> Pick next player</button>}</div>
                  )}
                  {auction.history.filter((event) => event.type === 'bid' && event.playerId === currentPlayer?.id).length > 0 && (
                    <div className="bid-history"><div className="section-title"><span>BID HISTORY</span><small>{auction.history.filter((event) => event.type === 'bid' && event.playerId === currentPlayer?.id).length} bids</small></div>
                      {[...auction.history].reverse().filter((event) => event.type === 'bid' && event.playerId === currentPlayer?.id).slice(0, 5).map((event) => (
                        <div className="history-row" key={event.id}><span className="team-dot" style={{ background: auction.teams.find((team) => team.id === event.teamId)?.color }} /><b>{auction.teams.find((team) => team.id === event.teamId)?.name}</b><span>{new Date(event.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span><strong>{formatCompact(event.amount || 0)}</strong></div>
                      ))}
                    </div>
                  )}
                </section>
              )}
              <div className="team-strip"><div className="section-title"><span>THE TEAMS</span><button className="text-button" onClick={() => setActiveTab('teams')}>Full squads <ChevronRight size={13} /></button></div>
                <div className="team-mini-grid">{teamStats.map(({ team, roster }) => <button className="team-mini" key={team.id} onClick={() => setActiveTab('teams')} style={{ '--team-color': team.color } as React.CSSProperties}><span className="team-dot" /><div><b>{team.name}</b><small>{roster.length} players · {formatCompact(team.budget)} left</small></div><ChevronRight size={15} /></button>)}</div>
              </div>
            </div>
          )}

          {activeTab === 'teams' && <div className="content-card"><div className="section-title"><span>TEAM ROSTERS</span><small>{auction.teams.length} teams</small></div><div className="team-cards">{teamStats.map(({ team, roster }) => <section className="team-card" key={team.id} style={{ '--team-color': team.color } as React.CSSProperties}><div className="team-card-head"><div><span className="team-dot" /><h2>{team.name}</h2></div><span className="team-budget">{formatCompact(team.budget)} <small>LEFT</small></span></div><div className="budget-track"><i style={{ width: `${Math.max(0, team.budget / auction.rules.startingBudget * 100)}%` }} /></div><div className="team-meta"><span><Users size={14} />{roster.length} / {auction.rules.maxSquad} squad</span><span>{team.captainName ? `Captain ${team.captainName}` : 'Captain not selected'}</span></div>{roster.length ? <div className="roster-list">{roster.map((player) => <div className="roster-row" key={player.id}><span className="jersey-number">#{player.jerseyNumber}</span><span><b>{player.name}</b><small>{player.position} · {player.village}</small></span><strong>{formatCompact(player.soldPrice || 0)}</strong></div>)}</div> : <div className="empty-roster">Players picked in the auction will appear here.</div>}</section>)}</div></div>}

          {activeTab === 'players' && <div className="content-card"><div className="section-title"><span>PLAYER POOL</span><small>{approvedPlayers.length} approved</small></div><div className="player-list">{auction.players.map((player) => {
            const soldTeam = auction.teams.find((team) => team.id === player.soldTeamId);
            const details = [player.position, player.village, player.jerseyNumber > 0 ? `#${player.jerseyNumber}` : 'Details not set'].filter(Boolean).join(' · ');
            return <div className="player-list-row" key={player.id}><div className="player-list-avatar">{player.photo ? <img src={player.photo} alt="" /> : player.name.slice(0, 1).toUpperCase()}</div><div className="player-list-info"><b>{player.name}</b><small>{details}</small></div><span className={`status-label ${player.status}`}>{player.registrationStatus === 'pending' ? 'PENDING' : soldTeam ? soldTeam.name : player.status.toUpperCase()}</span>{player.status === 'sold' && <strong className="player-price">{formatCompact(player.soldPrice || 0)}</strong>}</div>;
          })}</div>{auction.players.length === 0 && <div className="empty-state">No players are in the pool yet. Share the registration QR with your players.</div>}</div>}

          {activeTab === 'admin' && isHost && hostState && <div className="admin-page">
            <section className="admin-summary"><div><span className="eyebrow">HOST DEVICE · ROOM {auction.roomCode}</span><h2>Auction control room</h2><p className="muted">All permissions and live state are controlled from this phone.</p></div><span className={`host-online ${peerReady ? '' : 'offline'}`}><span className="status-dot" />{peerReady ? 'HOST ONLINE' : 'CONNECTING'}</span></section>
            <section className="admin-card share-card"><div><div className="admin-card-icon"><Share2 size={19} /></div><div><h3>Room links & QR codes</h3><p>Both links use this published site and include room {auction.roomCode}.</p></div></div><div className="admin-qr-grid">
              <div className="admin-qr-item"><h4>Watch / Captain join</h4>{joinQr && <img src={joinQr} alt={`Watch or captain join QR code for room ${auction.roomCode}`} />}<code>{liveJoinUrl}</code><div className="button-row"><button className="button secondary" onClick={() => void copyText(liveJoinUrl, 'Live room link copied.')}><Copy size={14} /> Copy</button><button className="button ghost" onClick={() => void shareJoinRoom()}><Share2 size={14} /> Share</button></div></div>
              <div className="admin-qr-item"><h4>Player / Captain registration</h4>{qrData && <img src={qrData} alt={`Player or captain registration QR code for room ${auction.roomCode}`} />}<code>{registrationUrl}</code><div className="button-row"><button className="button secondary" onClick={() => void copyText(registrationUrl, 'Registration link copied.')}><Copy size={14} /> Copy</button><button className="button ghost" onClick={() => void shareRoom()}><Share2 size={14} /> Share</button></div></div>
            </div><label className="toggle-inline registration-toggle"><input type="checkbox" checked={hostState.registrationOpen} onChange={(e) => updateHost((state) => ({ ...state, registrationOpen: e.target.checked }))} /> Registration {hostState.registrationOpen ? 'open' : 'closed'}</label></section>
            <section className="admin-card"><div className="admin-card-heading"><div><div className="admin-card-icon"><Crown size={19} /></div><div><h3>Teams & captain PINs</h3><p>Select one player for each team, then set a private 4–12 digit PIN.</p></div></div><span className={`tiny-status ${hostState.teams.filter((team) => team.captainPlayerId).length === 3 ? 'good' : ''}`}>{hostState.teams.filter((team) => team.captainPlayerId).length} / 3 CAPTAINS</span></div>
              {hostState.teams.map((team) => <div className="captain-admin-row" key={team.id} style={{ '--team-color': team.color } as React.CSSProperties}><span className="team-dot" /><label className="field team-name-field">Team name<input value={team.name} maxLength={28} onChange={(e) => saveTeamName(team.id, e.target.value)} /></label><label className="field">Captain<select value={team.captainPlayerId || (team.captainName ? '__manual__' : '')} onChange={(e) => { const player = hostState.players.find((candidate) => candidate.id === e.target.value); if (player) selectCaptain(player, team); else if (!e.target.value) clearCaptain(team); }}><option value="">Select captain</option>{team.captainName && !team.captainPlayerId && <option value="__manual__" disabled>{team.captainName} · choose a roster player</option>}{hostState.players.filter((player) => player.registrationStatus !== 'rejected' && (player.status === 'ready' || player.status === 'captain')).map((player) => <option key={player.id} value={player.id}>{player.name}</option>)}</select></label><label className="field">Captain PIN<input type="password" inputMode="numeric" maxLength={12} placeholder={hostState.captainPinHashes[team.id] ? 'PIN saved · replace' : 'Set PIN'} value={captainPins[team.id] || ''} onChange={(e) => setCaptainPins({ ...captainPins, [team.id]: e.target.value.replace(/\D/g, '') })} /></label><button className="icon-button save-pin" onClick={() => void setCaptainPin(team.id)} aria-label={`Save ${team.name} PIN`}><Check size={16} /></button></div>)}
            </section>
            <section className="admin-card"><div className="admin-card-heading"><div><div className="admin-card-icon"><Volleyball size={19} /></div><div><h3>Player roster <span className="count-badge">{hostState.players.length}</span></h3><p>Add, edit or remove players. Details can be completed later.</p></div></div><button className="button secondary small" onClick={addManualPlayer}><Plus size={14} /> Add player</button></div>
              <div className="registration-admin-list">{hostState.players.map((player) => <div className="registration-admin-row" key={player.id}><div className="admin-player-detail"><div className="player-list-avatar">{player.photo ? <img src={player.photo} alt="" /> : player.name.slice(0, 1).toUpperCase()}</div><div><b>{player.name} <span className={`status-label ${player.status}`}>{player.status.toUpperCase()}</span></b><small>{[player.position, player.village, player.jerseyNumber > 0 ? `#${player.jerseyNumber}` : 'Jersey not set'].filter(Boolean).join(' · ')}</small></div></div><div className="row-actions"><button className="text-button" onClick={() => { setEditingPlayer(player.id); setEditFields(player); }}>Edit</button><button className="icon-button reject" onClick={() => deletePlayer(player)} aria-label={`Remove ${player.name}`}><Trash2 size={15} /></button></div></div>)}</div>
            </section>
            <section className="admin-card"><div className="admin-card-heading"><div><div className="admin-card-icon"><Users size={19} /></div><div><h3>Registration desk <span className="count-badge">{applicants.length}</span></h3><p>Mobile numbers are shown only on this admin screen.</p></div></div><button className="button ghost small" onClick={() => { const raw = window.prompt('Paste a copied offline registration JSON:'); if (raw) importRegistrationText(raw); }}><Upload size={14} /> Import pasted</button></div>
              {applicants.length ? <div className="registration-admin-list">{applicants.map((player) => <div className="registration-admin-row" key={player.id}><div className="admin-player-detail"><div className="player-list-avatar">{player.photo ? <img src={player.photo} alt="" /> : player.name.slice(0, 1)}</div><div><b>{player.name} {player.applicationCaptain && <span className="captain-tag"><Crown size={11} /> CAPTAIN APPLICANT</span>}</b><small>{player.mobileNumber} · {player.age} yrs · {player.village} · {player.position} · #{player.jerseyNumber} · {player.jerseySize}</small>{player.applicationCaptain && <small>Preferred team: {player.preferredTeamName}</small>}</div></div><div className="row-actions"><button className="icon-button approve" onClick={() => approvePlayer(player, 'approved')} aria-label={`Approve ${player.name}`}><Check size={16} /></button><button className="icon-button reject" onClick={() => approvePlayer(player, 'rejected')} aria-label={`Reject ${player.name}`}><X size={16} /></button>{player.applicationCaptain && <select aria-label={`Assign captain ${player.name}`} defaultValue="" onChange={(e) => { const team = hostState.teams.find((candidate) => candidate.id === e.target.value); if (team) selectCaptain(player, team); }}><option value="">Assign captain…</option>{hostState.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select>}<button className="text-button" onClick={() => { setEditingPlayer(player.id); setEditFields(player); }}>Edit</button></div></div>)}</div> : <div className="empty-state compact">No pending applications. Share the registration link to invite players.</div>}
              {registrationPlayers.filter((player) => player.registrationStatus === 'approved' && player.applicationCaptain && !hostState.teams.some((team) => team.captainPlayerId === player.id)).map((player) => <div className="unselected-captain" key={player.id}><span>{player.name} applied as captain but is unselected.</span><select aria-label={`Assign approved captain ${player.name}`} defaultValue="" onChange={(e) => { const team = hostState.teams.find((candidate) => candidate.id === e.target.value); if (team) selectCaptain(player, team); }}><option value="">Select team…</option>{hostState.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select><button className="text-button" onClick={() => convertApplicant(player)}>Make player</button></div>)}
              {registrationPlayers.some((player) => player.registrationStatus === 'approved') && <details className="approved-registration-details"><summary>Approved registrations ({registrationPlayers.filter((player) => player.registrationStatus === 'approved').length})</summary><div className="registration-admin-list">{registrationPlayers.filter((player) => player.registrationStatus === 'approved').map((player) => <div className="registration-admin-row" key={player.id}><div className="admin-player-detail"><div className="player-list-avatar">{player.photo ? <img src={player.photo} alt="" /> : player.name.slice(0, 1)}</div><div><b>{player.name}{player.status === 'captain' && <span className="captain-tag"><Crown size={11} /> CAPTAIN</span>}</b><small>{player.mobileNumber} · {player.age} yrs · {player.village} · {player.position} · #{player.jerseyNumber} · {player.jerseySize}</small></div></div><button className="text-button" onClick={() => { setEditingPlayer(player.id); setEditFields(player); }}>Edit registration</button></div>)}</div></details>}
            </section>
            <section className="admin-card"><div className="admin-card-heading"><div><div className="admin-card-icon"><Activity size={19} /></div><div><h3>Auction rules</h3><p>All bids and budget checks are validated by the host.</p></div></div></div>
              <div className="rules-grid"><label className="field">Team budget (points)<input type="number" min="1" value={hostState.rules.startingBudget} onChange={(e) => saveRule('startingBudget', e.target.value)} /></label><label className="field">Base price (points)<input type="number" min="1" value={hostState.rules.basePrice} onChange={(e) => saveRule('basePrice', e.target.value)} /></label><label className="field">Minimum squad<input type="number" min="1" max="10" value={hostState.rules.minSquad} onChange={(e) => saveRule('minSquad', e.target.value)} /></label><label className="field">Maximum squad<input type="number" min="1" max="10" value={hostState.rules.maxSquad} onChange={(e) => saveRule('maxSquad', e.target.value)} /></label><label className="field">Bid timer (seconds)<input type="number" min="15" max="120" value={hostState.rules.bidTimerSeconds} onChange={(e) => saveRule('bidTimerSeconds', e.target.value)} /></label><label className="field">Step below 1 Cr<input type="number" min="1" value={hostState.rules.bidStepBelowCr} onChange={(e) => saveRule('bidStepBelowCr', e.target.value)} /></label><label className="field">Step below 3 Cr<input type="number" min="1" value={hostState.rules.bidStepBelow3Cr} onChange={(e) => saveRule('bidStepBelow3Cr', e.target.value)} /></label><label className="field">Step from 3 Cr<input type="number" min="1" value={hostState.rules.bidStepFrom3Cr} onChange={(e) => saveRule('bidStepFrom3Cr', e.target.value)} /></label><label className="field">Auction start (IST)<input type="datetime-local" value={toIstDateTimeInput(hostState.rules.startAt)} disabled={hostState.auctionStarted} onChange={(e) => { const scheduledAt = fromIstDateTimeInput(e.target.value); if (scheduledAt) saveRule('startAt', scheduledAt); else setNotice('Choose a valid auction date and time in IST.'); }} /></label></div>
              <div className="rule-note"><Clock3 size={15} /><span>All schedule times use IST (UTC+05:30). Change this date or time before starting; the countdown updates for everyone in the room.</span></div>
              <div className="rule-note"><CircleHelp size={15} /><span>Bid increments: +10 L below 1 Cr, +25 L from 1 Cr to below 3 Cr, +50 L from 3 Cr. Team budget must reserve base price for every remaining slot up to the minimum squad size. Captains are outside the squad count.</span></div>
            </section>
            <section className="admin-card auction-admin-card"><div className="admin-card-heading"><div><div className="admin-card-icon"><Play size={19} /></div><div><h3>Live controls</h3><p>{hostState.auctionStarted ? 'Manage the current player and auction timer.' : `Start unlocks at ${formatAuctionStart(hostState.rules.startAt)}.`}</p></div></div></div>
              <div className="button-row wrap">
                {!hostState.auctionStarted ? <button className="button primary" disabled={Date.parse(hostState.rules.startAt) > Date.now() || !canStartAuction} onClick={() => {
                  if (!canStartAuction) {
                    setNotice('Assign exactly three captains and save all three PINs before starting.');
                    return;
                  }
                  updateHost((state) => ({ ...state, auctionStarted: true }));
                }}><Play size={15} /> Start auction</button> : <button className="button secondary" onClick={pauseAuction}>{hostState.auctionPaused ? <><Play size={15} /> Resume</> : <><Pause size={15} /> Pause timer</>}</button>}
                <button className="button secondary" disabled={!hostState.auctionStarted || Boolean(hostState.currentPlayerId) || hostState.auctionPaused} onClick={pickNextPlayer}><Plus size={15} /> Pick next player</button>
                <button className="button secondary" disabled={!hostState.auctionLocked || !hostState.currentPlayerId || !hostState.leadingTeamId} onClick={() => confirmResult(true)}><Check size={15} /> Confirm Sold</button>
                <button className="button secondary" disabled={!hostState.auctionLocked || !hostState.currentPlayerId} onClick={() => confirmResult(false)}><Minus size={15} /> Mark Unsold</button>
                <button className="button ghost" disabled={hostState.round !== 1 || !hostState.players.some((player) => player.status === 'unsold' && player.unsoldRound === 1)} onClick={beginSecondRound}><RotateCcw size={15} /> Start second round</button>
                <button className="button ghost" onClick={undoSale}><RotateCcw size={15} /> Undo last sale</button>
              </div>
            </section>
            <section className="admin-card"><div className="admin-card-heading"><div><div className="admin-card-icon"><Download size={19} /></div><div><h3>Backup & reset</h3><p>Export a local backup, restore one, or download results.</p></div></div></div>
              <div className="button-row wrap"><button className="button secondary" onClick={exportBackup}><Download size={15} /> Export JSON backup</button><label className="button secondary file-button"><FileUp size={15} /> Import JSON backup<input type="file" accept="application/json,.json" onChange={(e) => { void importBackup(e.target.files?.[0]); e.currentTarget.value = ''; }} /></label><button className="button secondary" onClick={exportResults}><Download size={15} /> Export results CSV</button><button className="button danger" onClick={clearAllData}><X size={15} /> Clear all data</button></div>
            </section>
          </div>}

          {activeTab === 'results' && <div className="content-card results-card"><div className="results-banner"><div className="trophy-halo"><Trophy size={29} /></div><div><span className="eyebrow">SSK MANVI · ROOM {auction.roomCode}</span><h2>Every player. Every team.</h2><p>Season auction results at a glance.</p></div><button className="button secondary" onClick={exportResults}><Download size={15} /> CSV</button></div><div className="results-grid">{teamStats.map(({ team, roster }) => <div className="result-team" key={team.id} style={{ '--team-color': team.color } as React.CSSProperties}><span className="team-dot" /><div><b>{team.name}</b><small>{team.captainName ? `Captain ${team.captainName}` : 'Captain TBA'}</small></div><strong>{roster.length}<small> players</small></strong></div>)}</div><div className="section-title results-section-title"><span>PLAYER RESULTS</span><small>{auction.players.filter((player) => player.status === 'sold').length} sold · {auction.players.filter((player) => player.status === 'unsold').length} unsold</small></div><div className="player-list">{auction.players.filter((player) => player.status === 'sold' || player.status === 'unsold').map((player) => { const team = auction.teams.find((candidate) => candidate.id === player.soldTeamId); return <div className="player-list-row" key={player.id}><div className="player-list-avatar">{player.name.slice(0, 1)}</div><div className="player-list-info"><b>{player.name}</b><small>{player.position} · {player.village}</small></div><span className={`status-label ${player.status}`}>{team?.name || 'UNSOLD'}</span>{team && <strong className="player-price">{formatCompact(player.soldPrice || 0)}</strong>}</div>; })}</div>{auction.history.filter((event) => event.type === 'sold').length === 0 && <div className="empty-state">Completed sales will be listed here.</div>}</div>}
        </main>

        <aside className={`chat-panel ${showChat ? '' : 'collapsed'}`}>
          <div className="chat-heading"><div><span className="chat-icon"><MessageCircle size={16} /></span><b>Courtside chat</b><span className="chat-live">LIVE</span></div><button className="icon-button chat-collapse" onClick={() => setShowChat(!showChat)} aria-label={showChat ? 'Collapse chat' : 'Expand chat'}>{showChat ? <Minus size={16} /> : <Menu size={16} />}</button></div>
          {showChat && <>
            <div className="chat-room-note"><span className="status-dot" /> Room chat · lobby & auction</div>
            <div className="chat-messages">
              {auction.chat.length === 0 && <div className="chat-empty"><MessageCircle size={22} /><p>Cheer your team on.<br />Keep it friendly.</p></div>}
              {auction.chat.map((message) => <div className="chat-message" key={message.id}><div className={`chat-avatar ${message.role.toLowerCase()}`}>{message.name.slice(0, 1).toUpperCase()}</div><div className="chat-message-body"><div className="chat-name-row"><b>{message.name}</b><span className={`role-badge ${message.role.toLowerCase()}`}>{message.role}</span><time>{new Date(message.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>{isHost && <button className="chat-delete" onClick={() => updateHost((state) => ({ ...state, chat: state.chat.filter((entry) => entry.id !== message.id) }))} aria-label="Remove message"><X size={12} /></button>}</div><p>{message.emoji && `${message.emoji} `}{message.text}</p></div></div>)}
            </div>
            {clientIdentity || isHost ? <form className="chat-composer" onSubmit={sendChat}><div className="emoji-picker">{EMOJIS.map((item) => <button type="button" className={emoji === item ? 'selected' : ''} key={item} onClick={() => setEmoji(emoji === item ? '' : item)} aria-label={`Add ${item}`}>{item}</button>)}</div><div className="chat-input-row"><input aria-label="Chat message" maxLength={180} value={chatInput} onChange={(e) => setChatInput(e.target.value)} placeholder="Say something nice…" /><button type="submit" disabled={!chatInput.trim()} aria-label="Send message"><ChevronRight size={17} /></button></div></form> : <button className="chat-join-prompt" onClick={() => setActiveTab('auction')}>Join the room to chat</button>}
          </>}
        </aside>
      </div>
      <footer className="app-footer"><span><Volleyball size={13} /> SSK MANVI VOLLEYBALL AUCTION</span><span>{isHost ? 'HOST IS SOURCE OF TRUTH' : 'LIVE PEER-TO-PEER ROOM'}<i /><Link to={`/register?room=${auction.roomCode}`}>REGISTER</Link></span></footer>
      {shareModal}
      {playerToEdit && <div className="modal-scrim" onClick={() => setEditingPlayer(null)}><section className="edit-modal" onClick={(e) => e.stopPropagation()}><button className="icon-button modal-close" onClick={() => setEditingPlayer(null)} aria-label="Close edit player"><X size={18} /></button><div className="eyebrow">PLAYER DETAILS</div><h2>Edit {playerToEdit.name}</h2><div className="field-grid"><label className="field span-2">Name<input maxLength={50} value={String(editFields.name ?? '')} onChange={(e) => setEditFields({ ...editFields, name: e.target.value })} /></label><label className="field">Mobile number<input type="tel" inputMode="numeric" maxLength={10} value={String(editFields.mobileNumber ?? '')} onChange={(e) => setEditFields({ ...editFields, mobileNumber: e.target.value.replace(/\D/g, '') })} placeholder="Optional" /></label><label className="field">Age<input type="number" min="13" max="60" value={Number(editFields.age ?? 0) || ''} onChange={(e) => setEditFields({ ...editFields, age: Number(e.target.value) })} placeholder="Not set" /></label><label className="field">Village<input maxLength={40} value={String(editFields.village ?? '')} onChange={(e) => setEditFields({ ...editFields, village: e.target.value })} placeholder="Not set" /></label><label className="field">Position<select value={editFields.position ?? ''} onChange={(e) => setEditFields({ ...editFields, position: e.target.value as Player['position'] })}><option value="">Not set</option>{POSITIONS.map((position) => <option key={position}>{position}</option>)}</select></label><label className="field">Jersey number<input type="number" min="0" max="99" value={Number(editFields.jerseyNumber ?? 0)} onChange={(e) => setEditFields({ ...editFields, jerseyNumber: Number(e.target.value) })} /></label><label className="field">Jersey size<input maxLength={5} value={String(editFields.jerseySize ?? '')} onChange={(e) => setEditFields({ ...editFields, jerseySize: e.target.value.toUpperCase() })} placeholder="Not set" /></label><label className="field span-2">Experience<input maxLength={40} value={String(editFields.experience ?? '')} onChange={(e) => setEditFields({ ...editFields, experience: e.target.value })} placeholder="Not set" /></label></div><div className="button-row"><button className="button primary" onClick={() => saveEditedPlayer(playerToEdit.id)}><Check size={16} /> Save details</button><button className="button ghost" onClick={() => setEditingPlayer(null)}>Cancel</button></div></section></div>}
    </div>
  );
}

function downloadFile(name: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default App;
