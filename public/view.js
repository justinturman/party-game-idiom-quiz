(function () {
  const root = document.getElementById('root');
  const LETTERS = ['A', 'B', 'C', 'D'];
  const COLORS = ['#ef5350', '#42a5f5', '#66bb6a', '#ffa726'];

  // Anything players typed (their names) is escaped before it goes into the page
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const send = (name, ...args) => parent.postMessage({ type: 'move', name, args }, '*');
  const nm = (names, id) => esc((names && names[id]) || `Player ${Number(id) + 1}`);
  const $ = (id) => document.getElementById(id);
  const put = (el, html) => { if (el && el.__h !== html) { el.__h = html; el.innerHTML = html; } };

  let last = null; // latest message from the platform
  let myID = null; // this phone's seat, remembered from its own screen
  let layoutKey = null;
  let nudgeAt = 0;
  let hereAt = 0;
  let leaving = null; // set once this player is on their way out
  const deadlines = {}; // timer id -> local time when it ends

  // ---------- clocks ----------
  // The server sends "time left". We turn it into a local deadline the first time
  // we see each timer.
  function track(S) {
    if (S.timer && !S.timer.frozen && deadlines[S.timer.id] === undefined) deadlines[S.timer.id] = Date.now() + S.timer.left;
  }
  function remaining() {
    if (!last) return null;
    const t = last.state.G.timer;
    if (!t) return null;
    if (t.frozen) return t.left;
    return deadlines[t.id] === undefined ? null : deadlines[t.id] - Date.now();
  }

  // ---------- sending moves, and resending them until the server's state shows they landed ----------
  // (the room can refuse a move when it is busy, and the platform does not try again)
  const intents = {};
  function want(key, name, args, until, sticky) {
    const S = last.state.G;
    intents[key] = { name, args, until, sticky: !!sticky, qNo: S.qNo, phase: S.phase, at: 0, tries: 0 };
    pump();
  }
  function pump() {
    if (!last) return;
    const S = last.state.G;
    for (const [key, i] of Object.entries(intents)) {
      const stale = !i.sticky && (S.qNo !== i.qNo || S.phase !== i.phase);
      if (stale || i.until(S) || i.tries >= 6) delete intents[key];
      else if (Date.now() - i.at >= 900) {
        i.at = Date.now();
        i.tries++;
        send(i.name, ...i.args);
      }
    }
  }

  // ---------- leaving ----------
  // The platform asks us when a player taps Leave. We always answer "leave-veto" so
  // that we decide. We tell the server (so the player's score goes with them and the
  // next person to take the seat starts on zero), then tell the platform "leave".
  function onLeaving() {
    parent.postMessage({ type: 'leave-veto' }, '*');
    if (leaving) return;
    if (!last || myID === null) {
      parent.postMessage({ type: 'leave' }, '*');
      return;
    }
    leaving = { at: Date.now(), sentAt: 0, done: false };
    for (const k of Object.keys(intents)) delete intents[k];
    pumpLeave();
  }
  function pumpLeave() {
    if (!leaving || leaving.done || !last) return;
    const S = last.state.G;
    if (!S.players.includes(myID) || Date.now() - leaving.at > 2500) {
      leaving.done = true;
      parent.postMessage({ type: 'leave' }, '*');
      return;
    }
    if (Date.now() - leaving.sentAt > 700) {
      leaving.sentAt = Date.now();
      send('leave');
    }
  }

  // ---------- pieces shared by the TV and the phones ----------
  const levelName = (S, k) => (S.levelInfo[k] ? S.levelInfo[k].label : k);

  function headerHTML(S) {
    const q = S.q;
    return `<span>Idiom Quiz${S.qNo ? ` · Question ${S.qNo}` : ''}</span>
      ${q ? `<span class="badge ${esc(q.level)}">${esc(levelName(S, q.level))} · ${q.points} ${q.points === 1 ? 'point' : 'points'}</span>` : '<span></span>'}
      <span class="clk"></span>`;
  }

  function chipsHTML(S, names) {
    const ids = [...S.players].sort((a, b) => (S.scores[b] || 0) - (S.scores[a] || 0));
    if (!ids.length) return '';
    return `<div class="chips">${ids.map((id) => {
      const answered = S.phase === 'question' && S.answered.includes(id);
      const gain = S.phase === 'results' && S.result ? S.result.gains[id] : 0;
      return `<div class="chip${id === myID ? ' me' : ''}${answered ? ' done' : ''}">${nm(names, id)}: <b>${S.scores[id] || 0}</b>${answered ? ' ✓' : ''}${gain ? ` <span class="gain">+${gain}</span>` : ''}</div>`;
    }).join('')}</div>`;
  }

  // The four answers. In a question they are plain; in a result the right one is green
  // and everyone's choices are shown.
  function optionsHTML(S, names, asButtons) {
    const q = S.q;
    const results = S.phase === 'results';
    const locked = S.myAnswer !== null || S.phase !== 'question' || !asButtons;
    return q.options.map((text, i) => {
      let cls = '';
      let who = '';
      if (results) {
        cls = i === q.correct ? ' right' : S.you !== null && S.myAnswer === i ? ' wrong' : ' faded';
        const chose = Object.keys(S.result.answers).filter((id) => S.result.answers[id] === i);
        who = chose.map((id) => nm(names, id)).join(', ');
      } else if (S.myAnswer === i) {
        cls = ' sel';
      }
      const inner = `<b class="badge2" style="background:${COLORS[i]}">${LETTERS[i]}</b><span>${esc(text)}</span><span class="who">${who}</span>`;
      return asButtons
        ? `<button class="opt${cls}" data-opt="${i}" ${locked ? 'disabled' : ''}>${inner}</button>`
        : `<div class="opt${cls}">${inner}</div>`;
    }).join('');
  }

  function explainHTML(S) {
    const q = S.q;
    return `<p>✅ <b>${esc(q.idiom)}</b> means: <span class="good">${esc(q.meaning)}</span></p><p>💡 ${esc(q.explain)}</p>`;
  }

  function answeredText(S) {
    return `${S.answered.length} of ${S.players.length} ${S.players.length === 1 ? 'player has' : 'players have'} answered`;
  }

  function finalHTML(S, names) {
    const ids = [...S.players].sort((a, b) => (S.scores[b] || 0) - (S.scores[a] || 0));
    const top = ids.length ? S.scores[ids[0]] : 0;
    const winners = ids.filter((id) => S.scores[id] === top && top > 0);
    return `<div class="win"><h1>🎉 That was every idiom!</h1>
      <p>${winners.length ? `🏆 ${winners.map((id) => nm(names, id)).join(' & ')} ${winners.length > 1 ? 'share the win' : 'wins'} with ${top}.` : 'Thanks for playing!'}</p>
      <p class="dim">There are no more questions in the levels you picked.</p></div>`;
  }

  // ====================================================
  //  TV (and a phone showing the TV)
  // ====================================================
  function tvScreen(S, names) {
    if (layoutKey !== 'tv') {
      layoutKey = 'tv';
      root.innerHTML = `<div id="hdr" class="hdr"></div><div id="banner"></div><div id="idiom" class="idiom"></div>
        <div id="opts" class="opts tvopts"></div><div id="explain"></div><div id="levels"></div><div id="scores"></div>`;
    }
    const waiting = S.phase === 'lobby';
    put($('hdr'), headerHTML(S));
    put($('idiom'), S.q ? esc(S.q.idiom) : waiting ? 'Getting ready…' : '');
    put($('opts'), S.q ? optionsHTML(S, names, false) : '');
    put($('explain'), S.phase === 'results' ? `<div class="explain">${explainHTML(S)}</div>` : '');

    let banner = '';
    if (S.phase === 'question') banner = `<p class="dim">${answeredText(S)}</p>`;
    else if (S.hold === 'pause') banner = '<div class="banner">⏸ Paused. Anyone can press Resume on their phone.</div>';
    else if (S.hold === 'stalled') banner = '<div class="banner">😴 Nobody answered, so the game is paused. Anyone can press Continue on their phone.</div>';
    put($('banner'), banner);

    if (S.phase === 'done') {
      put($('idiom'), '');
      put($('explain'), finalHTML(S, names) + chipsHTML(S, names) + '<p class="dim">Tick another level on your phone to keep going, or play again.</p>');
      put($('scores'), '');
    } else {
      put($('scores'), chipsHTML(S, names));
    }
    // which levels the next questions will come from (changed on the phones)
    put($('levels'), `<div class="tvlevels">Next questions from:
      ${Object.keys(S.levelInfo).map((k) => `<span class="lvlchip${S.active.includes(k) ? ' on' : ''}">${S.active.includes(k) ? '✅ ' : ''}${esc(levelName(S, k))} <small>(${S.left[k]} left)</small></span>`).join('')}</div>`);
  }

  // ====================================================
  //  Phones
  // ====================================================
  function levelsHTML(S) {
    const rows = Object.keys(S.levelInfo).map((k) => {
      const pending = intents[`lvl:${k}`];
      const on = pending ? pending.args[1] : S.levels[k];
      const info = S.levelInfo[k];
      return `<label><input type="checkbox" data-lvl="${k}" ${on ? 'checked' : ''}> ${esc(info.label)}
        <span class="sub">${info.points} ${info.points === 1 ? 'point' : 'points'} · ${S.left[k]} left</span></label>`;
    }).join('');
    const none = !Object.keys(S.levels).some((k) => S.levels[k]);
    return `<div class="levels"><h3>Levels (applies from the next question)</h3>${rows}
      ${none ? '<div class="note">Nothing ticked, so it will be Basic.</div>' : ''}</div>`;
  }

  function phoneResultHTML(S) {
    if (S.phase !== 'results') return '';
    const mine = S.you !== null ? S.myAnswer : null;
    const pts = S.you !== null && S.result.gains[S.you] ? S.result.gains[S.you] : 0;
    let verdict = '';
    if (S.you !== null) {
      if (mine === null) verdict = '<div class="verdict dim">⏰ You did not answer</div>';
      else if (pts) verdict = `<div class="verdict good">✅ Correct! +${pts}</div>`;
      else verdict = '<div class="verdict bad">❌ Not quite</div>';
    }
    let buttons = '';
    if (S.hold === 'stalled') buttons = '<div class="banner">😴 Nobody answered, so the game is paused.</div><button class="big" data-act="continue">Continue</button>';
    else if (S.hold === 'pause') buttons = '<div class="banner">⏸ Paused</div><button class="big" data-act="resume">▶ Resume</button>';
    else buttons = '<button class="secondary" data-act="pause">⏸ Pause</button>';
    return `${verdict}<div class="explain">${explainHTML(S)}</div><div class="row">${buttons}</div>`;
  }

  function phoneScreen(S, names) {
    if (layoutKey !== 'phone') {
      layoutKey = 'phone';
      root.innerHTML = `<div id="hdr" class="hdr"></div><div id="idiom" class="idiom"></div><div id="opts" class="opts"></div>
        <div id="status"></div><div id="res"></div><div id="scores"></div><div id="levels"></div>`;
    }
    put($('hdr'), headerHTML(S));
    if (S.phase === 'done') {
      put($('idiom'), '');
      put($('opts'), '');
      put($('status'), '');
      put($('res'), finalHTML(S, names) +
        `<div class="row">${S.available > 0 ? '<button class="big" data-act="keep">Keep playing</button>' : ''}
         <button class="${S.available > 0 ? 'secondary' : 'big'}" data-act="again">Play again</button></div>
         ${S.available > 0 ? '' : '<p class="dim">Tick another level below to keep going.</p>'}`);
      put($('scores'), chipsHTML(S, names));
      put($('levels'), levelsHTML(S));
      return;
    }
    put($('idiom'), S.q ? esc(S.q.idiom) : S.phase === 'lobby' ? 'Getting ready…' : '');
    put($('opts'), S.q ? optionsHTML(S, names, true) : '');
    put($('status'), S.phase === 'question'
      ? S.myAnswer !== null
        ? `<p class="good">🔒 Answer locked in</p><p class="dim">${answeredText(S)}</p>`
        : `<p class="dim">${answeredText(S)}</p>`
      : '');
    put($('res'), phoneResultHTML(S));
    put($('scores'), chipsHTML(S, names));
    put($('levels'), levelsHTML(S));
  }

  // Taps: all of them are sent as intents, resent until the server's state shows them
  root.addEventListener('click', (e) => {
    if (!last || last.view !== 'player' || leaving) return;
    const S = last.state.G;
    const opt = e.target.closest('[data-opt]');
    if (opt && !opt.disabled) {
      const i = Number(opt.dataset.opt);
      want('answer', 'answer', [i], (T) => T.myAnswer === i);
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const a = b.dataset.act;
    if (a === 'pause') want('pause', 'pause', [], (T) => T.hold === 'pause');
    else if (a === 'resume') want('resume', 'resume', [], (T) => T.hold !== 'pause');
    else if (a === 'continue') want('next', 'next', [S.qNo], (T) => T.qNo !== S.qNo);
    else if (a === 'keep') want('keep', 'keepPlaying', [], (T) => T.phase !== 'done');
    else if (a === 'again') want('again', 'playAgain', [], (T) => T.phase !== 'done');
  });
  root.addEventListener('change', (e) => {
    const box = e.target.closest('[data-lvl]');
    if (!box || !last || last.view !== 'player' || leaving) return;
    const lv = box.dataset.lvl;
    const on = box.checked;
    want(`lvl:${lv}`, 'setLevel', [lv, on], (T) => T.levels[lv] === on, true);
  });

  // ====================================================
  //  Main
  // ====================================================
  function render(msg) {
    last = msg;
    const S = msg.state.G;
    track(S);
    if (msg.view === 'player') myID = msg.playerID;
    pump();
    if (msg.view === 'player') phoneScreen(S, msg.names);
    else tvScreen(S, msg.names);
    tick();
  }

  function tick() {
    if (!last) return;
    const S = last.state.G;
    const r = remaining();
    document.querySelectorAll('.clk').forEach((el) => {
      if (r === null) {
        el.textContent = '';
        return;
      }
      const s = Math.max(0, Math.ceil(r / 1000));
      el.textContent = `${S.timer && S.timer.frozen ? '⏸' : '⏱'} ${s}`;
      el.classList.toggle('low', S.phase === 'question' && s <= 5);
    });
    if (last.view !== 'player') return;
    if (leaving) return pumpLeave();
    pump();

    // a phone that is not in the game yet says so
    if (!S.players.includes(myID) && Date.now() - hereAt > 1500) {
      hereAt = Date.now();
      send('here');
    }
    if (Date.now() < nudgeAt) return;
    // players take turns asking, so the server is not asked 16 times at once
    const slot = 200 + 250 * Math.max(0, S.players.indexOf(myID));
    let go = null;
    if (S.phase === 'question' && ((r !== null && r <= -slot) || (S.everyoneAnswered && Date.now() - (last.__rx || 0) > slot))) go = ['endRound', S.qNo];
    else if (S.phase === 'results' && S.hold === null && r !== null && r <= -slot) go = ['next', S.qNo];
    if (go) {
      nudgeAt = Date.now() + 2500;
      send(...go);
    }
  }
  setInterval(tick, 250);

  window.addEventListener('message', (e) => {
    if (e.source !== parent || !e.data) return;
    if (e.data.type === 'state') {
      e.data.__rx = Date.now();
      render(e.data);
    } else if (e.data.type === 'leaving') onLeaving();
  });
  parent.postMessage({ type: 'ready' }, '*');
})();
