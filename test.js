import { game, config, LEVELS, ITEMS } from './server.js';
import { BANKS } from './bank.js';

let failures = 0;
const check = (label, ok) => {
  console.log(ok ? 'PASS' : 'FAIL', label);
  if (!ok) failures++;
};
const REJECT = 'INVALID_MOVE';
const random = { Shuffle: (a) => [...a].sort(() => Math.random() - 0.5) };

// ---- The banks ----
{
  const keys = Object.keys(LEVELS);
  check('there are three levels worth 1, 2 and 3 points', keys.join() === 'basic,intermediate,advanced' && keys.map((k) => LEVELS[k].points).join() === '1,2,3');
  check('every level has a bank with enough idioms to make four answers', keys.every((k) => BANKS[k].length >= 10));
  check('every entry has an idiom, a meaning and an explanation', ITEMS.every((it) => it.idiom && it.meaning && it.explain.length > 20));
  check('no idiom is listed twice', new Set(ITEMS.map((i) => i.idiom.toLowerCase())).size === ITEMS.length);
  check('question ids are unique', new Set(ITEMS.map((i) => i.id)).size === ITEMS.length);
  check('within a level, no two idioms share a meaning (so the answers are never ambiguous)',
    keys.every((k) => new Set(BANKS[k].map((e) => e[1].toLowerCase())).size === BANKS[k].length));
  check('meanings are short enough to fit on a phone button', ITEMS.every((i) => i.meaning.length <= 70));
}

function newGame() {
  const ctx = { numPlayers: 16 };
  const G = game.setup({ ctx, random });
  const g = {
    G,
    play: (name, id, ...a) => game.moves[name].move({ G, ctx, playerID: id, random }, ...a),
    view: (id) => game.playerView({ G, ctx, playerID: id }),
    join: (...ids) => ids.forEach((id) => g.play('here', id)),
    right: () => G.q.correct,
    wrong: () => [0, 1, 2, 3].find((i) => i !== G.q.correct),
    timeUp: () => { G.endsAt = Date.now() - 1; },
    finish: () => { g.timeUp(); return g.play('endRound', '0', G.qNo); },
    resultsOver: () => { G.resultEndsAt = Date.now() - 1; },
  };
  return g;
}

// ---- Starting ----
{
  const g = newGame();
  check('the game waits for the first player', g.G.phase === 'lobby' && g.view(null).q === null);
  check('a spectator cannot start it', g.play('here', null) === REJECT && g.play('here', '16') === REJECT);
  g.join('3');
  check('one player is enough to begin', g.G.phase === 'question' && g.G.qNo === 1);
  g.join('5');
  check('more players joining later does not restart it', g.G.qNo === 1 && g.view(null).players.join() === '3,5');
}

// ---- A question ----
{
  const g = newGame();
  g.join('0', '1');
  const v = g.view('0');
  check('an idiom and four different meanings are shown', !!v.q.idiom && v.q.options.length === 4 && new Set(v.q.options).size === 4);
  check('the points for the level are shown', v.q.points === LEVELS[v.q.level].points);
  const text = JSON.stringify([g.view('0'), g.view('1'), g.view(null)]);
  check('nobody is told the right answer or the explanation yet',
    !('correct' in v.q) && !('explain' in v.q) && !text.includes(g.G.q.explain));
  const t = v.timer;
  check('the clock is sent as time left (about 20 seconds)', t.kind === 'question' && t.left > 19000 && t.left <= config.questionMs && !('endsAt' in v));
  check('one of the four options is the right meaning', g.G.q.options[g.G.q.correct] === ITEMS.find((i) => i.id === g.G.q.id).meaning);
  check('the wrong options are meanings of other idioms of the same level',
    g.G.q.options.every((o) => ITEMS.some((i) => i.meaning === o && i.level === g.G.q.level)));
}

// ---- Answering ----
{
  const g = newGame();
  g.join('0', '1', '2');
  check('a spectator cannot answer', g.play('answer', null, 0) === REJECT);
  check('bad answers are rejected', g.play('answer', '0', 4) === REJECT && g.play('answer', '0', -1) === REJECT && g.play('answer', '0', '1') === REJECT);
  g.play('answer', '0', g.wrong());
  check('an answer is recorded', g.G.answers['0'] !== undefined && g.view('0').myAnswer === g.wrong());
  check('answers cannot be changed', g.play('answer', '0', g.right()) === REJECT);
  check('everyone can see who has answered', g.view('1').answered.join() === '0');
  check('...but not what they chose', g.view('1').myAnswer === null && g.view(null).result === null && !JSON.stringify(g.view('1')).includes('"answers"'));
  check('a player who joins late can still answer', g.play('answer', '9', g.right()) !== REJECT && g.view(null).players.includes('9'));
  g.timeUp();
  check('answers after the time is up are rejected', g.play('answer', '1', 0) === REJECT);
}

