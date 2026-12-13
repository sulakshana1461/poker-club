import { initializeApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getFirestore,
  onSnapshot,
  setDoc,
  Timestamp,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";

import { firebaseConfig, isFirebaseConfigured } from "./firebase-config.js";
import {
  breakdownCasinoChips,
  createShuffledDeck,
  evaluateBestHand,
  formatChips,
  generateRoomCode,
  settleShowdown,
} from "./poker-engine.js";

// --- App State ---
let app = null;
let auth = null;
let db = null;

const state = {
  user: null,
  roomCode: null,
  room: null,
  myPrivateCards: [],
  myCardsHidden: false,
  myActionSeq: 1,
  myVoteActive: false,
  // Host-only secret cache (persisted in hostSecret/deck for refresh recovery)
  hostSecret: null, // { handNumber, communityFull: [5 cards], playerHands: { [uid]: [2 cards] } }
  processingAction: false,
  unsubscribers: [],
  pendingInviteCode: new URLSearchParams(window.location.search)
    .get("room")
    ?.trim()
    .toUpperCase() || null,
};

// --- DOM References ---
const el = {
  configBanner: document.getElementById("config-banner"),
  viewAuth: document.getElementById("view-auth"),
  viewLobby: document.getElementById("view-lobby"),
  viewTable: document.getElementById("view-table"),
  viewLeaderboard: document.getElementById("view-leaderboard"),

  roomHeaderPills: document.getElementById("room-header-pills"),
  hdrRoomCode: document.getElementById("hdr-room-code"),
  hdrHandNumber: document.getElementById("hdr-hand-number"),
  hdrStreetBadge: document.getElementById("hdr-street-badge"),
  btnLeaveRoom: document.getElementById("btn-leave-room"),

  userChip: document.getElementById("user-chip"),
  userAvatar: document.getElementById("user-avatar"),
  userName: document.getElementById("user-name"),
  btnSignOut: document.getElementById("btn-sign-out"),
  btnGoogleSignin: document.getElementById("btn-google-signin"),
  authError: document.getElementById("auth-error"),

  formCreateRoom: document.getElementById("form-create-room"),
  inputRoomName: document.getElementById("input-room-name"),
  inputStartingChips: document.getElementById("input-starting-chips"),
  selectBlinds: document.getElementById("select-blinds"),
  selectMaxPlayers: document.getElementById("select-max-players"),
  inputAllowRebuy: document.getElementById("input-allow-rebuy"),
  presetBtns: Array.from(document.querySelectorAll(".preset-btn")),

  formJoinRoom: document.getElementById("form-join-room"),
  inputJoinCode: document.getElementById("input-join-code"),
  lobbyError: document.getElementById("lobby-error"),

  voteBanner: document.getElementById("vote-banner"),
  voteBannerTitle: document.getElementById("vote-banner-title"),
  voteBannerCount: document.getElementById("vote-banner-count"),
  btnVoteYes: document.getElementById("btn-vote-yes"),
  btnVoteCancel: document.getElementById("btn-vote-cancel"),

  tableRoomTitle: document.getElementById("table-room-title"),
  tableBlindsInfo: document.getElementById("table-blinds-info"),
  opponentsGrid: document.getElementById("opponents-grid"),
  potAmount: document.getElementById("pot-amount"),
  communityCards: document.getElementById("community-cards"),
  showdownBanner: document.getElementById("showdown-banner"),
  showdownText: document.getElementById("showdown-text"),
  hostFlowControls: document.getElementById("host-flow-controls"),
  btnStartHand: document.getElementById("btn-start-hand"),

  yourDealerTag: document.getElementById("your-dealer-tag"),
  yourTurnTag: document.getElementById("your-turn-tag"),
  yourHandRank: document.getElementById("your-hand-rank"),
  yourChipsInline: document.getElementById("your-chips-inline"),
  btnToggleMyCards: document.getElementById("btn-toggle-my-cards"),
  myCards: document.getElementById("my-cards"),

  turnPrompt: document.getElementById("turn-prompt"),
  toCallLabel: document.getElementById("to-call-label"),
  btnFold: document.getElementById("btn-fold"),
  btnCheckCall: document.getElementById("btn-check-call"),
  btnRaise: document.getElementById("btn-raise"),
  raiseControls: document.getElementById("raise-controls"),
  raisePresets: Array.from(document.querySelectorAll(".chip-preset-btn")),
  raiseSlider: document.getElementById("raise-slider"),
  raiseInput: document.getElementById("raise-input"),

  trayTotalChips: document.getElementById("tray-total-chips"),
  chipTrayVisual: document.getElementById("chip-tray-visual"),
  trayMyBet: document.getElementById("tray-my-bet"),
  trayBuyIn: document.getElementById("tray-buy-in"),
  trayNetPl: document.getElementById("tray-net-pl"),
  btnRebuy: document.getElementById("btn-rebuy"),

  rosterCount: document.getElementById("roster-count"),
  inviteLinkInput: document.getElementById("invite-link-input"),
  btnCopyInvite: document.getElementById("btn-copy-invite"),
  rosterList: document.getElementById("roster-list"),
  btnStartVote: document.getElementById("btn-start-vote"),
  actionLog: document.getElementById("action-log"),

  lbRoomName: document.getElementById("lb-room-name"),
  lbSummary: document.getElementById("lb-summary"),
  lbPodium: document.getElementById("lb-podium"),
  lbTbody: document.getElementById("lb-tbody"),
  btnBackLobby: document.getElementById("btn-back-lobby"),

  toast: document.getElementById("toast"),
};

let toastTimer = null;
function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove("is-visible"), 2400);
}

function showView(viewName) {
  el.viewAuth.hidden = viewName !== "auth";
  el.viewLobby.hidden = viewName !== "lobby";
  el.viewTable.hidden = viewName !== "table";
  el.viewLeaderboard.hidden = viewName !== "leaderboard";
  el.roomHeaderPills.hidden = viewName !== "table" && viewName !== "leaderboard";
}

function sanitizeDisplayName(name) {
  const cleaned = String(name || "Player").trim().slice(0, 40);
  return cleaned || "Player";
}

function sanitizePhotoURL(url) {
  const s = String(url || "").trim();
  if (!s || s.length > 500) return "";
  if (s.startsWith("https://") || s.startsWith("http://")) return s;
  return "";
}

function appendLog(logArray, entry) {
  const next = [...(logArray || []), entry];
  return next.slice(-25);
}

function clearRoomListeners() {
  for (const unsub of state.unsubscribers) {
    try {
      unsub();
    } catch {
      // ignore
    }
  }
  state.unsubscribers = [];
  state.roomCode = null;
  state.room = null;
  state.myPrivateCards = [];
  state.hostSecret = null;
  state.myVoteActive = false;
  const url = new URL(window.location.href);
  url.searchParams.delete("room");
  window.history.replaceState({}, "", url.toString());
}

