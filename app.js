/* Vibrations oral simulator: plain JS, no build step. */
(function () {
  'use strict';

  var app = document.getElementById('app');
  var DATA = null;
  var ITEMS = {};          // id -> question (tf + mcq)
  var timerId = null;
  var advanceId = null;
  var session = null;      // current quiz or flashcard round
  var screen = 'loading';  // home | quiz | result | flash | flashResult

  var LETTERS = ['a', 'b', 'c'];
  var KEY_SETTINGS = 'vib-settings';
  var KEY_PROGRESS = 'vib-progress';
  var KEY_THEME = 'vib-theme';

  var ICON_CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  var ICON_CROSS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  var ICON_DASH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12h12"/></svg>';

  var MODES = {
    past: { name: 'Past exams', desc: 'The questions from Dr. Kabeel\'s previous orals, in their original order, with the answer and the reason after each one.', rec: true },
    practice: { name: 'Practice', desc: 'Answer and see right away whether you were correct, with the reason in English and Arabic.' },
    exam: { name: 'Exam simulation', desc: 'A timer on every question and no feedback until the end, like the real oral.' },
    weak: { name: 'Weak questions', desc: 'Only questions you got wrong before. Two correct answers in a row clear one.' },
    flash: { name: 'Flashcards', desc: 'Fill-in-the-blank definitions. Tap the card to see the answer.' }
  };

  /* ---------- storage ---------- */
  function load(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode or full */ }
  }

  var settings = Object.assign({
    mode: 'past', type: 'mixed', lectures: [1, 2, 3, 4], count: '20', seconds: 30,
    paper: 'bank',      // exam source: 'bank' (question bank) or 'past' (the 2024-25 paper)
    pastSet: 'all',     // past-exams mode: 'all', 'paper' (P1 + P2) or 'more' (P3)
    weakPast: true      // weak mode: include past-exam questions
  }, load(KEY_SETTINGS, {}));
  var PAPER_MINUTES = 20;

  var progress = load(KEY_PROGRESS, null);
  if (!progress || typeof progress !== 'object' || !progress.q) progress = { q: {}, weak: {} };
  if (!progress.weak) progress.weak = {};

  function recordAnswer(id, correct) {
    var r = progress.q[id] || { a: 0, c: 0 };
    r.a += 1;
    if (correct) r.c += 1;
    progress.q[id] = r;
    if (!correct) {
      progress.weak[id] = 0;
    } else if (id in progress.weak) {
      progress.weak[id] += 1;
      if (progress.weak[id] >= 2) delete progress.weak[id];
    }
    save(KEY_PROGRESS, progress);
  }

  /* ---------- helpers ---------- */
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function renderMath(el) {
    if (window.renderMathInElement) {
      window.renderMathInElement(el, {
        delimiters: [{ left: '$', right: '$', display: false }],
        throwOnError: false,
        ignoredClasses: ['no-math']
      });
      // Keep a comma or full stop that follows a formula on the same line as the formula.
      el.querySelectorAll('.katex').forEach(function (k) {
        // auto-render wraps each formula in a plain span; work on that wrapper.
        var p = k.parentNode;
        if (p && p.tagName === 'SPAN' && !p.className && p.childNodes.length === 1) k = p;
        if (k.parentNode && k.parentNode.className === 'math-nowrap') return;
        var next = k.nextSibling;
        if (!next || next.nodeType !== 3 || !/^[,.;:)\u060C]/.test(next.nodeValue)) return;
        var wrap = document.createElement('span');
        wrap.className = 'math-nowrap';
        k.parentNode.insertBefore(wrap, k);
        wrap.appendChild(k);
        wrap.appendChild(document.createTextNode(next.nodeValue.charAt(0)));
        next.nodeValue = next.nodeValue.slice(1);
      });
    }
  }
  function lectureName(n) { return 'Lecture ' + n + ': ' + DATA.chapters[String(n)]; }
  // Header line for a question: the past-exam group, or the lecture.
  function sectionName(q) { return q.groupName || lectureName(q.lecture); }
  function sectionKey(q) { return q.group ? 'Z' + q.group : 'L' + q.lecture; }
  function fmtClock(ms) {
    var s = Math.ceil(ms / 1000), m = Math.floor(s / 60);
    s = s % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }
  function fmtTime(ms) {
    var s = Math.round(ms / 1000), m = Math.floor(s / 60);
    s = s % 60;
    return m ? m + ' min ' + s + ' s' : s + ' s';
  }
  // Intrinsic sizes of the figure SVGs (viewBox), so the card does not jump while a figure loads.
  var FIG_SIZE = { 'figures/fq_trans.svg': [403, 216] };
  function figureHtml(src, lazy) {
    var wh = FIG_SIZE[src] || [403, 187];
    return '<div class="figure"><img src="' + esc(src) + '" width="' + wh[0] + '" height="' + wh[1] + '" alt="Figure for this question" loading="' + (lazy ? 'lazy' : 'eager') + '"></div>';
  }
  function plainLen(tex) {
    return tex.replace(/\\[a-zA-Z]+/g, 'x').replace(/[${}^_\\ ]/g, '').length;
  }
  function stopTimers() {
    if (timerId) { clearInterval(timerId); timerId = null; }
    if (advanceId) { clearTimeout(advanceId); advanceId = null; }
  }
  function prefersReducedMotion() {
    return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  function focusMain() {
    try { app.focus({ preventScroll: true }); } catch (e) { app.focus(); }
    window.scrollTo(0, 0);
  }

  /* ---------- theme ---------- */
  var themeBtn = document.getElementById('themeBtn');
  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    themeBtn.setAttribute('aria-label', t === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#0f1726' : '#ffffff');
  }
  applyTheme(document.documentElement.getAttribute('data-theme') || 'light');
  themeBtn.addEventListener('click', function () {
    var t = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(t);
    try { localStorage.setItem(KEY_THEME, t); } catch (e) {}
  });

  document.getElementById('brand').addEventListener('click', function (e) {
    e.preventDefault();
    if (DATA) showHome();
  });

  /* ---------- question pool ---------- */
  function pool(opts) {
    var lec = opts.lectures;
    var out = [];
    if (opts.type !== 'mcq') DATA.trueFalse.forEach(function (q) { if (lec.indexOf(q.lecture) >= 0) out.push(q); });
    if (opts.type !== 'tf') DATA.mcq.forEach(function (q) { if (lec.indexOf(q.lecture) >= 0) out.push(q); });
    return out;
  }
  function pastPool(set) {
    return DATA.pastExam.filter(function (q) {
      if (set === 'paper') return q.group === 'P1' || q.group === 'P2';
      if (set === 'more') return q.group === 'P3';
      return true;
    });
  }
  // The real oral: the true/false part (P1), then the multiple-choice part (P2).
  function paperQuestions() {
    return DATA.pastExam.filter(function (q) { return q.group === 'P1'; })
      .concat(DATA.pastExam.filter(function (q) { return q.group === 'P2'; }));
  }
  function weakPast(opts) {
    if (!opts.weakPast) return [];
    return DATA.pastExam.filter(function (q) {
      return q.id in progress.weak && (opts.type === 'mixed' || opts.type === q.type);
    });
  }
  function weakPool(opts) {
    return pool(opts).filter(function (q) { return q.id in progress.weak; }).concat(weakPast(opts));
  }
  function flashPool(opts) {
    return DATA.fillBlank.filter(function (q) { return opts.lectures.indexOf(q.lecture) >= 0; });
  }
  function takeCount(list, count) {
    list = shuffle(list);
    return count === 'all' ? list : list.slice(0, parseInt(count, 10));
  }

  // Build a round item. Options are shuffled; `correct` tracks the right one after shuffling.
  function makeItem(q) {
    var past = !!q.group;
    if ('statement' in q || q.type === 'tf') {
      return { q: q, kind: 'tf', text: past ? q.question : q.statement, opts: ['True', 'False'], correct: q.answer ? 0 : 1, answer: null, done: false };
    }
    var order = [0, 1, 2];
    // Past-exam options keep the order of the paper (notes refer to "(a)", "(b)").
    // A few bank explanations refer to options by position ("the third option"); keep those in order too.
    if (!past && !/\b(first|second|third)\b/i.test(q.why)) order = shuffle(order);
    return {
      q: q, kind: 'mcq', text: q.question,
      opts: order.map(function (i) { return q.options[i]; }),
      correct: order.indexOf(q.answerIndex),
      inline: q.options.every(function (o) { return plainLen(o) <= 12; }),
      answer: null, done: false
    };
  }

  /* ---------- HOME ---------- */
  function showHome() {
    stopTimers();
    session = null;
    screen = 'home';
    var s = settings;

    var modesHtml = Object.keys(MODES).map(function (k) {
      var rec = MODES[k].rec;
      return '<label class="mode' + (rec ? ' mode-rec' : '') + '"><input type="radio" name="mode" value="' + k + '"' + (s.mode === k ? ' checked' : '') + '>' +
        '<span class="dot" aria-hidden="true"></span><span><span class="mode-name">' + MODES[k].name +
        (rec ? ' <span class="mode-tag">Recommended start</span>' : '') + '</span>' +
        '<span class="mode-desc">' + MODES[k].desc + '</span></span></label>';
    }).join('');

    function seg(name, values, labels, current) {
      return values.map(function (v, i) {
        return '<label><input type="radio" name="' + name + '" value="' + v + '"' + (String(current) === String(v) ? ' checked' : '') + '><span>' + labels[i] + '</span></label>';
      }).join('');
    }

    var lecHtml = [1, 2, 3, 4].map(function (n) {
      return '<label class="check"><input type="checkbox" name="lec" value="' + n + '"' + (s.lectures.indexOf(n) >= 0 ? ' checked' : '') + '>' +
        '<span>' + esc(lectureName(n)) + ' <small data-lec-count="' + n + '"></small></span></label>';
    }).join('') +
      '<label class="check" id="weakPastRow"><input type="checkbox" name="weakPast"' + (s.weakPast ? ' checked' : '') + '>' +
        '<span>Past exam questions <small id="weakPastCount"></small></span></label>';

    var nPaper = paperQuestions().length;
    var nTf = DATA.pastExam.filter(function (q) { return q.group === 'P1'; }).length;

    app.innerHTML =
      '<div class="enter">' +
      '<div class="home-intro"><h1>Practise for the oral</h1>' +
      '<p>' + (DATA.trueFalse.length + DATA.mcq.length + DATA.pastExam.length) + ' multiple-choice and true/false questions on single-degree-of-freedom systems, ' + DATA.pastExam.length + ' of them from previous oral exams. Based on Rao\'s <i>Mechanical Vibrations</i> as taught in the lectures.</p></div>' +

      '<section class="section" aria-labelledby="mTitle"><h2 class="section-title" id="mTitle">Mode</h2>' +
      '<div class="modes" role="radiogroup" aria-labelledby="mTitle">' + modesHtml + '</div></section>' +

      '<section class="section" aria-labelledby="fTitle"><h2 class="section-title" id="fTitle">Questions</h2><div class="filters">' +
        '<div class="filter" id="fPaper"><fieldset class="seg"><legend class="filter-label">Exam</legend>' +
          seg('paper', ['bank', 'past'], ['Question bank', 'Past paper 2024–25'], s.paper) + '</fieldset>' +
          '<p class="filter-help" id="paperHelp">The real oral: ' + nTf + ' true/false, then ' + (nPaper - nTf) + ' multiple choice. ' + PAPER_MINUTES + ' minutes in total, results at the end.</p></div>' +
        '<div class="filter" id="fSet"><fieldset class="seg"><legend class="filter-label">Questions</legend>' +
          seg('pastSet', ['all', 'paper', 'more'], ['All ' + DATA.pastExam.length, '2024–25 paper (' + nPaper + ')', 'More true/false (' + pastPool('more').length + ')'], s.pastSet) + '</fieldset></div>' +
        '<div class="filter" id="fType"><fieldset class="seg"><legend class="filter-label">Type</legend>' +
          seg('type', ['mixed', 'mcq', 'tf'], ['Mixed', 'MCQ', 'True/false'], s.type) + '</fieldset></div>' +
        '<div class="filter" id="fLec"><fieldset style="border:0;padding:0;margin:0"><legend class="filter-label">Lectures</legend><div class="lectures">' + lecHtml + '</div></fieldset></div>' +
        '<div class="filter" id="fCount"><fieldset class="seg"><legend class="filter-label">Number of questions</legend>' +
          seg('count', ['10', '20', '40', 'all'], ['10', '20', '40', 'All'], s.count) + '</fieldset></div>' +
        '<div class="filter" id="fTime"><label class="filter-label" for="secs">Time per question</label>' +
          '<div class="slider-row"><input type="range" id="secs" min="15" max="90" step="5" value="' + s.seconds + '">' +
          '<span class="slider-val" id="secsVal">' + s.seconds + ' s</span></div></div>' +
      '</div></section>' +

      '<div class="start-row"><button type="button" class="btn btn-primary btn-block" id="startBtn">Start</button>' +
      '<p class="start-note" id="startNote" aria-live="polite"></p></div>' +

      '<div class="stats" id="stats"></div>' +
      '</div>';

    document.getElementById('secs').addEventListener('input', function (e) {
      settings.seconds = parseInt(e.target.value, 10);
      document.getElementById('secsVal').textContent = settings.seconds + ' s';
      save(KEY_SETTINGS, settings);
    });
    document.getElementById('startBtn').addEventListener('click', startRound);
    refreshHome();
    renderStats();
  }

  function onHomeChange(e) {
    if (screen !== 'home') return;
    var t = e.target;
    if (t.name === 'mode') settings.mode = t.value;
    else if (t.name === 'type') settings.type = t.value;
    else if (t.name === 'count') settings.count = t.value;
    else if (t.name === 'paper') settings.paper = t.value;
    else if (t.name === 'pastSet') settings.pastSet = t.value;
    else if (t.name === 'weakPast') settings.weakPast = t.checked;
    else if (t.name === 'lec') {
      settings.lectures = Array.prototype.slice.call(app.querySelectorAll('input[name="lec"]:checked'))
        .map(function (i) { return parseInt(i.value, 10); });
    }
    save(KEY_SETTINGS, settings);
    refreshHome();
  }

  function isPaperExam(s) { return s.mode === 'exam' && s.paper === 'past'; }
  function available(opts) {
    if (opts.mode === 'past') return pastPool(opts.pastSet).length;
    if (isPaperExam(opts)) return paperQuestions().length;
    if (opts.mode === 'flash') return flashPool(opts).length;
    if (opts.mode === 'weak') return weakPool(opts).length;
    return pool(opts).length;
  }

  function refreshHome() {
    var s = settings;
    var paper = isPaperExam(s), past = s.mode === 'past';
    document.getElementById('fPaper').hidden = s.mode !== 'exam';
    document.getElementById('fSet').hidden = !past;
    document.getElementById('fType').hidden = s.mode === 'flash' || past || paper;
    document.getElementById('fLec').hidden = past || paper;
    document.getElementById('fCount').hidden = past || paper;
    document.getElementById('fTime').hidden = s.mode !== 'exam' || paper;
    document.getElementById('weakPastRow').hidden = s.mode !== 'weak';
    var visible = Array.prototype.filter.call(app.querySelectorAll('.filters > .filter'), function (f) { f.classList.remove('is-last'); return !f.hidden; });
    if (visible.length) visible[visible.length - 1].classList.add('is-last');
    document.getElementById('weakPastCount').textContent = '(' + weakPast({ type: s.type, weakPast: true }).length + ' weak)';
    [1, 2, 3, 4].forEach(function (n) {
      var o = { mode: s.mode, type: s.type, lectures: [n], weakPast: false };
      var c = available(o);
      var unit = s.mode === 'flash' ? 'cards' : (s.mode === 'weak' ? 'weak' : 'questions');
      app.querySelector('[data-lec-count="' + n + '"]').textContent = '(' + c + ' ' + unit + ')';
    });
    var n = available(s);
    var want = (past || paper || s.count === 'all') ? n : Math.min(n, parseInt(s.count, 10));
    var needsLecture = !past && !paper && !(s.mode === 'weak' && s.weakPast);
    var btn = document.getElementById('startBtn');
    var note = document.getElementById('startNote');
    note.classList.remove('is-error');
    if (needsLecture && !s.lectures.length) {
      btn.disabled = true; note.textContent = 'Pick at least one lecture.'; note.classList.add('is-error');
    } else if (!n) {
      btn.disabled = true;
      note.textContent = s.mode === 'weak'
        ? 'No weak questions here yet. Questions you answer wrong in practice or exam mode show up in this list.'
        : 'No questions match these filters.';
      note.classList.add('is-error');
    } else {
      btn.disabled = false;
      var noun = s.mode === 'flash' ? (want === 1 ? 'card' : 'cards') : (want === 1 ? 'question' : 'questions');
      btn.textContent = paper
        ? 'Start the past paper, ' + want + ' questions'
        : 'Start ' + MODES[s.mode].name.toLowerCase() + ', ' + want + ' ' + noun;
      note.textContent = paper ? ''
        : s.mode === 'exam' ? 'About ' + Math.ceil(want * s.seconds / 60) + ' min at most. Results appear at the end.'
        : past ? 'In the order they appeared on the paper.'
        : '';
    }
  }

  function renderStats() {
    var ids = Object.keys(progress.q);
    var a = 0, c = 0;
    ids.forEach(function (id) { a += progress.q[id].a; c += progress.q[id].c; });
    var weak = Object.keys(progress.weak).length;
    var el = document.getElementById('stats');
    el.innerHTML =
      '<span>Questions seen <b>' + ids.length + '</b> of ' + (DATA.trueFalse.length + DATA.mcq.length + DATA.pastExam.length) + '</span>' +
      '<span>Accuracy <b>' + (a ? Math.round(100 * c / a) + '%' : 'none yet') + '</b></span>' +
      '<span>Weak <b>' + weak + '</b></span>' +
      (ids.length ? '<button type="button" class="btn-link" id="resetBtn">Reset progress</button>' : '');
    var rb = document.getElementById('resetBtn');
    if (rb) rb.addEventListener('click', openConfirm);
  }

  /* ---------- confirm dialog (reset progress, end exam) ---------- */
  var box = document.getElementById('confirmBox');
  var yesBtn = document.getElementById('confirmYes');
  var noBtn = document.getElementById('confirmNo');
  var lastFocus = null;
  var onYes = null;
  function confirmDialog(o) {
    lastFocus = document.activeElement;
    document.getElementById('confirmTitle').textContent = o.title;
    document.getElementById('confirmText').textContent = o.text;
    noBtn.textContent = o.no;
    yesBtn.textContent = o.yes;
    yesBtn.className = 'btn ' + (o.danger ? 'btn-danger' : 'btn-primary');
    onYes = o.onYes;
    box.hidden = false;
    noBtn.focus();
  }
  function openConfirm() {
    confirmDialog({
      title: 'Reset progress?',
      text: 'This clears your answer history and weak-question list on this device. It cannot be undone.',
      no: 'Keep progress', yes: 'Reset progress', danger: true,
      onYes: function () {
        progress = { q: {}, weak: {} };
        save(KEY_PROGRESS, progress);
        if (screen === 'home') { refreshHome(); renderStats(); document.getElementById('startBtn').focus(); }
      }
    });
  }
  function closeConfirm() {
    box.hidden = true;
    onYes = null;
    if (lastFocus && document.body.contains(lastFocus)) lastFocus.focus();
  }
  noBtn.addEventListener('click', closeConfirm);
  yesBtn.addEventListener('click', function () {
    var fn = onYes;
    box.hidden = true;
    onYes = null;
    if (fn) fn();
  });
  box.addEventListener('click', function (e) { if (e.target === box) closeConfirm(); });
  // Keep Tab inside the dialog while it is open.
  box.addEventListener('keydown', function (e) {
    if (e.key !== 'Tab') return;
    var first = noBtn, last = yesBtn;
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  /* ---------- start ---------- */
  function startRound() {
    var s = settings;
    if (s.mode === 'flash') return startFlash(takeCount(flashPool(s), s.count));
    if (s.mode === 'past') return startQuiz('past', pastPool(s.pastSet));
    if (isPaperExam(s)) return startQuiz('exam', paperQuestions(), { paper: true });
    var list = s.mode === 'weak' ? weakPool(s) : pool(s);
    startQuiz(s.mode, takeCount(list, s.count));
  }

  function startQuiz(mode, questions, opt) {
    if (!questions.length) return showHome();
    var paper = !!(opt && opt.paper);
    session = {
      mode: mode,
      paper: paper,
      items: questions.map(makeItem),
      i: 0,
      start: Date.now(),
      end: null,
      seconds: settings.seconds,
      deadline: paper ? Date.now() + PAPER_MINUTES * 60000 : null
    };
    screen = 'quiz';
    renderQuestion();
  }

  /* ---------- QUIZ ---------- */
  function renderQuestion() {
    stopTimers();
    var S = session, it = S.items[S.i], q = it.q;
    var n = S.items.length;
    var correctSoFar = S.items.filter(function (x) { return x.done && x.answer === x.correct; }).length;
    var answeredSoFar = S.items.filter(function (x) { return x.done; }).length;
    var isExam = S.mode === 'exam';

    var optsHtml;
    if (it.kind === 'tf') {
      optsHtml = '<div class="tf" role="group" aria-label="Answer">' + it.opts.map(function (o, i) {
        return '<button type="button" class="opt" data-i="' + i + '"><span class="letter" aria-hidden="true"></span><span class="txt">' + o + '</span><span class="mark"></span></button>';
      }).join('') + '</div>';
    } else {
      optsHtml = '<ul class="options' + (it.inline ? ' inline' : '') + '" role="list">' + it.opts.map(function (o, i) {
        return '<li><button type="button" class="opt" data-i="' + i + '"><span class="letter" aria-hidden="true">' + LETTERS[i] + '</span>' +
          '<span class="txt"><span class="sr-only">Option ' + LETTERS[i] + ': </span>' + o + '</span><span class="mark"></span></button></li>';
      }).join('') + '</ul>';
    }

    var keyHint = it.kind === 'tf'
      ? 'Keys: <kbd>T</kbd> true, <kbd>F</kbd> false' + (isExam ? ', <kbd>Enter</kbd> skip' : ', <kbd>Enter</kbd> next')
      : 'Keys: <kbd>1</kbd><kbd>2</kbd><kbd>3</kbd> or <kbd>A</kbd><kbd>B</kbd><kbd>C</kbd>' + (isExam ? ', <kbd>Enter</kbd> skip' : ', <kbd>Enter</kbd> next');

    app.innerHTML =
      '<div class="quiz-bar">' +
        '<button type="button" class="btn btn-quiet" id="endBtn">End</button>' +
        '<div class="progress" role="progressbar" aria-label="Round progress" aria-valuemin="0" aria-valuemax="' + n + '" aria-valuenow="' + S.i + '"><i style="width:' + (100 * S.i / n) + '%"></i></div>' +
        (S.paper
          ? '<div class="clock" id="timer" role="timer" aria-label="Time left for the whole exam"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9.5 2.5h5"/></svg><b id="timerTxt">' + fmtClock(S.deadline - Date.now()) + '</b></div>'
          : isExam
          ? '<div class="timer" id="timer" role="timer" aria-label="Seconds left"><svg viewBox="0 0 46 46" aria-hidden="true"><circle class="track" cx="23" cy="23" r="20"/><circle class="arc" cx="23" cy="23" r="20" stroke-dasharray="125.66" stroke-dashoffset="0"/></svg><b id="timerTxt">' + S.seconds + '</b></div>'
          : '<span class="score-pill" aria-label="Correct so far">' + correctSoFar + ' / ' + answeredSoFar + ' correct</span>') +
      '</div>' +
      '<h1 class="sr-only">' + (S.paper ? 'Past paper exam' : MODES[S.mode].name) + ', question ' + (S.i + 1) + ' of ' + n + '</h1>' +
      '<article class="card enter" aria-labelledby="qText">' +
        '<div class="q-head"><span class="q-lec">' + esc(sectionName(q)) + '</span><span class="q-num">Question ' + (S.i + 1) + ' of ' + n + '</span></div>' +
        '<span class="q-kind">' + (it.kind === 'tf' ? 'True or false?' : 'Choose one') + '</span>' +
        '<p class="q-text" id="qText">' + it.text + '</p>' +
        (q.figure ? figureHtml(q.figure, false) : '') +
        optsHtml +
        '<div id="fb"></div>' +
        '<div class="next-row" id="nextRow">' + (isExam ? '<button type="button" class="btn btn-quiet" id="skipBtn">Skip</button>' : '') + '</div>' +
        '<p class="key-hint">' + keyHint + '</p>' +
      '</article>';

    renderMath(app);
    app.querySelectorAll('.opt').forEach(function (b) {
      b.addEventListener('click', function () { choose(parseInt(b.getAttribute('data-i'), 10)); });
    });
    document.getElementById('endBtn').addEventListener('click', function () {
      if (session.mode !== 'exam') return endRound();
      confirmDialog({
        title: 'End the exam now?',
        text: session.paper
          ? 'Questions you have not answered count as unanswered in your score out of ' + session.items.length + '. The clock keeps running while this is open.'
          : 'Questions you have not reached are left out of the result. The timer keeps running while this is open.',
        no: 'Keep going', yes: 'End exam', danger: false,
        onYes: function () { if (screen === 'quiz') endRound(); }
      });
    });
    var sk = document.getElementById('skipBtn');
    if (sk) sk.addEventListener('click', function () { examTimeout(true); });
    focusMain();
    if (isExam) startTimer();
  }

  function startTimer() {
    var S = session;
    if (S.paper) return startClock();
    var total = S.seconds * 1000, deadline = Date.now() + total;
    var arc = app.querySelector('.timer .arc'), txt = document.getElementById('timerTxt'), box = document.getElementById('timer');
    function tick() {
      var left = Math.max(0, deadline - Date.now());
      var secs = Math.ceil(left / 1000);
      txt.textContent = secs;
      arc.setAttribute('stroke-dashoffset', String(125.66 * (1 - left / total)));
      box.classList.toggle('low', secs <= 5);
      if (left <= 0) examTimeout(false);
    }
    tick();
    timerId = setInterval(tick, 250);
  }

  // Past paper: one clock for the whole exam. When it runs out, the rest is unanswered.
  function startClock() {
    var S = session, txt = document.getElementById('timerTxt'), box = document.getElementById('timer');
    function tick() {
      var left = Math.max(0, S.deadline - Date.now());
      txt.textContent = fmtClock(left);
      box.classList.toggle('low', left <= 120000);
      if (left <= 0) paperTimeUp();
    }
    tick();
    timerId = setInterval(tick, 500);
  }
  function paperTimeUp() {
    stopTimers();
    var S = session;
    S.items.forEach(function (x) { if (!x.done) { x.done = true; x.answer = null; x.timedOut = true; } });
    S.end = S.deadline;
    showResult();
  }

  function examTimeout(skipped) {
    var S = session, it = S.items[S.i];
    if (!it || it.done) return;
    stopTimers();
    it.done = true; it.answer = null; it.timedOut = !skipped;
    recordAnswer(it.q.id, false);
    goNext();
  }

  function choose(i) {
    var S = session, it = S.items[S.i];
    if (!it || it.done) return;
    if (i < 0 || i >= it.opts.length) return;
    it.done = true;
    it.answer = i;
    var ok = i === it.correct;
    recordAnswer(it.q.id, ok);
    var buttons = app.querySelectorAll('.opt');
    buttons.forEach(function (b) { b.disabled = true; });

    if (S.mode === 'exam') {
      stopTimers();
      buttons[i].classList.add('is-picked');
      buttons[i].querySelector('.mark').innerHTML = '<span class="sr-only">Selected</span>';
      advanceId = setTimeout(goNext, prefersReducedMotion() ? 150 : 380);
      return;
    }

    // Practice / weak: lock and show feedback
    buttons.forEach(function (b, k) {
      var m = b.querySelector('.mark');
      if (k === it.correct) {
        b.classList.add('is-right');
        m.innerHTML = ICON_CHECK + '<span>' + (k === i ? 'Your answer' : 'Correct answer') + '</span>';
      } else if (k === i) {
        b.classList.add('is-wrong');
        m.innerHTML = ICON_CROSS + '<span>Your answer</span>';
      } else {
        b.classList.add('is-dim');
      }
    });
    var weakNote = '';
    if (S.mode === 'weak') {
      if (!ok) weakNote = '<p class="flash-small">Stays on your weak list.</p>';
      else if (it.q.id in progress.weak) weakNote = '<p class="flash-small">One more correct answer clears it from your weak list.</p>';
      else weakNote = '<p class="flash-small">Cleared from your weak list.</p>';
    }
    var fb = document.getElementById('fb');
    fb.innerHTML =
      '<div class="feedback ' + (ok ? 'ok' : 'bad') + ' enter" role="status">' +
        '<div class="fb-head">' + (ok ? ICON_CHECK + 'Correct' : ICON_CROSS + 'Wrong') + '</div>' +
        '<div class="fb-body">' + whyHtml(it.q) + weakNote + '</div>' +
      '</div>';
    renderMath(fb);
    var last = S.i === S.items.length - 1;
    var nr = document.getElementById('nextRow');
    nr.innerHTML = '<button type="button" class="btn btn-primary" id="nextBtn">' + (last ? 'See results' : 'Next question') + '</button>';
    var nb = document.getElementById('nextBtn');
    nb.addEventListener('click', goNext);
    nb.focus({ preventScroll: true });
    if (fb.scrollIntoView) {
      var r = fb.getBoundingClientRect();
      if (r.bottom > window.innerHeight) fb.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
  }

  function whyHtml(q) {
    return '<div class="why-en"><span class="why-label">Why</span>' + q.why + '</div>' +
      (q.why_ar ? '<div class="why-ar" dir="rtl" lang="ar"><span class="why-label">الشرح</span>' + q.why_ar + '</div>' : '') +
      (q.note ? '<div class="key-note"><span class="key-note-title">About the key on the paper</span>' + q.note + '</div>' : '');
  }

  function goNext() {
    stopTimers();
    var S = session;
    if (!S) return;
    if (S.i < S.items.length - 1) { S.i += 1; renderQuestion(); }
    else showResult();
  }

  function endRound() {
    stopTimers();
    var S = session;
    if (S.paper) {
      S.items.forEach(function (x) { if (!x.done) { x.done = true; x.answer = null; } });
      return showResult(true);
    }
    // Count only the questions reached so far; the current one counts if it was answered.
    var reached = S.items.slice(0, S.i + (S.items[S.i].done ? 1 : 0));
    if (!reached.length) return showHome();
    S.items = reached;
    showResult(true);
  }

  /* ---------- RESULTS ---------- */
  function showResult(endedEarly) {
    stopTimers();
    screen = 'result';
    var S = session;
    S.end = S.end || Date.now();
    var items = S.items, n = items.length;
    var right = items.filter(function (x) { return x.answer === x.correct; }).length;
    var skipped = items.filter(function (x) { return x.answer === null; }).length;
    var pct = n ? Math.round(100 * right / n) : 0;

    var lecs = {}, hasPast = false;
    items.forEach(function (x) {
      var l = sectionKey(x.q);
      if (x.q.group) hasPast = true;
      lecs[l] = lecs[l] || { n: 0, r: 0, name: sectionName(x.q) };
      lecs[l].n += 1;
      if (x.answer === x.correct) lecs[l].r += 1;
    });
    var lecRows = Object.keys(lecs).sort().map(function (l) {
      var v = lecs[l], p = Math.round(100 * v.r / v.n);
      return '<tr><td>' + esc(v.name) + '</td><td style="width:28%"><div class="bar" aria-hidden="true"><i style="width:' + p + '%"></i></div></td>' +
        '<td class="num">' + v.r + ' / ' + v.n + '</td><td class="num">' + p + '%</td></tr>';
    }).join('');

    function rank(x) { return x.answer === x.correct ? 2 : (x.answer === null ? 1 : 0); }
    var ordered = items.slice().sort(function (a, b) { return rank(a) - rank(b); });

    function optText(x, i) {
      if (i === null || i === undefined) return '<i>no answer</i>';
      return x.kind === 'tf' ? x.opts[i] : '(' + LETTERS[i] + ') ' + x.opts[i];
    }

    var review = ordered.map(function (x) {
      var st = rank(x);
      var cls = st === 2 ? 'r-ok' : (st === 1 ? 'r-skip' : 'r-bad');
      var label = st === 2 ? ICON_CHECK + 'Correct' : (st === 1 ? ICON_DASH + (x.timedOut ? 'Unanswered, time ran out' : 'Unanswered') : ICON_CROSS + 'Wrong');
      return '<li class="' + cls + '">' +
        '<div class="r-status">' + label + '</div>' +
        '<p class="r-q">' + x.text + '</p>' +
        (x.q.figure ? figureHtml(x.q.figure, true) : '') +
        '<div class="r-ans">' +
          (st === 2 ? '' : '<div><span class="lbl">Your answer: </span>' + optText(x, x.answer) + '</div>') +
          '<div><span class="lbl">Correct answer: </span>' + optText(x, x.correct) + '</div>' +
        '</div>' + whyHtml(x.q) + '</li>';
    }).join('');

    var missed = items.filter(function (x) { return x.answer !== x.correct; }).map(function (x) { return x.q; });
    var title = S.paper ? 'Past paper result' : S.mode === 'exam' ? 'Exam result' : S.mode === 'weak' ? 'Weak-question round'
      : S.mode === 'past' ? 'Past exams result' : 'Practice result';

    app.innerHTML =
      '<div class="enter">' +
      '<h1 style="font-size:1.45rem;margin-bottom:16px">' + title + (endedEarly ? ' (ended early)' : '') + '</h1>' +
      '<div class="card"><div class="result-top">' +
        '<div class="score-big">' + right + '<small> / ' + n + '</small></div>' +
        '<div class="result-meta"><span><b>' + pct + '%</b> correct</span>' +
        '<span>Time taken <b>' + fmtTime(S.end - S.start) + '</b>' + (S.paper ? ' of ' + PAPER_MINUTES + ' min' : '') + '</span>' +
        (skipped ? '<span>Unanswered <b>' + skipped + '</b></span>' : '') +
        (S.mode === 'weak' ? '<span>Weak list now <b>' + Object.keys(progress.weak).length + '</b></span>' : '') +
        '</div></div></div>' +

      '<section class="section"><h2 class="section-title">' + (hasPast ? 'Score per section' : 'Score per lecture') + '</h2>' +
      '<table class="lec-table"><thead><tr><th>' + (hasPast ? 'Section' : 'Lecture') + '</th><th><span class="sr-only">Bar</span></th><th class="num">Score</th><th class="num">%</th></tr></thead><tbody>' + lecRows + '</tbody></table></section>' +

      '<div class="result-actions">' +
        (missed.length ? '<button type="button" class="btn btn-primary" id="retryBtn">Practise the ' + missed.length + ' missed</button>' : '') +
        '<button type="button" class="btn btn-quiet" id="againBtn">New round</button>' +
        '<button type="button" class="btn btn-quiet" id="homeBtn">Home</button>' +
      '</div>' +

      '<section class="section"><h2 class="section-title">Review' + (missed.length ? ', mistakes first' : '') + '</h2><ol class="review">' + review + '</ol></section>' +
      '</div>';

    renderMath(app);
    var rb = document.getElementById('retryBtn');
    if (rb) rb.addEventListener('click', function () { startQuiz('practice', shuffle(missed)); });
    document.getElementById('againBtn').addEventListener('click', startRound);
    document.getElementById('homeBtn').addEventListener('click', showHome);
    focusMain();
  }

  /* ---------- FLASHCARDS ---------- */
  function startFlash(cards) {
    if (!cards.length) return showHome();
    session = { mode: 'flash', cards: cards, i: 0, knew: [], missed: [], flipped: false };
    screen = 'flash';
    renderFlash();
  }

  function blanks(s) {
    return s.replace(/_{3,}/g, '<span class="blank" aria-label="blank"></span>');
  }

  function renderFlash() {
    var S = session, c = S.cards[S.i], n = S.cards.length;
    S.flipped = false;
    app.innerHTML =
      '<div class="quiz-bar">' +
        '<button type="button" class="btn btn-quiet" id="endBtn">End</button>' +
        '<div class="progress" role="progressbar" aria-label="Round progress" aria-valuemin="0" aria-valuemax="' + n + '" aria-valuenow="' + S.i + '"><i style="width:' + (100 * S.i / n) + '%"></i></div>' +
        '<span class="score-pill">' + S.knew.length + ' known</span>' +
      '</div>' +
      '<h1 class="sr-only">Flashcards, card ' + (S.i + 1) + ' of ' + n + '</h1>' +
      '<div class="q-head" style="border:0;margin-bottom:6px;padding-bottom:0"><span class="q-lec">' + esc(lectureName(c.lecture)) + '</span><span class="q-num">Card ' + (S.i + 1) + ' of ' + n + '</span></div>' +
      '<div class="flash enter" id="flash">' +
        '<div class="flash-inner" id="flashInner" role="button" tabindex="0" aria-label="Flashcard. Press to show the answer." aria-pressed="false">' +
          '<div class="flash-face flash-front"><p class="flash-prompt">' + blanks(c.prompt) + '</p><p class="flash-hint">Tap the card to show the answer</p></div>' +
          '<div class="flash-face flash-back" aria-hidden="true"><p class="flash-small">' + blanks(c.prompt) + '</p><p class="flash-answer">' + c.answer + '</p><p class="flash-hint">Tap to flip back</p></div>' +
        '</div>' +
      '</div>' +
      '<div class="flash-actions">' +
        '<button type="button" class="btn btn-didnt" id="didntBtn">' + ICON_CROSS + "Didn't</button>" +
        '<button type="button" class="btn btn-knew" id="knewBtn">' + ICON_CHECK + 'Knew it</button>' +
      '</div>' +
      '<p class="key-hint">Keys: <kbd>Space</kbd> flip, <kbd>K</kbd> knew it, <kbd>D</kbd> didn\'t</p>';

    renderMath(app);
    var inner = document.getElementById('flashInner');
    inner.addEventListener('click', flip);
    inner.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); flip(); }
    });
    document.getElementById('knewBtn').addEventListener('click', function () { rateCard(true); });
    document.getElementById('didntBtn').addEventListener('click', function () { rateCard(false); });
    document.getElementById('endBtn').addEventListener('click', function () {
      if (!S.knew.length && !S.missed.length) return showHome();
      showFlashResult(true);
    });
    focusMain();
  }

  function flip() {
    var S = session;
    S.flipped = !S.flipped;
    var f = document.getElementById('flash');
    f.classList.toggle('flipped', S.flipped);
    var inner = document.getElementById('flashInner');
    inner.setAttribute('aria-pressed', S.flipped ? 'true' : 'false');
    inner.setAttribute('aria-label', S.flipped ? 'Flashcard, answer shown. Press to show the prompt.' : 'Flashcard. Press to show the answer.');
    f.querySelector('.flash-back').setAttribute('aria-hidden', S.flipped ? 'false' : 'true');
    f.querySelector('.flash-front').setAttribute('aria-hidden', S.flipped ? 'true' : 'false');
  }

  function rateCard(knew) {
    var S = session, c = S.cards[S.i];
    (knew ? S.knew : S.missed).push(c);
    if (S.i < S.cards.length - 1) { S.i += 1; renderFlash(); }
    else showFlashResult(false);
  }

  function showFlashResult(endedEarly) {
    screen = 'flashResult';
    var S = session, total = S.knew.length + S.missed.length;
    var list = S.missed.map(function (c) {
      return '<li class="r-bad"><div class="r-status">' + ICON_CROSS + "Didn't know</div>" +
        '<p class="r-q">' + blanks(c.prompt) + '</p><div class="r-ans"><div><span class="lbl">Answer: </span><b>' + c.answer + '</b></div></div></li>';
    }).join('');
    app.innerHTML =
      '<div class="enter">' +
      '<h1 style="font-size:1.45rem;margin-bottom:16px">Flashcards done' + (endedEarly ? ' (ended early)' : '') + '</h1>' +
      '<div class="card"><div class="result-top"><div class="score-big">' + S.knew.length + '<small> / ' + total + '</small></div>' +
      '<div class="result-meta"><span>cards you knew</span>' + (S.missed.length ? '<span><b>' + S.missed.length + '</b> to go over again</span>' : '<span>You knew every card.</span>') + '</div></div></div>' +
      '<div class="result-actions">' +
        (S.missed.length ? '<button type="button" class="btn btn-primary" id="retryBtn">Repeat the ' + S.missed.length + ' missed</button>' : '') +
        '<button type="button" class="btn btn-quiet" id="againBtn">New round</button>' +
        '<button type="button" class="btn btn-quiet" id="homeBtn">Home</button>' +
      '</div>' +
      (list ? '<section class="section"><h2 class="section-title">Cards to review</h2><ol class="review">' + list + '</ol></section>' : '') +
      '</div>';
    renderMath(app);
    var rb = document.getElementById('retryBtn');
    var missed = S.missed.slice();
    if (rb) rb.addEventListener('click', function () { startFlash(shuffle(missed)); });
    document.getElementById('againBtn').addEventListener('click', startRound);
    document.getElementById('homeBtn').addEventListener('click', showHome);
    focusMain();
  }

  /* ---------- keyboard ---------- */
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!box.hidden) {
      if (e.key === 'Escape') closeConfirm();
      return;
    }
    var k = e.key.toLowerCase();
    if (screen === 'quiz' && session) {
      var it = session.items[session.i];
      if (!it.done) {
        var idx = -1;
        if (it.kind === 'mcq') {
          if (k === '1' || k === 'a') idx = 0;
          else if (k === '2' || k === 'b') idx = 1;
          else if (k === '3' || k === 'c') idx = 2;
        } else {
          if (k === 't' || k === '1') idx = 0;
          else if (k === 'f' || k === '2') idx = 1;
        }
        if (idx >= 0) { e.preventDefault(); choose(idx); return; }
        if (k === 'enter' && session.mode === 'exam' && !(e.target && e.target.tagName === 'BUTTON')) {
          e.preventDefault(); examTimeout(true); return;
        }
      } else if (k === 'enter' && session.mode !== 'exam') {
        if (e.target && e.target.id === 'nextBtn') return; // native click handles it
        e.preventDefault(); goNext();
      }
    } else if (screen === 'flash' && session) {
      if (k === ' ' && !(e.target && e.target.tagName === 'BUTTON')) { e.preventDefault(); flip(); }
      else if (k === 'k' || k === 'y') { e.preventDefault(); rateCard(true); }
      else if (k === 'd' || k === 'n') { e.preventDefault(); rateCard(false); }
    }
  });

  app.addEventListener('change', onHomeChange);

  /* ---------- boot ---------- */
  fetch('questions.json', { cache: 'no-cache' })
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (d) {
      DATA = d;
      d.pastExam = d.pastExam || [];
      d.trueFalse.concat(d.mcq, d.pastExam).forEach(function (q) { ITEMS[q.id] = q; });
      // Drop stale ids from saved progress (e.g. after the question bank changes).
      Object.keys(progress.weak).forEach(function (id) { if (!ITEMS[id]) delete progress.weak[id]; });
      settings.lectures = (settings.lectures || []).filter(function (n) { return [1, 2, 3, 4].indexOf(n) >= 0; });
      if (!MODES[settings.mode]) settings.mode = 'practice';
      // ?q=MC4,FIG1 opens a practice round with just those questions (handy for sharing one question).
      var m = /[?&]q=([^&]+)/.exec(location.search);
      var picked = m ? decodeURIComponent(m[1]).split(',').map(function (id) { return ITEMS[id.trim()]; }).filter(Boolean) : [];
      if (picked.length) startQuiz('practice', picked); else showHome();
    })
    .catch(function () {
      app.innerHTML = '<div class="empty"><h2>The questions could not be loaded</h2>' +
        '<p>Open the site through a web server (for example GitHub Pages, or <code>python -m http.server</code> in this folder), not by double-clicking index.html.</p></div>';
    });
})();