// ---- The end of a question ----
{
  const g = newGame();
  g.join('0', '1');
  check('the question cannot be ended early', g.play('endRound', '0', 1) === REJECT);
  g.play('answer', '0', g.right());
  check('...while someone has not answered', g.play('endRound', '1', 1) === REJECT);
  g.play('answer', '1', g.wrong());
  check('it ends early once every player has answered', g.play('endRound', '1', 1) !== REJECT && g.G.phase === 'results');
}
{
  const g = newGame();
  g.join('0', '1');
  g.timeUp();
  check('a spectator cannot end it', g.play('endRound', null, 1) === REJECT);
  check('the wrong question number is rejected', g.play('endRound', '0', 7) === REJECT);
  g.play('endRound', '0', 1);
  check('any player can end it once time is up', g.G.phase === 'results');
  check('a repeated request is ignored', g.play('endRound', '1', 1) === REJECT);
}

// ---- Scoring and the result ----
for (const level of ['basic', 'intermediate', 'advanced']) {
  const g = newGame();
  g.G.levels = { basic: level === 'basic', intermediate: level === 'intermediate', advanced: level === 'advanced' };
  g.join('0', '1', '2');
  check(`the ${level} question comes from the ${level} bank`, g.G.q.level === level);
  g.play('answer', '0', g.right());
  g.play('answer', '1', g.wrong());
  g.finish();
  check(`${level}: a right answer scores ${LEVELS[level].points}, a wrong or missing one scores nothing`,
    g.G.scores['0'] === LEVELS[level].points && g.G.scores['1'] === 0 && g.G.scores['2'] === 0);
}
{
  const g = newGame();
  g.join('0', '1');
  const item = ITEMS.find((i) => i.id === g.G.q.id);
  g.play('answer', '0', g.right());
  g.play('answer', '1', g.wrong());
  g.finish();
  const v = g.view('1');
  check('the result shows the right answer, with its plain-word explanation', v.q.correct === g.G.q.correct && v.q.meaning === item.meaning && v.q.explain === item.explain);
  check('and what everyone chose, and who scored', v.result.answers['1'] === g.wrong() && v.result.gains['0'] === LEVELS[item.level].points && !('1' in v.result.gains));
  check('the spectator sees it too', g.view(null).q.explain === item.explain);
  check('a result clock of 10 seconds runs', v.timer.kind === 'results' && v.timer.left > 9000 && v.timer.left <= config.resultsMs && v.hold === null);
  check('no more answers once the result is up', g.play('answer', '0', 0) === REJECT);
}

// ---- Moving on ----
{
  const g = newGame();
  g.join('0', '1');
  g.play('answer', '0', g.right());
  g.finish();
  check('the next question waits for the result to finish', g.play('next', '0', 1) === REJECT);
  g.resultsOver();
  check('the wrong question number is rejected', g.play('next', '0', 4) === REJECT);
  check('a spectator cannot move it on', g.play('next', null, 1) === REJECT);
  const first = g.G.q.id;
  g.play('next', '1', 1);
  check('after 10 seconds the next question appears', g.G.phase === 'question' && g.G.qNo === 2 && g.G.q.id !== first);
  check('with a fresh clock and no answers', g.G.answers['0'] === undefined && g.view('0').timer.left > 19000);
  check('a repeated "next" is ignored', g.play('next', '0', 1) === REJECT);
  check('scores carry on', g.G.scores['0'] > 0);
}

// ---- Pausing the result ----
{
  const g = newGame();
  g.join('0', '1');
  g.play('answer', '0', g.right());
  check('cannot pause during a question', g.play('pause', '0') === REJECT);
  g.finish();
  check('a spectator cannot pause', g.play('pause', null) === REJECT);
  g.play('pause', '1');
  check('any player can pause the result', g.G.hold === 'pause' && g.view('0').hold === 'pause');
  check('the paused clock is sent frozen', g.view(null).timer.frozen === true && g.view(null).timer.left > 8000);
  const left = g.view(null).timer.left;
  g.G.resultEndsAt = Date.now() - 60000; // the real clock would have run out long ago
  check('nothing moves on while paused', g.play('next', '0', 1) === REJECT);
  check('pausing twice does nothing', g.play('pause', '0') === REJECT);
  check('only a pause can be resumed', newGame().play('resume', '0') === REJECT);
  g.play('resume', '0');
  const after = g.view(null).timer;
  check('resuming carries on with the time that was left', g.view(null).hold === null && !after.frozen && Math.abs(after.left - left) < 100);
  check('and gives the clock a new id so screens restart it', after.id !== 'r1.0');
  g.resultsOver();
  g.play('next', '0', 1);
  check('then it moves on as normal', g.G.phase === 'question');
}

// ---- Nobody answered ----
{
  const g = newGame();
  g.join('0', '1');
  g.finish();
  check('with no answers the game stops at the result', g.G.phase === 'results' && g.view(null).hold === 'stalled' && g.view(null).timer === null);
  check('nobody scored', g.G.scores['0'] === 0 && g.G.scores['1'] === 0);
  g.resultsOver();
  check('it does not carry on by itself', g.play('pause', '0') === REJECT);
  const qNo = g.G.qNo;
  check('a spectator cannot press continue', g.play('next', null, qNo) === REJECT);
  g.G.resultEndsAt = Date.now() + 60000;
  g.play('next', '1', qNo);
  check('any player can press Continue straight away', g.G.phase === 'question' && g.G.qNo === qNo + 1);
}

