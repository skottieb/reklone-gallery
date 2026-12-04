(function () {
  "use strict";

  var audioEls = {};
  var videoEls = {};
  var raf = 0;
  var active = null;
  var stemState = { muted: {}, solo: {} };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  // On GitHub Pages, relative media/ paths have the right MIME types.
  // raw.githack redirects large media to raw.githubusercontent.com, which
  // serves mp4 as application/octet-stream — Safari may not play that.
  // Off github.io, stream media from jsDelivr (video/mp4, audio/mpeg, Range).
  var MEDIA_BASE = "";
  if (typeof location !== "undefined" && !/(^|\.)github\.io$/i.test(location.hostname)) {
    MEDIA_BASE = "https://cdn.jsdelivr.net/gh/skottieb/reklone-gallery@main/";
  }
  function resolveMedia(url) {
    if (!url) return url;
    if (/^https?:\/\//i.test(url)) return url;
    return MEDIA_BASE + url;
  }
  function mediaUrl(store, id) {
    var url = MEDIA[store] && MEDIA[store][id];
    if (!url) throw new Error("missing media " + store + ":" + id);
    return resolveMedia(url);
  }
  if (MEDIA_BASE) {
    $all("img[src^='media/'], video[poster^='media/']").forEach(function (el) {
      var s = el.getAttribute("src");
      if (s && s.indexOf("media/") === 0) el.setAttribute("src", resolveMedia(s));
      var po = el.getAttribute("poster");
      if (po && po.indexOf("media/") === 0) el.setAttribute("poster", resolveMedia(po));
    });
  }

  function ensureAudio(id) {
    if (audioEls[id]) return audioEls[id];
    var el = document.createElement("audio");
    el.preload = "metadata";
    el.setAttribute("playsinline", "");
    el.setAttribute("webkit-playsinline", "");
    el.src = mediaUrl("audio", id);
    document.body.appendChild(el);
    audioEls[id] = el;
    return el;
  }

  function ensureVideo(id) {
    var node = document.querySelector('video[data-vid="' + id + '"]');
    if (!node) return null;
    var wrap = node.closest(".vid-wrap");
    if (wrap) wrap.classList.add("on");
    if (!node.getAttribute("src") && !node.src) {
      node.setAttribute("playsinline", "");
      node.setAttribute("webkit-playsinline", "");
      node.setAttribute("preload", "metadata");
      node.src = mediaUrl("video", id);
    }
    videoEls[id] = node;
    return node;
  }

  function fmt(t) {
    if (!isFinite(t) || t < 0) t = 0;
    var s = Math.floor(t);
    return Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2);
  }

  function drawViz(canvas, peaks, env, progress, playing) {
    if (!canvas) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = canvas.clientWidth || 300;
    var h = canvas.clientHeight || 72;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }
    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var n = peaks.length;
    var bw = w / n;
    var mid = h * 0.66;
    var i, barH, x, on;
    for (i = 0; i < n; i++) {
      barH = Math.max(2, peaks[i] * (h * 0.58));
      x = i * bw;
      on = i / n <= progress;
      ctx.fillStyle = on ? "#ff6a1a" : "#3a3a46";
      ctx.fillRect(x, mid - barH, Math.max(1, bw - 1), barH);
      ctx.fillStyle = on ? "rgba(255,106,26,0.28)" : "rgba(58,58,70,0.45)";
      ctx.fillRect(x, mid + 2, Math.max(1, bw - 1), barH * 0.4);
    }
    if (playing && env) {
      var idx = Math.min(n - 1, Math.floor(progress * n));
      var bars = 24;
      var topH = h * 0.26;
      for (var j = 0; j < bars; j++) {
        var ii = Math.max(0, Math.min(n - 1, idx - 12 + j));
        var e = env[ii] || 0;
        var jitter = 0.7 + 0.3 * Math.abs(Math.sin(progress * 50 + j * 0.9));
        var bh = Math.max(2, e * topH * 3.2 * jitter);
        ctx.fillStyle = "#d6ff1a";
        ctx.fillRect((w / bars) * j + 2, 4 + (topH - bh), Math.max(2, w / bars - 4), bh);
      }
    }
    ctx.fillStyle = "#20e0ff";
    ctx.fillRect(Math.max(0, progress * w - 1), 0, 2, h);
  }

  function peaksOf(key) {
    return MEDIA.peaks[key] || { peaks: [], env: [], dur: 0 };
  }

  function updateButtons() {
    $all("[data-play], [data-play-stems], [data-play-ab], [data-play-video]").forEach(function (btn) {
      var pressed = false;
      if (active && !active.paused) {
        if (btn.hasAttribute("data-play") && btn.getAttribute("data-play") === active.id && active.type === "audio") pressed = true;
        if (btn.hasAttribute("data-play-stems") && active.type === "stems") pressed = true;
        if (btn.hasAttribute("data-play-ab") && active.type === "ab" && btn.getAttribute("data-play-ab") === active.id) pressed = true;
        if (btn.hasAttribute("data-play-video") && active.type === "video" && btn.getAttribute("data-play-video") === active.id) pressed = true;
      }
      btn.setAttribute("aria-pressed", pressed ? "true" : "false");
      if (btn.hasAttribute("data-play") || btn.hasAttribute("data-play-stems") || btn.hasAttribute("data-play-ab")) {
        var short = btn.getAttribute("data-short") || btn.getAttribute("data-label") || "Play";
        btn.textContent = pressed ? "Pause  ·  " + short : "Play  ·  " + short;
      }
    });
    var bar = $("#nowbar");
    if (active) {
      bar.classList.add("show");
      document.body.classList.add("now-on");
      $("#now-title").textContent = active.label;
      $("#now-toggle").textContent = active.paused ? "Play" : "Pause";
    } else {
      bar.classList.remove("show");
      document.body.classList.remove("now-on");
    }
  }

  function tick() {
    if (!active) return;
    var t = active.getTime();
    var d = active.getDur() || 0;
    var p = d ? Math.min(1, t / d) : 0;
    (active.canvases || []).forEach(function (item) {
      var pk = peaksOf(item.key);
      drawViz(item.canvas, pk.peaks, pk.env, p, !active.paused);
    });
    $all("[data-time='" + (active.timeKey || active.id) + "']").forEach(function (el) {
      el.textContent = fmt(t) + " / " + fmt(d);
    });
    $("#now-time").textContent = fmt(t) + " / " + fmt(d);
    if (!active.paused && t >= d - 0.05 && d > 0 && !active.loop) {
      // ended — leave head at the end
    }
    raf = requestAnimationFrame(tick);
  }

  function stopAll(except) {
    Object.keys(audioEls).forEach(function (id) {
      var el = audioEls[id];
      if (except && except.indexOf(el) !== -1) return;
      try { el.pause(); } catch (e) {}
    });
    $all("video[data-vid]").forEach(function (v) {
    var card = v.closest(".card");
    var img = card && card.querySelector(".hero-skin img");
    if (img && img.src) v.setAttribute("poster", img.src);
  });

  $all("video").forEach(function (v) {
      if (except && except.indexOf(v) !== -1) return;
      try { v.pause(); } catch (e) {}
    });
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
  }

  function bindSeek(canvas, getter, setter) {
    if (!canvas || canvas._seekBound) return;
    canvas._seekBound = true;
    function seek(ev) {
      var r = canvas.getBoundingClientRect();
      var x = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
      var p = Math.max(0, Math.min(1, x / r.width));
      var d = getter();
      if (d) setter(p * d);
    }
    canvas.addEventListener("click", seek);
    canvas.addEventListener("touchstart", function (ev) { seek(ev); }, { passive: true });
  }

  function startTick() {
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  }

  function playAudio(id, label, canvas, timeKey) {
    var el = ensureAudio(id);
    var already = active && (active.type === "audio" || active.type === "ab") && active.id === id;
    if (already && !active.paused) {
      el.pause();
      active.paused = true;
      updateButtons();
      return;
    }
    stopAll([el]);
    var pk = peaksOf(id);
    active = {
      type: "audio",
      id: id,
      label: label,
      timeKey: timeKey || id,
      getTime: function () { return el.currentTime || 0; },
      getDur: function () { return el.duration || pk.dur || 0; },
      paused: false,
      canvases: canvas ? [{ canvas: canvas, key: id }] : [],
      el: el
    };
    bindSeek(canvas, active.getDur, function (t) { el.currentTime = t; });
    var p = el.play();
    if (p && p.catch) p.catch(function () {});
    el.onended = function () { if (active && active.el === el) { active.paused = true; updateButtons(); } };
    updateButtons();
    startTick();
  }

  function stemGain(id) {
    var anySolo = false;
    Object.keys(stemState.solo).forEach(function (k) { if (stemState.solo[k]) anySolo = true; });
    if (anySolo) return stemState.solo[id] ? 1 : 0;
    return stemState.muted[id] ? 0 : 1;
  }

  function applyStemGains(ids) {
    ids.forEach(function (id) {
      var el = audioEls[id];
      if (el) el.volume = stemGain(id);
    });
    $all("[data-mute]").forEach(function (b) {
      b.classList.toggle("on", !!stemState.muted[b.getAttribute("data-mute")]);
    });
    $all("[data-solo]").forEach(function (b) {
      b.classList.toggle("on", !!stemState.solo[b.getAttribute("data-solo")]);
    });
  }

  function playStems(ids, label, canvas) {
    var els = ids.map(ensureAudio);
    var already = active && active.type === "stems";
    if (already && !active.paused) {
      els.forEach(function (el) { el.pause(); });
      active.paused = true;
      updateButtons();
      return;
    }
    stopAll(els);
    var t0 = already ? (els[0].currentTime || 0) : 0;
    applyStemGains(ids);
    els.forEach(function (el) {
      try { el.currentTime = t0; } catch (e) {}
      var p = el.play();
      if (p && p.catch) p.catch(function () {});
    });
    var lead = els[0];
    var pk = peaksOf(ids[0]);
    active = {
      type: "stems",
      id: "stems",
      label: label,
      timeKey: "stems",
      getTime: function () { return lead.currentTime || 0; },
      getDur: function () { return lead.duration || pk.dur || 12; },
      paused: false,
      canvases: canvas ? [{ canvas: canvas, key: ids[0] }] : [],
      els: els,
      ids: ids
    };
    bindSeek(canvas, active.getDur, function (t) {
      els.forEach(function (el) { try { el.currentTime = t; } catch (e) {} });
    });
    lead.onended = function () {
      els.forEach(function (el) { el.pause(); });
      if (active && active.type === "stems") { active.paused = true; updateButtons(); }
    };
    updateButtons();
    startTick();
  }

  function playAb(id, label, canvas) {
    playAudio(id, label, canvas, "ab");
    if (active) active.type = "ab";
    updateButtons();
  }

  function playVideo(id, label) {
    var v = ensureVideo(id);
    if (!v) return;
    var already = active && active.type === "video" && active.id === id;
    if (already && !v.paused) {
      v.pause();
      active.paused = true;
      updateButtons();
      return;
    }
    stopAll([v]);
    active = {
      type: "video",
      id: id,
      label: label,
      timeKey: "video-" + id,
      getTime: function () { return v.currentTime || 0; },
      getDur: function () { return v.duration || 25; },
      paused: false,
      canvases: [],
      el: v
    };
    var p = v.play();
    if (p && p.catch) p.catch(function () {});
    updateButtons();
    startTick();
  }

  document.addEventListener("click", function (ev) {
    var btn = ev.target.closest("button, [data-play], [data-play-stems]");
    if (!btn) return;
    if (btn.hasAttribute("data-play")) {
      var id = btn.getAttribute("data-play");
      var card = btn.closest(".card");
      playAudio(id, btn.getAttribute("data-label") || id, card ? $("[data-viz='" + (btn.getAttribute("data-viz-id") || id) + "']", card) : null);
    } else if (btn.hasAttribute("data-play-stems")) {
      var ids = btn.getAttribute("data-play-stems").split(",");
      var card2 = btn.closest(".card");
      playStems(ids, btn.getAttribute("data-label") || "338 stems", card2 ? $("[data-viz='stems']", card2) : null);
    } else if (btn.hasAttribute("data-play-ab")) {
      var aid = btn.getAttribute("data-play-ab");
      var card3 = btn.closest(".card");
      playAb(aid, btn.getAttribute("data-label") || aid, card3 ? $("[data-viz='ab']", card3) : null);
    } else if (btn.hasAttribute("data-play-video")) {
      playVideo(btn.getAttribute("data-play-video"), btn.getAttribute("data-label") || "UI video");
    } else if (btn.hasAttribute("data-mute")) {
      var mid = btn.getAttribute("data-mute");
      stemState.muted[mid] = !stemState.muted[mid];
      if (stemState.muted[mid]) stemState.solo[mid] = false;
      if (active && active.type === "stems") applyStemGains(active.ids);
      else applyStemGains(["338-stem-303A","338-stem-303B","338-stem-808","338-stem-909"]);
    } else if (btn.hasAttribute("data-solo")) {
      var sid = btn.getAttribute("data-solo");
      stemState.solo[sid] = !stemState.solo[sid];
      if (stemState.solo[sid]) stemState.muted[sid] = false;
      if (active && active.type === "stems") applyStemGains(active.ids);
      else applyStemGains(["338-stem-303A","338-stem-303B","338-stem-808","338-stem-909"]);
    } else if (btn.id === "now-toggle") {
      if (!active) return;
      if (active.paused) {
        if (active.type === "stems") {
          applyStemGains(active.ids);
          active.els.forEach(function (el) { var p = el.play(); if (p && p.catch) p.catch(function () {}); });
        } else if (active.el) {
          var p2 = active.el.play();
          if (p2 && p2.catch) p2.catch(function () {});
        }
        active.paused = false;
      } else {
        stopAll([]);
        active.paused = true;
      }
      updateButtons();
      startTick();
    }
  });

  $all("video").forEach(function (v) {
    v.addEventListener("play", function () {
      var id = v.getAttribute("data-vid");
      if (active && active.type === "video" && active.el === v && !active.paused) return;
      stopAll([v]);
      active = {
        type: "video",
        id: id,
        label: v.getAttribute("data-label") || "UI video",
        timeKey: "video-" + id,
        getTime: function () { return v.currentTime || 0; },
        getDur: function () { return v.duration || 25; },
        paused: false,
        canvases: [],
        el: v
      };
      updateButtons();
      startTick();
    });
    v.addEventListener("pause", function () {
      if (active && active.el === v && !v.ended) { active.paused = true; updateButtons(); }
    });
    v.addEventListener("ended", function () {
      if (active && active.el === v) { active.paused = true; updateButtons(); }
    });
  });

  $all(".carousel").forEach(function (car) {
    var wrap = car.closest(".carousel-wrap");
    var dots = $all(".dot", wrap);
    function sync() {
      var i = Math.round(car.scrollLeft / Math.max(1, car.clientWidth));
      dots.forEach(function (d, idx) { d.classList.toggle("on", idx === i); });
    }
    car.addEventListener("scroll", sync, { passive: true });
    $all(".car-btn", wrap).forEach(function (b) {
      b.addEventListener("click", function () {
        var dir = b.getAttribute("data-dir") === "prev" ? -1 : 1;
        car.scrollBy({ left: dir * car.clientWidth, behavior: "smooth" });
      });
    });
    dots.forEach(function (d, idx) {
      d.addEventListener("click", function () {
        car.scrollTo({ left: idx * car.clientWidth, behavior: "smooth" });
      });
    });
    sync();
  });

  // Initial waveforms
  $all("canvas[data-viz]").forEach(function (c) {
    var key = c.getAttribute("data-viz");
    if (key === "stems") key = "338-stem-303A";
    if (key === "ab") key = "0007-after";
    var pk = peaksOf(key);
    if (pk.peaks && pk.peaks.length) drawViz(c, pk.peaks, pk.env, 0, false);
  });

  window.addEventListener("resize", function () {
    $all("canvas[data-viz]").forEach(function (c) {
      var key = c.getAttribute("data-viz");
      if (key === "stems") key = (active && active.type === "stems") ? "338-stem-303A" : "338-stem-303A";
      if (key === "ab") key = (active && active.type === "ab") ? active.id : "0007-after";
      var use = (active && active.canvases || []).some(function (x) { return x.canvas === c; }) && active
        ? (function () {
            var t = active.getTime(), d = active.getDur() || 1;
            var pk = peaksOf(key);
            drawViz(c, pk.peaks, pk.env, t / d, !active.paused);
            return true;
          })()
        : false;
      if (!use) {
        var pk2 = peaksOf(key);
        if (pk2.peaks) drawViz(c, pk2.peaks, pk2.env, 0, false);
      }
    });
  });
})();
