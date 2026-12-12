/* =========================================================
   אבודות בתרגום — אב-טיפוס
   משחק חדרים מרובה-משתתפות, מסונכרן דרך Firebase Realtime Database.
   בלי הגדרות Firebase הוא רץ ב"מצב הדגמה" (localStorage) בכמה טאבים.
   ========================================================= */
(function () {
  'use strict';

  // ---------- הגדרות משחק (אפשר לשנות) ----------
  const STAGE_SECONDS = 45;          // זמן לכל תחנה
  const PARAMS = new URLSearchParams(location.search);
  const MIN_PLAYERS = PARAMS.has('dev') ? 2 : 4; // ?dev=1 מאפשר לבדוק עם פחות שחקניות
  const MAX_PLAYERS = 6;
  const REACTIONS = ['😂', '🤦‍♀️', '💀', '😱', '👏'];
  const FIREBASE_VERSION = '13.5.0';
  const EMPTY_TEXT = '(…לא הספיקה לכתוב 🙈)';

  const CHARACTERS = {
    influencer: {
      emoji: '📱', name: 'המשפיענית',
      rule: 'תרגמי את המשפט לסטורי באינסטגרם שמנסה למכור על הדרך מוצר או קוד קופון — עם המון התלהבות ואימוג׳ים!'
    },
    mansplainer: {
      emoji: '🎙️', name: 'מסגביר יודע-כל',
      rule: 'תרגמי את המשפט להסבר מתנשא ו"אובייקטיבי" באולפן חדשות. פתחי ב"בואו נעשה סדר" או "העובדות פשוטות".'
    },
    aunt: {
      emoji: '👵', name: 'הדודה שולי',
      rule: 'תרגמי את המשפט להודעה בקבוצת הווטסאפ המשפחתית: דאגה מוגזמת, קשר רופף לנושא המקורי ושאלה אישית לא קשורה.'
    },
    clickbait: {
      emoji: '📰', name: 'כתבת ישראל שעשוע',
      rule: 'הפכי את המשפט לכותרת קליקבייט צהובה והיסטרית: "הלם!", "סערה ברשת", "לא תאמינו מה קרה"...'
    }
  };
  const CHAR_KEYS = Object.keys(CHARACTERS);

  // ---------- עזרים ----------
  const $ = (s, el) => (el || document).querySelector(s);
  const app = $('#app');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const toList = x => !x ? [] : Array.isArray(x) ? x.filter(v => v != null) : Object.keys(x).sort((a, b) => +a - +b).map(k => x[k]);
  const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  const randId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  function toast(msg, ms) {
    const t = $('#toast');
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), ms || 2600);
  }

  // ---------- זהות (לכל טאב זהות משלו) ----------
  let pid = sessionStorage.getItem('abudot-pid');
  if (!pid) { pid = 'p' + Math.random().toString(36).slice(2, 10); sessionStorage.setItem('abudot-pid', pid); }
  let myName = localStorage.getItem('abudot-name') || '';

  // ---------- שכבת מסד נתונים ----------
  let db = null;
  let offset = 0; // הפרש שעון מול השרת
  const now = () => Date.now() + offset;

  function getAt(obj, path) {
    const parts = path.split('/').filter(Boolean);
    let cur = obj;
    for (const p of parts) { if (cur == null || typeof cur !== 'object') return null; cur = cur[p]; }
    return cur === undefined ? null : cur;
  }
  function setAt(obj, path, val) {
    const parts = path.split('/').filter(Boolean);
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      if (cur[parts[i]] == null || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
      cur = cur[parts[i]];
    }
    const last = parts[parts.length - 1];
    if (val === null || val === undefined) delete cur[last]; else cur[last] = clone(val);
  }

  function createLocalDB() {
    const KEY = 'abudot-demo-db';
    const listeners = [];
    const readAll = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
    const notify = () => setTimeout(() => {
      const all = readAll();
      listeners.forEach(l => {
        const v = getAt(all, l.path); const s = JSON.stringify(v);
        if (s !== l.last) { l.last = s; l.cb(clone(v)); }
      });
    }, 0);
    const writeAll = d => { localStorage.setItem(KEY, JSON.stringify(d)); notify(); };
    window.addEventListener('storage', e => { if (e.key === KEY) notify(); });
    return {
      mode: 'local',
      get: async p => clone(getAt(readAll(), p)),
      set: async (p, v) => { const d = readAll(); setAt(d, p, v); writeAll(d); },
      update: async (p, o) => { const d = readAll(); Object.keys(o).forEach(k => setAt(d, p + '/' + k, o[k])); writeAll(d); },
      push: async (p, v) => { const d = readAll(); const k = randId(); setAt(d, p + '/' + k, v); writeAll(d); return k; },
      on: (p, cb) => {
        const l = { path: p, cb, last: undefined }; listeners.push(l); notify();
        return () => { const i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); };
      },
      transaction: async (p, fn) => {
        const d = readAll(); const res = fn(clone(getAt(d, p)));
        if (res === undefined) return { committed: false, value: getAt(d, p) };
        setAt(d, p, res); writeAll(d); return { committed: true, value: res };
      },
      presence: p => {
        const d = readAll(); setAt(d, p, true); writeAll(d);
        const off = () => { const d2 = readAll(); if (getAt(d2, p.replace(/\/online$/, ''))) { setAt(d2, p, false); localStorage.setItem(KEY, JSON.stringify(d2)); } };
        window.addEventListener('pagehide', off);
        return () => window.removeEventListener('pagehide', off);
      },
      clearAll: () => { localStorage.removeItem(KEY); notify(); }
    };
  }

  async function createFirebaseDB(cfg) {
    const base = 'https://www.gstatic.com/firebasejs/' + FIREBASE_VERSION + '/';
    const [A, D] = await Promise.all([import(base + 'firebase-app.js'), import(base + 'firebase-database.js')]);
    const fbApp = A.initializeApp(cfg);
    const d = D.getDatabase(fbApp);
    const R = p => D.ref(d, p);
    D.onValue(R('.info/serverTimeOffset'), s => { offset = s.val() || 0; });
    return {
      mode: 'firebase',
      get: async p => (await D.get(R(p))).val(),
      set: (p, v) => D.set(R(p), v),
      update: (p, o) => D.update(R(p), o),
      push: async (p, v) => (await D.push(R(p), v)).key,
      on: (p, cb) => D.onValue(R(p), s => cb(s.val()), err => { console.error(err); toast('אין הרשאה לקרוא מהמסד. בדקי את ה-Rules ב-Firebase.', 6000); }),
      transaction: async (p, fn) => { const r = await D.runTransaction(R(p), fn); return { committed: r.committed, value: r.snapshot.val() }; },
      presence: p => D.onValue(R('.info/connected'), s => {
        if (s.val() === true) { D.onDisconnect(R(p)).set(false); D.set(R(p), true); }
      })
    };
  }

  function readConfig() {
    let cfg = null;
    try { cfg = window.FIREBASE_CONFIG || (typeof firebaseConfig !== 'undefined' ? firebaseConfig : null); } catch (e) { cfg = null; }
    if (window.__cfgError) return { error: 'יש שגיאה בקובץ firebase-config.js (אולי הודבקו גם שורות import?). המשחק רץ במצב הדגמה.' };
    if (!cfg || !cfg.apiKey || /PASTE/.test(cfg.apiKey)) return { demo: true };
    if (!cfg.databaseURL) return { error: 'בקובץ firebase-config.js חסרה השורה databaseURL. המשחק רץ במצב הדגמה.' };
    return { cfg };
  }

  // ---------- מצב ----------
  let roomCode = null, room = null, unsubRoom = null, unsubPresence = null;
  let screenKey = null, screen = null;

  const players = () => room && room.players ? room.players : {};
  const nameOf = id => (players()[id] && players()[id].name) || 'מישהי';
  function onlinePlayers() {
    return Object.keys(players()).map(id => Object.assign({ id }, players()[id]))
      .filter(p => p.online !== false && p.name).sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
  }
  const hostId = () => { const o = onlinePlayers(); return o.length ? o[0].id : null; };
  const isHost = () => hostId() === pid;

  function roleOf(r, idx) {
    const order = toList(r.order);
    if (idx === 0) return { key: 'professor', label: 'הפרופסורית', emoji: '🎓' };
    if (idx === order.length - 1) return { key: 'decoder', label: 'המפענחת', emoji: '🕵️‍♀️' };
    return { key: 'translator', label: 'מתרגמת', emoji: '🔁' };
  }
  const charOf = (r, id) => r.chars && r.chars[id] ? CHARACTERS[r.chars[id]] : null;
  const chainText = (r, i) => r.chain && r.chain['s' + i] ? r.chain['s' + i].text : '';

  // ---------- כניסה לחדר ----------
  async function createRoom() {
    let code = null;
    for (let i = 0; i < 15; i++) {
      const c = String(Math.floor(1000 + Math.random() * 9000));
      const ex = await db.get('rooms/' + c + '/createdAt');
      if (!ex || now() - ex > 1000 * 60 * 60 * 12) { code = c; break; }
    }
    if (!code) return toast('לא הצלחנו לייצר קוד חדר, נסי שוב');
    await db.set('rooms/' + code, {
      createdAt: now(), status: 'lobby',
      players: { [pid]: { name: myName, joinedAt: now(), online: true } }
    });
    enterRoom(code);
  }

  async function joinRoom(code) {
    code = String(code || '').trim();
    if (!/^\d{4}$/.test(code)) return toast('קוד חדר הוא 4 ספרות');
    const r = await db.get('rooms/' + code);
    if (!r) return toast('לא מצאנו חדר עם הקוד הזה 🤔');
    const ps = r.players || {};
    if (ps[pid]) {
      await db.update('rooms/' + code + '/players/' + pid, { name: myName, online: true });
    } else {
      const online = Object.values(ps).filter(p => p.online !== false).length;
      if (online >= MAX_PLAYERS) return toast('החדר מלא (עד ' + MAX_PLAYERS + ' שחקניות)');
      await db.set('rooms/' + code + '/players/' + pid, { name: myName, joinedAt: now(), online: true });
    }
    enterRoom(code);
  }

  function enterRoom(code) {
    roomCode = code;
    sessionStorage.setItem('abudot-room', code);
    const url = new URL(location.href); url.searchParams.set('room', code); history.replaceState(null, '', url);
    if (unsubPresence) unsubPresence();
    unsubPresence = db.presence('rooms/' + code + '/players/' + pid + '/online');
    if (unsubRoom) unsubRoom();
    unsubRoom = db.on('rooms/' + code, v => {
      room = v;
      if (!v) { leaveRoom(true); toast('החדר נסגר'); return; }
      render();
    });
  }

  async function leaveRoom(silent) {
    if (unsubRoom) unsubRoom(); unsubRoom = null;
    if (unsubPresence) unsubPresence(); unsubPresence = null;
    if (roomCode && !silent) await db.set('rooms/' + roomCode + '/players/' + pid + '/online', false);
    roomCode = null; room = null;
    sessionStorage.removeItem('abudot-room');
    const url = new URL(location.href); url.searchParams.delete('room'); history.replaceState(null, '', url);
    render();
  }

  // ---------- לוגיקת סבב ----------
  function pickOptions(exclude) {
    const used = room.used || {};
    const all = window.SENTENCES.map((_, i) => i);
    let pool = all.filter(i => !used[i] && exclude.indexOf(i) < 0);
    if (pool.length < 3) pool = all.filter(i => exclude.indexOf(i) < 0);
    return shuffle(pool).slice(0, 3);
  }

  async function startRound() {
    const online = onlinePlayers().slice(0, MAX_PLAYERS);
    if (online.length < MIN_PLAYERS) return toast('צריך לפחות ' + MIN_PLAYERS + ' שחקניות מחוברות');
    const n = ((room.round && room.round.n) || 0) + 1;
    const shift = (n - 1) % online.length;  // רוטציה: כל סבב התפקידים זזים במקום אחד
    const order = online.slice(shift).concat(online.slice(0, shift)).map(p => p.id);
    const keys = shuffle(CHAR_KEYS.slice());
    const chars = {};
    order.slice(1, -1).forEach((id, i) => { chars[id] = keys[i % keys.length]; });
    const t = now();
    await db.update('rooms/' + roomCode, {
      status: 'game',
      round: {
        n, order, stage: 0, phase: 'writing', stageStart: t, deadline: t + STAGE_SECONDS * 1000,
        chars, options: pickOptions([]), refreshUsed: false, revealStep: 0, votingClosed: false
      },
      live: null, reactions: null
    });
  }

  async function submitStage(stage, text, meta) {
    const clean = String(text || '').trim().slice(0, 600) || EMPTY_TEXT;
    const res = await db.transaction('rooms/' + roomCode + '/round', r => {
      if (!r) return r;
      if (r.phase !== 'writing' || r.stage !== stage) return; // מישהו כבר התקדם
      const order = toList(r.order);
      r.chain = r.chain || {};
      r.chain['s' + stage] = Object.assign({ pid: order[stage], text: clean }, meta || {});
      if (stage >= order.length - 1) { r.phase = 'reveal'; r.revealStep = 0; }
      else { r.stage = stage + 1; r.stageStart = now(); r.deadline = now() + STAGE_SECONDS * 1000; }
      return r;
    });
    if (res.committed && meta && meta.sentenceIdx != null) db.set('rooms/' + roomCode + '/used/' + meta.sentenceIdx, true);
    return res.committed;
  }

  // אם השחקנית הפעילה התנתקה או שהטיימר נגמר והיא לא שלחה — כל מכשיר יכול לקדם (בבטחה, בטרנזקציה)
  let lastForced = '';
  function checkStalls() {
    const r = room && room.round;
    if (!r || room.status !== 'game' || r.phase !== 'writing') return;
    const order = toList(r.order);
    const activeId = order[r.stage];
    const active = players()[activeId];
    const t = now();
    const gone = !active || active.online === false;
    const grace = 4000 + (pid.charCodeAt(1) % 10) * 200;
    if ((gone && t > (r.stageStart || 0) + 2500) || t > r.deadline + grace) {
      const tag = r.n + ':' + r.stage;
      if (lastForced === tag) return;
      lastForced = tag;
      const live = room.live && room.live['s' + r.stage];
      if (r.stage === 0 && !live) {
        const idx = toList(r.options)[0];
        submitStage(0, window.SENTENCES[idx], { sentenceIdx: idx, auto: true });
      } else submitStage(r.stage, live, { auto: true });
    }
  }

  function writeLive(stage, text) { db.set('rooms/' + roomCode + '/live/s' + stage, text); }

  // ---------- רכיבי תצוגה ----------
  function timerHTML() { return '<div class="timer"><div class="timer-bar"></div><span class="timer-num"></span></div>'; }
  function updateTimer(el, r) {
    const left = Math.max(0, r.deadline - now());
    const sec = Math.ceil(left / 1000);
    const bar = $('.timer-bar', el), num = $('.timer-num', el);
    if (!bar) return left;
    bar.style.width = Math.min(100, (left / (STAGE_SECONDS * 1000)) * 100) + '%';
    num.textContent = sec;
    el.querySelector('.timer').classList.toggle('urgent', sec <= 10);
    return left;
  }

  function progressHTML(r) {
    const order = toList(r.order);
    return '<ol class="progress">' + order.map((id, i) => {
      const role = roleOf(r, i);
      const st = r.phase === 'reveal' || i < r.stage ? 'done' : i === r.stage ? 'now' : 'next';
      return '<li class="' + st + (id === pid ? ' me' : '') + '"><span class="pe">' + (st === 'done' ? '✓' : st === 'now' ? '✍️' : role.emoji) +
        '</span><span class="pn">' + esc(nameOf(id)) + '</span></li>';
    }).join('') + '</ol>';
  }

  function charCardHTML(c) {
    return '<div class="char-card"><div class="char-emoji">' + c.emoji + '</div><div><div class="char-label">הדמות הסודית שלך</div>' +
      '<div class="char-name">' + esc(c.name) + '</div><div class="char-rule">' + esc(c.rule) + '</div></div></div>';
  }

  function spawnFloat(emoji, who) {
    const el = document.createElement('div');
    el.className = 'float';
    el.style.right = (8 + Math.random() * 75) + '%';
    el.innerHTML = '<span class="fe">' + emoji + '</span>' + (who ? '<span class="fw">' + esc(who) + '</span>' : '');
    $('#floats').appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  // ---------- מסכים ----------
  const Screens = {};

  Screens.home = () => ({
    mount() {
      const pre = PARAMS.get('room') || '';
      app.innerHTML = `
        <section class="card hero">
          <div class="logo">🌀</div>
          <h1>אבודות בתרגום</h1>
          <p class="sub">משפט אחד יוצא לדרך — ועד שהוא חוזר, אף אחת כבר לא מזהה אותו.</p>
        </section>
        <section class="card">
          <label class="lbl" for="name">איך קוראים לך?</label>
          <input id="name" class="input" maxlength="16" placeholder="השם שלך" value="${esc(myName)}" autocomplete="nickname">
          <div class="join-row">
            <input id="code" class="input code" inputmode="numeric" maxlength="4" placeholder="קוד חדר" value="${esc(pre)}">
            <button id="join" class="btn">הצטרפות</button>
          </div>
          <div class="or">או</div>
          <button id="create" class="btn primary big">פתיחת חדר חדש ✨</button>
        </section>
        <section class="card how">
          <h3>איך משחקות?</h3>
          <ol>
            <li><b>🎓 הפרופסורית</b> בוחרת משפט.</li>
            <li><b>🔁 המתרגמות</b> מעבירות אותו הלאה — כל אחת בסגנון של דמות סודית, ורואה רק את מה שכתבה זו שלפניה.</li>
            <li><b>🕵️‍♀️ המפענחת</b> מנסה לנחש מה היה המשפט המקורי.</li>
            <li>מסך חשיפה, צחוקים, והצבעה על הביצוע הכי מצחיק.</li>
          </ol>
          <p class="muted">4–6 שחקניות, כל אחת מהטלפון שלה.</p>
        </section>
        ${db.mode === 'local' ? '<button id="clear" class="link">ניקוי נתוני הדגמה</button>' : ''}`;
      const nameEl = $('#name');
      const needName = () => {
        myName = nameEl.value.trim();
        if (!myName) { toast('קודם כותבים שם 🙂'); nameEl.focus(); return false; }
        localStorage.setItem('abudot-name', myName); return true;
      };
      $('#create').onclick = () => needName() && createRoom();
      $('#join').onclick = () => needName() && joinRoom($('#code').value);
      $('#code').addEventListener('keydown', e => { if (e.key === 'Enter') $('#join').click(); });
      const c = $('#clear'); if (c) c.onclick = () => { db.clearAll(); toast('נוקה'); };
    }
  });

  Screens.lobby = () => ({
    mount() {
      app.innerHTML = `
        <section class="card center">
          <div class="muted">קוד החדר</div>
          <div class="room-code">${esc(roomCode)}</div>
          <button id="share" class="btn">📤 שיתוף לינק להזמנה</button>
        </section>
        <section class="card">
          <h3>מי בחדר <span id="count" class="muted"></span></h3>
          <ul id="plist" class="plist"></ul>
          <div id="startWrap"></div>
        </section>
        <div id="scoresWrap"></div>
        <button id="leave" class="link">יציאה מהחדר</button>`;
      $('#share').onclick = async () => {
        const url = location.origin + location.pathname + '?room=' + roomCode;
        const text = 'בואי לשחק איתי "אבודות בתרגום"! קוד חדר: ' + roomCode;
        try {
          if (navigator.share) await navigator.share({ title: 'אבודות בתרגום', text, url });
          else { await navigator.clipboard.writeText(text + '\n' + url); toast('הלינק הועתק 📋'); }
        } catch (e) { /* בוטל */ }
      };
      $('#leave').onclick = () => leaveRoom();
    },
    update() {
      const online = onlinePlayers();
      const h = hostId();
      $('#count').textContent = '(' + online.length + '/' + MAX_PLAYERS + ')';
      $('#plist').innerHTML = online.map(p => `<li><span class="dot"></span>${esc(p.name)}${p.id === h ? ' 👑' : ''}${p.id === pid ? ' <span class="muted">(את)</span>' : ''}</li>`).join('');
      const enough = online.length >= MIN_PLAYERS;
      $('#startWrap').innerHTML = isHost()
        ? `<button id="start" class="btn primary big" ${enough ? '' : 'disabled'}>${enough ? 'יאללה, מתחילות! 🚀' : 'מחכות לעוד ' + (MIN_PLAYERS - online.length) + ' שחקניות…'}</button>`
        : `<p class="muted center">מחכות ש${esc(nameOf(h))} 👑 תתחיל את המשחק…</p>`;
      const s = $('#start'); if (s) s.onclick = startRound;
      $('#scoresWrap').innerHTML = scoresHTML();
    }
  });

  function scoresHTML() {
    const sc = (room && room.scores) || {};
    const ids = Object.keys(sc).filter(id => sc[id] > 0).sort((a, b) => sc[b] - sc[a]);
    if (!ids.length) return '';
    return '<section class="card"><h3>🏆 טבלת צחוקים</h3><ul class="scores">' +
      ids.map(id => '<li><span>' + esc(nameOf(id)) + '</span><b>' + sc[id] + '</b></li>').join('') + '</ul></section>';
  }

  // הפרופסורית — בוחרת משפט
  Screens.professor = (r) => {
    let selected = null, submitted = false, lastOpts = '';
    return {
      mount() {
        app.innerHTML = `
          ${progressHTML(r)}
          <section class="card">
            <div class="role-head"><span class="role-emoji">🎓</span><div><div class="muted">סבב ${r.n} · התפקיד שלך</div><h2>הפרופסורית</h2></div></div>
            ${timerHTML()}
            <p>בחרי את המשפט שיוצא לדרך:</p>
            <div id="opts" class="opts"></div>
            <button id="refresh" class="btn small">🔄 רענון משפטים (פעם אחת)</button>
          </section>
          <section class="card">
            <label class="lbl" for="own">…או כתבי משפט משלך</label>
            <textarea id="own" class="ta" rows="3" maxlength="300" placeholder="משפט חברתי / פמיניסטי / יומיומי"></textarea>
          </section>
          <button id="send" class="btn primary big sticky" disabled>שליחה ✈️</button>`;
        const own = $('#own');
        own.addEventListener('input', () => {
          writeLive(0, own.value);
          if (own.value.trim()) { selected = null; markSel(); }
          $('#send').disabled = !own.value.trim() && selected == null;
        });
        $('#refresh').onclick = async () => {
          await db.transaction('rooms/' + roomCode + '/round', x => {
            if (!x) return x; if (x.refreshUsed || x.stage !== 0) return;
            x.options = pickOptions(toList(x.options)); x.refreshUsed = true; selected = null; return x;
          });
        };
        $('#send').onclick = () => send(false);
      },
      update() {
        r = room.round;
        const opts = toList(r.options);
        const key = JSON.stringify(opts);
        if (key !== lastOpts) {
          lastOpts = key;
          $('#opts').innerHTML = opts.map(i => `<button class="opt" data-i="${i}">${esc(window.SENTENCES[i])}</button>`).join('');
          app.querySelectorAll('.opt').forEach(b => b.onclick = () => {
            selected = +b.dataset.i; $('#own').value = ''; writeLive(0, ''); markSel(); $('#send').disabled = false;
          });
          markSel();
        }
        $('#refresh').disabled = !!r.refreshUsed;
      },
      tick() {
        const left = updateTimer(app, r);
        if (left <= 0 && !submitted) send(true);
      }
    };
    function markSel() { app.querySelectorAll('.opt').forEach(b => b.classList.toggle('sel', +b.dataset.i === selected)); }
    function send(auto) {
      if (submitted) return;
      const own = $('#own').value.trim();
      let idx = selected;
      if (!own && idx == null) { if (!auto) return; idx = toList(r.options)[0]; }
      submitted = true;
      $('#send').disabled = true; $('#send').textContent = 'נשלח! ✨';
      if (own) submitStage(0, own, { custom: true, auto: !!auto });
      else submitStage(0, window.SENTENCES[idx], { sentenceIdx: idx, auto: !!auto });
    }
  };

  // מתרגמת / מפענחת — כותבת
  Screens.writer = (r) => {
    let submitted = false;
    const stage = r.stage;
    const order = toList(r.order);
    const isDecoder = stage === order.length - 1;
    const c = charOf(r, pid);
    return {
      mount() {
        app.innerHTML = `
          ${progressHTML(r)}
          <section class="card">
            <div class="role-head"><span class="role-emoji">${isDecoder ? '🕵️‍♀️' : (c ? c.emoji : '🔁')}</span>
              <div><div class="muted">סבב ${r.n} · התפקיד שלך</div><h2>${isDecoder ? 'המפענחת' : 'מתרגמת'}</h2></div></div>
            ${timerHTML()}
            <div class="lbl">${esc(nameOf(order[stage - 1]))} העבירה לך:</div>
            <blockquote class="incoming">${esc(chainText(r, stage - 1))}</blockquote>
            ${isDecoder ? '<p class="task">מה לדעתך היה <b>המשפט המקורי</b> של הפרופסורית?</p>' : (c ? charCardHTML(c) : '')}
          </section>
          <textarea id="ta" class="ta big" rows="5" maxlength="600" placeholder="${isDecoder ? 'אני חושבת שהמשפט המקורי היה…' : 'כתבי כאן את התרגום שלך…'}"></textarea>
          <p class="muted small">✨ מי שכבר שיחקה רואה אותך מקלידה בזמן אמת</p>
          <button id="send" class="btn primary big sticky">שליחה ✈️</button>`;
        const ta = $('#ta');
        ta.addEventListener('input', () => writeLive(stage, ta.value));
        $('#send').onclick = () => send();
        setTimeout(() => ta.focus(), 50);
      },
      update() { r = room.round; },
      tick() { if (updateTimer(app, r) <= 0 && !submitted) send(); }
    };
    function send() {
      if (submitted) return;
      const v = $('#ta').value;
      submitted = true;
      $('#send').disabled = true; $('#send').textContent = 'נשלח! ✨';
      submitStage(stage, v, isDecoder ? {} : { char: r.chars ? r.chars[pid] : null });
    }
  };

  // מי שעוד לא שיחקה — המתנה בלי ספוילרים
  Screens.waiting = (r) => ({
    mount() {
      const order = toList(r.order);
      const myIdx = order.indexOf(pid);
      const role = roleOf(r, myIdx);
      const activeRole = roleOf(r, r.stage);
      const ahead = myIdx - r.stage;
      app.innerHTML = `
        ${progressHTML(r)}
        <section class="card center waiting">
          <div class="typing-anim"><span></span><span></span><span></span></div>
          <h2>${esc(nameOf(order[r.stage]))} כותבת עכשיו</h2>
          <div class="muted">${activeRole.emoji} ${activeRole.label}</div>
          ${timerHTML()}
        </section>
        <section class="card center">
          <div class="muted">התפקיד שלך בסבב הזה</div>
          <h3>${role.emoji} ${role.label}</h3>
          <p>${ahead === 1 ? '<b>את הבאה בתור! תתכונני 😬</b>' : 'התור שלך מגיע בעוד ' + ahead + ' תחנות'}</p>
          <p class="muted small">בינתיים — בלי להציץ 🙈</p>
        </section>`;
    },
    update() { r = room.round; },
    tick() { updateTimer(app, r); }
  });

  // יציע הצופות — מי שכבר סיימה רואה הקלדה חיה ושולחת תגובות
  Screens.spectator = (r) => {
    const mountedAt = now();
    const seen = {};
    const stage = r.stage;
    const order = toList(r.order);
    const activeId = order[stage];
    const c = charOf(r, activeId);
    const role = roleOf(r, stage);
    return {
      mount() {
        const notInRound = order.indexOf(pid) < 0;
        app.innerHTML = `
          ${progressHTML(r)}
          <section class="card">
            <div class="stands-title">🍿 יציע הצופות</div>
            ${notInRound ? '<p class="muted small center">הסבב התחיל לפני שהצטרפת — תשחקי בסבב הבא. בינתיים, תהני מהיציע!</p>' : ''}
            <div class="role-head small"><span class="role-emoji">${stage === 0 ? '🎓' : c ? c.emoji : role.emoji}</span>
              <div><h3>${esc(nameOf(activeId))}</h3><div class="muted">${stage === 0 ? 'הפרופסורית בוחרת משפט' : c ? 'מתרגמת בתור ' + esc(c.name) : role.label}</div></div></div>
            ${timerHTML()}
            ${stage > 0 ? '<div class="lbl">היא קיבלה:</div><blockquote class="incoming">' + esc(chainText(r, stage - 1)) + '</blockquote>' : ''}
            <div class="lbl">מקלידה עכשיו:</div>
            <div class="live-box"><span id="live"></span><span class="caret"></span></div>
          </section>
          <div class="reacts">${REACTIONS.map(e => `<button class="react" data-e="${e}">${e}</button>`).join('')}</div>
          <p class="muted small center">התגובות קופצות רק אצל הצופות — הכותבת לא רואה אותן 🤫</p>`;
        app.querySelectorAll('.react').forEach(b => b.onclick = () => {
          db.push('rooms/' + roomCode + '/reactions', { e: b.dataset.e, from: pid, at: now(), stage });
          b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
        });
      },
      update() {
        r = room.round;
        const live = (room.live && room.live['s' + stage]) || '';
        const el = $('#live');
        if (el) {
          if (stage === 0 && !live) el.innerHTML = '<span class="muted">בוחרת מתוך הרשימה…</span>';
          else el.textContent = live;
        }
        const rx = room.reactions || {};
        Object.keys(rx).forEach(k => {
          if (seen[k]) return; seen[k] = true;
          const x = rx[k];
          if (x.stage === stage && x.at >= mountedAt - 1500) spawnFloat(x.e, x.from === pid ? '' : nameOf(x.from));
        });
      },
      tick() { updateTimer(app, r); }
    };
  };

  // מסך החשיפה
  Screens.reveal = (r) => {
    let lastStep = -1;
    return {
      mount() { app.innerHTML = '<div id="rv"></div>'; },
      update() {
        r = room.round;
        const order = toList(r.order);
        const T = order.length - 2;              // מספר המתרגמות
        const step = r.revealStep || 0;
        const votingStep = T + 1;
        const host = isHost();
        const fresh = step !== lastStep; lastStep = step;
        const profId = order[0], decId = order[order.length - 1];
        const orig = r.chain && r.chain.s0;
        let h = '';

        h += `<section class="card center"><div class="muted">סבב ${r.n}</div><h2>🎬 רגע האמת</h2></section>`;
        h += `<section class="card compare ${step === 0 && fresh ? 'pop' : ''}">
                <div class="cmp guess"><div class="lbl">🕵️‍♀️ הניחוש של ${esc(nameOf(decId))}</div><div class="cmp-text">${esc(chainText(r, order.length - 1))}</div></div>
                <div class="vs">מול</div>
                <div class="cmp orig"><div class="lbl">🎓 המשפט המקורי של ${esc(nameOf(profId))}${orig && orig.custom ? ' (משפט משלה)' : ''}</div><div class="cmp-text">${esc(chainText(r, 0))}</div></div>
              </section>`;

        if (step >= 1) {
          h += '<section class="card"><h3>🧵 איפה זה התעוות?</h3><div class="chain">';
          order.forEach((id, i) => {
            const isT = i > 0 && i < order.length - 1;
            if (isT && i > step) return;
            if (i === order.length - 1 && step < votingStep) return;
            const ent = (r.chain && r.chain['s' + i]) || {};
            const ch = ent.char ? CHARACTERS[ent.char] : null;
            const role = roleOf(r, i);
            const votes = Object.values(r.votes || {}).filter(v => v === i).length;
            const canVote = step >= votingStep && i > 0 && !r.votingClosed && id !== pid;
            const myVote = r.votes && r.votes[pid] === i;
            h += `<div class="station ${fresh && (i === step || (i === order.length - 1 && step === votingStep)) ? 'pop' : ''} ${myVote ? 'voted' : ''}">
                    <div class="st-head"><span class="st-emoji">${ch ? ch.emoji : role.emoji}</span>
                      <span><b>${esc(nameOf(id))}</b> · ${ch ? esc(ch.name) : role.label}</span>
                      ${step >= votingStep && i > 0 ? `<span class="votes">${votes ? votes + ' 😂' : ''}</span>` : ''}</div>
                    <div class="st-text">${esc(ent.text || '')}</div>
                    ${ent.auto ? '<div class="muted small">⏰ נשלח אוטומטית כשנגמר הזמן</div>' : ''}
                    ${canVote ? `<button class="btn small vote" data-i="${i}">${myVote ? '✓ הצבעת לזה' : 'הכי מצחיק! 😂'}</button>` : ''}
                  </div>${i < order.length - 1 && (i < step || step >= votingStep) ? '<div class="arrow">⬇</div>' : ''}`;
          });
          h += '</div></section>';
        }

        if (step >= votingStep) {
          const voters = Object.keys(r.votes || {}).length;
          const online = onlinePlayers().length;
          if (!r.votingClosed) {
            h += `<section class="card center"><h3>🗳️ הצבעה: הביצוע הכי מצחיק בסבב</h3><p class="muted">הצביעו ${voters} מתוך ${online}</p>
                  ${host ? '<button id="closeVote" class="btn">סיום הצבעה</button>' : ''}</section>`;
          } else {
            const tally = {};
            Object.values(r.votes || {}).forEach(i => { tally[i] = (tally[i] || 0) + 1; });
            const max = Math.max(0, ...Object.values(tally));
            const winners = Object.keys(tally).filter(i => tally[i] === max && max > 0).map(i => order[+i]);
            h += `<section class="card center winner pop"><div class="big-emoji">🏆</div>
                  <h2>${winners.length ? winners.map(id => esc(nameOf(id))).join(' & ') : 'אף אחת לא קיבלה קולות'}</h2>
                  ${winners.length ? '<p>הביצוע הכי מצחיק בסבב!</p>' : ''}</section>`;
            h += scoresHTML();
          }
        }

        if (host) {
          if (step < votingStep) h += `<button id="next" class="btn primary big sticky">${step === 0 ? 'מה קרה בדרך? ⬅' : step < T ? 'התחנה הבאה ⬅' : 'להצבעה ⬅'}</button>`;
          else if (r.votingClosed) h += `<button id="newRound" class="btn primary big sticky">סבב חדש 🔄</button><button id="toLobby" class="link">חזרה ללובי</button>`;
        } else if (step < votingStep || r.votingClosed) {
          h += `<p class="muted center">${esc(nameOf(hostId()))} 👑 מתקדמת לשלב הבא…</p>`;
        }

        $('#rv').innerHTML = h;
        const nx = $('#next'); if (nx) nx.onclick = () => db.transaction('rooms/' + roomCode + '/round', x => { if (!x) return x; if ((x.revealStep || 0) !== step) return; x.revealStep = step + 1; return x; });
        const cv = $('#closeVote'); if (cv) cv.onclick = closeVoting;
        const nr = $('#newRound'); if (nr) nr.onclick = startRound;
        const tl = $('#toLobby'); if (tl) tl.onclick = () => db.update('rooms/' + roomCode, { status: 'lobby', round: null, live: null, reactions: null });
        app.querySelectorAll('.vote').forEach(b => b.onclick = () => db.set('rooms/' + roomCode + '/round/votes/' + pid, +b.dataset.i));

        // סגירה אוטומטית כשכל המחוברות הצביעו
        if (host && step >= votingStep && !r.votingClosed) {
          const online = onlinePlayers().map(p => p.id);
          if (online.length && online.every(id => r.votes && r.votes[id] != null)) closeVoting();
        }
      }
    };
  };

  let closing = false;
  async function closeVoting() {
    if (closing) return; closing = true;
    let flipped = false, votes = null, order = null;
    await db.transaction('rooms/' + roomCode + '/round', x => {
      flipped = false;
      if (!x) return x; if (x.votingClosed) return;
      x.votingClosed = true; flipped = true; votes = x.votes || {}; order = toList(x.order); return x;
    });
    if (flipped) {
      const sc = Object.assign({}, room.scores || {});
      Object.values(votes).forEach(i => { const id = order[i]; if (id) sc[id] = (sc[id] || 0) + 1; });
      await db.set('rooms/' + roomCode + '/scores', sc);
    }
    closing = false;
  }

  // ---------- ניתוב ----------
  function computeKey() {
    if (!roomCode || !room) return ['home'];
    const r = room.round;
    if (room.status !== 'game' || !r) return ['lobby'];
    if (r.phase === 'reveal') return ['reveal', 'reveal:' + r.n];
    const order = toList(r.order);
    const idx = order.indexOf(pid);
    let kind;
    if (idx === r.stage) kind = r.stage === 0 ? 'professor' : 'writer';
    else if (idx >= 0 && idx > r.stage) kind = 'waiting';
    else kind = 'spectator';
    return [kind, kind + ':' + r.n + ':' + r.stage];
  }

  function render() {
    const [kind, key = kind] = computeKey();
    if (key !== screenKey) {
      screenKey = key;
      screen = Screens[kind](room && room.round);
      screen.mount();
      window.scrollTo(0, 0);
    }
    if (screen.update) screen.update();
    if (screen.tick) screen.tick();
  }

  setInterval(() => {
    if (screen && screen.tick) screen.tick();
    checkStalls();
  }, 250);

  // ---------- הפעלה ----------
  async function init() {
    const c = readConfig();
    const banner = $('#banner');
    if (c.cfg) {
      try { db = await createFirebaseDB(c.cfg); }
      catch (e) {
        console.error(e);
        banner.textContent = 'לא הצלחנו להתחבר ל-Firebase (' + (e.message || e) + '). רץ במצב הדגמה.';
        banner.classList.remove('hidden');
      }
    } else {
      banner.textContent = c.error || '🧪 מצב הדגמה: אין חיבור ל-Firebase. אפשר לבדוק בכמה טאבים באותו דפדפן. כדי לשחק מטלפונים שונים — מדביקים את firebaseConfig.';
      banner.classList.remove('hidden');
    }
    if (!db) db = createLocalDB();

    const saved = sessionStorage.getItem('abudot-room') || PARAMS.get('room');
    if (saved && myName) {
      const r = await db.get('rooms/' + saved + '/players/' + pid);
      if (r) { enterRoom(saved); return; }
    }
    render();
  }
  init();
})();
