import { LEVELS, ITEMS } from './bank.js';

export { LEVELS, ITEMS };

const INVALID = 'INVALID_MOVE';

// Timings and options (the tests change these)
export const config = {
  questionMs: 20000, // time to answer
  resultsMs: 10000, // how long the result is shown
  endWhenAllAnswered: true, // finish a question early once every player has answered
};

const LEVEL_KEYS = Object.keys(LEVELS);

// ---------- helpers ----------
const isSeat = (G, id) => typeof id === 'string' && /^\d+$/.test(id) && Number(id) < G.seats;

// A player is "in the game" from the moment their phone first says so
function touch(G, id) {
  if (!isSeat(G, id)) return false;
  if (!G.players.includes(id)) G.players.push(id);
  if (G.scores[id] === undefined) G.scores[id] = 0;
  return true;
}

// The levels that questions come from. If nothing is ticked, it is Basic.
const activeLevels = (G) => {
  const on = LEVEL_KEYS.filter((k) => G.levels[k]);
  return on.length ? on : ['basic'];
};
const unused = (G, levels) => ITEMS.filter((it) => levels.includes(it.level) && !G.used.includes(it.id));
const allAnswered = (G) => G.players.length > 0 && G.players.every((id) => G.answers[id] !== undefined);

// Picks the next question from the levels that are ticked right now, and shows it.
// (So a change to the levels takes effect on the next question, not the current one.)
function startQuestion(G, random) {
  const pool = unused(G, activeLevels(G));
  if (pool.length === 0) {
    G.phase = 'done';
    G.q = null;
    return;
  }
  const item = random.Shuffle(pool)[0];
  // The wrong answers are the meanings of other idioms of the same level
  let others = ITEMS.filter((it) => it.level === item.level && it.id !== item.id);
  if (others.length < 3) others = ITEMS.filter((it) => it.id !== item.id);
  const wrong = random.Shuffle(others).slice(0, 3).map((it) => it.meaning);
  const options = random.Shuffle([item.meaning, ...wrong]);
  G.q = {
    id: item.id,
    level: item.level,
    idiom: item.idiom,
    options,
    correct: options.indexOf(item.meaning),
    explain: item.explain,
  };
  G.used.push(item.id);
  G.qNo += 1;
  G.answers = {};
  G.result = null;
  G.hold = null;
  G.endsAt = Date.now() + config.questionMs;
  G.phase = 'question';
}

// Marks the answers and shows the result
function finishQuestion(G) {
  const pts = LEVELS[G.q.level].points;
  const gains = {};
  for (const id of Object.keys(G.answers)) {
    if (G.answers[id] === G.q.correct) {
      gains[id] = pts;
      G.scores[id] = (G.scores[id] || 0) + pts;
    }
  }
  G.result = { answers: { ...G.answers }, gains };
  G.phase = 'results';
  G.tv = 0;
  G.resultEndsAt = Date.now() + config.resultsMs;
  // Nobody answered: wait here until somebody presses Continue
  G.hold = Object.keys(G.answers).length === 0 ? 'stalled' : null;
}

