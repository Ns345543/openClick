(function () {
  "use strict";

  var toolbar = document.getElementById("toolbar");
  var layerButton = document.getElementById("add-layer");
  var colorMatteButton = document.getElementById("color-matte");
  var newSeqButton = document.getElementById("new-sequence");
  var staircaseButton = document.getElementById("staircase-clips");
  var freezeButton = document.getElementById("freeze-frame");
  var fitButton = document.getElementById("fit-frame");
  var attrButton = document.getElementById("clip-attributes");
  var qcButton = document.getElementById("qc-check");
  var gridButton = document.getElementById("transparency-grid");
  var nestButton = document.getElementById("nest-clips");
  var reverbButton = document.getElementById("reverb-cut");
  var deleteTracksButton = document.getElementById("delete-empty-tracks");
  var trueDupButton = document.getElementById("true-duplicate");
  var pasteImgButton = document.getElementById("paste-image");
  var stepDelayButton = document.getElementById("step-delay");
  var curveButton = document.getElementById("open-curve");
  var settingsButton = document.getElementById("open-settings");
  var buttons = [
    layerButton, colorMatteButton, newSeqButton, staircaseButton,
    freezeButton, fitButton, attrButton, qcButton, gridButton,
    nestButton, reverbButton, deleteTracksButton, trueDupButton,
    pasteImgButton, stepDelayButton, curveButton, settingsButton
  ].filter(Boolean);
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

  function showFloatingToast(message) {
    if (!message) return;
    var cleanMsg = String(message).replace(/\s+\([A-Z0-9_]+\)\s*$/, "");
    try {
      var cp = window.require("child_process");
      var path = window.require("path");
      var fs = window.require("fs");
      var exePath = path.join(extensionRoot().replace(/\//g, "\\"), "helper", "openclick-toast.exe");
      if (fs.existsSync(exePath)) {
        var child = cp.spawn(exePath, [cleanMsg], {
          detached: true,
          stdio: "ignore",
          windowsHide: true
        });
        if (child && typeof child.unref === "function") child.unref();
        return;
      }
    } catch (e) {}
  }

  function finish(message, kind, activeButton) {
    setBusy(false, null);
    flashButton(activeButton, kind);
    log(message, kind);
    if (kind === "error" && message) {
      showFloatingToast(message);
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

  // Retry briefly if Premiere restores the panel before opening a sequence.
  var prepareTimer;
  function schedulePreparation(attempt) {
    clearTimeout(prepareTimer);
    prepareTimer = setTimeout(function () {
      var cep = window.__adobe_cep__;
      if (pending || !cep || typeof cep.evalScript !== "function") return;
      var script = "typeof OpenClick !== 'undefined' && OpenClick.prepareLayer ? OpenClick.prepareLayer(" +
        scriptString(donorPath()) + "," + scriptString(presetPath()) + ") : 'waiting'";
      cep.evalScript(script, function (result) {
        if (result === "waiting" && attempt < 4) schedulePreparation(attempt + 1);
      });
    }, attempt ? 2500 : 800);
  }
  schedulePreparation(0);
  window.addEventListener("focus", function () { schedulePreparation(0); });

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

    var wrappedScript = [
      "(function(){",
      "try{",
      "if(typeof OpenClick==='undefined'||OpenClick.version!=='1.0.60'||OpenClick.presetRevision!==4){",
      "$.evalFile(new File(" + scriptString(hostPath()) + "));",
      "}",
      "return " + script + ";",
      "}catch(e){",
      "var m=String(e&&e.message?e.message:e)",
      ".replace(/\\\\/g,'\\\\\\\\')",
      ".replace(/\"/g,'\\\\\"')",
      ".replace(/\\r|\\n/g,' ');",
      "if(e&&e.line){m+=' (line '+e.line+')';}",
      "return '{\"ok\":false,\"code\":\"EVAL_ERROR\",\"message\":\"'+m+'\"}';",
      "}",
      "})()"
    ].join("");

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
    var onCuts = !!(event && (event.ctrlKey || event.metaKey));
    if (onCuts) {
      var cutFrames = (currentSettings && currentSettings.cutFrames) || 10;
      run("OpenClick.adjustmentLayerOnCuts(" + scriptString(donorPath()) + ", " + cutFrames + ", " + scriptString(presetPath()) + ")", 45000, {
        ok: "Adjustment layers added on cuts.",
        error: "Could not add adjustment layers on cuts."
      }, layerButton);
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

  function colorMatte() {
    if (pending) return;
    run("OpenClick.colorMatte()", 60000, {
      ok: "Color matte added.",
      error: "No color matte added."
    }, colorMatteButton);
  }

  function newSequence() {
    if (pending) return;
    run("OpenClick.newSequence()", 30000, {
      ok: "Created new sequence.",
      error: "Could not create new sequence."
    }, newSeqButton);
  }

  function staircaseClips(event) {
    if (pending) return;
    var down = !!(event && event.altKey);
    var videoOnly = !!(event && event.shiftKey);
    run("OpenClick.staircaseClips(" + (down ? "true" : "false") + ", " + (videoOnly ? "true" : "false") + ")", 60000, {
      ok: down ? "Unstaircased clips." : "Staircased clips.",
      error: down ? "Could not unstaircase clips." : "Could not staircase clips."
    }, staircaseButton);
  }

  function freezeFrame(event) {
    if (pending) return;
    var hold = !!(event && event.shiftKey);
    run("OpenClick.freezeFrame(" + (hold ? "true" : "false") + ")", 30000, {
      ok: hold ? "Frame held from playhead." : "Freeze frame created.",
      error: "Could not create freeze frame."
    }, freezeButton);
  }

  function fitFrame(event) {
    if (pending) return;
    var mode = "fit";
    if (event && event.altKey) mode = "reset";
    else if (event && event.shiftKey) mode = "fill";
    var okMsg = mode === "reset" ? "Reset clip scale." : (mode === "fill" ? "Filled frame." : "Fitted to frame.");
    var errMsg = mode === "reset" ? "Could not reset clip scale." : (mode === "fill" ? "Could not fill frame." : "Could not fit to frame.");
    run("OpenClick.fitFrame(" + scriptString(mode) + ")", 30000, {
      ok: okMsg,
      error: errMsg
    }, fitButton);
  }

  function clipAttributes(event) {
    if (pending) return;
    if (event && event.altKey) {
      var resetMotion = currentSettings && currentSettings.clearMotion !== false;
      run("OpenClick.removeAttributes(" + (resetMotion ? "true" : "false") + ")", 60000, {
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

  function qcCheck(event) {
    if (pending) return;
    var clearMarkers = !!(event && event.shiftKey);
    var fixGaps = currentSettings && currentSettings.qcFix !== false;
    run("OpenClick.qcCheck(" + (fixGaps ? "true" : "false") + ", " + (clearMarkers ? "true" : "false") + ")", 60000, {
      ok: clearMarkers ? "Cleared QC markers." : "QC Check complete.",
      error: "QC Check failed."
    }, qcButton);
  }

  function toggleTransparencyGrid(event) {
    if (pending) return;
    var forceBlack = !!(event && event.altKey);
    setBusy(true, gridButton);
    setActiveTool(gridButton);

    evalHostJson("OpenClick.toggleTransparencyGrid(" + (forceBlack ? "true" : "false") + ")", 15000, function (res) {
      if (!res || !res.ok) {
        finish((res && res.message) || "Could not toggle Transparency Grid.", "error", gridButton);
        return;
      }
      if (!res.reopen) {
        finish(res.message || "Toggled Transparency Grid.", "ok", gridButton);
        return;
      }

      var reopenId = String(res.reopen);
      var atTicks = (res.at !== undefined && res.at !== null) ? Number(res.at) : -1;
      var call = "OpenClick.reopenSequence(" + scriptString(reopenId) + ", " + (isFinite(atTicks) ? atTicks : -1) + ")";

      setTimeout(function () {
        evalHostJson(call, 15000, function (reRes) {
          if (reRes && reRes.ok) {
            finish(res.message || "Toggled Transparency Grid.", "ok", gridButton);
            return;
          }
          setTimeout(function () {
            evalHostJson(call, 15000, function (reRes2) {
              if (reRes2 && reRes2.ok) {
                finish(res.message || "Toggled Transparency Grid.", "ok", gridButton);
              } else {
                finish((reRes2 && reRes2.message) || "Toggled preference, could not reopen sequence.", "error", gridButton);
              }
            });
          }, 180);
        });
      }, 140);
    });
  }

  function nestClips(event) {
    if (pending) return;
    var combined = !!(event && event.shiftKey);
    var unnest = !!(event && event.altKey);
    var script = "OpenClick.nestClips(" + (combined ? "true" : "false") + ", " + (unnest ? "true" : "false") + ")";
    run(script, unnest ? 120000 : 60000, {
      ok: unnest ? "Unnested clips." : (combined ? "Nested selected clips into one." : "Nested selected clips."),
      error: unnest ? "The clips could not be unnested." : "The clips could not be nested."
    }, nestButton);
  }

  function reverbCut() {
    if (pending) return;
    if (!window.OpenClickReverb) {
      finish("Reverb engine is unavailable. Reopen the panel.", "error", reverbButton);
      return;
    }
    if (!window.OpenClickReverb.findFfmpeg()) {
      finish("FFmpeg was not found. Install FFmpeg to use Reverb.", "error", reverbButton);
      return;
    }

    setBusy(true, reverbButton);
    setActiveTool(reverbButton);

    evalHostJson("OpenClick.readReverbSource()", 30000, function (srcRes) {
      if (!srcRes || !srcRes.ok || !srcRes.data) {
        finish((srcRes && srcRes.message) || "Select audio clip(s) on the timeline first.", "error", reverbButton);
        return;
      }

      var cfg = currentSettings || {};
      var opts = {
        space: cfg.reverbSpace || "hall",
        size: cfg.reverbSize !== undefined ? cfg.reverbSize : 60,
        mix: cfg.reverbMix !== undefined ? cfg.reverbMix : 35,
        tail: cfg.reverbSeconds !== undefined ? cfg.reverbSeconds : 3,
        mute: cfg.reverbMute !== false
      };

      window.OpenClickReverb.applyToClips(srcRes.data, opts, function (errRender, rendered) {
        if (errRender || !rendered || !rendered.items || !rendered.items.length) {
          finish(errRender || "Could not render Reverb audio.", "error", reverbButton);
          return;
        }
        evalHostJson("OpenClick.placeReverbClips(" + JSON.stringify({ items: rendered.items }) + ")", 45000, function (plRes) {
          if (plRes && plRes.ok) {
            finish(plRes.message || "Applied Reverb.", "ok", reverbButton);
          } else {
            finish((plRes && plRes.message) || "Could not place Reverb audio.", "error", reverbButton);
          }
        });
      });
    });
  }

  function deleteEmptyTracks() {
    if (pending) return;
    run("OpenClick.deleteEmptyTracks()", 30000, {
      ok: "Deleted empty tracks.",
      error: "Could not delete empty tracks."
    }, deleteTracksButton);
  }

  function trueDuplicate() {
    if (pending) return;
    run("OpenClick.trueDuplicate()", 60000, {
      ok: "Created independent duplicate(s).",
      error: "Could not duplicate nested clip."
    }, trueDupButton);
  }

  function stepDelay(event) {
    if (pending) return;
    var reverse = !!(event && event.altKey);
    var secs = (currentSettings && currentSettings.stepDelay !== undefined) ? Number(currentSettings.stepDelay) : 1;
    if (!isFinite(secs) || secs <= 0) secs = 1;
    run("OpenClick.stepDelay(" + secs + ", " + (reverse ? "true" : "false") + ")", 30000, {
      ok: reverse ? ("Stepped upper clips earlier by " + secs + "s.") : ("Stepped upper clips later by " + secs + "s."),
      error: "Could not step delay clips."
    }, stepDelayButton);
  }

  function evalHostJson(script, timeoutMs, cb) {
    var cep = window.__adobe_cep__;
    if (!cep || typeof cep.evalScript !== "function") {
      cb({ ok: false, message: "The Premiere bridge is unavailable. Reopen the panel." });
      return;
    }
    var wrappedScript = [
      "(function(){",
      "try{",
      "if(typeof OpenClick==='undefined'||OpenClick.version!=='1.0.60'||OpenClick.presetRevision!==4){",
      "$.evalFile(new File(" + scriptString(hostPath()) + "));",
      "}",
      "return " + script + ";",
      "}catch(e){",
      "var m=String(e&&e.message?e.message:e).replace(/\\\\/g,'\\\\\\\\').replace(/\"/g,'\\\\\"').replace(/\\r|\\n/g,' ');",
      "return '{\"ok\":false,\"code\":\"EVAL_ERROR\",\"message\":\"'+m+'\"}';",
      "}",
      "})()"
    ].join("");
    var settled = false;
    var timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      cb({ ok: false, message: "Premiere did not respond. Try again." });
    }, timeoutMs);
    cep.evalScript(wrappedScript, function (raw) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        cb(JSON.parse(raw));
      } catch (e) {
        cb({ ok: false, message: replyText(raw) || "Premiere did not respond." });
      }
    });
  }

  function pasteImage() {
    if (pending) return;
    setBusy(true, pasteImgButton);
    setActiveTool(pasteImgButton);

    evalHostJson("OpenClick.getPasteImageTarget()", 15000, function (res) {
      if (!res || !res.ok || !res.filePath) {
        finish((res && res.message) || "Open a Premiere project first.", "error", pasteImgButton);
        return;
      }

      var savedPath = "";
      try {
        var cp = window.require("child_process");
        var fs = window.require("fs");
        var path = window.require("path");
        var outPath = String(res.filePath).replace(/\//g, "\\");
        var outDir = path.dirname(outPath);
        if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

        var psCode = [
          "$ErrorActionPreference = 'Stop'",
          "Add-Type -AssemblyName System.Windows.Forms",
          "Add-Type -AssemblyName System.Drawing",
          "$helperSrc = @'",
          "using System;",
          "using System.Drawing;",
          "using System.Drawing.Imaging;",
          "using System.Runtime.InteropServices;",
          "public static class OcClipDib {",
          "  public static bool SaveDibV5(byte[] dib, string outFile) {",
          "    if (dib == null || dib.Length < 44) return false;",
          "    int biSize = BitConverter.ToInt32(dib, 0);",
          "    int w = BitConverter.ToInt32(dib, 4);",
          "    int hRaw = BitConverter.ToInt32(dib, 8);",
          "    int bpp = BitConverter.ToUInt16(dib, 14);",
          "    int comp = BitConverter.ToInt32(dib, 16);",
          "    if (w <= 0 || hRaw == 0 || bpp != 32 || biSize < 40) return false;",
          "    int h = Math.Abs(hRaw);",
          "    bool topDown = hRaw < 0;",
          "    int maskBytes = (biSize == 40 && comp == 3) ? 12 : 0;",
          "    int offset = biSize + maskBytes;",
          "    int stride = w * 4;",
          "    if (dib.Length < offset + stride * h) return false;",
          "    bool hasAlpha = false;",
          "    for (int i = offset + 3; i < offset + stride * h; i += 4) {",
          "      if (dib[i] != 0) { hasAlpha = true; break; }",
          "    }",
          "    if (!hasAlpha) return false;",
          "    using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {",
          "      Rectangle rect = new Rectangle(0, 0, w, h);",
          "      BitmapData data = bmp.LockBits(rect, ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);",
          "      try {",
          "        for (int y = 0; y < h; y++) {",
          "          int srcY = topDown ? y : (h - 1 - y);",
          "          IntPtr dst = (IntPtr)(data.Scan0.ToInt64() + (long)y * data.Stride);",
          "          Marshal.Copy(dib, offset + srcY * stride, dst, stride);",
          "        }",
          "      } finally {",
          "        bmp.UnlockBits(data);",
          "      }",
          "      bmp.Save(outFile, ImageFormat.Png);",
          "      return true;",
          "    }",
          "  }",
          "}",
          "'@",
          "$dest = '" + outPath.replace(/'/g, "''") + "'",
          "foreach ($fmt in @('PNG', 'image/png')) {",
          "  if ([System.Windows.Forms.Clipboard]::ContainsData($fmt)) {",
          "    $raw = [System.Windows.Forms.Clipboard]::GetData($fmt)",
          "    if ($raw -is [System.IO.MemoryStream]) {",
          "      $bytes = $raw.ToArray()",
          "      if ($bytes.Length -gt 8 -and $bytes[0] -eq 137 -and $bytes[1] -eq 80) {",
          "        [System.IO.File]::WriteAllBytes($dest, $bytes)",
          "        Write-Output ('OK:' + $dest)",
          "        exit 0",
          "      }",
          "    }",
          "  }",
          "}",
          "if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {",
          "  $files = [System.Windows.Forms.Clipboard]::GetFileDropList()",
          "  foreach ($f in $files) {",
          "    if ($f -match '\\.(png|jpe?g|bmp|gif|webp|tiff?)$' -and (Test-Path -LiteralPath $f)) {",
          "      $ext = [System.IO.Path]::GetExtension($f)",
          "      $copyDest = [System.IO.Path]::ChangeExtension($dest, $ext)",
          "      Copy-Item -LiteralPath $f -Destination $copyDest -Force",
          "      Write-Output ('OK:' + $copyDest)",
          "      exit 0",
          "    }",
          "  }",
          "}",
          "if ([System.Windows.Forms.Clipboard]::ContainsData('Format17')) {",
          "  $dibObj = [System.Windows.Forms.Clipboard]::GetData('Format17')",
          "  if ($dibObj -is [System.IO.MemoryStream]) {",
          "    Add-Type -TypeDefinition $helperSrc -ReferencedAssemblies System.Drawing",
          "    if ([OcClipDib]::SaveDibV5($dibObj.ToArray(), $dest)) {",
          "      Write-Output ('OK:' + $dest)",
          "      exit 0",
          "    }",
          "  }",
          "}",
          "if ([System.Windows.Forms.Clipboard]::ContainsImage()) {",
          "  $img = [System.Windows.Forms.Clipboard]::GetImage()",
          "  if ($img -ne $null) {",
          "    $img.Save($dest, [System.Drawing.Imaging.ImageFormat]::Png)",
          "    Write-Output ('OK:' + $dest)",
          "    exit 0",
          "  }",
          "}",
          "Write-Output 'NO_IMAGE'"
        ].join("\n");

        var encoded = Buffer.from(psCode, "utf16le").toString("base64");
        var out = cp.execFileSync("powershell.exe", ["-NoProfile", "-STA", "-EncodedCommand", encoded], {
          encoding: "utf8",
          timeout: 15000,
          windowsHide: true
        }).trim();

        if (out.indexOf("OK:") === 0) {
          savedPath = out.slice(3).trim();
        } else {
          finish("No image found on clipboard.", "error", pasteImgButton);
          return;
        }
        if (!savedPath || !fs.existsSync(savedPath) || fs.statSync(savedPath).size === 0) {
          finish("Clipboard image could not be saved.", "error", pasteImgButton);
          return;
        }
      } catch (eClip) {
        finish("Could not read image from clipboard.", "error", pasteImgButton);
        return;
      }

      setBusy(false, null);
      run("OpenClick.placePastedImage(" + scriptString(savedPath.replace(/\\/g, "/")) + ")", 30000, {
        ok: "Image pasted into openClick Paste.",
        error: "Could not place pasted image on timeline."
      }, pasteImgButton);
    });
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

  var lastSettingsStamp = null;

  var SPACING_SPECS = {
    compact: { size: 28, gap: 3, pad: 4 },
    standard: { size: 30, gap: 5, pad: 6 },
    roomy: { size: 34, gap: 9, pad: 8 }
  };

  function fitSquareForGrid(count, cols, gap, pad, viewW, viewH, minSize, maxSize) {
    var safeCols = Math.max(1, cols);
    var rows = Math.ceil(count / safeCols);
    var usableW = Math.max(16, viewW - pad * 2);
    var usableH = Math.max(16, viewH - pad * 2);
    var fromW = (usableW - (safeCols - 1) * gap) / safeCols;
    var fromH = (usableH - Math.max(0, rows - 1) * gap) / Math.max(1, rows);
    var raw = Math.min(fromW, fromH);
    var widthFloor = Math.max(14, Math.floor(fromW));
    var effectiveMin = Math.min(minSize, widthFloor);
    return Math.floor(Math.max(effectiveMin, Math.min(maxSize, raw)));
  }

  function layoutToolbar() {
    if (!toolbar) return;
    var visibleButtons = [];
    for (var i = 0; i < buttons.length; i++) {
      if (!buttons[i].classList.contains("hidden-tool")) {
        visibleButtons.push(buttons[i]);
      }
    }
    var count = visibleButtons.length;
    if (!count) return;

    var spacingKey = currentSettings && currentSettings.spacing ? currentSettings.spacing : "standard";
    var spec = SPACING_SPECS[spacingKey] || SPACING_SPECS.standard;
    var gap = spec.gap;
    var pad = spec.pad;

    var viewW = toolbar.clientWidth || window.innerWidth || 44;
    var viewH = toolbar.clientHeight || window.innerHeight || 240;

    var colSetting = currentSettings ? currentSettings.columns : "auto";
    var fixedCols =
      colSetting === "1" || colSetting === "2" || colSetting === "3" || colSetting === "4"
        ? Number(colSetting)
        : 0;
    var isFill = Boolean(currentSettings && currentSettings.fill);
    var isFit = Boolean(currentSettings && currentSettings.fit);
    var align =
      currentSettings && (currentSettings.align === "left" || currentSettings.align === "right")
        ? currentSettings.align
        : "center";

    var cols = fixedCols || 1;
    var toolSize = spec.size;
    var isWide = viewW > 134;

    if (isFill) {
      var maxFillCap = isWide ? 140 : 72;
      var minFillFloor = isFit ? 18 : 24;
      if (!fixedCols) {
        var bestScore = -1;
        cols = 1;
        for (var c = 1; c <= count; c++) {
          var cand = fitSquareForGrid(count, c, gap, pad, viewW, viewH, minFillFloor, maxFillCap);
          if (cand > bestScore) {
            bestScore = cand;
            cols = c;
          }
        }
      }
      toolSize = fitSquareForGrid(count, cols, gap, pad, viewW, viewH, minFillFloor, maxFillCap);
    } else if (isFit) {
      if (!fixedCols) {
        var maxPossibleCols = Math.max(
          1,
          Math.min(count, Math.floor((viewW - pad * 2 + gap) / (18 + gap)))
        );
        var bestFitScore = -1;
        cols = 1;
        for (var fc = 1; fc <= maxPossibleCols; fc++) {
          var fitCand = fitSquareForGrid(count, fc, gap, pad, viewW, viewH, 18, spec.size);
          if (fitCand > bestFitScore) {
            bestFitScore = fitCand;
            cols = fc;
          }
        }
      }
      toolSize = fitSquareForGrid(count, cols, gap, pad, viewW, viewH, 18, spec.size);
    } else {
      if (!fixedCols) {
        cols = Math.max(
          1,
          Math.min(count, Math.floor((viewW - pad * 2 + gap) / (spec.size + gap)))
        );
      }
      var maxWidthPerCol = Math.floor((Math.max(16, viewW - pad * 2) - (cols - 1) * gap) / cols);
      toolSize = Math.max(16, Math.min(spec.size, maxWidthPerCol));
    }

    var iconScale = isFill ? 0.54 : 0.62;
    var iconMin = isFill ? 14 : 12;
    var iconMax = isFill ? 64 : 22;
    var iconSize = Math.round(Math.max(iconMin, Math.min(iconMax, toolSize * iconScale)));
    var radius = Math.max(4, Math.round(toolSize * 0.16));

    var tStyle = toolbar.style;
    tStyle.setProperty("--oc-tool-size", toolSize + "px");
    tStyle.setProperty("--oc-icon-size", iconSize + "px");
    tStyle.setProperty("--oc-tool-gap", gap + "px");
    tStyle.setProperty("--oc-tool-radius", radius + "px");
    tStyle.setProperty("--oc-toolbar-padding", pad + "px");
    tStyle.gridTemplateColumns = "repeat(" + cols + ", " + toolSize + "px)";

    var gridW = cols * toolSize + Math.max(0, cols - 1) * gap;
    var freeX = Math.max(0, viewW - gridW - pad * 2);
    if (align === "left") {
      tStyle.paddingLeft = pad + "px";
      tStyle.paddingRight = pad + "px";
    } else if (align === "right") {
      tStyle.paddingLeft = (pad + freeX) + "px";
      tStyle.paddingRight = pad + "px";
    } else {
      tStyle.paddingLeft = (pad + Math.floor(freeX / 2)) + "px";
      tStyle.paddingRight = (pad + Math.ceil(freeX / 2)) + "px";
    }

    var rows = Math.ceil(count / cols);
    var gridH = rows * toolSize + Math.max(0, rows - 1) * gap;
    var freeY = viewH - gridH - pad * 2;
    if (isFill && freeY > 0) {
      tStyle.paddingTop = (pad + Math.floor(freeY / 2)) + "px";
      tStyle.paddingBottom = (pad + Math.ceil(freeY / 2)) + "px";
    } else {
      tStyle.paddingTop = pad + "px";
      tStyle.paddingBottom = pad + "px";
    }
  }

  function applySettings(force) {
    if (!window.OpenClickConfig || !toolbar) return;
    var stamp = window.OpenClickConfig.getSettingsStamp ? window.OpenClickConfig.getSettingsStamp() : "";
    if (!force && stamp === lastSettingsStamp) return;
    lastSettingsStamp = stamp;

    currentSettings = window.OpenClickConfig.loadSettings();

    toolbar.setAttribute("data-spacing", currentSettings.spacing);
    toolbar.setAttribute("data-align", currentSettings.align);
    toolbar.setAttribute("data-columns", currentSettings.columns);
    toolbar.setAttribute("data-fill", currentSettings.fill ? "true" : "false");
    toolbar.setAttribute("data-fit", currentSettings.fit ? "true" : "false");

    var map = {
      "add-layer": layerButton,
      "color-matte": colorMatteButton,
      "new-sequence": newSeqButton,
      "staircase-clips": staircaseButton,
      "freeze-frame": freezeButton,
      "fit-frame": fitButton,
      "clip-attributes": attrButton,
      "qc-check": qcButton,
      "transparency-grid": gridButton,
      "nest-clips": nestButton,
      "reverb-cut": reverbButton,
      "delete-empty-tracks": deleteTracksButton,
      "true-duplicate": trueDupButton,
      "paste-image": pasteImgButton,
      "step-delay": stepDelayButton,
      "open-curve": curveButton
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
      refreshButtonTip(btn, id);
    }
    if (settingsButton) {
      toolbar.appendChild(settingsButton);
      var hasUpdateBadge = !!(currentSettings.availableUpdate &&
        window.OpenClickConfig &&
        typeof window.OpenClickConfig.compareVersions === "function" &&
        window.OpenClickConfig.compareVersions(currentSettings.availableUpdate, window.OpenClickConfig.CURRENT_VERSION) > 0);
      settingsButton.classList.toggle("has-update", hasUpdateBadge);
      settingsButton.setAttribute("data-tip", hasUpdateBadge
        ? ("Settings (Update v" + currentSettings.availableUpdate + " available)")
        : "Settings (Buttons, Shortcuts, Options)");
    }
    layoutToolbar();
    syncOpenSearchProcess();
  }

  function getHostAppVersion() {
    try {
      if (csInterface && typeof csInterface.getHostEnvironment === "function") {
        var env = csInterface.getHostEnvironment();
        if (env && env.appVersion) return String(env.appVersion);
      }
    } catch (eV) {}
    return "default";
  }

  function getSearchFxCacheKey(ver) {
    return "openClick.search.fxCache.v2." + (ver || getHostAppVersion());
  }

  var SEARCH_FX_CACHE_KEY = getSearchFxCacheKey();
  var searchChild = null;
  var searchStdinOpen = false;
  var lastCatalogWritten = false;
  var cachedFxData = null;
  var cachedPresetsList = null;
  var searchFxQueryScheduled = false;
  var fxRefreshedWithSeq = false;
  var activePremiereOpts = { appVersion: getHostAppVersion(), appPrefPath: "" };

  function searchCatalogPath() {
    try {
      var path = window.require("path");
      var os = window.require("os");
      var base = process.env.APPDATA || process.env.HOME || os.tmpdir();
      return path.join(base, "openClick", "search-catalog.json");
    } catch (e) {
      return "";
    }
  }

  function buildSearchCatalogItems() {
    var out = [];
    var cfg = window.OpenClickConfig;
    var sc = (currentSettings && currentSettings.shortcuts) || {};
    if (cfg && Array.isArray(cfg.TOOLS)) {
      for (var i = 0; i < cfg.TOOLS.length; i++) {
        var tool = cfg.TOOLS[i];
        var modes = tool.modes || [];
        for (var m = 0; m < modes.length; m++) {
          var mode = modes[m];
          var label = (m === 0 && modes.length === 1) ? tool.name : (tool.name + " \u2014 " + mode.name);
          if (m === 0 && mode.name === tool.name) label = tool.name;
          out.push({
            id: "tool:" + mode.id,
            category: "tool",
            kind: "tool",
            badge: "TOOL",
            name: label,
            sub: tool.about || "",
            shortcut: sc[mode.id] || "",
            modeId: mode.id
          });
        }
      }
    }
    out.push({
      id: "tool:open-settings",
      category: "tool",
      kind: "tool",
      badge: "TOOL",
      name: "openClick Settings",
      sub: "Configure buttons, shortcuts & openSearch",
      shortcut: "",
      modeId: "open-settings"
    });

    if (Array.isArray(cachedPresetsList)) {
      for (var pi = 0; pi < cachedPresetsList.length; pi++) {
        var pr = cachedPresetsList[pi];
        out.push({
          id: pr.id,
          category: "preset",
          kind: "preset",
          badge: "PRESET",
          name: pr.name,
          sub: pr.folder || "Premiere Preset",
          shortcut: "",
          filePath: pr.filePath || "",
          dataRef: pr.dataRef || "",
          byteHint: pr.byteHint || 0
        });
      }
    }

    if (cachedFxData && typeof cachedFxData === "object") {
      function pushFx(list, cat, kind, badge, label) {
        if (!Array.isArray(list)) return;
        for (var j = 0; j < list.length; j++) {
          var nm = String(list[j] || "").trim();
          if (!nm) continue;
          out.push({
            id: kind + ":" + nm,
            category: cat,
            kind: kind,
            badge: badge,
            name: nm,
            sub: label,
            shortcut: "",
            fxName: nm
          });
        }
      }
      pushFx(cachedFxData.videoEffects, "effect", "videoEffect", "VFX", "Video Effects");
      pushFx(cachedFxData.audioEffects, "effect", "audioEffect", "AFX", "Audio Effects");
      pushFx(cachedFxData.videoTransitions, "transition", "videoTransition", "V-TR", "Video Transitions");
      pushFx(cachedFxData.audioTransitions, "transition", "audioTransition", "A-TR", "Audio Transitions");
    }
    return out;
  }

  function writeSearchCatalogAndReload() {
    try {
      var cp = searchCatalogPath();
      if (!cp) return;
      var fs = window.require("fs");
      var path = window.require("path");
      var dir = path.dirname(cp);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      var tmp = cp + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(buildSearchCatalogItems()), "utf8");
      try { fs.renameSync(tmp, cp); } catch (eRen) { fs.writeFileSync(cp, fs.readFileSync(tmp, "utf8"), "utf8"); }
      lastCatalogWritten = true;
      sendSearchCmd("RELOAD");
    } catch (eW) {}
  }

  function checkSearchSelection(child, request) {
    if (child !== searchChild || !/^[0-9]+$/.test(request)) return;
    evalHostJson("OpenClick.hasTimelineSelection()", 1500, function (reply) {
      if (child !== searchChild || !reply || reply.ok !== true || reply.hasSelection !== true) return;
      sendSearchCmd("SHOW:" + request);
      if (!fxRefreshedWithSeq || !cachedFxData || !(cachedFxData.videoEffects && cachedFxData.videoEffects.length)) {
        setTimeout(function () { refreshSearchCatalog(false); }, 50);
      }
    });
  }

  function sendSearchCmd(cmd) {
    if (!searchChild || !searchStdinOpen || !searchChild.stdin) return false;
    try {
      if (!searchChild.stdin.writable) {
        searchStdinOpen = false;
        return false;
      }
      searchChild.stdin.write(cmd + "\n");
      return true;
    } catch (eCmd) {
      searchStdinOpen = false;
      return false;
    }
  }

  function refreshSearchCatalog(forceRescan) {
    if (!cachedFxData && !forceRescan) {
      try {
        var rawCache = localStorage.getItem(getSearchFxCacheKey(activePremiereOpts.appVersion));
        if (rawCache) {
          var parsedC = JSON.parse(rawCache);
          if (parsedC && parsedC.data) cachedFxData = parsedC.data;
        }
      } catch (eC) {}
    }

    if (window.OpenClickPrfpset && typeof window.OpenClickPrfpset.loadAllPresets === "function") {
      if (forceRescan) {
        try {
          var fs = window.require("fs");
          var path = window.require("path");
          var base = process.env.APPDATA || process.env.HOME || "";
          var cacheP = base ? path.join(base, "openClick", "prfpset-index-v1.json") : "";
          if (cacheP && fs.existsSync(cacheP)) fs.unlinkSync(cacheP);
        } catch (eUnlink) {}
      }
      window.OpenClickPrfpset.loadAllPresets(function (errP, list) {
        if (!errP && Array.isArray(list)) {
          cachedPresetsList = list;
          writeSearchCatalogAndReload();
        }
      }, activePremiereOpts);
    }

    evalHostJson("OpenClick.listPremiereFx()", 15000, function (res) {
      if (res && res.ok && res.data) {
        var nextVer = res.data.appVersion || activePremiereOpts.appVersion;
        var nextPref = res.data.appPrefPath || activePremiereOpts.appPrefPath;
        var prefChanged = nextPref && nextPref !== activePremiereOpts.appPrefPath;
        activePremiereOpts = { appVersion: nextVer, appPrefPath: nextPref };

        var hasNewFx = (Array.isArray(res.data.videoEffects) && res.data.videoEffects.length > 0) ||
          (Array.isArray(res.data.audioEffects) && res.data.audioEffects.length > 0);
        if (hasNewFx || !cachedFxData) {
          cachedFxData = res.data;
          if (hasNewFx) fxRefreshedWithSeq = true;
          try {
            localStorage.setItem(getSearchFxCacheKey(nextVer), JSON.stringify({ ts: Date.now(), data: res.data }));
          } catch (eLs) {}
          writeSearchCatalogAndReload();
        }
        if (prefChanged && window.OpenClickPrfpset && typeof window.OpenClickPrfpset.loadAllPresets === "function") {
          window.OpenClickPrfpset.loadAllPresets(function (errP2, list2) {
            if (!errP2 && Array.isArray(list2)) {
              cachedPresetsList = list2;
              writeSearchCatalogAndReload();
            }
          }, activePremiereOpts);
        }
      }
    });
  }

  function handleSearchRun(payload) {
    if (!payload) return;
    if (payload.category === "tool") {
      if (payload.modeId === "open-settings") openSettingsWindow();
      else if (payload.modeId) runShortcutMode(payload.modeId);
      return;
    }
    var layer = payload.onLayer ? scriptString(donorPath()) : "null";
    if (payload.kind === "preset") {
      var prf = window.OpenClickPrfpset;
      var recipe = prf && typeof prf.extractPresetRecipe === "function" ? prf.extractPresetRecipe(payload) : null;
      if (!recipe || !recipe.components || !recipe.components.length) {
        showNotice("Could not read preset data from .prfpset.", "error");
        return;
      }
      function reportPreset(res) {
        try {
          window.require("fs").appendFileSync(window.require("path").join(process.env.APPDATA, "openClick", "preset-status.log"),
            new Date().toISOString() + " " + JSON.stringify([payload.name, res && res.code, res && res.message]) + "\n");
        } catch (logError) {}
        if (res && res.ok) showNotice(res.message || ("Applied preset \"" + payload.name + "\"."), "ok");
        else showNotice((res && res.message) || "Select a clip on timeline first.", "error");
      }
      evalHostJson("OpenClick.applyPremierePreset(" + JSON.stringify(recipe) + ", " + layer + ", true)", 60000, function (res) {
        if (!res || res.code !== "PRESET_PENDING") return reportPreset(res);
        // Let Premiere initialize the newly added components before writing values.
        setTimeout(function () {
          evalHostJson("OpenClick.finishSearchPreset(" + scriptString(res.message) + ")", 30000, reportPreset);
        }, 150);
      });
      return;
    }
    if (payload.fxName) {
      evalHostJson(
        "OpenClick.applyPremiereFx(" + scriptString(payload.kind) + ", " + scriptString(payload.fxName) + ", " + layer + ")",
        payload.onLayer ? 60000 : 15000,
        function (res) {
          if (res && res.ok) showNotice(res.message || ("Applied \"" + payload.name + "\"."), "ok");
          else showNotice((res && res.message) || "Select a clip on timeline first.", "error");
        }
      );
    }
  }

  function killOpenSearchProcess() {
    sendSearchCmd("QUIT");
    searchStdinOpen = false;
    if (searchChild) {
      var old = searchChild;
      searchChild = null;
      setTimeout(function () {
        try { old.kill(); } catch (eK) {}
      }, 60);
    }
  }

  function toggleSearchWindow() {
    if (currentSettings && currentSettings.searchEnabled === false) return;
    if (!sendSearchCmd("TOGGLE")) {
      syncOpenSearchProcess();
      setTimeout(function () { sendSearchCmd("TOGGLE"); }, 180);
    }
  }

  function syncOpenSearchProcess() {
    var enabled = !currentSettings || currentSettings.searchEnabled !== false;
    if (!enabled) {
      killOpenSearchProcess();
      return;
    }
    var combo = (currentSettings && currentSettings.shortcuts && currentSettings.shortcuts["open-search"])
      ? String(currentSettings.shortcuts["open-search"]) : "";
    var fxOn = !currentSettings || currentSettings.searchEffectsEnabled !== false;
    var animOn = !currentSettings || currentSettings.searchAnimate !== false;
    var cursorOn = !currentSettings || currentSettings.searchFollowCursor !== false;
    var lightTheme = !!(currentSettings && currentSettings.searchLightTheme);

    if (searchChild && searchStdinOpen) {
      sendSearchCmd("SET_ENABLED:" + (combo ? "1" : "0"));
      sendSearchCmd("SET_COMBO:" + combo);
      sendSearchCmd("SET_FX:" + (fxOn ? "1" : "0"));
      sendSearchCmd("SET_ANIM:" + (animOn ? "1" : "0"));
      sendSearchCmd("SET_CURSOR:" + (cursorOn ? "1" : "0"));
      sendSearchCmd("SET_THEME:" + (lightTheme ? "1" : "0"));
      writeSearchCatalogAndReload();
      return;
    }

    if (searchChild) {
      // Stale helper (stdin closed or write failed): make sure the old
      // process is gone before spawning a fresh one.
      var staleChild = searchChild;
      searchChild = null;
      searchStdinOpen = false;
      try { staleChild.kill(); } catch (eStale) {}
    }

    try {
      var path = window.require("path");
      var fs = window.require("fs");
      var cp = window.require("child_process");
      var exe = path.join(extensionRoot().replace(/\//g, "\\"), "helper", "openclick-search.exe");
      if (!fs.existsSync(exe)) return;
      if (!cachedFxData) {
        try {
          var rawFxC = localStorage.getItem(getSearchFxCacheKey(activePremiereOpts.appVersion));
          if (rawFxC) {
            var parsedFxC = JSON.parse(rawFxC);
            if (parsedFxC && parsedFxC.data) cachedFxData = parsedFxC.data;
          }
        } catch (eFxC) {}
      }
      if (!lastCatalogWritten) writeSearchCatalogAndReload();
      if (!cachedPresetsList && window.OpenClickPrfpset && typeof window.OpenClickPrfpset.loadAllPresets === "function") {
        window.OpenClickPrfpset.loadAllPresets(function (errPrf, prfList) {
          if (!errPrf && Array.isArray(prfList)) {
            cachedPresetsList = prfList;
            writeSearchCatalogAndReload();
          }
        }, activePremiereOpts);
      }

      var pidArg = (typeof process !== "undefined" && process && process.pid) ? String(process.pid) : "0";
      var cpPath = searchCatalogPath();
      var child = cp.spawn(exe, [
        "--pid", pidArg,
        "--combo", combo,
        "--catalog", cpPath,
        "--fx", fxOn ? "1" : "0",
        "--anim", animOn ? "1" : "0",
        "--cursor", cursorOn ? "1" : "0",
        "--theme", lightTheme ? "1" : "0"
      ], {
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: false
      });
      searchChild = child;
      searchStdinOpen = true;
      child.stdin.on("error", function () {
        // EPIPE and similar async stdin failures must be swallowed here,
        // otherwise they can crash the panel process.
        if (searchChild === child) searchStdinOpen = false;
      });
      var buf = "";
      child.stdout.on("data", function (chunk) {
        buf += String(chunk || "");
        var lines = buf.split(/\r?\n/);
        buf = lines.pop() || "";
        for (var i = 0; i < lines.length; i++) {
          var line = lines[i];
          if (line.indexOf("RUN:") === 0) {
            try {
              var payload = JSON.parse(line.slice(4));
              setTimeout((function (p) { return function () { handleSearchRun(p); }; })(payload), 0);
            } catch (eJ) {}
          } else if (line.indexOf("FX:") === 0) {
            var nextFx = line.slice(3).trim() !== "0";
            if (window.OpenClickConfig && currentSettings) {
              currentSettings.searchEffectsEnabled = nextFx;
              window.OpenClickConfig.saveSettings(currentSettings);
              try {
                if (window.__adobe_cep__ && typeof window.__adobe_cep__.dispatchEvent === "function") {
                  window.__adobe_cep__.dispatchEvent({
                    type: "com.openclick2.settings.changed",
                    scope: "APPLICATION",
                    appId: "PPRO",
                    extensionId: "com.openclick2.panel",
                    data: String(Date.now())
                  });
                }
              } catch (eDisp) {}
            }
          } else if (line.indexOf("CHECK_OPEN:") === 0) {
            checkSearchSelection(child, line.slice(11));
          } else if (line === "REFRESH") {
            setTimeout(function () { refreshSearchCatalog(true); }, 0);
          }
        }
      });
      child.on("exit", function () {
        if (searchChild === child) {
          searchChild = null;
          searchStdinOpen = false;
          // Auto-respawn if openSearch is still enabled so Ctrl+Space never stops working
          setTimeout(function () {
            if (currentSettings && currentSettings.searchEnabled !== false && !searchChild) {
              syncOpenSearchProcess();
            }
          }, 800);
        }
      });
      child.on("error", function () {
        if (searchChild === child) {
          searchChild = null;
          searchStdinOpen = false;
        }
      });

      if (!searchFxQueryScheduled) {
        searchFxQueryScheduled = true;
        setTimeout(function () { refreshSearchCatalog(false); }, 1000);
      }
    } catch (eSpawn) {}
  }

  window.addEventListener("beforeunload", killOpenSearchProcess);

  var curvePopup = null;
  var curveToggleBusy = false;

  function openCurveWindow() {
    var cep = window.__adobe_cep__;
    if (cep && typeof cep.requestOpenExtension === "function") {
      if (curveToggleBusy) return;
      curveToggleBusy = true;
      var token = String(Date.now()) + "_" + Math.random().toString(36).slice(2, 7);
      var closedAck = false;
      var done = false;

      function cleanup() {
        try { window.removeEventListener("storage", onStorage); } catch (eS) {}
        try {
          if (typeof cep.removeEventListener === "function") {
            cep.removeEventListener("com.openclick2.curve.closed-ack", onCepAck);
          }
        } catch (eC) {}
      }
      function finishToggle() {
        if (done) return;
        done = true;
        curveToggleBusy = false;
        cleanup();
        if (!closedAck) {
          try { cep.requestOpenExtension("com.openclick2.curve", ""); } catch (eReq) {}
        }
      }
      function onCepAck(ev) {
        if (!ev || !ev.data || String(ev.data) === token) {
          closedAck = true;
          finishToggle();
        }
      }
      function onStorage(ev) {
        if (ev && ev.key === "openClick.curve.ack" && ev.newValue === token) {
          closedAck = true;
          finishToggle();
        }
      }

      try {
        window.addEventListener("storage", onStorage);
        if (typeof cep.addEventListener === "function") {
          cep.addEventListener("com.openclick2.curve.closed-ack", onCepAck);
        }
        try { localStorage.setItem("openClick.curve.toggle", token); } catch (eLs) {}
        if (typeof cep.dispatchEvent === "function") {
          var appId = "PPRO";
          try {
            var env = JSON.parse(cep.getHostEnvironment());
            if (env && env.appId) appId = env.appId;
          } catch (eEnv) {}
          cep.dispatchEvent({
            type: "com.openclick2.curve.toggle-close",
            scope: "APPLICATION",
            appId: appId,
            extensionId: "com.openclick2.panel",
            data: token
          });
        }
      } catch (eEvt) {}

      setTimeout(finishToggle, 85);
      return;
    }
    try {
      if (curvePopup && !curvePopup.closed) {
        curvePopup.close();
        curvePopup = null;
        return;
      }
      curvePopup = window.open("curve.html", "openClickCurve", "width=520,height=440");
    } catch (eWin) {}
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

  var heldAlphaKey = "";
  var cachedKeysExe = null;

  function keysExePath() {
    if (cachedKeysExe !== null) return cachedKeysExe;
    try {
      var path = window.require("path");
      var fs = window.require("fs");
      var p = path.join(extensionRoot().replace(/\//g, "\\"), "helper", "openclick-keys.exe");
      cachedKeysExe = fs.existsSync(p) ? p : "";
    } catch (e) {
      cachedKeysExe = "";
    }
    return cachedKeysExe;
  }

  function queryOSHeldKeys() {
    var out = { ctrl: false, shift: false, alt: false, key: "" };
    try {
      var exe = keysExePath();
      if (!exe) return out;
      var raw = window.require("child_process").execFileSync(exe, [], {
        encoding: "utf8",
        timeout: 450,
        windowsHide: true
      });
      var mCtrl = /ctrl=1/.test(raw);
      var mShift = /shift=1/.test(raw);
      var mAlt = /alt=1/.test(raw);
      var mKey = /key=([A-Za-z0-9])/.exec(raw);
      out.ctrl = mCtrl;
      out.shift = mShift;
      out.alt = mAlt;
      out.key = mKey ? mKey[1].toUpperCase() : "";
    } catch (eOs) {}
    return out;
  }

  function findCfgTool(toolId) {
    var cfg = window.OpenClickConfig;
    if (!cfg || !cfg.TOOLS) return null;
    for (var i = 0; i < cfg.TOOLS.length; i++) {
      if (cfg.TOOLS[i].id === toolId) return cfg.TOOLS[i];
    }
    return null;
  }

  function refreshButtonTip(btn, toolId) {
    if (!btn) return;
    var baseTip = btn.getAttribute("data-base-tip");
    if (!baseTip) return;
    var cfg = window.OpenClickConfig;
    var tool = findCfgTool(toolId);
    if (!cfg || !tool || !tool.modes || !currentSettings || !currentSettings.clickBindings) {
      btn.setAttribute("data-tip", baseTip);
      return;
    }
    var hasCustom = false;
    for (var i = 0; i < tool.modes.length; i++) {
      var m = tool.modes[i];
      if (currentSettings.clickBindings[m.id] &&
          cfg.normalizeClickCombo(currentSettings.clickBindings[m.id]) !== cfg.normalizeClickCombo(m.click || "click")) {
        hasCustom = true;
        break;
      }
    }
    if (!hasCustom) {
      btn.setAttribute("data-tip", baseTip);
      return;
    }
    var parts = [];
    for (var j = 0; j < tool.modes.length; j++) {
      var mode = tool.modes[j];
      var lbl = cfg.formatClickComboLabel(cfg.getModeClickCombo(currentSettings, mode));
      parts.push(lbl + ": " + mode.name);
    }
    btn.setAttribute("data-tip", tool.name + "\n" + parts.join(" · "));
  }

  function toolHasAlphaClickBinding(tool) {
    var cfg = window.OpenClickConfig;
    if (!cfg || !tool || !tool.modes) return false;
    for (var i = 0; i < tool.modes.length; i++) {
      var combo = cfg.getModeClickCombo(currentSettings, tool.modes[i]);
      if (cfg.clickComboHasAlphaNum && cfg.clickComboHasAlphaNum(combo)) return true;
    }
    return false;
  }

  function formatKeyCombo(e) {
    var cfg = window.OpenClickConfig;
    if (cfg && typeof cfg.formatKeyComboFromEvent === "function") {
      return cfg.formatKeyComboFromEvent(e);
    }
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
    if (modeId === "add-layer") addLayer({ shiftKey: false, altKey: false, ctrlKey: false });
    else if (modeId === "add-layer:shift") addLayer({ shiftKey: true, altKey: false, ctrlKey: false });
    else if (modeId === "add-layer:cuts") addLayer({ shiftKey: false, altKey: false, ctrlKey: true });
    else if (modeId === "add-layer:alt") addLayer({ shiftKey: false, altKey: true, ctrlKey: false });
    else if (modeId === "color-matte") colorMatte();
    else if (modeId === "new-sequence") newSequence();
    else if (modeId === "staircase-clips") staircaseClips({ shiftKey: false, altKey: false });
    else if (modeId === "staircase-clips:video") staircaseClips({ shiftKey: true, altKey: false });
    else if (modeId === "staircase-clips:down") staircaseClips({ shiftKey: false, altKey: true });
    else if (modeId === "staircase-clips:down-video") staircaseClips({ shiftKey: true, altKey: true });
    else if (modeId === "freeze-frame") freezeFrame({ shiftKey: false });
    else if (modeId === "freeze-frame:hold") freezeFrame({ shiftKey: true });
    else if (modeId === "fit-frame") fitFrame({ shiftKey: false, altKey: false });
    else if (modeId === "fit-frame:fill") fitFrame({ shiftKey: true, altKey: false });
    else if (modeId === "fit-frame:reset") fitFrame({ shiftKey: false, altKey: true });
    else if (modeId === "clip-attributes") clipAttributes({ shiftKey: false, altKey: false });
    else if (modeId === "clip-attributes:shift") clipAttributes({ shiftKey: true, altKey: false });
    else if (modeId === "clip-attributes:alt") clipAttributes({ shiftKey: false, altKey: true });
    else if (modeId === "qc-check") qcCheck({ shiftKey: false });
    else if (modeId === "qc-check:clear") qcCheck({ shiftKey: true });
    else if (modeId === "transparency-grid") toggleTransparencyGrid();
    else if (modeId === "transparency-grid:alt") toggleTransparencyGrid({ altKey: true });
    else if (modeId === "nest-clips") nestClips({ shiftKey: false, altKey: false });
    else if (modeId === "nest-clips:shift") nestClips({ shiftKey: true, altKey: false });
    else if (modeId === "nest-clips:alt") nestClips({ shiftKey: false, altKey: true });
    else if (modeId === "reverb-cut") reverbCut();
    else if (modeId === "delete-empty-tracks") deleteEmptyTracks();
    else if (modeId === "true-duplicate") trueDuplicate();
    else if (modeId === "paste-image") pasteImage();
    else if (modeId === "step-delay") stepDelay({ altKey: false });
    else if (modeId === "step-delay:forward") stepDelay({ altKey: true });
    else if (modeId === "open-curve") openCurveWindow();
    else if (modeId === "open-search") toggleSearchWindow();
    else if (modeId === "open-search:toggle-fx") {
      if (window.OpenClickConfig && currentSettings) {
        currentSettings.searchEffectsEnabled = currentSettings.searchEffectsEnabled === false;
        window.OpenClickConfig.saveSettings(currentSettings);
        applySettings(true);
        try {
          if (window.__adobe_cep__ && typeof window.__adobe_cep__.dispatchEvent === "function") {
            window.__adobe_cep__.dispatchEvent({
              type: "com.openclick2.settings.changed",
              scope: "APPLICATION",
              appId: "PPRO",
              extensionId: "com.openclick2.panel",
              data: String(Date.now())
            });
          }
        } catch (eD) {}
        showNotice(currentSettings.searchEffectsEnabled ? "openSearch: Effects & Presets ON" : "openSearch: Effects & Presets OFF", "ok");
      }
    }
  }

  function dispatchToolClick(toolId, event) {
    var cfg = window.OpenClickConfig;
    var tool = findCfgTool(toolId);
    if (!cfg || !tool || !tool.modes || !tool.modes.length || typeof cfg.getModeClickCombo !== "function") {
      return false;
    }
    var ctrl = !!(event && (event.ctrlKey || event.metaKey));
    var shift = !!(event && event.shiftKey);
    var alt = !!(event && event.altKey);
    var alpha = heldAlphaKey || "";

    if (!alpha && toolHasAlphaClickBinding(tool)) {
      var os = queryOSHeldKeys();
      if (os.key) alpha = os.key;
      if (os.ctrl) ctrl = true;
      if (os.shift) shift = true;
      if (os.alt) alt = true;
    }

    var combo = cfg.makeClickCombo(ctrl, shift, alt, alpha);
    var modOnlyCombo = alpha ? cfg.makeClickCombo(ctrl, shift, alt, "") : combo;
    var exactMatch = null;
    var modMatch = null;
    var plainMatch = null;
    for (var i = 0; i < tool.modes.length; i++) {
      var mode = tool.modes[i];
      var bound = cfg.getModeClickCombo(currentSettings, mode);
      if (!exactMatch && bound === combo) exactMatch = mode;
      if (!modMatch && bound === modOnlyCombo) modMatch = mode;
      if (!plainMatch && bound === "click") plainMatch = mode;
    }
    var chosen = exactMatch || modMatch || plainMatch || tool.modes[0];
    runShortcutMode(chosen.id);
    return true;
  }

  document.addEventListener("keydown", function (e) {
    var cfg = window.OpenClickConfig;
    if (cfg && typeof cfg.extractAlphaNumKey === "function") {
      var alpha = cfg.extractAlphaNumKey(e);
      if (alpha) heldAlphaKey = alpha;
    }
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
        if (typeof buttons[next].scrollIntoView === "function") {
          buttons[next].scrollIntoView({ block: "nearest" });
        }
      }
    }
  });

  document.addEventListener("keyup", function (e) {
    var cfg = window.OpenClickConfig;
    if (cfg && typeof cfg.extractAlphaNumKey === "function") {
      var alpha = cfg.extractAlphaNumKey(e);
      if (alpha && heldAlphaKey === alpha) heldAlphaKey = "";
    }
  });

  window.addEventListener("blur", function () {
    heldAlphaKey = "";
  });

  function bindToolButton(btn, toolId) {
    if (!btn) return;
    btn.addEventListener("click", function (ev) {
      if (!dispatchToolClick(toolId, ev)) {
        runShortcutMode(toolId);
      }
    });
  }

  bindToolButton(layerButton, "add-layer");
  bindToolButton(colorMatteButton, "color-matte");
  bindToolButton(newSeqButton, "new-sequence");
  bindToolButton(staircaseButton, "staircase-clips");
  bindToolButton(freezeButton, "freeze-frame");
  bindToolButton(fitButton, "fit-frame");
  bindToolButton(attrButton, "clip-attributes");
  bindToolButton(qcButton, "qc-check");
  bindToolButton(gridButton, "transparency-grid");
  bindToolButton(nestButton, "nest-clips");
  bindToolButton(reverbButton, "reverb-cut");
  bindToolButton(deleteTracksButton, "delete-empty-tracks");
  bindToolButton(trueDupButton, "true-duplicate");
  bindToolButton(pasteImgButton, "paste-image");
  bindToolButton(stepDelayButton, "step-delay");
  bindToolButton(curveButton, "open-curve");
  if (settingsButton) settingsButton.addEventListener("click", openSettingsWindow);

  // Native floating rounded hover tooltip (never clipped by narrow panel)
  var tipTimer = null;
  var tipChild = null;
  var tipActive = false;

  function tipExePath() {
    try {
      var path = window.require("path");
      var fs = window.require("fs");
      var p = path.join(extensionRoot().replace(/\//g, "\\"), "helper", "openclick-tip.exe");
      return fs.existsSync(p) ? p : "";
    } catch (e) {
      return "";
    }
  }

  function hideTip() {
    if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
    if (tipChild) {
      try { tipChild.kill(); } catch (eK) {}
      tipChild = null;
    }
    if (tipActive) {
      tipActive = false;
      try {
        var exe = tipExePath();
        if (exe) {
          var c = window.require("child_process").spawn(exe, ["--hide"], { detached: true, stdio: "ignore", windowsHide: true });
          if (c && typeof c.unref === "function") c.unref();
        }
      } catch (eH) {}
    }
  }

  function showTipText(text) {
    if (!text) return;
    try {
      var exe = tipExePath();
      if (!exe) return;
      var cp = window.require("child_process");
      tipActive = true;
      tipChild = cp.spawn(exe, [text], {
        detached: true,
        stdio: "ignore",
        windowsHide: true
      });
      if (tipChild && typeof tipChild.unref === "function") tipChild.unref();
    } catch (e) {}
  }

  for (var ti = 0; ti < buttons.length; ti++) {
    (function (b) {
      var tipText = b.getAttribute("title");
      if (!tipText) return;
      b.removeAttribute("title");
      b.setAttribute("data-base-tip", tipText);
      b.setAttribute("data-tip", tipText);
      refreshButtonTip(b, b.getAttribute("data-tool-id"));
      b.addEventListener("mouseenter", function () {
        hideTip();
        tipTimer = setTimeout(function () {
          showTipText(b.getAttribute("data-tip"));
        }, 1000);
      });
      b.addEventListener("mouseleave", hideTip);
      b.addEventListener("mousedown", hideTip);
    })(buttons[ti]);
  }

  // Drag-to-reorder buttons directly in the panel
  var draggedId = "";
  for (var di = 0; di < buttons.length; di++) {
    (function (b) {
      var tid = b.getAttribute("data-tool-id");
      if (!tid) return;
      b.setAttribute("draggable", "true");
      b.addEventListener("dragstart", function (ev) {
        draggedId = tid;
        b.classList.add("dragging");
        if (ev.dataTransfer) {
          ev.dataTransfer.effectAllowed = "move";
          ev.dataTransfer.setData("text/plain", tid);
        }
      });
      b.addEventListener("dragend", function () {
        draggedId = "";
        b.classList.remove("dragging");
      });
      b.addEventListener("dragover", function (ev) {
        if (!draggedId || draggedId === tid) return;
        ev.preventDefault();
      });
      b.addEventListener("drop", function (ev) {
        if (!draggedId || draggedId === tid || !window.OpenClickConfig) return;
        ev.preventDefault();
        var cfg = window.OpenClickConfig.loadSettings();
        var from = cfg.order.indexOf(draggedId);
        var to = cfg.order.indexOf(tid);
        if (from !== -1 && to !== -1) {
          cfg.order.splice(from, 1);
          cfg.order.splice(to, 0, draggedId);
          window.OpenClickConfig.saveSettings(cfg);
          applySettings(true);
        }
      });
    })(buttons[di]);
  }

  function isEditableTarget(t) {
    var tag = t && t.tagName ? String(t.tagName).toUpperCase() : "";
    return tag === "INPUT" || tag === "TEXTAREA" || !!(t && t.isContentEditable);
  }
  window.addEventListener("contextmenu", function (ev) {
    if (isEditableTarget(ev.target)) return;
    ev.preventDefault();
  }, true);
  window.addEventListener("dragenter", function (ev) {
    if (draggedId) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "none";
  }, false);
  window.addEventListener("dragover", function (ev) {
    if (draggedId) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "none";
  }, false);
  window.addEventListener("drop", function (ev) {
    ev.preventDefault();
  }, false);
  window.addEventListener("paste", function (ev) {
    if (isEditableTarget(ev.target)) return;
    ev.preventDefault();
  }, true);

  window.addEventListener("storage", function () { applySettings(true); });
  window.addEventListener("focus", function () { applySettings(false); });
  setInterval(function () { applySettings(false); }, 150);
  try {
    if (window.__adobe_cep__ && typeof window.__adobe_cep__.addEventListener === "function") {
      window.__adobe_cep__.addEventListener("com.openclick2.settings.changed", function () { applySettings(true); });
    }
  } catch (eEvt) {}

  applySettings(true);
  setActiveTool(layerButton);
  initThemeSync();
  if (typeof window.ResizeObserver === "function" && toolbar) {
    new window.ResizeObserver(layoutToolbar).observe(toolbar);
  }
  window.addEventListener("resize", layoutToolbar);

  setTimeout(function () {
    if (window.__openClickUpdateChecked || !window.OpenClickConfig || typeof window.OpenClickConfig.checkLatestRelease !== "function") {
      return;
    }
    var cfg = window.OpenClickConfig.loadSettings();
    if (cfg.checkUpdates === false) return;
    window.__openClickUpdateChecked = true;
    window.OpenClickConfig.checkLatestRelease(function (err, res) {
      if (err || !res) return;
      var latestCfg = window.OpenClickConfig.loadSettings();
      var nextAvailable = res.hasUpdate ? res.latest : "";
      var changedBadge = latestCfg.availableUpdate !== nextAvailable;
      latestCfg.availableUpdate = nextAvailable;
      if (!res.hasUpdate) {
        if (changedBadge) {
          window.OpenClickConfig.saveSettings(latestCfg);
          applySettings(true);
        }
        return;
      }
      var shouldToast = latestCfg.lastNotifiedRelease !== res.latest;
      if (shouldToast) {
        latestCfg.lastNotifiedRelease = res.latest;
      }
      if (changedBadge || shouldToast) {
        window.OpenClickConfig.saveSettings(latestCfg);
        applySettings(true);
      }
      if (shouldToast) {
        showNotice("New update v" + res.latest + " available \u2014 open Settings to download", "ok");
      }
    });
  }, 2500);
})();