// --- Safe Card DOM Builders ---
function createFaceCardEl(card) {
  const div = document.createElement("div");
  div.className = `playing-card is-face suit-${card.color}`;

  const topCorner = document.createElement("div");
  topCorner.className = "card-corner";
  const r1 = document.createElement("span");
  r1.className = "card-rank";
  r1.textContent = card.label;
  const s1 = document.createElement("span");
  s1.className = "card-suit-sm";
  s1.textContent = card.symbol;
  topCorner.append(r1, s1);

  const center = document.createElement("div");
  center.className = "card-center-suit";
  center.setAttribute("aria-hidden", "true");
  center.textContent = card.symbol;

  const botCorner = document.createElement("div");
  botCorner.className = "card-corner card-corner-bottom";
  botCorner.setAttribute("aria-hidden", "true");
  const r2 = document.createElement("span");
  r2.className = "card-rank";
  r2.textContent = card.label;
  const s2 = document.createElement("span");
  s2.className = "card-suit-sm";
  s2.textContent = card.symbol;
  botCorner.append(r2, s2);

  div.append(topCorner, center, botCorner);
  return div;
}

function createBackCardEl(emblem = "HC") {
  const div = document.createElement("div");
  div.className = "playing-card is-back";
  const span = document.createElement("span");
  span.className = "card-back-emblem";
  span.setAttribute("aria-hidden", "true");
  span.textContent = emblem;
  div.appendChild(span);
  return div;
}

function createEmptySlotEl(label) {
  const div = document.createElement("div");
  div.className = "playing-card is-empty";
  div.textContent = label;
  return div;
}

// --- Room Creation & Joining ---
async function createRoom({ name, startingChips, smallBlind, maxPlayers, allowRebuy }) {
  const code = generateRoomCode();
  const uid = state.user.uid;
  const now = Timestamp.now();
  const bigBlind = smallBlind * 2;

  const hostPlayer = {
    uid,
    name: sanitizeDisplayName(state.user.displayName),
    photoURL: sanitizePhotoURL(state.user.photoURL),
    chips: startingChips,
    totalBuyIn: startingChips,
    currentBet: 0,
    handContribution: 0,
    folded: false,
    allIn: false,
    actedThisStreet: false,
    lastAction: "Host",
    handsWon: 0,
    seatIndex: 0,
  };

  const roomDoc = {
    code,
    name: sanitizeDisplayName(name),
    hostUid: uid,
    status: "lobby",
    startingChips,
    smallBlind,
    bigBlind,
    allowRebuy,
    maxPlayers,
    handNumber: 0,
    street: "waiting",
    pot: 0,
    currentBet: 0,
    minRaise: bigBlind,
    dealerIndex: 0,
    activeTurnUid: null,
    communityCards: [],
    seatOrder: [uid],
    players: { [uid]: hostPlayer },
    revealedHands: {},
    lastShowdown: null,
    actionLog: [`${hostPlayer.name} opened "${sanitizeDisplayName(name)}" (${formatChips(startingChips)} starting chips).`],
    endVote: { active: false, count: 0, needed: 1, voters: {} },
    createdAt: now,
    updatedAt: now,
  };

  await setDoc(doc(db, "rooms", code), roomDoc);
  enterRoom(code);
  showToast(`Room ${code} created!`);
}

async function joinRoomByCode(rawCode) {
  const code = String(rawCode || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    throw new Error("Room code must be 6 letters/numbers.");
  }

  const roomSnap = await getDoc(doc(db, "rooms", code));
  if (!roomSnap.exists()) {
    throw new Error(`Room "${code}" was not found.`);
  }

  const roomData = roomSnap.data();
  const uid = state.user.uid;

  if (roomData.status === "ended") {
    enterRoom(code);
    return;
  }

  if (!roomData.players?.[uid]) {
    if ((roomData.seatOrder?.length || 0) >= roomData.maxPlayers) {
      throw new Error("This room is already full.");
    }
    // Submit join request; host's real-time listener seats the player immediately
    await setDoc(doc(db, "rooms", code, "joinRequests", uid), {
      uid,
      name: sanitizeDisplayName(state.user.displayName),
      photoURL: sanitizePhotoURL(state.user.photoURL),
      requestedAt: Timestamp.now(),
    });
  }

  enterRoom(code);
}

// --- Real-Time Room Subscription ---
function enterRoom(code) {
  clearRoomListeners();
  state.roomCode = code;

  // Update URL so user can refresh or copy directly
  const url = new URL(window.location.href);
  url.searchParams.set("room", code);
  window.history.replaceState({}, "", url.toString());

  // 1. Room document listener
  const unsubRoom = onSnapshot(
    doc(db, "rooms", code),
    (snap) => {
      if (!snap.exists()) {
        showToast("Room no longer exists.");
        clearRoomListeners();
        showView("lobby");
        return;
      }
      const prevRoom = state.room;
      state.room = snap.data();

      // Attach host listeners once we know we are host
      if (state.room.hostUid === state.user.uid && !prevRoom) {
        attachHostListeners(code);
      }

      if (state.room.status === "ended") {
        renderLeaderboard();
        showView("leaderboard");
      } else {
        renderTable();
        showView("table");
      }
    },
    (err) => {
      console.error("Room listener error:", err);
      showToast("Connection error reading room.");
    }
  );
  state.unsubscribers.push(unsubRoom);

  // 2. Private hole cards listener (ONLY readable by request.auth.uid == uid)
  const unsubPrivate = onSnapshot(
    doc(db, "rooms", code, "privateHands", state.user.uid),
    (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        if (state.room && data.handNumber === state.room.handNumber) {
          state.myPrivateCards = data.cards || [];
        } else {
          state.myPrivateCards = data.cards || [];
        }
      } else {
        state.myPrivateCards = [];
      }
      if (state.room && state.room.status !== "ended") {
        renderTable();
      }
    },
    () => {
      state.myPrivateCards = [];
    }
  );
  state.unsubscribers.push(unsubPrivate);
}