export const game = {
  name: 'idiom-quiz',
  // Open room: 16 seats, filled as people arrive (the platform's single "Start" button)
  minPlayers: 16,
  maxPlayers: 16,

  turn: { activePlayers: { all: null } },

  setup: ({ ctx }) => ({
    phase: 'lobby', // lobby -> question -> results -> question -> ... -> done
    seats: ctx.numPlayers,
    players: [], // seats that are in the game
    scores: {},
    levels: { basic: true, intermediate: false, advanced: false },
    used: [], // ids of questions already asked this game
    qNo: 0,
    q: null,
    answers: {},
    result: null,
    endsAt: null,
    resultEndsAt: null,
    hold: null, // null | 'pause' (a player paused) | 'stalled' (nobody answered)
    pausedLeft: 0,
    tv: 0, // counts pauses and resumes, so the screens restart their clocks
  }),

  moves: {
    // A phone saying it is here. The first one starts the game.
    here: {
      client: false,
      move: ({ G, playerID, random }) => {
        if (!touch(G, playerID)) return INVALID;
        if (G.phase === 'lobby') startQuestion(G, random);
      },
    },

    // Tick or untick a level. Takes effect from the next question.
    setLevel: {
      client: false,
      move: ({ G, playerID }, level, on) => {
        if (!touch(G, playerID)) return INVALID;
        if (!LEVEL_KEYS.includes(level) || typeof on !== 'boolean') return INVALID;
        G.levels[level] = on;
      },
    },

    // One answer each, and it cannot be changed
    answer: {
      client: false,
      move: ({ G, playerID }, index) => {
        if (G.phase !== 'question' || !touch(G, playerID)) return INVALID;
        if (Date.now() >= G.endsAt || G.answers[playerID] !== undefined) return INVALID;
        if (!Number.isInteger(index) || index < 0 || index >= G.q.options.length) return INVALID;
        G.answers[playerID] = index;
      },
    },

    // Any player can end the question once time is up (or everyone has answered)
    endRound: {
      client: false,
      move: ({ G, playerID }, qNo) => {
        if (G.phase !== 'question' || !touch(G, playerID) || qNo !== G.qNo) return INVALID;
        const timeUp = Date.now() >= G.endsAt;
        const everyone = config.endWhenAllAnswered && allAnswered(G);
        if (!timeUp && !everyone) return INVALID;
        finishQuestion(G);
      },
    },

    // Pause and resume the countdown while the result is on screen
    pause: {
      client: false,
      move: ({ G, playerID }) => {
        if (G.phase !== 'results' || G.hold !== null || !touch(G, playerID)) return INVALID;
        const left = G.resultEndsAt - Date.now();
        if (left <= 0) return INVALID;
        G.hold = 'pause';
        G.pausedLeft = left;
        G.tv += 1;
      },
    },
    resume: {
      client: false,
      move: ({ G, playerID }) => {
        if (G.phase !== 'results' || G.hold !== 'pause' || !touch(G, playerID)) return INVALID;
        G.hold = null;
        G.resultEndsAt = Date.now() + G.pausedLeft;
        G.tv += 1;
      },
    },

    // On to the next question. Normally this happens by itself when the result has
    // been shown; if nobody answered, someone has to press Continue.
    next: {
      client: false,
      move: ({ G, playerID, random }, qNo) => {
        if (G.phase !== 'results' || !touch(G, playerID) || qNo !== G.qNo) return INVALID;
        if (G.hold === 'pause') return INVALID;
        if (G.hold === null && Date.now() < G.resultEndsAt) return INVALID;
        startQuestion(G, random);
      },
    },

    // The questions in the ticked levels have run out. Tick another level to keep going.
    keepPlaying: {
      client: false,
      move: ({ G, playerID, random }) => {
        if (G.phase !== 'done' || !touch(G, playerID)) return INVALID;
        if (unused(G, activeLevels(G)).length === 0) return INVALID;
        startQuestion(G, random);
      },
    },

    // A fresh game: scores and the list of used questions start again
    playAgain: {
      client: false,
      move: ({ G, playerID, random }) => {
        if (G.phase !== 'done' || !touch(G, playerID)) return INVALID;
        G.used = [];
        G.qNo = 0;
        for (const id of G.players) G.scores[id] = 0;
        startQuestion(G, random);
      },
    },

    // A player leaving takes their score with them, so the next person to sit in
    // that seat starts from nothing
    leave: {
      client: false,
      move: ({ G, playerID }) => {
        if (!isSeat(G, playerID)) return INVALID;
        G.players = G.players.filter((id) => id !== playerID);
        delete G.scores[playerID];
        delete G.answers[playerID];
      },
    },
  },

  // The right answer and the explanation are sent only once the question is over.
  playerView: ({ G, playerID }) => {
    const now = Date.now();
    const isPlayer = playerID !== null && playerID !== undefined && isSeat(G, playerID);
    const levels = activeLevels(G);

    let timer = null;
    if (G.phase === 'question') {
      timer = { id: `q${G.qNo}`, kind: 'question', left: Math.max(0, G.endsAt - now), frozen: false };
    } else if (G.phase === 'results' && G.hold !== 'stalled') {
      timer = G.hold === 'pause'
        ? { id: `r${G.qNo}.${G.tv}`, kind: 'results', left: G.pausedLeft, frozen: true }
        : { id: `r${G.qNo}.${G.tv}`, kind: 'results', left: Math.max(0, G.resultEndsAt - now), frozen: false };
    }

    let q = null;
    if (G.phase === 'question' || G.phase === 'results') {
      q = {
        idiom: G.q.idiom,
        level: G.q.level,
        points: LEVELS[G.q.level].points,
        options: G.q.options,
      };
      if (G.phase === 'results') {
        q.correct = G.q.correct;
        q.meaning = G.q.options[G.q.correct];
        q.explain = G.q.explain;
      }
    }

    // How many questions are left in each level
    const left = Object.fromEntries(LEVEL_KEYS.map((k) => [k, unused(G, [k]).length]));

    return {
      phase: G.phase,
      you: isPlayer ? playerID : null,
      players: G.players,
      scores: G.scores,
      qNo: G.qNo,
      levelInfo: LEVELS, // names and points, for the checkboxes
      levels: G.levels, // what is ticked
      active: levels, // what questions will really come from (Basic if nothing is ticked)
      left,
      available: unused(G, levels).length,
      q,
      answered: Object.keys(G.answers), // who has answered (never what they chose, until the result)
      myAnswer: isPlayer && G.answers[playerID] !== undefined ? G.answers[playerID] : null,
      everyoneAnswered: G.phase === 'question' && allAnswered(G),
      result: G.phase === 'results' ? G.result : null,
      hold: G.phase === 'results' ? G.hold : null,
      timer,
    };
  },
};
