// "Autós lecke": a lecke egy lépéslista. Mindig tudjuk, hányadik lépésnél járunk,
// ezért megszakítás (hívás, "állj") után ugyanonnan folytatható.
(function () {
  "use strict";
  var SZ, content;
  var KEY = "szogyakorlo-lesson", LEVEL_KEY = "szogyakorlo-level";
  var Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  var SPEED = window.__lessonSpeed || 1; // csak teszteléshez

  var MINUTES = { 20: [6, 6, 4, 4], 25: [8, 8, 5, 4], 30: [9, 9, 6, 6] };
  var BLOCKS = ["Ismétlés", "Történet", "Nyelvtan", "Beszéd"];
  var LEVELS = { 1: "B1", 2: "B2", 3: "B2+" };
  var MODES = { car: "Autós", phone: "Telefonos", desk: "Asztali" };
  var COMMANDS = {
    repeat: ["ismet", "ismetles", "ismeteld", "repeat", "again", "repeat please"],
    next: ["tovabb", "kovetkezo", "next", "skip"],
    stop: ["allj", "alj", "stop", "pause", "szunet"],
    resume: ["folytasd", "folytatas", "continue", "resume", "go on"],
    dunno: ["nem tudom", "i dont know", "i do not know", "dont know"],
    knew: ["tudtam", "jo volt", "i knew it", "i was right"]
  };

  var prefs = load("szogyakorlo-lesson-prefs", { mode: "car", minutes: 25 });
  var lv = load(LEVEL_KEY, { level: 1, results: [], heard: {} });
  var L = null;          // a futó lecke
  var run = 0;           // futásazonosító: ha változik, a régi lépés leáll
  var rec = null, micOk = !!Rec, paused = false, autoPaused = false;

  function load(k, f) { try { var r = localStorage.getItem(Profiles.key(k)); return r ? JSON.parse(r) : f; } catch (e) { return f; } }
  function store(k, v) { try { localStorage.setItem(Profiles.key(k), JSON.stringify(v)); } catch (e) {} }

  // ---------- SZÖVEG ÖSSZEHASONLÍTÁS ----------
  function norm(s) {
    s = String(s || "").toLowerCase().replace(/’/g, "'")
      .replace(/\bcan't\b/g, "cannot").replace(/\bwon't\b/g, "will not").replace(/n't\b/g, " not")
      .replace(/'ve\b/g, " have").replace(/'ll\b/g, " will").replace(/'m\b/g, " am").replace(/'re\b/g, " are")
      .replace(/\b(he|she|it)'s\b/g, "$1 is").replace(/'/g, "");
    return SZ.normalize(s).replace(/\bcan not\b/g, "cannot");
  }
  function commandOf(t) {
    var n = norm(t);
    for (var c in COMMANDS) if (COMMANDS[c].indexOf(n) !== -1) return c;
    return null;
  }
  function similar(a, b) { return 1 - SZ.levenshtein(a, b) / Math.max(a.length, b.length, 1); }
  function has(text, part) { return (" " + text + " ").indexOf(" " + part + " ") !== -1; }
  function matchTerm(said, term) {
    var t = norm(said).replace(/^(to|a|an|the) /, "");
    return String(term).replace(/\([^)]*\)/g, " ").split(/[\/,]/).map(norm).filter(Boolean).some(function (v) {
      v = v.replace(/^(to|a|an|the) /, "");
      return t === v || (v.length > 2 && has(t, v)) || (v.length > 4 && similar(t, v) >= 0.8);
    });
  }
  // mondatnál a nyelvtani kulcsrésznek pontosan szerepelnie kell
  function matchSentence(said, answer, key) {
    // az angol "'s" lehet "is" és "has" is
    var asHas = String(said).replace(/[’']s\b/g, " has");
    return sentenceFits(said, answer, key) || sentenceFits(asHas, answer, key);
  }
  function sentenceFits(said, answer, key) {
    var t = norm(said), a = norm(answer);
    if (!has(t, norm(key))) return false;
    var tw = t.split(" "), aw = a.split(" ");
    var hit = aw.filter(function (w) { return tw.indexOf(w) !== -1; }).length;
    return hit / aw.length >= 0.7;
  }
  function matchKeys(said, keys) {
    var t = " " + norm(said);
    return keys.some(function (k) { return t.indexOf(" " + norm(k)) !== -1; });
  }

  // ---------- HANG ----------
  function stopAudio() {
    SZ.cancelSpeech();
    var r = rec; rec = null;
    if (r) { r.onresult = r.onerror = r.onend = null; try { r.abort(); } catch (e) {} }
  }
  function Stopped() {}
  function check(id) { if (id !== run) throw new Stopped(); }
  function sleep(ms, id) {
    return new Promise(function (ok) { setTimeout(ok, ms * SPEED); }).then(function () { check(id); });
  }
  function speakOne(text, lang, rate) {
    return new Promise(function (ok) {
      if (!window.speechSynthesis) return ok();
      var u = new SpeechSynthesisUtterance(text), done = false;
      function end() { if (!done) { done = true; clearTimeout(guard); ok(); } }
      u.lang = lang; u.rate = rate || 0.95; u.onend = u.onerror = end;
      var guard = setTimeout(end, 4000 + text.length * 130); // ha a telefon nem jelzi a végét
      L.lastUtterance = u;
      speechSynthesis.speak(u);
    });
  }
  // mondatonként beszél, mert a hosszú szöveget a Chrome elvághatja
  async function say(text, lang, id, rate) {
    check(id);
    setStatus("🔊", text);
    var parts = text.match(/[^.!?]+[.!?]*/g) || [text];
    for (var i = 0; i < parts.length; i++) { await speakOne(parts[i].trim(), lang, rate); check(id); }
  }
  var hu = function (t, id) { return say(t, "hu-HU", id); };
  var en = function (t, id, rate) { return say(t, "en-US", id, rate || (lv.level === 3 ? 1 : 0.95)); };

  // egy hallgatási ablak. accept(szöveg) -> igaz, ha jó válasz
  function listen(lang, ms, accept, id) {
    check(id);
    if (!micOk) return sleep(ms * 0.6, id).then(function () { return { type: "off" }; });
    return new Promise(function (resolve) {
      var over = false, heard = "", started = Date.now(), limit = ms * SPEED;
      var timer = setTimeout(function () { end({ type: heard ? "wrong" : "silence", text: heard }); }, limit);
      function end(res) {
        if (over) return;
        over = true; clearTimeout(timer);
        if (id === run) stopAudio();
        resolve(res);
      }
      function start() {
        if (over) return;
        if (id !== run) return end({ type: "silence" });
        var r = new Rec(); rec = r;
        r.lang = lang; r.interimResults = true; r.maxAlternatives = 5; r.continuous = false;
        r.onresult = function (ev) {
          for (var i = ev.resultIndex || 0; i < ev.results.length; i++) {
            var res = ev.results[i];
            if (!res.isFinal) continue;
            for (var a = 0; a < res.length; a++) {
              // a helyes válasz elsőbbséget kap (pl. a "repeat" tananyag is lehet)
              if (accept && accept(res[a].transcript)) return end({ type: "right" });
              var c = commandOf(res[a].transcript);
              if (c) return end({ type: "command", cmd: c });
            }
            heard = res[0].transcript;
            setStatus("🎤", "Hallottam: " + heard);
          }
        };
        r.onerror = function (ev) {
          if (["network", "not-allowed", "service-not-allowed", "audio-capture", "language-not-supported"].indexOf(ev.error) !== -1 && !document.hidden) end({ type: "fail" });
        };
        r.onend = function () { if (!over && Date.now() - started < limit - 800 * SPEED) setTimeout(start, 250 * SPEED); };
        try { r.start(); } catch (e) { end({ type: "fail" }); }
      }
      setStatus("🎤", "Te jössz…");
      setTimeout(start, 300 * SPEED);
    }).then(async function (res) {
      check(id);
      if (res.type === "fail") {
        micOk = false;
        await hu("A hangfelismerés most nem működik. Csak hallgatás módra váltok.", id);
        return { type: "off" };
      }
      if (res.type === "command") {
        if (res.cmd === "stop") { pause(false); throw new Stopped(); }
        if (res.cmd === "next") { skip(); throw new Stopped(); }
        if (res.cmd === "repeat") { restart(); throw new Stopped(); }
        if (res.cmd === "resume") return { type: "silence" };
      }
      return res;
    });
  }

  // ---------- SZINT ----------
  function score(ok) {
    lv.results.push(ok ? 1 : 0);
    if (lv.results.length > 30) lv.results.shift();
    if (lv.results.length === 30) {
      var rate = lv.results.reduce(function (a, b) { return a + b; }, 0) / 30;
      if (rate >= 0.8 && lv.level < 3) { lv.level++; lv.results = []; L.notice = "Gratulálok, szintet léptél. A következő leckétől nehezebb anyag jön."; }
      else if (rate < 0.4 && lv.level > 1) { lv.level--; lv.results = []; L.notice = "A következő leckében kicsit könnyítek."; }
    }
    store(LEVEL_KEY, lv);
  }

  // ---------- HIBANAPLÓ (témánként az utolsó 10 válasz) ----------
  function logTopic(tid, ok) {
    if (!lv.topics) lv.topics = {};
    var r = lv.topics[tid] || [];
    r.push(ok ? 1 : 0);
    lv.topics[tid] = r.slice(-10);
    store(LEVEL_KEY, lv);
  }
  function errorRate(tid) {
    var r = (lv.topics || {})[tid];
    return r && r.length ? 1 - r.reduce(function (a, b) { return a + b; }, 0) / r.length : 0;
  }
  // magas pont = előbb kerül sorra: sok hiba vagy rég hallott téma
  function priority(g) {
    var last = lv.heard["g_" + g.id];
    return errorRate(g.id) * 1.5 + (last ? Math.min((Date.now() - last) / (7 * 86400000), 1) : 1);
  }
  function weakTopics() {
    return content.grammar.filter(function (g) { return errorRate(g.id) > 0; })
      .sort(function (a, b) { return errorRate(b.id) - errorRate(a.id); }).slice(0, 3)
      .map(function (g) { return g.title + " (" + Math.round(errorRate(g.id) * 100) + "% hiba)"; });
  }

  // ---------- SZINTFELMÉRŐ ----------
  function placementSteps() {
    var steps = [{ b: 0, type: "intro", d: { text: "Szintfelmérő. Válaszolj angolul, teljes mondattal. Ha nem tudod, mondd: nem tudom." } }];
    content.placement.forEach(function (p) { steps.push({ b: 0, type: "test", d: Object.assign({}, p) }); });
    steps.push({ b: 4, type: "testEnd", d: {} });
    return steps;
  }
  function passed(level) {
    var items = L.steps.filter(function (s) { return s.type === "test" && s.d.level === level; });
    var good = items.filter(function (s) { return s.d.result; }).length;
    return good >= Math.ceil(items.length * (level === 1 ? 0.8 : 0.65));
  }

  // ---------- LECKE ÖSSZEÁLLÍTÁSA ----------
  function reviewWords() {
    var data = SZ.data(), progress = SZ.progress(), t = SZ.today(), seen = {}, due = [], fresh = [], later = [];
    Object.keys(data).forEach(function (k) {
      var core = ["minosegugy", "gepeszet", "hetkoznapi"].indexOf(k) !== -1;
      data[k].words.forEach(function (w) {
        var key = SZ.wordKey(w[0], w[1]), p = progress[key];
        if (seen[key]) return; seen[key] = true;
        var item = { en: w[0], hu: w[1], ex: w[2] || "", p: p };
        if (p) (p.due <= t ? due : later).push(item);
        else if (core || k === "sajat" || k.indexOf("x_") === 0) fresh.push(item);
      });
    });
    due.sort(function (a, b) { return a.p.box - b.p.box || b.p.bad - a.p.bad; });
    later.sort(function (a, b) { return a.p.box - b.p.box; });
    fresh = SZ.shuffle(fresh);
    var out = [];
    // három ismétlendő után egy új
    while (out.length < 45 && (due.length || fresh.length)) {
      out = out.concat(due.splice(0, 3), fresh.splice(0, due.length ? 1 : 4));
    }
    return out.concat(later).slice(0, 45);
  }
  // a szintednek megfelelő, legrégebben hallott elemek elöl
  function pick(list, id) {
    return SZ.shuffle(list.filter(function (x) { return x.level <= lv.level; })).sort(function (a, b) {
      return (lv.heard[id(a)] || 0) - (lv.heard[id(b)] || 0) || b.level - a.level;
    });
  }
  function buildSteps() {
    var steps = [];
    function add(block, type, data, unit) { steps.push({ b: block, type: type, d: data || {}, unit: unit !== false }); }
    add(0, "intro", { text: "Első blokk: ismétlés. Mondd angolul, amit magyarul hallasz." });
    reviewWords().forEach(function (w) { add(0, "word", w); });
    add(1, "intro", { text: "Második blokk: történet. Először lassan, aztán normál tempóban hallod." });
    pick(content.stories, function (s) { return s.id; }).slice(0, 3).forEach(function (s) {
      add(1, "storyWords", s);
      add(1, "storyRead", { s: s, slow: true }, false);
      add(1, "storyRead", { s: s, slow: false }, false);
      s.questions.forEach(function (q) { add(1, "question", q, false); });
    });
    var topics = SZ.shuffle(content.grammar).sort(function (a, b) { return priority(b) - priority(a); });
    function tagged(t) { return t.items.filter(function (i) { return i.level <= lv.level; }).map(function (i) { return Object.assign({ tid: t.id }, i); }); }
    var g = topics[0], items = tagged(g);
    items.sort(function (a, b) { return b.level - a.level; });
    add(2, "rule", g);
    items.concat(tagged(topics[1]), tagged(topics[2])).forEach(function (i) { add(2, "transform", i); });
    add(3, "intro", { text: "Negyedik blokk: beszéd. Válaszolj szabadon, ezt nem pontozom." });
    pick(content.speaking, function (s) { return s.q; }).forEach(function (s) { add(3, "speak", s); });
    add(4, "end");
    return steps;
  }

  // ---------- LÉPÉSEK ----------
  // válasz bekérése: egy ismételt próbálkozás, majd mintaválasz
  async function answer(id, accept, model, ms) {
    var r = await listen("en-US", ms, accept, id);
    if (r.type === "wrong") { await hu("Próbáld még egyszer.", id); r = await listen("en-US", ms, accept, id); }
    if (r.type === "right") { await hu("Helyes!", id); await en(model, id); return true; }
    await en(model, id);
    if (r.type === "wrong") {
      // ha a felismerő tévedett, "tudtam" vagy "I knew it" javítja
      var c = await listen("hu-HU", 3000, null, id);
      return c.type === "command" && c.cmd === "knew";
    }
    return r.type === "command" && r.cmd === "dunno" ? false : null; // null: nem pontozzuk
  }
  var STEP = {
    intro: async function (d, id) { await hu(d.text, id); },
    word: async function (d, id) {
      await hu("Hogy mondod angolul: " + d.hu + "?", id);
      var ok = await answer(id, function (t) { return matchTerm(t, d.en); }, d.en, lv.level === 1 ? 7000 : 5500);
      if (ok !== null && !d.scored) { d.scored = true; SZ.record(d.en, d.hu, ok); score(ok); }
      if (d.ex) {
        await en(d.ex, id);
        if (lv.level > 1 || ok === false) { await hu("Mondd utánam.", id); await en(d.ex, id, 0.85); await listen("en-US", 3000 + d.ex.length * 60, null, id); }
      }
    },
    storyWords: async function (d, id) {
      await hu("Új történet. Előbb három kifejezés.", id);
      for (var i = 0; i < d.words.length; i++) { await en(d.words[i][0], id); await hu(d.words[i][1], id); }
      lv.heard[d.id] = Date.now(); store(LEVEL_KEY, lv);
    },
    storyRead: async function (d, id) {
      await hu(d.slow ? "Lassabban." : "Most normál tempóban.", id);
      await en(d.s.text, id, d.slow ? 0.7 + lv.level * 0.05 : 0.9 + lv.level * 0.05);
      await sleep(1200, id);
    },
    question: async function (d, id) {
      await en(d.q, id);
      var ok = await answer(id, function (t) { return matchKeys(t, d.keys); }, d.a, 9000);
      if (ok !== null) score(ok);
    },
    rule: async function (d, id) {
      await hu("Harmadik blokk: nyelvtan. " + d.title + ". " + d.rule, id);
      lv.heard["g_" + d.id] = Date.now(); store(LEVEL_KEY, lv);
    },
    transform: async function (d, id) {
      await hu(d.task, id);
      await en(d.prompt, id, 0.85);
      var ok = await answer(id, function (t) { return matchSentence(t, d.answer, d.key); }, d.answer, 10000);
      if (ok !== null) { score(ok); if (d.tid) logTopic(d.tid, ok); }
    },
    test: async function (d, id) {
      await hu(d.task, id);
      await en(d.prompt, id, 0.85);
      var r = await listen("en-US", 12000, function (t) { return matchSentence(t, d.answer, d.key); }, id);
      if (r.type === "off") { await hu("A szintfelmérőhöz működő hangfelismerés kell. Később folytathatod.", id); pause(true); autoPaused = false; throw new Stopped(); }
      d.result = r.type === "right";
      logTopic(d.tid, d.result);
      await hu("Rendben.", id);
      var next = L.steps[L.i + 1];
      // ha egy szint nem sikerült, a nehezebb kérdéseket kihagyjuk
      if ((!next || !next.d.level || next.d.level !== d.level) && !passed(d.level)) L.i = L.steps.length - 2;
    },
    testEnd: async function (d, id) {
      lv.level = passed(1) ? (passed(2) ? 3 : 2) : 1;
      lv.results = []; store(LEVEL_KEY, lv);
      var weak = content.grammar.filter(function (g) { return errorRate(g.id) > 0; }).map(function (g) { return g.title; }).slice(0, 3);
      await hu("Kész a felmérés. A szinted: " + LEVELS[lv.level].replace("+", " plusz") + ". " + (weak.length ? "Gyakorolni érdemes: " + weak.join(", ") + "." : ""), id);
    },
    speak: async function (d, id) {
      await en(d.q, id);
      await listen("en-US", 15000 + lv.level * 5000, null, id); // csak a parancsokra figyel
      await hu("Egy lehetséges válasz.", id);
      await en(d.model, id, 0.9);
      await hu("Mondd utánam.", id);
      await en(d.model, id, 0.8);
      await listen("en-US", 3000 + d.model.length * 60, null, id);
      lv.heard[d.q] = Date.now(); store(LEVEL_KEY, lv);
    },
    end: async function (d, id) { await hu("Vége a leckének. " + (L.notice || "Szép munka!"), id); }
  };

  // ---------- VEZÉRLÉS ----------
  function save() { if (L) store(KEY, { test: L.test, steps: L.steps, i: L.i, spent: L.spent, minutes: L.minutes, notice: L.notice, saved: Date.now() }); }
  async function loop() {
    var id = ++run;
    try {
      while (L.i < L.steps.length) {
        var s = L.steps[L.i];
        // ha a blokk ideje letelt, új egységet már nem kezdünk
        if (!L.test && s.b < 4 && s.unit && s.type !== "intro" && s.type !== "rule") {
          var budget = MINUTES[L.minutes][s.b] * 60000;
          var need = s.type === "storyWords" ? budget * 0.25 : 0;
          if (budget - L.spent[s.b] <= need) { var b = s.b; while (L.steps[L.i].b === b) L.i++; continue; }
        }
        render(); save();
        L.t0 = Date.now();
        await STEP[s.type](s.d, id);
        addTime(); L.i++;
      }
      finish();
    } catch (e) {
      if (!(e instanceof Stopped)) { console.error(e); pause(false); }
    }
  }
  function addTime() {
    if (L && L.t0) { var s = L.steps[L.i]; if (s && s.b < 4) L.spent[s.b] += (Date.now() - L.t0) / SPEED; L.t0 = 0; }
  }
  function halt() { run++; stopAudio(); addTime(); }
  function restart() { halt(); paused = false; save(); loop(); }
  function skip() { halt(); L.i++; paused = false; save(); loop(); }
  function pause(auto) {
    if (!L || paused) return;
    halt(); paused = true; autoPaused = auto; save(); render();
    if (!auto) waitResume(run);
  }
  async function waitResume(id) {
    try {
      await hu("Szünet. Mondd: folytasd.", id);
      var until = Date.now() + 10 * 60000;
      while (micOk && Date.now() < until) {
        // magyar és angol felismerést váltogat, hogy mindkét nyelvű parancsot értse
        var lang = (Math.floor(Date.now() / 8000) % 2) ? "en-US" : "hu-HU";
        var got = await new Promise(function (ok) {
          var r = new Rec(), res = null; rec = r; r.lang = lang;
          r.onresult = function (ev) { res = commandOf(ev.results[ev.results.length - 1][0].transcript); };
          r.onerror = function () {};
          r.onend = function () { ok(res); };
          try { r.start(); } catch (e) { ok(null); }
        });
        check(id);
        if (got === "resume") return resume();
        if (got === "next") return skip();
        await sleep(500, id);
      }
    } catch (e) { if (!(e instanceof Stopped)) console.error(e); }
  }
  function resume() { if (L) restart(); }
  function start(saved, test) {
    stopAudio(); SZ.stopQuizAudio();
    micOk = !!Rec && navigator.onLine !== false;
    L = saved || { test: !!test, steps: test ? placementSteps() : buildSteps(), i: 0, spent: [0, 0, 0, 0], minutes: prefs.minutes, notice: "" };
    paused = false;
    SZ.state.screen = "lesson"; SZ.keepAwake(true);
    var first = ++run;
    render();
    (micOk ? Promise.resolve() : hu("Nincs hangfelismerés. Csak hallgatás mód.", first)).then(function () { check(first); loop(); }).catch(function () {});
  }
  function exit() { halt(); save(); L = null; paused = false; document.body.className = ""; SZ.home(); }
  function finish() {
    localStorage.removeItem(Profiles.key(KEY)); L = null; document.body.className = ""; SZ.home();
  }

  // ---------- KÉPERNYŐ ----------
  function render() {
    var s = L.steps[Math.min(L.i, L.steps.length - 1)];
    document.body.className = "lesson-" + prefs.mode;
    SZ.root.innerHTML =
      '<div class="quiz-top"><span>' + (L.test ? "Szintfelmérő" : BLOCKS[s.b] || "Vége") + '</span><span>' + LEVELS[lv.level] + (L.test ? '' : ' · ' + L.minutes + ' perc') + '</span></div>' +
      '<div class="card lesson-card">' +
        '<button id="l-main" class="lesson-main"><span id="l-icon">' + (paused ? "⏸" : "…") + '</span>' +
          '<span class="lesson-hint">' + (paused ? "Szünet. Koppints, vagy mondd: folytasd" : "Koppintás: szünet") + '</span></button>' +
        '<div id="l-text" class="lesson-text"></div>' +
        '<div class="file-row lesson-buttons"><button class="btn-small" id="l-repeat">Ismét</button><button class="btn-small" id="l-next">Tovább</button><button class="btn-small" id="l-exit">Kilépés</button></div>' +
      '</div>' +
      (prefs.mode === "desk" ? '<div class="footnote">Billentyűk: szóköz = szünet/folytatás, R = ismét, N = tovább</div>' : '');
    document.getElementById("l-main").onclick = function () { paused ? resume() : pause(false); };
    document.getElementById("l-repeat").onclick = restart;
    document.getElementById("l-next").onclick = skip;
    document.getElementById("l-exit").onclick = exit;
  }
  function setStatus(icon, text) {
    var i = document.getElementById("l-icon"), t = document.getElementById("l-text");
    if (i && !paused) i.textContent = icon;
    if (t) t.textContent = prefs.mode === "car" ? "" : text;
  }
  function homeHtml() {
    var saved = load(KEY, null);
    function pills(name, obj, cur) {
      return '<div class="count-row">' + Object.keys(obj).map(function (k) {
        return '<button class="pill ' + (String(cur) === k ? "active" : "") + '" data-' + name + '="' + k + '">' + obj[k] + '</button>';
      }).join("") + '</div>';
    }
    return '<div class="card lesson-home"><div class="section" style="border-bottom:none">' +
      '<h2>Vezetett lecke</h2>' + pills("mode", MODES, prefs.mode) +
      '<div class="stats">Időtartam</div>' + pills("min", { 20: "20 perc", 25: "25 perc", 30: "30 perc" }, prefs.minutes) +
      '<div class="stats">Szint (az eredményeid alapján magától változik)</div>' + pills("level", LEVELS, lv.level) +
      '<button class="start-btn lesson-start" id="l-start">Lecke indítása</button>' +
      '<div class="file-row"><button class="btn-small" id="l-test">Szintfelmérő (kb. 10 perc)</button></div>' +
      (weakTopics().length ? '<div class="stats">Gyenge témák: ' + weakTopics().join(", ") + '</div>' : '') +
      (saved ? '<button class="start-btn lesson-start" id="l-resume">Megkezdett lecke folytatása</button>' : '') +
      '<div class="stats">Állítsd be és indítsd el álló autóban. A képernyő maradjon bekapcsolva.</div>' +
      '</div></div>';
  }
  function bindHome() {
    function each(sel, fn) { SZ.root.querySelectorAll(sel).forEach(function (b) { b.onclick = function () { fn(b); SZ.home(); }; }); }
    each("[data-mode]", function (b) { prefs.mode = b.getAttribute("data-mode"); store("szogyakorlo-lesson-prefs", prefs); });
    each("[data-min]", function (b) { prefs.minutes = +b.getAttribute("data-min"); store("szogyakorlo-lesson-prefs", prefs); });
    each("[data-level]", function (b) { lv.level = +b.getAttribute("data-level"); lv.results = []; store(LEVEL_KEY, lv); });
    document.getElementById("l-start").onclick = function () { start(null); };
    document.getElementById("l-test").onclick = function () { start(null, true); };
    var r = document.getElementById("l-resume");
    if (r) r.onclick = function () { start(load(KEY, null)); };
  }

  // hívás, másik app: automatikus szünet, visszatéréskor folytatás
  document.addEventListener("visibilitychange", function () {
    if (!L) return;
    if (document.hidden) pause(true);
    else { SZ.keepAwake(true); if (paused && autoPaused) resume(); }
  });
  window.addEventListener("offline", function () {
    if (L && micOk) { micOk = false; if (!paused) { halt(); var id = ++run; hu("Nincs internet. Csak hallgatás módra váltok.", id).then(function () { check(id); loop(); }).catch(function () {}); } }
  });
  window.addEventListener("online", function () { if (L) micOk = !!Rec; });
  document.addEventListener("keydown", function (e) {
    if (!L || prefs.mode !== "desk") return;
    if (e.code === "Space") { e.preventDefault(); paused ? resume() : pause(false); }
    else if (e.key === "r") restart();
    else if (e.key === "n") skip();
  });

  window.Lesson = {
    init: function (api, data) { SZ = api; content = data; },
    homeHtml: homeHtml, bindHome: bindHome,
    _test: { matchTerm: matchTerm, matchSentence: matchSentence, commandOf: commandOf }
  };
})();