// --- Host Authoritative Listeners & Game Engine ---
function attachHostListeners(code) {
  // Recover host secret deck if host refreshed page mid-hand
  getDoc(doc(db, "rooms", code, "hostSecret", "deck"))
    .then((snap) => {
      if (snap.exists()) {
        state.hostSecret = snap.data();
      }
    })
    .catch(() => {});

  // 1. Join Requests Listener -> automatically seats new players
  const unsubJoins = onSnapshot(collection(db, "rooms", code, "joinRequests"), async (snap) => {
    if (!state.room || state.room.status === "ended") return;
    for (const change of snap.docChanges()) {
      if (change.type === "added" || change.type === "modified") {
        const req = change.doc.data();
        await hostAdmitPlayer(code, req);
        await deleteDoc(change.doc.ref).catch(() => {});
      }
    }
  });
  state.unsubscribers.push(unsubJoins);

  // 2. Player Actions Listener -> validates & resolves betting moves / rebuys
  const unsubActions = onSnapshot(collection(db, "rooms", code, "actions"), async (snap) => {
    if (!state.room || state.room.status === "ended") return;
    for (const change of snap.docChanges()) {
      if (change.type === "added" || change.type === "modified") {
        const act = change.doc.data();
        await hostProcessPlayerAction(code, act);
        await deleteDoc(change.doc.ref).catch(() => {});
      }
    }
  });
  state.unsubscribers.push(unsubActions);

  // 3. End-Room Votes Listener -> tallies votes & ends room on majority
  const unsubVotes = onSnapshot(collection(db, "rooms", code, "votes"), async (snap) => {
    if (!state.room || state.room.status === "ended") return;
    const voters = {};
    snap.forEach((d) => {
      const v = d.data();
      if (v.vote === true && state.room.players?.[v.uid]) {
        voters[v.uid] = v.name || "Player";
      }
    });
    const count = Object.keys(voters).length;
    const totalSeated = state.room.seatOrder.length;
    const needed = Math.floor(totalSeated / 2) + 1;

    const shouldEnd = count >= needed && totalSeated >= 1;
    const nextEndVote = {
      active: count > 0,
      count,
      needed,
      voters,
    };

    const updates = {
      endVote: nextEndVote,
      updatedAt: Timestamp.now(),
    };

    if (shouldEnd) {
      updates.status = "ended";
      updates.activeTurnUid = null;
      updates.actionLog = appendLog(
        state.room.actionLog,
        `Room ended by majority vote (${count}/${totalSeated}). Final leaderboard unlocked.`
      );
    }

    await updateDoc(doc(db, "rooms", code), updates).catch((e) =>
      console.error("Vote sync error:", e)
    );
  });
  state.unsubscribers.push(unsubVotes);
}

async function hostAdmitPlayer(code, req) {
  const room = state.room;
  if (!room || room.players[req.uid]) return;
  if (room.seatOrder.length >= room.maxPlayers) return;

  const players = structuredClone(room.players);
  const seatOrder = [...room.seatOrder, req.uid];
  const isMidHand = room.status === "playing" && room.street !== "showdown" && room.street !== "waiting";

  players[req.uid] = {
    uid: req.uid,
    name: sanitizeDisplayName(req.name),
    photoURL: sanitizePhotoURL(req.photoURL),
    chips: room.startingChips,
    totalBuyIn: room.startingChips,
    currentBet: 0,
    handContribution: 0,
    folded: isMidHand, // sits out current hand if joining mid-hand
    allIn: false,
    actedThisStreet: isMidHand,
    lastAction: isMidHand ? "Waiting next hand" : "Joined",
    handsWon: 0,
    seatIndex: seatOrder.length - 1,
  };

  await updateDoc(doc(db, "rooms", code), {
    seatOrder,
    players,
    actionLog: appendLog(
      room.actionLog,
      `${players[req.uid].name} joined with ${formatChips(room.startingChips)} chips.`
    ),
    updatedAt: Timestamp.now(),
  });
}

// --- Host: Start / Deal New Hand ---
async function hostStartNewHand() {
  const room = state.room;
  if (!room || room.hostUid !== state.user.uid) return;

  const eligibleUids = room.seatOrder.filter((uid) => (room.players[uid]?.chips || 0) > 0);
  if (eligibleUids.length < 2) {
    showToast("Need at least 2 players with chips to deal a hand.");
    return;
  }

  const nextHandNumber = room.handNumber + 1;
  const deck = createShuffledDeck();
  const players = structuredClone(room.players);
  const playerHands = {};
  let cursor = 0;

  // Reset per-hand fields and deal 2 hole cards to eligible players
  for (const uid of room.seatOrder) {
    const p = players[uid];
    p.currentBet = 0;
    p.handContribution = 0;
    p.allIn = false;
    p.actedThisStreet = false;

    if (p.chips > 0) {
      p.folded = false;
      p.lastAction = "";
      playerHands[uid] = [deck[cursor++], deck[cursor++]];
    } else {
      p.folded = true;
      p.actedThisStreet = true;
      p.lastAction = "Busted";
    }
  }

  // Burn + 5 community cards stored ONLY in hostSecret until each street opens
  cursor++; // burn
  const communityFull = [
    deck[cursor++],
    deck[cursor++],
    deck[cursor++],
    deck[cursor + 1], // burn at cursor
    deck[cursor + 3], // burn at cursor + 2
  ];

  // Rotate dealer among seated players with chips
  let nextDealerIndex = room.handNumber === 0 ? 0 : (room.dealerIndex + 1) % room.seatOrder.length;
  let guard = 0;
  while (players[room.seatOrder[nextDealerIndex]].folded && guard < room.seatOrder.length) {
    nextDealerIndex = (nextDealerIndex + 1) % room.seatOrder.length;
    guard++;
  }

  const activeOrder = [];
  for (let i = 0; i < room.seatOrder.length; i++) {
    const idx = (nextDealerIndex + i) % room.seatOrder.length;
    const uid = room.seatOrder[idx];
    if (!players[uid].folded) activeOrder.push(uid);
  }

  // Heads-up rule: Dealer posts SB, other posts BB. 3+ players: left of dealer posts SB, next posts BB.
  const sbUid = activeOrder.length === 2 ? activeOrder[0] : activeOrder[1];
  const bbUid = activeOrder.length === 2 ? activeOrder[1] : activeOrder[2 % activeOrder.length];
  const firstToActUid =
    activeOrder.length === 2 ? activeOrder[0] : activeOrder[3 % activeOrder.length];

  let pot = 0;
  const postBlind = (uid, blindAmt, label) => {
    const p = players[uid];
    const paid = Math.min(p.chips, blindAmt);
    p.chips -= paid;
    p.currentBet = paid;
    p.handContribution = paid;
    if (p.chips === 0) p.allIn = true;
    p.lastAction = `${label} ${formatChips(paid)}`;
    pot += paid;
  };

  postBlind(sbUid, room.smallBlind, "SB");
  postBlind(bbUid, room.bigBlind, "BB");

  const currentBet = Math.max(players[sbUid].currentBet, players[bbUid].currentBet);
  const now = Timestamp.now();

  // 1. Save hostSecret deck (host-only)
  const secretPayload = {
    handNumber: nextHandNumber,
    communityFull,
    playerHands,
    updatedAt: now,
  };
  state.hostSecret = secretPayload;
  await setDoc(doc(db, "rooms", state.roomCode, "hostSecret", "deck"), secretPayload);

  // 2. Write each player's private hole cards into their isolated privateHands/{uid} doc
  await Promise.all(
    Object.entries(playerHands).map(([uid, cards]) =>
      setDoc(doc(db, "rooms", state.roomCode, "privateHands", uid), {
        ownerUid: uid,
        handNumber: nextHandNumber,
        cards,
        updatedAt: now,
      })
    )
  );

  // 3. Determine first active player who can actually act (not all-in)
  let activeTurnUid = findNextActor(players, room.seatOrder, room.seatOrder.indexOf(firstToActUid), true);

  let nextState = {
    status: "playing",
    handNumber: nextHandNumber,
    street: "preflop",
    pot,
    currentBet,
    minRaise: room.bigBlind,
    dealerIndex: nextDealerIndex,
    activeTurnUid,
    communityCards: [],
    players,
    revealedHands: {},
    lastShowdown: null,
    actionLog: appendLog(
      room.actionLog,
      `Hand #${nextHandNumber} dealt — Blinds ${formatChips(room.smallBlind)}/${formatChips(room.bigBlind)}.`
    ),
    updatedAt: now,
  };

  // If everyone is already all-in from blinds, run straight to showdown
  if (!activeTurnUid || countCanAct(players, room.seatOrder) <= 1) {
    nextState = advanceBoardToShowdown(nextState, room.seatOrder);
  }

  await updateDoc(doc(db, "rooms", state.roomCode), nextState);
}

