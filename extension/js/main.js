(function () {
  "use strict";

  var toolbar = document.getElementById("toolbar");
  var layerButton = document.getElementById("add-layer");
  var nestButton = document.getElementById("nest-clips");
  var attrButton = document.getElementById("clip-attributes");
  var fitButton = document.getElementById("fit-frame");
  var deleteTracksButton = document.getElementById("delete-empty-tracks");
  var staircaseButton = document.getElementById("staircase-clips");
  var settingsButton = document.getElementById("open-settings");
  var buttons = [layerButton, nestButton, attrButton, fitButton, deleteTracksButton, staircaseButton, settingsButton].filter(Boolean);
  var pending = false;
  var currentSettings = window.OpenClickConfig ? window.OpenClickConfig.loadSettings() : { flash: true, shortcuts: {} };

  function clampChannel(value) {
    return Math.max(0, Math.min(255, Math.round(value)));
  }

  function rgbString(r, g, b) {
    return "rgb(" + clampChannel(r) + ", " + clampChannel(g) + ", " + clampChannel(b) + ")";
  }

  function syncThemeFromSkin(skin) {
    if (!skin || !skin.panelBackgroundColor || !skin.panelBackgroundColor.color) {
      return;
    }
    var c = skin.panelBackgroundColor.color;
    var r = Number(c.red);
    var g = Number(c.green);
    var b = Number(c.blue);
    if (!isFinite(r) || !isFinite(g) || !isFinite(b)) {
      return;
    }
    var rootStyle = document.documentElement.style;
    var luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    var isLight = luma > 0.5;
    var delta = isLight ? -12 : 8;
    var borderDelta = isLight ? -28 : 23;

    rootStyle.setProperty("--oc-panel-bg", rgbString(r, g, b));
    rootStyle.setProperty("--oc-slot-bg", rgbString(r + delta, g + delta, b + delta));
    rootStyle.setProperty("--oc-slot-border", rgbString(r + borderDelta, g + borderDelta, b + borderDelta));
    rootStyle.setProperty("--oc-text", isLight ? "#1f1f1f" : "#d6d6d6");
  }

  function initThemeSync() {
    var cep = window.__adobe_cep__;
    if (!cep) {
      return;
    }
    try {
      if (typeof cep.getHostEnvironment === "function") {
        var env = JSON.parse(cep.getHostEnvironment());
        if (env && env.appSkinInfo) {
          syncThemeFromSkin(env.appSkinInfo);
        }
      }
    } catch (eEnv) {}

    if (typeof cep.addEventListener === "function") {
      cep.addEventListener("com.adobe.csxs.events.ThemeColorChanged", function () {
        try {
          if (typeof cep.getHostEnvironment === "function") {
            var env = JSON.parse(cep.getHostEnvironment());
            if (env && env.appSkinInfo) {
              syncThemeFromSkin(env.appSkinInfo);
            }
          }
        } catch (eTheme) {}
      });
    }
  }

  // Resolves the extension folder on any Windows install location: the
  // per-user folder, the all-users "Program Files (x86)\Common Files" folder,
  // user names with spaces or non-English characters, and network (UNC) paths.
  function extensionRoot() {
    var path = "";
    var cep = window.__adobe_cep__;
    if (cep && typeof cep.getSystemPath === "function") {
      try {
        path = String(cep.getSystemPath("extension") || "");
        try { path = decodeURI(path); } catch (eDecode) {}
        path = path.replace(/^file:\/\/\/(?=[A-Za-z]:)/i, "");
        path = path.replace(/^file:/i, "");
      } catch (eSystem) {
        path = "";
      }
    }
    if (!path) {
      var pathname = window.location.pathname;
      try { pathname = decodeURIComponent(pathname); } catch (eDecode2) {}
      var host = window.location.host || "";
      if (host) {
        path = "//" + host + pathname;
      } else {
        path = pathname.replace(/^\/+(?=[A-Za-z]:)/, "");
      }
      path = path.replace(/\/index\.html?$/i, "");
    }
    path = path.replace(/\\/g, "/").replace(/\/+$/, "");
    return path;
  }

  // ExtendScript receives the call as source text; escaping every non-ASCII
  // character keeps paths intact regardless of the PC's code page.
  function scriptString(value) {
    var json = JSON.stringify(String(value));
    var out = "";
    for (var i = 0; i < json.length; i++) {
      var code = json.charCodeAt(i);
      out += code > 126 ? "\\u" + ("0000" + code.toString(16)).slice(-4) : json.charAt(i);
    }
    return out;
  }

  function hostPath() {
    return extensionRoot() + "/jsx/host.jsx";
  }

  function donorPath() {
    return extensionRoot() + "/jsx/OpenClickLayerDonor.xml";
  }

  function presetPath() {
    return extensionRoot() + "/presets/Transform(openClick).prfpset";
  }

  function log(message, kind) {
    if (!message || !window.console) {
      return;
    }
    var method = kind === "error" ? console.error : console.log;
    if (typeof method === "function") {
      method.call(console, "openClick: " + message);
    }
  }

  function setBusy(value, activeButton) {
    pending = value;
    for (var i = 0; i < buttons.length; i++) {
      var button = buttons[i];
      button.disabled = value;
      button.classList.toggle("busy", value);
      button.classList.toggle("busy-active", value && button === activeButton);
      button.setAttribute("aria-busy", value ? "true" : "false");
    }
  }

  function setActiveTool(activeButton) {
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.toggle("tool-active", buttons[i] === activeButton);
    }
  }

  function flashButton(button, kind) {
    if (!button || !currentSettings.flash) {
      return;
    }
    var cls = kind === "ok" ? "tool-ok" : "tool-error";
    button.classList.remove("tool-ok", "tool-error");
    button.classList.add(cls);
    setTimeout(function () {
      button.classList.remove(cls);
    }, 550);
  }

  var toastTimer = null;

  function showErrorToast(message) {
    if (!message || !document.body) return;
    var el = document.getElementById("oc-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "oc-toast";
      el.className = "oc-toast";
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.style.display = "block";
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (el) el.style.display = "none";
    }, 5000);
  }

  function finish(message, kind, activeButton) {
    setBusy(false, null);
    flashButton(activeButton, kind);
    log(message, kind);
    if (kind === "error" && message) {
      showErrorToast(message);
    }
  }

  function replyText(raw) {
    var text = raw === undefined || raw === null ? "" : String(raw);
    text = text.replace(/\s+/g, " ").trim();
    if (text === "undefined" || text === "null") {
      return "";
    }
    return text.length > 400 ? text.slice(0, 400) + "..." : text;
  }

  function run(script, timeoutMs, fallback, activeButton) {
    if (pending) {
      return;
    }

    var cep = window.__adobe_cep__;
    if (!cep || typeof cep.evalScript !== "function") {
      finish("The Premiere bridge is unavailable. Reopen the panel.", "error");
      return;
    }

    setBusy(true, activeButton);
    setActiveTool(activeButton);

    var wrappedScript = "(function(){if(typeof OpenClick==='undefined'||OpenClick.version!=='1.0.33'){$.evalFile(new File(" + scriptString(hostPath()) + "));}return " + script + ";})()";

    var settled = false;
    var timeout = setTimeout(function () {
      if (settled) {
        return;
      }
      settled = true;
      finish("Premiere did not respond. Try again.", "error", activeButton);
    }, timeoutMs);

    try {
      cep.evalScript(wrappedScript, function (raw) {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeout);

        var data = null;
        try {
          data = JSON.parse(raw);
        } catch (e) {
          data = null;
        }

        if (!data) {
          var reply = replyText(raw);
          finish(reply ? "Premiere replied: " + reply : "Premiere did not respond. Try again.", "error", activeButton);
          return;
        }
        if (data.ok) {
          finish(data.message || fallback.ok, "ok", activeButton);
        } else {
          var detail = data.message || fallback.error;
          if (data.code && data.code !== "OK") {
            detail += " (" + data.code + ")";
          }
          finish(detail, "error", activeButton);
        }
      });
    } catch (e) {
      settled = true;
      clearTimeout(timeout);
      finish("Premiere did not respond. Try again.", "error", activeButton);
    }
  }

  function addLayer(event) {
    if (pending) {
      return;
    }
    var combined = !!(event && event.shiftKey);
    var skipPreset = !!(event && event.altKey);
    var script = "OpenClick.createAdjustmentLayer(" + scriptString(donorPath()) + ", " + (combined ? "true" : "false") + ", " + scriptString(presetPath()) + ", " + (skipPreset ? "true" : "false") + ")";
    run(script, 30000, {
      ok: combined ? "Adjustment layer added across selected clips." : "Adjustment layer added.",
      error: "The adjustment layer could not be added."
    }, layerButton);
  }

  function nestClips(event) {
    if (pending) {
      return;
    }
    var combined = !!(event && event.shiftKey);
    var unnest = !!(event && event.altKey);
    var script = "OpenClick.nestClips(" + (combined ? "true" : "false") + ", " + (unnest ? "true" : "false") + ")";
    run(script, unnest ? 120000 : 60000, {
      ok: unnest ? "Unnested the nested clips." : (combined ? "Nested the selected clips into one clip." : "Nested the selected clips."),
      error: unnest ? "The clips could not be unnested." : "The clips could not be nested."
    }, nestButton);
  }

  function clipAttributes(event) {
    if (pending) {
      return;
    }
    if (event && event.altKey) {
      run("OpenClick.removeAttributes()", 60000, {
        ok: "Removed attributes.",
        error: "Could not remove attributes."
      }, attrButton);
      return;
    }
    if (event && event.shiftKey) {
      run("OpenClick.pasteAttributes()", 60000, {
        ok: "Pasted attributes.",
        error: "Could not paste attributes."
      }, attrButton);
      return;
    }
    run("OpenClick.copyAttributes()", 30000, {
      ok: "Copied attributes.",
      error: "Could not copy attributes."
    }, attrButton);
  }

  function fitFrame(event) {
    if (pending) {
      return;
    }
    var mode = "fit";
    if (event && event.altKey) {
      mode = "reset";
    } else if (event && event.shiftKey) {
      mode = "fill";
    }
    var okMsg = mode === "reset" ? "Reset clip scale." : (mode === "fill" ? "Filled frame." : "Fitted to frame.");
    var errMsg = mode === "reset" ? "Could not reset clip scale." : (mode === "fill" ? "Could not fill frame." : "Could not fit to frame.");
    run("OpenClick.fitFrame(" + scriptString(mode) + ")", 30000, {
      ok: okMsg,
      error: errMsg
    }, fitButton);
  }

  function deleteEmptyTracks() {
    if (pending) {
      return;
    }
    run("OpenClick.deleteEmptyTracks()", 30000, {
      ok: "Deleted empty tracks.",
      error: "Could not delete empty tracks."
    }, deleteTracksButton);
  }

  function staircaseClips(event) {
    if (pending) {
      return;
    }
    var down = !!(event && event.altKey);
    var videoOnly = !!(event && event.shiftKey);
    run("OpenClick.staircaseClips(" + (down ? "true" : "false") + ", " + (videoOnly ? "true" : "false") + ")", 60000, {
      ok: down ? "Unstaircased clips." : "Staircased clips.",
      error: down ? "Could not unstaircase clips." : "Could not staircase clips."
    }, staircaseButton);
  }

  function hexToRgba(hex, alpha) {
    var clean = String(hex || "").replace(/^#/, "");
    if (clean.length === 3) {
      clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
    }
    var num = parseInt(clean, 16);
    if (!isFinite(num)) return "rgba(10, 124, 255, " + alpha + ")";
    var r = (num >> 16) & 255;
    var g = (num >> 8) & 255;
    var b = num & 255;
    return "rgba(" + r + ", " + g + ", " + b + ", " + alpha + ")";
  }

  var lastRawSettings = null;

  function applySettings(force) {
    if (!window.OpenClickConfig || !toolbar) return;
    var raw = "";
    try { raw = window.localStorage ? (window.localStorage.getItem(window.OpenClickConfig.STORAGE_KEY) || "") : ""; } catch (e) { raw = ""; }
    if (!force && raw === lastRawSettings) return;
    lastRawSettings = raw;

    currentSettings = window.OpenClickConfig.loadSettings();

    toolbar.setAttribute("data-spacing", currentSettings.spacing);
    toolbar.setAttribute("data-align", currentSettings.align);
    toolbar.setAttribute("data-columns", currentSettings.columns);
    toolbar.setAttribute("data-fill", currentSettings.fill ? "true" : "false");

    var map = {
      "add-layer": layerButton,
      "nest-clips": nestButton,
      "clip-attributes": attrButton,
      "fit-frame": fitButton,
      "delete-empty-tracks": deleteTracksButton,
      "staircase-clips": staircaseButton
    };

    for (var i = 0; i < currentSettings.order.length; i++) {
      var id = currentSettings.order[i];
      var btn = map[id];
      if (!btn) continue;
      toolbar.appendChild(btn);
      btn.classList.toggle("hidden-tool", !!currentSettings.hidden[id]);
      btn.classList.remove("colored-tint", "colored-solid");
      if (currentSettings.colorsEnabled) {
        var hex = currentSettings.buttonColors[id] || "#0a7cff";
        btn.style.setProperty("--oc-btn-color", hex);
        btn.style.setProperty("--oc-btn-tint", hexToRgba(hex, 0.22));
        btn.style.setProperty("--oc-btn-tint-hover", hexToRgba(hex, 0.35));
        btn.classList.add(currentSettings.colorStyle === "solid" ? "colored-solid" : "colored-tint");
      } else {
        btn.style.removeProperty("--oc-btn-color");
        btn.style.removeProperty("--oc-btn-tint");
        btn.style.removeProperty("--oc-btn-tint-hover");
      }
    }
    if (settingsButton) {
      toolbar.appendChild(settingsButton);
    }
  }

  function openSettingsWindow() {
    var cep = window.__adobe_cep__;
    if (cep && typeof cep.requestOpenExtension === "function") {
      try {
        cep.requestOpenExtension("com.openclick2.settings", "");
        return;
      } catch (eReq) {}
    }
    try {
      window.open("settings.html", "openClickSettings", "width=440,height=680");
    } catch (eWin) {}
  }

  function formatKeyCombo(e) {
    var key = e.key;
    if (!key || key === "Control" || key === "Shift" || key === "Alt" || key === "Meta") return "";
    var parts = [];
    if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    parts.push(key.length === 1 ? key.toUpperCase() : key);
    return parts.join("+");
  }

  function runShortcutMode(modeId) {
    if (modeId === "add-layer") addLayer({ shiftKey: false, altKey: false });
    else if (modeId === "add-layer:shift") addLayer({ shiftKey: true, altKey: false });
    else if (modeId === "add-layer:alt") addLayer({ shiftKey: false, altKey: true });
    else if (modeId === "nest-clips") nestClips({ shiftKey: false, altKey: false });
    else if (modeId === "nest-clips:shift") nestClips({ shiftKey: true, altKey: false });
    else if (modeId === "nest-clips:alt") nestClips({ shiftKey: false, altKey: true });
    else if (modeId === "clip-attributes") clipAttributes({ shiftKey: false, altKey: false });
    else if (modeId === "clip-attributes:shift") clipAttributes({ shiftKey: true, altKey: false });
    else if (modeId === "clip-attributes:alt") clipAttributes({ shiftKey: false, altKey: true });
    else if (modeId === "fit-frame") fitFrame({ shiftKey: false, altKey: false });
    else if (modeId === "fit-frame:fill") fitFrame({ shiftKey: true, altKey: false });
    else if (modeId === "fit-frame:reset") fitFrame({ shiftKey: false, altKey: true });
    else if (modeId === "delete-empty-tracks") deleteEmptyTracks();
    else if (modeId === "staircase-clips") staircaseClips({ shiftKey: false, altKey: false });
    else if (modeId === "staircase-clips:video") staircaseClips({ shiftKey: true, altKey: false });
    else if (modeId === "staircase-clips:down") staircaseClips({ shiftKey: false, altKey: true });
    else if (modeId === "staircase-clips:down-video") staircaseClips({ shiftKey: true, altKey: true });
  }

  document.addEventListener("keydown", function (e) {
    var combo = formatKeyCombo(e);
    if (combo && currentSettings && currentSettings.shortcuts) {
      for (var modeId in currentSettings.shortcuts) {
        if (currentSettings.shortcuts[modeId] === combo) {
          e.preventDefault();
          runShortcutMode(modeId);
          return;
        }
      }
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      var idx = buttons.indexOf(document.activeElement);
      if (idx !== -1 && buttons.length > 1) {
        e.preventDefault();
        var next = e.key === "ArrowDown"
          ? (idx + 1) % buttons.length
          : (idx - 1 + buttons.length) % buttons.length;
        buttons[next].focus();
      }
    }
  });

  if (layerButton) {
    layerButton.addEventListener("click", addLayer);
  }
  if (nestButton) {
    nestButton.addEventListener("click", nestClips);
  }
  if (attrButton) {
    attrButton.addEventListener("click", clipAttributes);
  }
  if (fitButton) {
    fitButton.addEventListener("click", fitFrame);
  }
  if (deleteTracksButton) {
    deleteTracksButton.addEventListener("click", deleteEmptyTracks);
  }
  if (staircaseButton) {
    staircaseButton.addEventListener("click", staircaseClips);
  }
  if (settingsButton) {
    settingsButton.addEventListener("click", openSettingsWindow);
  }

  window.addEventListener("storage", function () { applySettings(true); });
  window.addEventListener("focus", function () { applySettings(false); });
  setInterval(function () { applySettings(false); }, 350);
  try {
    if (window.__adobe_cep__ && typeof window.__adobe_cep__.addEventListener === "function") {
      window.__adobe_cep__.addEventListener("com.openclick2.settings.changed", function () { applySettings(true); });
    }
  } catch (eEvt) {}

  applySettings(true);
  setActiveTool(layerButton);
  initThemeSync();
})();
