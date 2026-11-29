(function () {
  "use strict";

  var layerButton = document.getElementById("add-layer");
  var nestButton = document.getElementById("nest-clips");
  var attrButton = document.getElementById("clip-attributes");
  var buttons = [layerButton, nestButton, attrButton].filter(Boolean);
  var pending = false;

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
    if (!button) {
      return;
    }
    var cls = kind === "ok" ? "tool-ok" : "tool-error";
    button.classList.remove("tool-ok", "tool-error");
    button.classList.add(cls);
    setTimeout(function () {
      button.classList.remove(cls);
    }, 550);
  }

  function finish(message, kind, activeButton) {
    setBusy(false, null);
    flashButton(activeButton, kind);
    log(message, kind);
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

    var wrappedScript = "(function(){if(typeof OpenClick==='undefined'||OpenClick.version!=='1.0.11'){$.evalFile(new File(" + scriptString(hostPath()) + "));}return " + script + ";})()";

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
    var remove = !!(event && event.altKey);
    if (remove) {
      run("OpenClick.removeAdjustmentLayers()", 30000, {
        ok: "Removed selected adjustment layers.",
        error: "Could not remove adjustment layers."
      }, layerButton);
      return;
    }
    var combined = !!(event && event.shiftKey);
    var script = "OpenClick.createAdjustmentLayer(" + scriptString(donorPath()) + ", " + (combined ? "true" : "false") + ", " + scriptString(presetPath()) + ")";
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

  document.addEventListener("keydown", function (e) {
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

  setActiveTool(layerButton);
  initThemeSync();
})();