function countNonFolded(players, seatOrder) {
  return seatOrder.filter((uid) => players[uid] && !players[uid].folded).length;
}

function countCanAct(players, seatOrder) {
  return seatOrder.filter(
    (uid) => players[uid] && !players[uid].folded && !players[uid].allIn && players[uid].chips > 0
  ).length;
}

function findNextActor(players, seatOrder, startIndex, inclusive = false) {
  const n = seatOrder.length;
  for (let offset = inclusive ? 0 : 1; offset <= n; offset++) {
    const idx = (startIndex + offset) % n;
    const uid = seatOrder[idx];
    const p = players[uid];
    if (p && !p.folded && !p.allIn && p.chips > 0) {
      return uid;
    }
  }
  return null;
}

function isBettingRoundComplete(players, seatOrder, currentBet) {
  for (const uid of seatOrder) {
    const p = players[uid];
    if (!p || p.folded || p.allIn) continue;
    if (!p.actedThisStreet) return false;
    if (p.currentBet < currentBet) return false;
  }
  return true;
}

function advanceBoardToShowdown(gameState, seatOrder) {
  const secret = state.hostSecret;
  if (!secret || secret.handNumber !== gameState.handNumber) return gameState;

  const communityCards = secret.communityFull.slice(0, 5);
  const revealedHands = {};
  for (const uid of seatOrder) {
    if (!gameState.players[uid]?.folded && secret.playerHands[uid]) {
      revealedHands[uid] = secret.playerHands[uid];
    }
  }

  const { payouts, winners, rankings } = settleShowdown(
    gameState.players,
    seatOrder,
    communityCards,
    secret.playerHands
  );

  for (const uid of seatOrder) {
    const won = payouts[uid] || 0;
    if (won > 0) {
      gameState.players[uid].chips += won;
      gameState.players[uid].handsWon = (gameState.players[uid].handsWon || 0) + 1;
    }
  }

  const winnerDesc = winners
    .map((uid) => {
      const name = gameState.players[uid]?.name || "Player";
      const rank = rankings[uid] ? ` (${rankings[uid]})` : "";
      return `${name} won ${formatChips(payouts[uid])}${rank}`;
    })
    .join(" · ");

  gameState.street = "showdown";
  gameState.communityCards = communityCards;
  gameState.activeTurnUid = null;
  gameState.revealedHands = revealedHands;
  gameState.lastShowdown = {
    winners,
    summary: winnerDesc || "Showdown complete.",
    rankings,
  };
  gameState.actionLog = appendLog(gameState.actionLog, `Showdown: ${gameState.lastShowdown.summary}`);
  return gameState;
}

// --- Host: Process a Player's Action ---
async function hostProcessPlayerAction(code, act) {
  if (state.processingAction) return;
  const room = state.room;
  if (!room || room.hostUid !== state.user.uid) return;

  const uid = act.uid;
  const pOrig = room.players[uid];
  if (!pOrig) return;

  // Handle Rebuy (allowed anytime if room.allowRebuy && player has 0 chips && not active in current hand)
  if (act.action === "rebuy") {
    if (!room.allowRebuy || pOrig.chips > 0) return;
    if (room.street !== "waiting" && room.street !== "showdown" && !pOrig.folded) return;

    const players = structuredClone(room.players);
    players[uid].chips += room.startingChips;
    players[uid].totalBuyIn = (players[uid].totalBuyIn || room.startingChips) + room.startingChips;
    players[uid].lastAction = "Rebought";

    await updateDoc(doc(db, "rooms", code), {
      players,
      actionLog: appendLog(
        room.actionLog,
        `${players[uid].name} rebought ${formatChips(room.startingChips)} chips.`
      ),
      updatedAt: Timestamp.now(),
    });
    return;
  }

  // Validate turn action
  if (room.status !== "playing" || room.activeTurnUid !== uid) return;
  if (act.handNumber !== room.handNumber || act.street !== room.street) return;

  state.processingAction = true;
  try {
    const players = structuredClone(room.players);
    const p = players[uid];
    let pot = room.pot;
    let currentBet = room.currentBet;
    let minRaise = room.minRaise;
    let actionLog = [...room.actionLog];

    const toCall = Math.max(0, currentBet - p.currentBet);

    if (act.action === "fold") {
      p.folded = true;
      p.actedThisStreet = true;
      p.lastAction = "Folded";
      actionLog = appendLog(actionLog, `${p.name} folded.`);
    } else if (act.action === "check") {
      if (toCall > 0) return; // illegal check
      p.actedThisStreet = true;
      p.lastAction = "Checked";
      actionLog = appendLog(actionLog, `${p.name} checked.`);
    } else if (act.action === "call") {
      const paid = Math.min(p.chips, toCall);
      p.chips -= paid;
      p.currentBet += paid;
      p.handContribution += paid;
      pot += paid;
      p.actedThisStreet = true;
      if (p.chips === 0) {
        p.allIn = true;
        p.lastAction = `All-In ${formatChips(p.currentBet)}`;
        actionLog = appendLog(actionLog, `${p.name} called all-in (${formatChips(paid)}).`);
      } else {
        p.lastAction = `Called ${formatChips(paid)}`;
        actionLog = appendLog(actionLog, `${p.name} called ${formatChips(paid)}.`);
      }
    } else if (act.action === "raise" || act.action === "allin") {
      // act.amount is the target total bet on this street
      const maxTotalBet = p.currentBet + p.chips;
      let targetBet = act.action === "allin" ? maxTotalBet : Math.min(maxTotalBet, Math.max(act.amount, currentBet + minRaise));
      if (targetBet <= p.currentBet) targetBet = maxTotalBet;

      const added = targetBet - p.currentBet;
      p.chips -= added;
      p.currentBet = targetBet;
      p.handContribution += added;
      pot += added;
      p.actedThisStreet = true;

      if (targetBet > currentBet) {
        const raiseDelta = targetBet - currentBet;
        if (raiseDelta > minRaise) minRaise = raiseDelta;
        currentBet = targetBet;
        // Everyone else who is not folded/all-in must act again
        for (const otherUid of room.seatOrder) {
          if (otherUid !== uid && !players[otherUid].folded && !players[otherUid].allIn) {
            players[otherUid].actedThisStreet = false;
          }
        }
      }

      if (p.chips === 0) {
        p.allIn = true;
        p.lastAction = `All-In ${formatChips(targetBet)}`;
        actionLog = appendLog(actionLog, `${p.name} went All-In to ${formatChips(targetBet)}!`);
      } else {
        p.lastAction = `Raised to ${formatChips(targetBet)}`;
        actionLog = appendLog(actionLog, `${p.name} raised to ${formatChips(targetBet)}.`);
      }
    }

    let nextState = {
      pot,
      currentBet,
      minRaise,
      players,
      street: room.street,
      communityCards: room.communityCards,
      activeTurnUid: room.activeTurnUid,
      revealedHands: room.revealedHands || {},
      lastShowdown: room.lastShowdown || null,
      actionLog,
      handNumber: room.handNumber,
      updatedAt: Timestamp.now(),
    };

    // Case 1: Only 1 non-folded player remains -> immediate win without showing cards
    const remainingUids = room.seatOrder.filter((id) => !players[id].folded);
    if (remainingUids.length === 1) {
      const winnerUid = remainingUids[0];
      players[winnerUid].chips += pot;
      players[winnerUid].handsWon = (players[winnerUid].handsWon || 0) + 1;
      nextState.street = "showdown";
      nextState.activeTurnUid = null;
      nextState.lastShowdown = {
        winners: [winnerUid],
        summary: `${players[winnerUid].name} won ${formatChips(pot)} chips (everyone else folded).`,
        rankings: {},
      };
      nextState.actionLog = appendLog(nextState.actionLog, nextState.lastShowdown.summary);
      await updateDoc(doc(db, "rooms", code), nextState);
      return;
    }

    // Case 2: Betting round complete -> advance street automatically!
    if (isBettingRoundComplete(players, room.seatOrder, currentBet)) {
      // If <= 1 player can still bet, run out the full board to showdown
      if (countCanAct(players, room.seatOrder) <= 1 || room.street === "river") {
        nextState = advanceBoardToShowdown(nextState, room.seatOrder);
      } else {
        const secret = state.hostSecret;
        for (const id of room.seatOrder) {
          players[id].currentBet = 0;
          if (!players[id].folded && !players[id].allIn) {
            players[id].actedThisStreet = false;
            players[id].lastAction = "";
          }
        }
        nextState.currentBet = 0;
        nextState.minRaise = room.bigBlind;

        if (room.street === "preflop") {
          nextState.street = "flop";
          nextState.communityCards = secret.communityFull.slice(0, 3);
          nextState.actionLog = appendLog(nextState.actionLog, "Flop dealt (3 community cards).");
        } else if (room.street === "flop") {
          nextState.street = "turn";
          nextState.communityCards = secret.communityFull.slice(0, 4);
          nextState.actionLog = appendLog(nextState.actionLog, "Turn dealt (4th community card).");
        } else if (room.street === "turn") {
          nextState.street = "river";
          nextState.communityCards = secret.communityFull.slice(0, 5);
          nextState.actionLog = appendLog(nextState.actionLog, "River dealt (5th community card).");
        }

        // First to act post-flop is first active player left of dealer
        nextState.activeTurnUid = findNextActor(players, room.seatOrder, room.dealerIndex, false);
      }
    } else {
      // Move to next actor in clockwise seat order
      const currentIdx = room.seatOrder.indexOf(uid);
      nextState.activeTurnUid = findNextActor(players, room.seatOrder, currentIdx, false);
    }

    await updateDoc(doc(db, "rooms", code), nextState);
  } finally {
    state.processingAction = false;
  }
}

