/**
 * Pure Texas Hold'em Poker Engine (no DOM, no Firebase dependencies)
 * - Cryptographic Fisher-Yates shuffle
 * - 5-to-7 card Texas Hold'em hand evaluator
 * - Side-pot-safe showdown distribution
 * - Casino chip denomination breakdown
 */

export const SUITS = [
  { key: "spades", symbol: "♠", name: "Spades", color: "black" },
  { key: "hearts", symbol: "♥", name: "Hearts", color: "red" },
  { key: "diamonds", symbol: "♦", name: "Diamonds", color: "red" },
  { key: "clubs", symbol: "♣", name: "Clubs", color: "black" },
];

export const RANKS = [
  { value: 2, label: "2", word: "Two" },
  { value: 3, label: "3", word: "Three" },
  { value: 4, label: "4", word: "Four" },
  { value: 5, label: "5", word: "Five" },
  { value: 6, label: "6", word: "Six" },
  { value: 7, label: "7", word: "Seven" },
  { value: 8, label: "8", word: "Eight" },
  { value: 9, label: "9", word: "Nine" },
  { value: 10, label: "10", word: "Ten" },
  { value: 11, label: "J", word: "Jack" },
  { value: 12, label: "Q", word: "Queen" },
  { value: 13, label: "K", word: "King" },
  { value: 14, label: "A", word: "Ace" },
];

export function createShuffledDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      // Strictly 5 keys (matches firestore.rules card.size() <= 6)
      deck.push({
        rank: rank.value,
        label: rank.label,
        suit: suit.key,
        symbol: suit.symbol,
        color: suit.color,
      });
    }
  }

  const buf = new Uint32Array(1);
  for (let i = deck.length - 1; i > 0; i--) {
    const maxValid = Math.floor(0xffffffff / (i + 1)) * (i + 1);
    let r;
    do {
      crypto.getRandomValues(buf);
      r = buf[0];
    } while (r >= maxValid);
    const j = r % (i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export function generateRoomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // avoids 0/O/1/I ambiguity
  const buf = new Uint8Array(6);
  crypto.getRandomValues(buf);
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += alphabet[buf[i] % alphabet.length];
  }
  return code;
}

export function formatChips(amount) {
  return Number(amount || 0).toLocaleString("en-US");
}

export function breakdownCasinoChips(amount) {
  let remaining = Math.max(0, Math.floor(Number(amount || 0)));
  const denoms = [
    { value: 1000, label: "1K", cls: "chip-gold" },
    { value: 500, label: "500", cls: "chip-black" },
    { value: 100, label: "100", cls: "chip-green" },
    { value: 25, label: "25", cls: "chip-red" },
    { value: 10, label: "10", cls: "chip-white" },
  ];
  return denoms.map((d) => {
    const count = Math.floor(remaining / d.value);
    remaining -= count * d.value;
    return { ...d, count };
  });
}

// --- 5-to-7 Card Hand Evaluator ---
function rankNamePlural(val) {
  const map = {
    14: "Aces",
    13: "Kings",
    12: "Queens",
    11: "Jacks",
    10: "Tens",
    9: "Nines",
    8: "Eights",
    7: "Sevens",
    6: "Sixes",
    5: "Fives",
    4: "Fours",
    3: "Threes",
    2: "Twos",
  };
  return map[val] || String(val);
}

function rankNameSingle(val) {
  const found = RANKS.find((r) => r.value === val);
  return found ? found.word : String(val);
}

