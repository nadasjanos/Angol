// Profilok: mindenkinek saját haladás, szavak és beállítások ugyanazon az eszközön.
// Az első profil a régi tárolóneveket használja, így a korábbi adatok megmaradnak.
(function () {
  "use strict";
  var LIST = "szogyakorlo-profiles", ACTIVE = "szogyakorlo-active";
  var BASES = ["szogyakorlo-custom-words", "szogyakorlo-progress", "szogyakorlo-settings", "szogyakorlo-lesson", "szogyakorlo-level", "szogyakorlo-lesson-prefs"];
  function read() {
    try { var l = JSON.parse(localStorage.getItem(LIST)); if (l && l.length) return l; } catch (e) {}
    return [{ id: "", name: "Első profil" }];
  }
  function write(l) { try { localStorage.setItem(LIST, JSON.stringify(l)); } catch (e) {} }
  var list = read(), active = null;
  try { active = sessionStorage.getItem(ACTIVE); } catch (e) {}
  var current = list.filter(function (p) { return p.id === active; })[0] || null;
  var needPick = !current && list.length > 1;
  if (!current) current = list[0];

  function choose(id) { try { sessionStorage.setItem(ACTIVE, id); } catch (e) {} location.reload(); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); }

  function picker(root) {
    needPick = false;
    root.innerHTML = '<div class="card"><div class="section" style="border-bottom:none"><h2>Ki tanul most?</h2>' +
      list.map(function (p, i) { return '<button class="start-btn lesson-start" data-pick="' + i + '">' + esc(p.name) + '</button>'; }).join("") +
      '<div class="file-row"><button class="btn-small" id="p-new">Új profil</button>' +
      '<button class="btn-small" id="p-rename">„' + esc(current.name) + '” átnevezése</button>' +
      (current.id ? '<button class="btn-small" id="p-del">„' + esc(current.name) + '” törlése</button>' : '') +
      '</div><div class="stats">A profilok csak ezen az eszközön léteznek, jelszó nélkül.</div></div></div>';
    root.querySelectorAll("[data-pick]").forEach(function (b) {
      b.onclick = function () { choose(list[+b.getAttribute("data-pick")].id); };
    });
    function askName(def) {
      var n = (prompt("A profil neve:", def) || "").trim().slice(0, 30);
      return n;
    }
    document.getElementById("p-new").onclick = function () {
      var n = askName(""); if (!n) return;
      var p = { id: "p" + Date.now().toString(36), name: n };
      list.push(p); write(list); choose(p.id);
    };
    document.getElementById("p-rename").onclick = function () {
      var n = askName(current.name); if (!n) return;
      current.name = n; write(list); picker(root);
    };
    var del = document.getElementById("p-del");
    if (del) del.onclick = function () {
      if (!confirm("Törlöd a(z) " + current.name + " profilt minden haladásával együtt?")) return;
      BASES.forEach(function (b) { localStorage.removeItem(b + "::" + current.id); });
      list = list.filter(function (p) { return p !== current; }); write(list); choose(list[0].id);
    };
  }

  window.Profiles = {
    key: function (base) { return current.id ? base + "::" + current.id : base; },
    name: function () { return current.name; },
    needPick: function () { return needPick; },
    picker: picker
  };
})();