// --- Client Action Submission ---
async function submitPlayerAction(action, amount = 0) {
  const room = state.room;
  if (!room || !state.user) return;

  const payload = {
    uid: state.user.uid,
    handNumber: room.handNumber,
    street: room.street,
    action,
    amount: Math.max(0, Math.floor(Number(amount || 0))),
    seq: state.myActionSeq++,
    createdAt: Timestamp.now(),
  };

  if (room.hostUid === state.user.uid) {
    // Host processes directly for zero extra roundtrip
    await hostProcessPlayerAction(state.roomCode, payload);
  } else {
    await setDoc(doc(db, "rooms", state.roomCode, "actions", state.user.uid), payload);
  }
}

async function castEndRoomVote() {
  if (!state.room || !state.user) return;
  await setDoc(doc(db, "rooms", state.roomCode, "votes", state.user.uid), {
    uid: state.user.uid,
    name: sanitizeDisplayName(state.user.displayName),
    vote: true,
    updatedAt: Timestamp.now(),
  });
  showToast("Voted to end room.");
}

async function withdrawEndRoomVote() {
  if (!state.room || !state.user) return;
  await deleteDoc(doc(db, "rooms", state.roomCode, "votes", state.user.uid));
  showToast("Vote withdrawn.");
}

// --- Rendering: Live Table ---
function renderTable() {
  const room = state.room;
  const uid = state.user?.uid;
  if (!room || !uid) return;

  const me = room.players?.[uid];
  const isHost = room.hostUid === uid;
  const dealerUid = room.seatOrder[room.dealerIndex] || null;
  const isMyTurn = room.status === "playing" && room.activeTurnUid === uid && Boolean(me && !me.folded && !me.allIn);

  // Header
  el.hdrRoomCode.textContent = room.code;
  el.hdrHandNumber.textContent = `#${room.handNumber}`;
  const streetLabels = {
    waiting: "Lobby",
    preflop: "Pre-Flop",
    flop: "Flop",
    turn: "Turn",
    river: "River",
    showdown: "Showdown",
  };
  el.hdrStreetBadge.textContent = streetLabels[room.street] || room.street;
  el.tableRoomTitle.textContent = `${room.name} · Opponents`;
  el.tableBlindsInfo.textContent = `Blinds ${formatChips(room.smallBlind)} / ${formatChips(room.bigBlind)}`;

  // Vote Banner
  const vote = room.endVote || { active: false, count: 0, needed: 1, voters: {} };
  const iVoted = Boolean(vote.voters?.[uid]);
  state.myVoteActive = iVoted;
  if (vote.active) {
    el.voteBanner.hidden = false;
    el.voteBannerTitle.textContent = "Vote to end room & show leaderboard";
    el.voteBannerCount.textContent = `${vote.count} / ${vote.needed} votes needed`;
    el.btnVoteYes.hidden = iVoted;
    el.btnVoteCancel.hidden = !iVoted;
  } else {
    el.voteBanner.hidden = true;
  }

  // Opponents Grid
  const opponents = room.seatOrder.filter((id) => id !== uid);
  el.opponentsGrid.innerHTML = "";
  if (opponents.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-opponents";
    empty.textContent = "Waiting for friends to join. Share the invite link on the right!";
    el.opponentsGrid.appendChild(empty);
  } else {
    for (const oppUid of opponents) {
      const opp = room.players[oppUid];
      if (!opp) continue;

      const card = document.createElement("div");
      card.className = "opponent-card";
      if (room.activeTurnUid === oppUid) card.classList.add("is-turn");
      if (opp.folded) card.classList.add("is-folded");

      const top = document.createElement("div");
      top.className = "opponent-top";

      const idWrap = document.createElement("div");
      idWrap.className = "opponent-id";

      if (opp.photoURL) {
        const img = document.createElement("img");
        img.className = "opponent-avatar";
        img.src = opp.photoURL;
        img.alt = "";
        img.referrerPolicy = "no-referrer";
        idWrap.appendChild(img);
      }
      const nameSpan = document.createElement("span");
      nameSpan.className = "opponent-name";
      nameSpan.textContent = opp.name;
      idWrap.appendChild(nameSpan);

      if (dealerUid === oppUid) {
        const dBadge = document.createElement("span");
        dBadge.className = "dealer-badge";
        dBadge.textContent = "D";
        idWrap.appendChild(dBadge);
      }

      const statusSpan = document.createElement("span");
      statusSpan.className = "action-tag";
      statusSpan.textContent =
        room.activeTurnUid === oppUid ? "Thinking..." : opp.lastAction || "Seated";

      top.append(idWrap, statusSpan);

      // Opponent cards: face down until showdown reveal!
      const cardsWrap = document.createElement("div");
      cardsWrap.className = "opponent-cards-mini";
      const revealed = room.revealedHands?.[oppUid];
      if (revealed && revealed.length === 2) {
        cardsWrap.append(createFaceCardEl(revealed[0]), createFaceCardEl(revealed[1]));
      } else if (room.handNumber > 0 && !opp.folded) {
        cardsWrap.append(createBackCardEl("HC"), createBackCardEl("HC"));
      }

      const meta = document.createElement("div");
      meta.className = "opponent-meta mono-num";
      const chipsSpan = document.createElement("span");
      chipsSpan.textContent = `${formatChips(opp.chips)} chips`;
      const betSpan = document.createElement("span");
      betSpan.textContent = opp.currentBet > 0 ? `Bet ${formatChips(opp.currentBet)}` : "";
      meta.append(chipsSpan, betSpan);

      card.append(top, cardsWrap, meta);
      el.opponentsGrid.appendChild(card);
    }
  }

  // Pot & Community Board
  el.potAmount.textContent = formatChips(room.pot);
  const captions = ["Flop 1", "Flop 2", "Flop 3", "Turn", "River"];
  el.communityCards.innerHTML = "";
  for (let i = 0; i < 5; i++) {
    const slot = document.createElement("div");
    slot.className = "card-slot";
    if (i < (room.communityCards?.length || 0)) {
      slot.appendChild(createFaceCardEl(room.communityCards[i]));
    } else {
      slot.appendChild(createEmptySlotEl(i < 3 ? "FLOP" : i === 3 ? "TURN" : "RIVER"));
    }
    const cap = document.createElement("span");
    cap.className = "slot-caption";
    cap.textContent = captions[i];
    slot.appendChild(cap);
    el.communityCards.appendChild(slot);
  }

  // Showdown banner
  if (room.street === "showdown" && room.lastShowdown?.summary) {
    el.showdownBanner.hidden = false;
    el.showdownText.textContent = room.lastShowdown.summary;
  } else {
    el.showdownBanner.hidden = true;
  }

  // Host Deal Button (shown in lobby/waiting or after showdown)
  const canDealNext = isHost && (room.street === "waiting" || room.street === "showdown");
  el.hostFlowControls.hidden = !canDealNext;
  if (canDealNext) {
    const eligibleCount = room.seatOrder.filter((id) => (room.players[id]?.chips || 0) > 0).length;
    el.btnStartHand.disabled = eligibleCount < 2;
    el.btnStartHand.textContent =
      room.handNumber === 0
        ? eligibleCount < 2
          ? "Waiting for 2+ Players..."
          : "Deal First Hand"
        : eligibleCount < 2
        ? "Need 2+ Players with Chips"
        : `Deal Hand #${room.handNumber + 1}`;
  }

  // Your Seat & Private Cards
  el.yourDealerTag.hidden = dealerUid !== uid;
  el.yourTurnTag.hidden = !isMyTurn;
  el.yourChipsInline.textContent = formatChips(me?.chips || 0);
  el.btnToggleMyCards.textContent = state.myCardsHidden ? "Show" : "Hide";
  el.btnToggleMyCards.setAttribute("aria-pressed", String(state.myCardsHidden));

  el.myCards.innerHTML = "";
  if (state.myPrivateCards.length === 2 && room.handNumber > 0 && me && !me.folded) {
    for (const c of state.myPrivateCards) {
      el.myCards.appendChild(state.myCardsHidden ? createBackCardEl("YOU") : createFaceCardEl(c));
    }
  } else {
    el.myCards.append(createEmptySlotEl("CARD 1"), createEmptySlotEl("CARD 2"));
  }

  // Live Hand Rank preview for your own hand (Flop/Turn/River)
  if (
    !state.myCardsHidden &&
    state.myPrivateCards.length === 2 &&
    (room.communityCards?.length || 0) >= 3 &&
    me &&
    !me.folded
  ) {
    const ev = evaluateBestHand([...state.myPrivateCards, ...room.communityCards]);
    if (ev) {
      el.yourHandRank.textContent = ev.detail;
      el.yourHandRank.hidden = false;
    } else {
      el.yourHandRank.hidden = true;
    }
  } else {
    el.yourHandRank.hidden = true;
  }

  // Betting Controls
  const toCall = me ? Math.max(0, room.currentBet - me.currentBet) : 0;
  el.btnFold.disabled = !isMyTurn;
  el.btnCheckCall.disabled = !isMyTurn;
  el.btnRaise.disabled = !isMyTurn || !me || me.chips <= toCall;

  if (!me) {
    el.turnPrompt.textContent = "Joining table...";
    el.toCallLabel.textContent = "";
    el.raiseControls.hidden = true;
  } else if (room.street === "waiting") {
    el.turnPrompt.textContent = isHost
      ? "Click Deal First Hand when everyone is seated."
      : "Waiting for host to deal...";
    el.toCallLabel.textContent = "";
    el.raiseControls.hidden = true;
  } else if (room.street === "showdown") {
    el.turnPrompt.textContent = isHost
      ? "Hand finished — deal the next hand when ready."
      : "Hand finished — waiting for host to deal next hand.";
    el.toCallLabel.textContent = "";
    el.raiseControls.hidden = true;
  } else if (me.folded) {
    el.turnPrompt.textContent = "You folded this hand.";
    el.toCallLabel.textContent = "";
    el.raiseControls.hidden = true;
  } else if (me.allIn) {
    el.turnPrompt.textContent = "You are All-In! Waiting for runout.";
    el.toCallLabel.textContent = "";
    el.raiseControls.hidden = true;
  } else if (isMyTurn) {
    el.turnPrompt.textContent = "Your move — choose an action:";
    el.toCallLabel.textContent = toCall > 0 ? `To Call: ${formatChips(toCall)}` : "No bet to call";
    el.btnCheckCall.textContent =
      toCall === 0
        ? "Check"
        : me.chips <= toCall
        ? `Call All-In (${formatChips(me.chips)})`
        : `Call ${formatChips(toCall)}`;

    const maxTotal = me.currentBet + me.chips;
    const minTotal = Math.min(maxTotal, Math.max(room.currentBet + room.minRaise, room.bigBlind));
    el.raiseControls.hidden = me.chips <= toCall;
    el.raiseSlider.min = String(minTotal);
    el.raiseSlider.max = String(maxTotal);
    el.raiseSlider.step = String(Math.max(1, room.smallBlind));
    if (Number(el.raiseInput.value) < minTotal || Number(el.raiseInput.value) > maxTotal) {
      el.raiseSlider.value = String(minTotal);
      el.raiseInput.value = String(minTotal);
    }
    el.btnRaise.textContent =
      room.currentBet === 0
        ? `Bet ${formatChips(el.raiseInput.value)}`
        : `Raise to ${formatChips(el.raiseInput.value)}`;
  } else {
    const activeName = room.players[room.activeTurnUid]?.name || "Opponent";
    el.turnPrompt.textContent = `Waiting on ${activeName}...`;
    el.toCallLabel.textContent = "";
    el.raiseControls.hidden = true;
  }

  // Right Drawer: Casino Chip Tray
  const myChips = me?.chips || 0;
  const myBuyIn = me?.totalBuyIn || room.startingChips;
  const netPl = myChips - myBuyIn;
  el.trayTotalChips.textContent = formatChips(myChips);
  el.trayMyBet.textContent = formatChips(me?.currentBet || 0);
  el.trayBuyIn.textContent = formatChips(myBuyIn);
  el.trayNetPl.textContent = `${netPl >= 0 ? "+" : ""}${formatChips(netPl)}`;
  el.trayNetPl.className = `mono-num ${netPl > 0 ? "pl-pos" : netPl < 0 ? "pl-neg" : ""}`;

  // Visual chip stacks
  el.chipTrayVisual.innerHTML = "";
  for (const d of breakdownCasinoChips(myChips)) {
    const wrap = document.createElement("div");
    wrap.className = "chip-stack-item";
    const chip = document.createElement("span");
    chip.className = `casino-chip ${d.cls}`;
    chip.textContent = d.label;
    const cnt = document.createElement("span");
    cnt.className = "chip-stack-count";
    cnt.textContent = `×${d.count}`;
    wrap.append(chip, cnt);
    el.chipTrayVisual.appendChild(wrap);
  }

  // Rebuy button (shown when busted & allowRebuy enabled)
  const canRebuy =
    Boolean(me) &&
    room.allowRebuy &&
    me.chips === 0 &&
    (room.street === "waiting" || room.street === "showdown" || me.folded);
  el.btnRebuy.hidden = !canRebuy;
  el.btnRebuy.textContent = `Rebuy +${formatChips(room.startingChips)} Chips`;

  // Invite & Roster
  el.rosterCount.textContent = `${room.seatOrder.length} / ${room.maxPlayers}`;
  const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${room.code}`;
  el.inviteLinkInput.value = inviteUrl;

  el.rosterList.innerHTML = "";
  for (const id of room.seatOrder) {
    const p = room.players[id];
    if (!p) continue;
    const li = document.createElement("li");
    li.className = "roster-item";

    const left = document.createElement("div");
    left.className = "roster-left";
    const name = document.createElement("span");
    name.className = "roster-name";
    name.textContent = id === uid ? `${p.name} (You)` : p.name;
    left.appendChild(name);
    if (id === room.hostUid) {
      const hTag = document.createElement("span");
      hTag.className = "host-tag";
      hTag.textContent = "Host";
      left.appendChild(hTag);
    }

    const right = document.createElement("span");
    right.className = "mono-num";
    right.textContent = formatChips(p.chips);

    li.append(left, right);
    el.rosterList.appendChild(li);
  }

  el.btnStartVote.textContent = iVoted
    ? "You Voted to End Room (Withdraw)"
    : "Vote to End Room & Show Leaderboard";

  // Action Log (newest first)
  el.actionLog.innerHTML = "";
  for (const entry of [...(room.actionLog || [])].reverse()) {
    const li = document.createElement("li");
    li.textContent = entry;
    el.actionLog.appendChild(li);
  }
}

// --- Rendering: Final Leaderboard ---
function renderLeaderboard() {
  const room = state.room;
  if (!room) return;

  el.hdrRoomCode.textContent = room.code;
  el.hdrHandNumber.textContent = `#${room.handNumber}`;
  el.hdrStreetBadge.textContent = "Ended";

  el.lbRoomName.textContent = `${room.name} — Final Leaderboard`;
  el.lbSummary.textContent = `${room.handNumber} hands played · Starting stack ${formatChips(room.startingChips)} chips.`;

  const ranked = room.seatOrder
    .map((uid) => room.players[uid])
    .filter(Boolean)
    .sort((a, b) => b.chips - a.chips);

  // Top 3 Podium
  el.lbPodium.innerHTML = "";
  ranked.slice(0, 3).forEach((p, idx) => {
    const card = document.createElement("div");
    card.className = `podium-card rank-${idx + 1}`;
    const rankLabel = document.createElement("span");
    rankLabel.className = "podium-rank";
    rankLabel.textContent = idx === 0 ? "1st Place · Champion" : idx === 1 ? "2nd Place" : "3rd Place";
    const name = document.createElement("span");
    name.className = "podium-name";
    name.textContent = p.name;
    const chips = document.createElement("span");
    chips.className = "podium-chips mono-num";
    chips.textContent = `${formatChips(p.chips)} chips`;
    card.append(rankLabel, name, chips);
    el.lbPodium.appendChild(card);
  });

  // Full Standings Table
  el.lbTbody.innerHTML = "";
  ranked.forEach((p, idx) => {
    const tr = document.createElement("tr");
    const net = p.chips - (p.totalBuyIn || room.startingChips);

    const tdRank = document.createElement("td");
    tdRank.className = "mono-num";
    tdRank.textContent = `#${idx + 1}`;

    const tdName = document.createElement("td");
    tdName.textContent = p.name;

    const tdChips = document.createElement("td");
    tdChips.className = "num-col";
    tdChips.textContent = formatChips(p.chips);

    const tdNet = document.createElement("td");
    tdNet.className = `num-col ${net > 0 ? "pl-pos" : net < 0 ? "pl-neg" : ""}`;
    tdNet.textContent = `${net >= 0 ? "+" : ""}${formatChips(net)}`;

    const tdWon = document.createElement("td");
    tdWon.className = "num-col";
    tdWon.textContent = String(p.handsWon || 0);

    tr.append(tdRank, tdName, tdChips, tdNet, tdWon);
    el.lbTbody.appendChild(tr);
  });
}