export function evaluateFiveCards(cards) {
  const ranks = cards.map((c) => c.rank).sort((a, b) => b - a);
  const isFlush = cards.every((c) => c.suit === cards[0].suit);

  const freqMap = new Map();
  for (const r of ranks) {
    freqMap.set(r, (freqMap.get(r) || 0) + 1);
  }

  const groups = Array.from(freqMap.entries()).sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1];
    return b[0] - a[0];
  });

  let isStraight = false;
  let straightHigh = ranks[0];
  if (groups.length === 5) {
    if (ranks[0] - ranks[4] === 4) {
      isStraight = true;
      straightHigh = ranks[0];
    } else if (
      ranks[0] === 14 &&
      ranks[1] === 5 &&
      ranks[2] === 4 &&
      ranks[3] === 3 &&
      ranks[4] === 2
    ) {
      isStraight = true;
      straightHigh = 5;
    }
  }

  let category = 0;
  let tiebreakers = ranks;
  let detail = "";

  if (isStraight && isFlush) {
    if (straightHigh === 14) {
      category = 9;
      tiebreakers = [14];
      detail = "Royal Flush";
    } else {
      category = 8;
      tiebreakers = [straightHigh];
      detail = `Straight Flush, ${rankNameSingle(straightHigh)}-high`;
    }
  } else if (groups[0][1] === 4) {
    category = 7;
    tiebreakers = [groups[0][0], groups[1][0]];
    detail = `Four of a Kind, ${rankNamePlural(groups[0][0])}`;
  } else if (groups[0][1] === 3 && groups[1][1] === 2) {
    category = 6;
    tiebreakers = [groups[0][0], groups[1][0]];
    detail = `Full House, ${rankNamePlural(groups[0][0])} full of ${rankNamePlural(groups[1][0])}`;
  } else if (isFlush) {
    category = 5;
    tiebreakers = ranks;
    detail = `Flush, ${rankNameSingle(ranks[0])}-high`;
  } else if (isStraight) {
    category = 4;
    tiebreakers = [straightHigh];
    detail = `Straight, ${rankNameSingle(straightHigh)}-high`;
  } else if (groups[0][1] === 3) {
    category = 3;
    tiebreakers = [groups[0][0], groups[1][0], groups[2][0]];
    detail = `Three of a Kind, ${rankNamePlural(groups[0][0])}`;
  } else if (groups[0][1] === 2 && groups[1][1] === 2) {
    category = 2;
    tiebreakers = [groups[0][0], groups[1][0], groups[2][0]];
    detail = `Two Pair, ${rankNamePlural(groups[0][0])} & ${rankNamePlural(groups[1][0])}`;
  } else if (groups[0][1] === 2) {
    category = 1;
    tiebreakers = [groups[0][0], groups[1][0], groups[2][0], groups[3][0]];
    detail = `Pair of ${rankNamePlural(groups[0][0])}`;
  } else {
    category = 0;
    tiebreakers = ranks;
    detail = `High Card, ${rankNameSingle(ranks[0])}`;
  }

  let score = category;
  for (let i = 0; i < 5; i++) {
    score = score * 16 + (tiebreakers[i] || 0);
  }

  return { category, detail, score };
}

export function evaluateBestHand(cards) {
  if (!cards || cards.length < 5) return null;
  let best = null;
  const n = cards.length;
  for (let a = 0; a < n - 4; a++) {
    for (let b = a + 1; b < n - 3; b++) {
      for (let c = b + 1; c < n - 2; c++) {
        for (let d = c + 1; d < n - 1; d++) {
          for (let e = d + 1; e < n; e++) {
            const res = evaluateFiveCards([
              cards[a],
              cards[b],
              cards[c],
              cards[d],
              cards[e],
            ]);
            if (!best || res.score > best.score) {
              best = res;
            }
          }
        }
      }
    }
  }
  return best;
}

/**
 * Side-pot-safe showdown settlement.
 * Returns { payouts: { [uid]: int }, winners: [uid...], rankings: { [uid]: detail } }
 */
export function settleShowdown(playersMap, seatOrder, communityCards, playerHandsMap) {
  const payouts = {};
  const rankings = {};
  const scores = {};

  for (const uid of seatOrder) {
    payouts[uid] = 0;
    const p = playersMap[uid];
    if (!p || p.folded) continue;
    const hole = playerHandsMap[uid];
    if (hole && hole.length === 2 && communityCards.length === 5) {
      const ev = evaluateBestHand([...hole, ...communityCards]);
      if (ev) {
        scores[uid] = ev.score;
        rankings[uid] = ev.detail;
      }
    }
  }

  // Build side pots from unique contribution levels
  const contributors = seatOrder
    .map((uid) => ({
      uid,
      contrib: playersMap[uid]?.handContribution || 0,
      folded: Boolean(playersMap[uid]?.folded),
    }))
    .filter((c) => c.contrib > 0);

  const levels = Array.from(new Set(contributors.map((c) => c.contrib))).sort(
    (a, b) => a - b
  );

  let prevLevel = 0;
  for (const level of levels) {
    const slice = level - prevLevel;
    const involved = contributors.filter((c) => c.contrib >= level);
    const potSlice = slice * involved.length;
    const eligible = involved.filter((c) => !c.folded && scores[c.uid] !== undefined);

    if (eligible.length > 0 && potSlice > 0) {
      const bestScore = Math.max(...eligible.map((e) => scores[e.uid]));
      const sliceWinners = eligible.filter((e) => scores[e.uid] === bestScore);
      const share = Math.floor(potSlice / sliceWinners.length);
      let remainder = potSlice - share * sliceWinners.length;

      for (const w of sliceWinners) {
        payouts[w.uid] += share + (remainder > 0 ? 1 : 0);
        if (remainder > 0) remainder -= 1;
      }
    }
    prevLevel = level;
  }

  const winners = Object.keys(payouts).filter((uid) => payouts[uid] > 0);
  return { payouts, winners, rankings };
}