// ---- The levels ----
{
  const g = newGame();
  g.join('0');
  check('Basic is ticked to start with', g.view('0').levels.basic === true && g.view('0').active.join() === 'basic');
  check('a bad level or value is rejected', g.play('setLevel', '0', 'expert', true) === REJECT && g.play('setLevel', '0', 'basic', 'yes') === REJECT);
  check('a spectator cannot change levels', g.play('setLevel', null, 'advanced', true) === REJECT);
  g.play('setLevel', '0', 'advanced', true);
  check('any player can tick a level', g.view('0').levels.advanced === true && g.view('0').active.join() === 'basic,advanced');
  check('the question already showing is not changed', g.G.q.level === 'basic');
  g.play('setLevel', '0', 'basic', false);
  g.play('setLevel', '0', 'advanced', true);
  g.play('answer', '0', 0);
  g.finish();
  g.resultsOver();
  g.play('next', '0', 1);
  check('the change applies when the next question is shown', g.G.q.level === 'advanced');
  g.play('setLevel', '0', 'advanced', false);
  check('with nothing ticked, the questions are Basic', g.view('0').levels.advanced === false && g.view('0').active.join() === 'basic');
  g.play('answer', '0', 0); g.finish(); g.resultsOver(); g.play('next', '0', 2);
  check('...and the next question really is Basic', g.G.q.level === 'basic');
  g.play('setLevel', '0', 'basic', true);
  g.play('setLevel', '0', 'intermediate', true);
  g.play('setLevel', '0', 'advanced', true);
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    seen.add(g.G.q.level);
    g.play('answer', '0', 0); g.finish(); g.resultsOver(); g.play('next', '0', g.G.qNo);
  }
  check('with all three ticked, questions come from all three banks', seen.size === 3);
  check('the number of questions left in each level is shown', g.view('0').left.basic + g.view('0').left.intermediate + g.view('0').left.advanced === ITEMS.length - g.G.used.length);
}

// ---- Never twice, and the end ----
{
  const g = newGame();
  g.G.levels = { basic: true, intermediate: false, advanced: false };
  g.join('0');
  const n = ITEMS.filter((i) => i.level === 'basic').length;
  const asked = [g.G.q.id];
  for (let i = 1; i < n; i++) {
    g.play('answer', '0', g.right()); g.finish(); g.resultsOver(); g.play('next', '0', g.G.qNo);
    asked.push(g.G.q.id);
  }
  check('every question in the level is asked once', asked.length === n && new Set(asked).size === n);
  g.play('answer', '0', g.right()); g.finish(); g.resultsOver(); g.play('next', '0', g.G.qNo);
  check('the game ends when the questions run out', g.G.phase === 'done' && g.view('0').q === null && g.view('0').available === 0);
  check('the final scores are kept', g.view(null).scores['0'] === n);
  check('"keep playing" is not offered when nothing is left', g.play('keepPlaying', '0') === REJECT);
  g.play('setLevel', '0', 'intermediate', true);
  check('ticking another level makes more questions available', g.view('0').available > 0);
  g.play('keepPlaying', '0');
  check('and the game carries on, with no repeats', g.G.phase === 'question' && !asked.includes(g.G.q.id) && g.G.q.level === 'intermediate');
}
{
  const g = newGame();
  g.G.levels = { basic: true, intermediate: false, advanced: false };
  g.join('0', '1');
  g.G.used = ITEMS.filter((i) => i.level === 'basic').slice(1).map((i) => i.id); // one question left
  g.play('answer', '0', g.right()); g.finish(); g.resultsOver(); g.play('next', '0', 1);
  g.play('answer', '0', g.right()); g.finish(); g.resultsOver(); g.play('next', '0', 2);
  check('the game is over', g.G.phase === 'done');
  check('only the finished game can be restarted', newGame().play('playAgain', '0') === REJECT);
  g.play('playAgain', '1');
  check('play again starts fresh: scores, used questions and numbering', g.G.phase === 'question' && g.G.qNo === 1 && g.G.used.length === 1 && g.G.scores['0'] === 0);
}

// ---- Coming and going ----
{
  const g = newGame();
  g.join('0', '1', '2');
  g.play('answer', '1', g.right());
  g.finish();
  check('a player has a score', g.view(null).scores['1'] > 0);
  g.play('leave', '1');
  check('a player who leaves is taken off the board', !g.view(null).players.includes('1') && g.view(null).scores['1'] === undefined);
  check('a spectator cannot leave', g.play('leave', null) === REJECT);
  g.resultsOver();
  g.play('next', '0', 1);
  g.join('1');
  check('whoever sits in that seat next starts on zero', g.view('1').scores['1'] === 0);
  const g2 = newGame();
  g2.join('0');
  g2.play('leave', '0');
  g2.join('4');
  check('the game carries on when everyone has left and someone new arrives', g2.G.phase === 'question' && g2.view(null).players.join() === '4');
  g2.timeUp(); g2.play('endRound', '4', 1);
  check('...and if nobody answered the old question, it waits for Continue', g2.G.hold === 'stalled');
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