// --- Event Listeners ---
for (const btn of el.presetBtns) {
  btn.addEventListener("click", () => {
    el.inputStartingChips.value = btn.dataset.chips;
    el.presetBtns.forEach((b) => b.classList.toggle("is-active", b === btn));
  });
}

el.inputStartingChips.addEventListener("input", () => {
  el.presetBtns.forEach((b) =>
    b.classList.toggle("is-active", b.dataset.chips === el.inputStartingChips.value)
  );
});

el.btnGoogleSignin.addEventListener("click", async () => {
  if (!auth) {
    el.authError.textContent = "Configure firebase-config.js first to enable Google Sign-In.";
    el.authError.hidden = false;
    return;
  }
  el.authError.hidden = true;
  try {
    const provider = new GoogleAuthProvider();
    await signInWithPopup(auth, provider);
  } catch (err) {
    console.error("Google sign-in error:", err);
    if (err.code === "auth/unauthorized-domain") {
      el.authError.textContent =
        "This domain is not authorized in Firebase Auth. Add your domain in Firebase Console -> Authentication -> Settings -> Authorized domains.";
    } else {
      el.authError.textContent = err.message || "Google sign-in failed.";
    }
    el.authError.hidden = false;
  }
});

el.btnSignOut.addEventListener("click", async () => {
  clearRoomListeners();
  if (auth) await signOut(auth);
});

