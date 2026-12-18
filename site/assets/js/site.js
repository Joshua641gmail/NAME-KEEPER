
// ---- navigation: mobile menu and dropdowns (works without JS for hover/focus on desktop) ----
(function () {
  var burger = document.querySelector(".burger");
  var nav = document.getElementById("primary-nav");
  if (burger && nav) {
    burger.addEventListener("click", function () {
      var open = nav.classList.toggle("open");
      burger.setAttribute("aria-expanded", String(open));
      burger.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    });
  }
  var items = document.querySelectorAll(".has-menu");
  function closeAll(except) {
    items.forEach(function (li) {
      if (li !== except) { li.classList.remove("open"); var c = li.querySelector(".caret"); if (c) c.setAttribute("aria-expanded", "false"); }
    });
  }
  items.forEach(function (li) {
    var caret = li.querySelector(".caret");
    if (!caret) return;
    caret.addEventListener("click", function (e) {
      e.stopPropagation();
      var open = li.classList.toggle("open");
      caret.setAttribute("aria-expanded", String(open));
      closeAll(li);
    });
  });
  document.addEventListener("click", function () { closeAll(null); });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { closeAll(null); if (nav) nav.classList.remove("open"); if (burger) burger.setAttribute("aria-expanded", "false"); }
  });
})();

// Hero animation: a short loop showing speech -> verse on screen. Plain text only, no network.
(function () {
  var heard = document.getElementById("heard");
  var screen = document.getElementById("screen");
  var ref = document.getElementById("s-ref");
  var text = document.getElementById("s-text");
  var capBox = document.getElementById("s-cap");
  if (!heard || !screen || !capBox) return;
  var cap = capBox.querySelector("span");

  var scenes = [
    { say: "Turn with me to Romans eight twenty eight.", ref: "ROMANS 8:28", text: "And we know that all things work together for good to them that love God, to them who are the called according to his purpose.", cap: "A spoken reference is understood." },
    { say: "Even when you walk through the darkest valley, you do not need to be afraid.", ref: "PSALM 23:4", text: "Yea, though I walk through the valley of the shadow of death, I will fear no evil: for thou art with me; thy rod and thy staff they comfort me.", cap: "A paraphrase is matched and checked against the Bible." },
    { say: "For God so loved the world that he gave his only begotten Son", ref: "JOHN 3:16", text: "For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.", cap: "A quote is found by searching the Bible on your device." }
  ];
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var i = 0, timer = null;

  function show(s) { ref.textContent = s.ref; text.textContent = s.text; cap.textContent = s.cap; }

  if (reduce) { heard.textContent = scenes[0].say; show(scenes[0]); return; }

  function play() {
    var s = scenes[i % scenes.length]; i++;
    var n = 0;
    screen.classList.add("swap");
    cap.textContent = "Listening…";
    heard.textContent = "";
    timer = setInterval(function () {
      n += 2;
      heard.textContent = s.say.slice(0, n);
      if (n >= s.say.length) {
        clearInterval(timer);
        setTimeout(function () { show(s); screen.classList.remove("swap"); }, 450);
        setTimeout(play, 5200);
      }
    }, 38);
  }
  play();
})();