el.formCreateRoom.addEventListener("submit", async (e) => {
  e.preventDefault();
  el.lobbyError.hidden = true;
  try {
    const startingChips = Math.min(1000000, Math.max(100, Math.floor(Number(el.inputStartingChips.value))));
    const smallBlind = Math.max(1, Math.floor(Number(el.selectBlinds.value)));
    const maxPlayers = Math.min(6, Math.max(2, Math.floor(Number(el.selectMaxPlayers.value))));
    await createRoom({
      name: el.inputRoomName.value || "Poker Club Table",
      startingChips,
      smallBlind,
      maxPlayers,
      allowRebuy: el.inputAllowRebuy.checked,
    });
  } catch (err) {
    console.error(err);
    el.lobbyError.textContent = err.message || "Failed to create room.";
    el.lobbyError.hidden = false;
  }
});

el.formJoinRoom.addEventListener("submit", async (e) => {
  e.preventDefault();
  el.lobbyError.hidden = true;
  try {
    await joinRoomByCode(el.inputJoinCode.value);
  } catch (err) {
    el.lobbyError.textContent = err.message || "Could not join room.";
    el.lobbyError.hidden = false;
  }
});

el.btnLeaveRoom.addEventListener("click", () => {
  clearRoomListeners();
  showView("lobby");
});

el.btnBackLobby.addEventListener("click", () => {
  clearRoomListeners();
  showView("lobby");
});

el.btnStartHand.addEventListener("click", () => {
  hostStartNewHand().catch((err) => {
    console.error(err);
    showToast("Error dealing hand.");
  });
});

el.btnToggleMyCards.addEventListener("click", () => {
  state.myCardsHidden = !state.myCardsHidden;
  renderTable();
});

el.btnFold.addEventListener("click", () => submitPlayerAction("fold", 0));

el.btnCheckCall.addEventListener("click", () => {
  const me = state.room?.players?.[state.user.uid];
  if (!me) return;
  const toCall = Math.max(0, state.room.currentBet - me.currentBet);
  submitPlayerAction(toCall === 0 ? "check" : "call", toCall);
});

el.btnRaise.addEventListener("click", () => {
  const me = state.room?.players?.[state.user.uid];
  if (!me) return;
  const target = Math.floor(Number(el.raiseInput.value));
  const maxTotal = me.currentBet + me.chips;
  submitPlayerAction(target >= maxTotal ? "allin" : "raise", target);
});

el.raiseSlider.addEventListener("input", () => {
  el.raiseInput.value = el.raiseSlider.value;
  if (state.room) {
    el.btnRaise.textContent =
      state.room.currentBet === 0
        ? `Bet ${formatChips(el.raiseInput.value)}`
        : `Raise to ${formatChips(el.raiseInput.value)}`;
  }
});

el.raiseInput.addEventListener("input", () => {
  el.raiseSlider.value = el.raiseInput.value;
  if (state.room) {
    el.btnRaise.textContent =
      state.room.currentBet === 0
        ? `Bet ${formatChips(el.raiseInput.value)}`
        : `Raise to ${formatChips(el.raiseInput.value)}`;
  }
});

for (const btn of el.raisePresets) {
  btn.addEventListener("click", () => {
    const room = state.room;
    const me = room?.players?.[state.user.uid];
    if (!room || !me) return;

    const maxTotal = me.currentBet + me.chips;
    const minTotal = Math.min(maxTotal, Math.max(room.currentBet + room.minRaise, room.bigBlind));
    let val = minTotal;
    if (btn.dataset.raise === "half") {
      val = Math.min(maxTotal, Math.max(minTotal, room.currentBet + Math.floor(room.pot / 2)));
    } else if (btn.dataset.raise === "pot") {
      val = Math.min(maxTotal, Math.max(minTotal, room.currentBet + room.pot));
    } else if (btn.dataset.raise === "allin") {
      val = maxTotal;
    }
    el.raiseSlider.value = String(val);
    el.raiseInput.value = String(val);
    el.btnRaise.textContent =
      room.currentBet === 0 ? `Bet ${formatChips(val)}` : `Raise to ${formatChips(val)}`;
  });
}

el.btnRebuy.addEventListener("click", () => submitPlayerAction("rebuy", 0));

el.btnCopyInvite.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(el.inviteLinkInput.value);
    showToast("Invite link copied!");
  } catch {
    el.inviteLinkInput.select();
    document.execCommand("copy");
    showToast("Invite link copied!");
  }
});

el.btnStartVote.addEventListener("click", () => {
  if (state.myVoteActive) {
    withdrawEndRoomVote();
  } else {
    castEndRoomVote();
  }
});

el.btnVoteYes.addEventListener("click", () => castEndRoomVote());
el.btnVoteCancel.addEventListener("click", () => withdrawEndRoomVote());

// --- Boot Firebase ---
function init() {
  if (!isFirebaseConfigured()) {
    el.configBanner.hidden = false;
    showView("auth");
    return;
  }

  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);

  onAuthStateChanged(auth, async (user) => {
    state.user = user;
    if (!user) {
      clearRoomListeners();
      el.userChip.hidden = true;
      showView("auth");
      return;
    }

    el.userChip.hidden = false;
    el.userName.textContent = sanitizeDisplayName(user.displayName);
    el.userAvatar.src = sanitizePhotoURL(user.photoURL);
    el.userAvatar.hidden = !el.userAvatar.src;

    if (state.pendingInviteCode) {
      const code = state.pendingInviteCode;
      state.pendingInviteCode = null;
      el.inputJoinCode.value = code;
      try {
        await joinRoomByCode(code);
        return;
      } catch (err) {
        el.lobbyError.textContent = err.message;
        el.lobbyError.hidden = false;
      }
    }

    showView("lobby");
  });
}

init();
