(function (root) {
  "use strict";

  var TOOLS = [
    {
      id: "add-layer",
      name: "Adjustment Layer",
      about: "Over the selection, or the clip under the playhead",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle class="line s2" cx="10" cy="10" r="8"/><path class="fill" d="M10,2 A8,8 0 0 0 10,18 Z"/></svg>',
      modes: [
        { id: "add-layer", name: "Adjustment Layer", click: "click" },
        { id: "add-layer:shift", name: "One per Clip / Combined", click: "shift" },
        { id: "add-layer:cuts", name: "On Every Cut", click: "ctrl" },
        { id: "add-layer:alt", name: "No Transform", click: "alt" }
      ]
    },
    {
      id: "color-matte",
      name: "Color Matte",
      about: "Pick a color; placed over selection or playhead",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><path class="fill" d="M10.91113,9.42188c-.19238,0-.38379-.07324-.53027-.21973L3.67871,2.50098c-.29297-.29297-.29297-.76758,0-1.06055s.76758-.29297,1.06055,0l6.70215,6.70117c.29297.29297.29297.76758,0,1.06055-.14648.14648-.33789.21973-.53027.21973Z"/><path class="fill" d="M17.58325,9.16895c-.32153-.39404-.71692-.7644-1.08691-1.05859-.00122-.00122-.00195-.00269-.00317-.00391l-4.64941-4.64746c-.5293-.5293-1.28711-.75879-2.02051-.61816-.40723.0791-.67285.47266-.59375.87891.07812.40625.47852.6709.87891.59375.24219-.0498.49707.02832.6748.20605l4.64941,4.64844c.14258.1416.2207.3291.2207.5293s-.07812.38867-.21973.53027l-6.00293,6.00293c-.29297.29297-.76758.29297-1.06055,0l-4.64941-4.64844c-.29297-.29297-.29297-.76855,0-1.06152l2.39746-2.39648c.29297-.29297.29297-.76758,0-1.06055-.29297-.29199-.76758-.29395-1.06055,0l-2.39746,2.39648c-.4248.4248-.65918.99023-.65918,1.59082,0,.60156.23438,1.16699.65918,1.5918l4.64941,4.64844c.4248.4248.99023.65918,1.59082.65918s1.16602-.23438,1.59082-.65918l6.00293-6.00293c.17566-.17578.30994-.37964.41736-.5957.4635,2.39355-.72485,3.43652-.92053,4.54346-.12769.78906.40845,1.53198,1.19751,1.65967.15991.02588.323.02466.48242-.00342.83447-.07715,1.39001-.62646,1.34448-1.93823-.04541-1.31177-.59863-4.76416-1.43213-5.78491Z"/></svg>',
      modes: [
        { id: "color-matte", name: "Color Matte", click: "click" }
      ]
    },
    {
      id: "new-sequence",
      name: "New Sequence",
      about: "Empty sequence with this sequence's settings",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><mask id="seq-add"><rect width="20" height="20" fill="#fff"/><circle cx="15" cy="15" r="5.75" fill="#000"/></mask><g mask="url(#seq-add)"><rect class="line s2" x="6.75" y="3.25" width="11.5" height="4.5" rx="1.25"/><rect class="line s2" x="1.75" y="10" width="11.5" height="4.5" rx="1.25"/></g><path class="fill" d="m15,10.5c-2.48529,0-4.5,2.01465-4.5,4.5s2.01471,4.5,4.5,4.5,4.5-2.01465,4.5-4.5-2.01471-4.5-4.5-4.5Zm2.5,5.125h-1.875v1.875c0,.34521-.27979.625-.625.625s-.625-.27979-.625-.625v-1.875h-1.875c-.34521,0-.625-.27979-.625-.625s.27979-.625.625-.625h1.875v-1.875c0-.34521.27979-.625.625-.625s.625.27979.625.625v1.875h1.875c.34521,0,.625.27979.625.625s-.27979.625-.625.625Z"/></svg>',
      modes: [
        { id: "new-sequence", name: "New Sequence", click: "click" }
      ]
    },
    {
      id: "staircase-clips",
      name: "Staircase / Unstaircase",
      about: "Click: staircase · Shift: video only · Alt: unstaircase",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><path class="line s2 round" d="M2.75,17.25 V13.625 H6.375 V10 H10 V6.375 H13.625 V2.75 H17.25"/></svg>',
      modes: [
        { id: "staircase-clips", name: "Staircase Up", click: "click" },
        { id: "staircase-clips:video", name: "Staircase Video Only", click: "shift" },
        { id: "staircase-clips:down", name: "Unstaircase Down", click: "alt" },
        { id: "staircase-clips:down-video", name: "Unstaircase Video Only", click: "shift+alt" }
      ]
    },
    {
      id: "freeze-frame",
      name: "Freeze Frame",
      about: "Click: freeze frame · Shift: hold frame",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect class="line s2" x="1.75" y="3.75" width="16.5" height="12.5" rx="2.25"/><path class="line s2 round" d="M10,6.5 V13.5 M6.97,8.25 L13.03,11.75 M6.97,11.75 L13.03,8.25"/></svg>',
      modes: [
        { id: "freeze-frame", name: "Freeze Frame", click: "click" },
        { id: "freeze-frame:hold", name: "From the Playhead", click: "shift" }
      ]
    },
    {
      id: "fit-frame",
      name: "Fit to Frame",
      about: "Click: fit · Shift: fill · Alt: reset scale",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><path class="fill" d="m9.03027,10.96973c-.29297-.29297-.76758-.29297-1.06055,0l-4.46973,4.46973v-2.43213c0-.41406-.33594-.75-.75-.75s-.75.33594-.75.75v4.24268c0,.41406.33594.75.75.75h4.24268c.41406,0,.75-.33594.75-.75s-.33594-.75-.75-.75h-2.43213l4.46973-4.46973c.29297-.29297.29297-.76758,0-1.06055Z"/><path class="fill" d="m18,2.75v4.24268c0,.41406-.33594.75-.75.75s-.75-.33594-.75-.75v-2.43213l-4.46973,4.46973c-.14648.14648-.33838.21973-.53027.21973s-.38379-.07324-.53027-.21973c-.29297-.29297-.29297-.76758,0-1.06055l4.46973-4.46973h-2.43213c-.41406,0-.75-.33594-.75-.75s.33594-.75.75-.75h4.24268c.41406,0,.75.33594.75.75Z"/></svg>',
      modes: [
        { id: "fit-frame", name: "Fit to Frame", click: "click" },
        { id: "fit-frame:fill", name: "Fill Frame", click: "shift" },
        { id: "fit-frame:reset", name: "Reset Scale", click: "alt" }
      ]
    },
    {
      id: "clip-attributes",
      name: "Clip Effects",
      about: "Click: copy · Shift: paste · Alt: remove effects",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect class="line s2" x="5" y="3.75" width="10" height="13.5" rx="1.75"/><path class="line s2" d="M8,3.75 V2.75 a1,1 0 0 1 1,-1 h2 a1,1 0 0 1 1,1 v1"/><path class="line s2 round" d="M8,8.75 h4 M8,12 h4"/></svg>',
      modes: [
        { id: "clip-attributes", name: "Copy Effects", click: "click" },
        { id: "clip-attributes:shift", name: "Paste Effects", click: "shift" },
        { id: "clip-attributes:alt", name: "Remove Effects", click: "alt" }
      ]
    },
    {
      id: "qc-check",
      name: "QC Check",
      about: "Closes gaps & marks issues · Shift: clear markers",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><path class="fill" d="m18.53027,17.46973l-5.08325-5.08325c.96936-1.20142,1.55298-2.72644,1.55298-4.38647,0-3.85938-3.14062-7-7-7S1,4.14062,1,8s3.14062,7,7,7c1.66003,0,3.18506-.58362,4.38647-1.55298l5.08325,5.08325c.14648.14648.33789.21973.53027.21973s.38379-.07324.53027-.21973c.29297-.29297.29297-.76758,0-1.06055Zm-10.53027-3.96973c-3.03223,0-5.5-2.46777-5.5-5.5s2.46777-5.5,5.5-5.5,5.5,2.46777,5.5,5.5-2.46777,5.5-5.5,5.5Z"/><path class="line s2 round" d="M5.4,8.1 L7.3,10 L10.6,6.4"/></svg>',
      modes: [
        { id: "qc-check", name: "QC Check", click: "click" },
        { id: "qc-check:clear", name: "Clear Markers", click: "shift" }
      ]
    },
    {
      id: "transparency-grid",
      name: "Transparency Grid",
      about: "Click: toggle grid · Alt: black screen",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><path class="fill" d="M15.75,18H4.25c-1.24072,0-2.25-1.00977-2.25-2.25V4.25c0-1.24023,1.00928-2.25,2.25-2.25h11.5c1.24072,0,2.25,1.00977,2.25,2.25v11.5c0,1.24023-1.00928,2.25-2.25,2.25ZM4.25,3.5c-.41357,0-.75.33691-.75.75v11.5c0,.41309.33643.75.75.75h11.5c.41357,0,.75-.33691.75-.75V4.25c0-.41309-.33643-.75-.75-.75H4.25Z"/><rect class="fill" x="4" y="4" width="3" height="3" opacity=".5"/><rect class="fill" x="10" y="4" width="3" height="3" opacity=".5"/><rect class="fill" x="7" y="7" width="3" height="3" opacity=".5"/><rect class="fill" x="13" y="7" width="3" height="3" opacity=".5"/><rect class="fill" x="4" y="10" width="3" height="3" opacity=".5"/><rect class="fill" x="10" y="10" width="3" height="3" opacity=".5"/><rect class="fill" x="7" y="13" width="3" height="3" opacity=".5"/><rect class="fill" x="13" y="13" width="3" height="3" opacity=".5"/></svg>',
      modes: [
        { id: "transparency-grid", name: "Transparency Grid", click: "click" },
        { id: "transparency-grid:alt", name: "Black Screen (Grid Off)", click: "alt" }
      ]
    },
    {
      id: "nest-clips",
      name: "Nested Clips",
      about: "Click: nest each · Shift: nest into one · Alt: unnest",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect class="line s2" x="1.75" y="4.25" width="16.5" height="11.5" rx="2.25"/><rect class="fill" x="4.5" y="7" width="7" height="2.5" rx="1"/><rect class="fill" x="8.5" y="10.5" width="7" height="2.5" rx="1"/></svg>',
      modes: [
        { id: "nest-clips", name: "Nest Each Clip", click: "click" },
        { id: "nest-clips:shift", name: "Nest All Into One", click: "shift" },
        { id: "nest-clips:alt", name: "Unnest Clips", click: "alt" }
      ]
    },
    {
      id: "reverb-cut",
      name: "Reverb",
      about: "Convolution reverb with tail (configure Space, Size, Mix & Tail in Settings)",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><path class="line s2 round" d="M2.75,7.5 V12.5 M5.75,3.25 V16.75 M8.75,5.5 V14.5"/><path class="line s2 round" opacity=".55" d="M12.25,7.25 V12.75 M15.25,8.5 V11.5 M18,9.6 V10.4"/></svg>',
      modes: [
        { id: "reverb-cut", name: "Apply Reverb", click: "click" }
      ]
    },
    {
      id: "delete-empty-tracks",
      name: "Delete Empty Tracks",
      about: "Removes every empty video & audio track",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><mask id="tracks-clear"><rect width="20" height="20" fill="#fff"/><circle cx="14" cy="12" r="5.5" fill="#000"/></mask><g mask="url(#tracks-clear)"><path class="line s2 round" d="M4.25,5.75 H3.25 a1.5,1.5 0 0 0 -1.5,1.5 V10.5 a1.5,1.5 0 0 0 1.5,1.5 H4.25 M15.75,5.75 H16.75 a1.5,1.5 0 0 1 1.5,1.5 V10.5 a1.5,1.5 0 0 1 -1.5,1.5 H15.75"/><path class="line s2" d="M6.417,5.75 H8.917 M6.417,12 H8.917 M11.083,5.75 H13.583 M11.083,12 H13.583"/></g><mask id="tracks-x"><circle cx="14" cy="12" r="4.25" fill="#fff"/><path d="M12.55,10.55 L15.45,13.45 M15.45,10.55 L12.55,13.45" stroke="#000" stroke-width="1.3" stroke-linecap="round"/></mask><rect class="fill" width="20" height="20" mask="url(#tracks-x)"/></svg>',
      modes: [
        { id: "delete-empty-tracks", name: "Delete Empty Tracks", click: "click" }
      ]
    },
    {
      id: "true-duplicate",
      name: "True Duplicate",
      about: "Creates an independent unlinked copy of selected nested clip(s)",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect class="line s2" x="2.75" y="6.25" width="9.5" height="9.5" rx="1.75"/><path class="line s2 round" d="M7.25,6.25 V4.5 A1.75,1.75 0 0 1 9,2.75 H15.5 A1.75,1.75 0 0 1 17.25,4.5 V11 A1.75,1.75 0 0 1 15.5,12.75 H12.25"/><path class="line s2 round" d="M7.5,9.25 V12.75 M5.75,11 H9.25"/></svg>',
      modes: [
        { id: "true-duplicate", name: "True Duplicate", click: "click" }
      ]
    },
    {
      id: "paste-image",
      name: "Paste Image",
      about: "Saves clipboard image to project openClick Paste folder & adds to timeline",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect class="line s2" x="3.25" y="3.75" width="13.5" height="13.5" rx="2"/><circle class="fill" cx="7.4" cy="7.6" r="1.4"/><path class="line s2 round" d="M3.75,14.25 L8.1,9.9 L11.1,12.9 L13.4,10.6 L16.25,13.5"/></svg>',
      modes: [
        { id: "paste-image", name: "Paste Image from Clipboard", click: "click" }
      ]
    },
    {
      id: "step-delay",
      name: "Step Delay",
      about: "Click: stagger later · Alt: stagger earlier (set step in Settings)",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect class="line s2" x="5.25" y="4.25" width="9.5" height="4.5" rx="1.25"/><rect class="line s2" x="5.25" y="11.25" width="9.5" height="4.5" rx="1.25"/><path class="line s2 round" d="M2.25,6.5 L4,6.5 M16,13.5 L17.75,13.5"/></svg>',
      modes: [
        { id: "step-delay", name: "Step Delay (Stagger Later)", click: "click" },
        { id: "step-delay:forward", name: "Step Delay (Stagger Earlier)", click: "alt" }
      ]
    },
    {
      id: "open-curve",
      name: "Graph Curve",
      about: "Opens the bezier keyframe curve & ease editor",
      svg: '<svg viewBox="0 0 20 20" aria-hidden="true"><path class="line s2 round" d="M3.5,16 C8.5,16 11.5,4 16.5,4"/><line class="line" x1="3.5" y1="16" x2="9" y2="16" stroke-width="1.3" opacity=".6"/><line class="line" x1="11" y1="4" x2="16.5" y2="4" stroke-width="1.3" opacity=".6"/><circle class="fill" cx="3.5" cy="16" r="1.7"/><circle class="fill" cx="16.5" cy="4" r="1.7"/><circle class="fill" cx="9" cy="16" r="1.4"/><circle class="fill" cx="11" cy="4" r="1.4"/></svg>',
      modes: [
        { id: "open-curve", name: "Open Graph Curve", click: "click" }
      ]
    }
  ];

  var DEFAULT_SEARCH_SHORTCUT = "Ctrl+Space";

  var SEARCH_ACTIONS = [
    {
      id: "open-search",
      name: "openSearch (Show / Toggle Search Bar)",
      defaultShortcut: DEFAULT_SEARCH_SHORTCUT
    },
    {
      id: "open-search:toggle-fx",
      name: "Toggle Effects & Presets in Search",
      defaultShortcut: ""
    }
  ];

  var COLORS = [
    { name: "Mango", hex: "#e8a33d" },
    { name: "Rose", hex: "#e0607e" },
    { name: "Violet", hex: "#a879e0" },
    { name: "Iris", hex: "#6f86f0" },
    { name: "Cerulean", hex: "#2fa8d6" },
    { name: "Caribbean", hex: "#2fc29a" },
    { name: "Forest", hex: "#7fb33d" },
    { name: "Yellow", hex: "#d6c23a" }
  ];

  var STORAGE_KEY = "openClick.settings.v2";
  var CURRENT_VERSION = "1.0.18";
  var RELEASES_API = "https://api.github.com/repos/Ns345543/openClick/releases/latest";
  var RELEASES_PAGE = "https://github.com/Ns345543/openClick/releases/latest";

  function compareVersions(a, b) {
    var pa = String(a || "").replace(/^v/i, "").split(".");
    var pb = String(b || "").replace(/^v/i, "").split(".");
    var len = Math.max(pa.length, pb.length);
    for (var i = 0; i < len; i++) {
      var na = parseInt(pa[i], 10) || 0;
      var nb = parseInt(pb[i], 10) || 0;
      if (na > nb) return 1;
      if (na < nb) return -1;
    }
    return 0;
  }

  function checkLatestRelease(cb) {
    if (typeof cb !== "function") return;
    function handlePayload(raw) {
      try {
        var data = typeof raw === "string" ? JSON.parse(raw) : raw;
        var tag = String((data && data.tag_name) || "").replace(/^v/i, "");
        if (!tag) return cb(new Error("Missing tag"));
        var url = (data && data.html_url) || RELEASES_PAGE;
        var dl = url;
        if (data && Array.isArray(data.assets)) {
          for (var i = 0; i < data.assets.length; i++) {
            var a = data.assets[i];
            if (a && a.browser_download_url && /\.exe$/i.test(a.name || "")) {
              dl = a.browser_download_url;
              break;
            }
          }
        }
        cb(null, {
          current: CURRENT_VERSION,
          latest: tag,
          hasUpdate: compareVersions(tag, CURRENT_VERSION) > 0,
          url: url,
          downloadUrl: dl
        });
      } catch (e) {
        cb(e);
      }
    }
    try {
      var https = root.require("https");
      var req = https.get(RELEASES_API, {
        headers: { "User-Agent": "openClick/" + CURRENT_VERSION, "Accept": "application/vnd.github+json" }
      }, function (res) {
        if (res.statusCode && res.statusCode >= 400) {
          res.resume();
          return cb(new Error("HTTP " + res.statusCode));
        }
        var chunks = "";
        res.setEncoding("utf8");
        res.on("data", function (c) { chunks += c; });
        res.on("end", function () { handlePayload(chunks); });
      });
      req.setTimeout(6000, function () {
        try { req.destroy(new Error("Timeout")); } catch (eD) {}
      });
      req.on("error", function (err) { cb(err); });
      return;
    } catch (eNode) {}
    try {
      if (typeof root.fetch === "function") {
        root.fetch(RELEASES_API).then(function (r) {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        }).then(handlePayload).catch(cb);
        return;
      }
    } catch (eFetch) {}
    cb(new Error("Unavailable"));
  }

  function openExternalUrl(url) {
    var target = String(url || RELEASES_PAGE);
    try {
      if (root.__adobe_cep__ && typeof root.__adobe_cep__.openURLInDefaultBrowser === "function") {
        root.__adobe_cep__.openURLInDefaultBrowser(target);
        return;
      }
    } catch (eCep) {}
    try {
      var cp = root.require("child_process");
      var c = cp.spawn("cmd", ["/c", "start", "", target], { detached: true, stdio: "ignore", windowsHide: true });
      if (c && typeof c.unref === "function") c.unref();
    } catch (eCmd) {}
  }

  function settingsFilePath() {
    try {
      var path = root.require("path");
      var base = process.env.APPDATA || process.env.HOME || "";
      if (!base) return "";
      return path.join(base, "openClick", "settings.json");
    } catch (e) {
      return "";
    }
  }

  function readRawSettings() {
    try {
      var p = settingsFilePath();
      if (p) {
        var fs = root.require("fs");
        if (fs.existsSync(p)) {
          return fs.readFileSync(p, "utf8");
        }
      }
    } catch (e) {}
    try {
      if (root.localStorage) {
        return root.localStorage.getItem(STORAGE_KEY) || root.localStorage.getItem("openClick.settings.v1") || "";
      }
    } catch (e2) {}
    return "";
  }

  function getSettingsStamp() {
    try {
      var p = settingsFilePath();
      if (p) {
        var fs = root.require("fs");
        if (fs.existsSync(p)) {
          return String(fs.statSync(p).mtimeMs);
        }
      }
    } catch (e) {}
    try {
      if (root.localStorage) return root.localStorage.getItem(STORAGE_KEY) || "";
    } catch (e2) {}
    return "";
  }

  function defaultSettings() {
    var order = [];
    var colors = {};
    for (var i = 0; i < TOOLS.length; i++) {
      order.push(TOOLS[i].id);
      colors[TOOLS[i].id] = COLORS[i % COLORS.length].hex;
    }
    return {
      order: order,
      hidden: {},
      colorsEnabled: true,
      colorStyle: "tint",
      buttonColors: colors,
      spacing: "standard",
      align: "center",
      columns: "auto",
      fill: false,
      fit: false,
      flash: true,
      cutFrames: 10,
      clearMotion: true,
      qcFix: true,
      reverbSpace: "hall",
      reverbSize: 60,
      reverbMix: 35,
      reverbSeconds: 3,
      reverbMute: true,
      stepDelay: 1,
      searchEnabled: true,
      searchEffectsEnabled: true,
      searchAnimate: true,
      searchFollowCursor: true,
      searchLightTheme: false,
      checkUpdates: true,
      lastNotifiedRelease: "",
      availableUpdate: "",
      shortcuts: { "open-search": DEFAULT_SEARCH_SHORTCUT },
      clickBindings: {}
    };
  }

  function extractAlphaNumKey(e) {
    if (!e) return "";
    var code = String(e.code || "");
    var m = /^Key([A-Z])$/.exec(code);
    if (m) return m[1];
    m = /^Digit([0-9])$/.exec(code);
    if (m) return m[1];
    m = /^Numpad([0-9])$/.exec(code);
    if (m) return m[1];
    var key = String(e.key || "");
    if (/^[a-z0-9]$/i.test(key)) return key.toUpperCase();
    return "";
  }

  function formatKeyComboFromEvent(e) {
    if (!e) return "";
    var key = String(e.key || "");
    if (!key || key === "Control" || key === "Shift" || key === "Alt" || key === "Meta") return "";
    var alpha = extractAlphaNumKey(e);
    var isSpace = (e.code === "Space" || key === " ");
    var parts = [];
    if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    parts.push(isSpace ? "Space" : (alpha || (key.length === 1 ? key.toUpperCase() : key)));
    return parts.join("+");
  }

  function normalizeClickCombo(raw) {
    var tokens = String(raw || "").toLowerCase().split("+");
    var hasCtrl = false;
    var hasShift = false;
    var hasAlt = false;
    var key = "";
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i].replace(/^\s+|\s+$/g, "");
      if (!tok || tok === "click") continue;
      if (tok === "ctrl" || tok === "control" || tok === "cmd" || tok === "meta") hasCtrl = true;
      else if (tok === "shift") hasShift = true;
      else if (tok === "alt" || tok === "option") hasAlt = true;
      else if (/^[a-z0-9]$/.test(tok)) key = tok;
    }
    var out = [];
    if (hasCtrl) out.push("ctrl");
    if (hasShift) out.push("shift");
    if (hasAlt) out.push("alt");
    if (key) out.push(key);
    return out.length ? out.join("+") : "click";
  }

  function makeClickCombo(ctrl, shift, alt, key) {
    var out = [];
    if (ctrl) out.push("ctrl");
    if (shift) out.push("shift");
    if (alt) out.push("alt");
    var alpha = String(key || "").replace(/[^a-z0-9]/gi, "").slice(0, 1).toLowerCase();
    if (alpha) out.push(alpha);
    return out.length ? out.join("+") : "click";
  }

  function formatClickComboLabel(combo) {
    var norm = normalizeClickCombo(combo);
    if (norm === "click") return "Click";
    var parts = norm.split("+");
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p === "ctrl") out.push("Ctrl");
      else if (p === "shift") out.push("Shift");
      else if (p === "alt") out.push("Alt");
      else out.push(p.toUpperCase());
    }
    out.push("Click");
    return out.join("+");
  }

  function clickComboHasAlphaNum(combo) {
    var norm = normalizeClickCombo(combo);
    if (norm === "click") return false;
    var parts = norm.split("+");
    for (var i = 0; i < parts.length; i++) {
      if (/^[a-z0-9]$/.test(parts[i])) return true;
    }
    return false;
  }

  function getModeClickCombo(settings, mode) {
    var map = settings && settings.clickBindings ? settings.clickBindings : null;
    var raw = map && map[mode.id] ? map[mode.id] : (mode && mode.click ? mode.click : "click");
    return normalizeClickCombo(raw);
  }

  function clampInt(val, min, max, fallback) {
    var n = parseInt(val, 10);
    if (!isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function clampTenthStep(val, min, max, fallback) {
    var n = parseFloat(val);
    if (!isFinite(n)) return fallback;
    var clamped = Math.max(min, Math.min(max, n));
    return Math.round(clamped * 10) / 10;
  }

  function loadSettings() {
    var def = defaultSettings();
    try {
      var raw = readRawSettings();
      if (!raw) return def;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return def;

      var known = {};
      var i;
      for (i = 0; i < TOOLS.length; i++) known[TOOLS[i].id] = true;

      var order = [];
      var seen = {};
      if (Array.isArray(parsed.order)) {
        for (i = 0; i < parsed.order.length; i++) {
          var id = parsed.order[i];
          if (known[id] && !seen[id]) {
            seen[id] = true;
            order.push(id);
          }
        }
      }
      for (i = 0; i < TOOLS.length; i++) {
        if (!seen[TOOLS[i].id]) order.push(TOOLS[i].id);
      }

      var buttonColors = def.buttonColors;
      if (parsed.buttonColors && typeof parsed.buttonColors === "object") {
        for (var k in parsed.buttonColors) {
          if (known[k] && typeof parsed.buttonColors[k] === "string") {
            buttonColors[k] = parsed.buttonColors[k];
          }
        }
      }

      return {
        order: order,
        hidden: parsed.hidden && typeof parsed.hidden === "object" ? parsed.hidden : {},
        colorsEnabled: parsed.colorsEnabled !== undefined ? !!parsed.colorsEnabled : def.colorsEnabled,
        colorStyle: parsed.colorStyle === "solid" ? "solid" : "tint",
        buttonColors: buttonColors,
        spacing: (parsed.spacing === "compact" || parsed.spacing === "roomy") ? parsed.spacing : "standard",
        align: (parsed.align === "left" || parsed.align === "right") ? parsed.align : "center",
        columns: (parsed.columns === "1" || parsed.columns === "2" || parsed.columns === "3" || parsed.columns === "4") ? parsed.columns : "auto",
        fill: !!parsed.fill,
        fit: !!parsed.fit,
        flash: parsed.flash !== false,
        cutFrames: clampInt(parsed.cutFrames, 1, 120, 10),
        clearMotion: parsed.clearMotion !== undefined ? !!parsed.clearMotion : true,
        qcFix: parsed.qcFix !== undefined ? !!parsed.qcFix : true,
        reverbSpace: (parsed.reverbSpace === "room" || parsed.reverbSpace === "hall" || parsed.reverbSpace === "cathedral" || parsed.reverbSpace === "plate") ? parsed.reverbSpace : "hall",
        reverbSize: clampInt(parsed.reverbSize, 0, 100, 60),
        reverbMix: clampInt(parsed.reverbMix, 5, 100, 35),
        reverbSeconds: clampTenthStep(parsed.reverbSeconds, 0, 10, 3),
        reverbMute: parsed.reverbMute !== undefined ? !!parsed.reverbMute : true,
        stepDelay: clampTenthStep(parsed.stepDelay, 0.1, 30, 1),
        searchEnabled: parsed.searchEnabled !== false,
        searchEffectsEnabled: parsed.searchEffectsEnabled !== false,
        searchAnimate: parsed.searchAnimate !== false,
        searchFollowCursor: parsed.searchFollowCursor !== false,
        searchLightTheme: parsed.searchLightTheme === true,
        checkUpdates: parsed.checkUpdates !== false,
        lastNotifiedRelease: typeof parsed.lastNotifiedRelease === "string" ? parsed.lastNotifiedRelease : "",
        availableUpdate: typeof parsed.availableUpdate === "string" ? parsed.availableUpdate : "",
        shortcuts: (function () {
          var sc = parsed.shortcuts && typeof parsed.shortcuts === "object" ? Object.assign({}, parsed.shortcuts) : {};
          if (!Object.prototype.hasOwnProperty.call(sc, "open-search")) {
            sc["open-search"] = DEFAULT_SEARCH_SHORTCUT;
          }
          return sc;
        })(),
        clickBindings: parsed.clickBindings && typeof parsed.clickBindings === "object" ? parsed.clickBindings : {}
      };
    } catch (e) {
      return def;
    }
  }

  function saveSettings(cfg) {
    var json = JSON.stringify(cfg);
    try {
      var p = settingsFilePath();
      if (p) {
        var fs = root.require("fs");
        var path = root.require("path");
        var dir = path.dirname(p);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(p, json, "utf8");
      }
    } catch (eFs) {}
    try {
      if (root.localStorage) {
        root.localStorage.setItem(STORAGE_KEY, json);
      }
    } catch (eLs) {}
  }

  root.OpenClickConfig = {
    TOOLS: TOOLS,
    SEARCH_ACTIONS: SEARCH_ACTIONS,
    DEFAULT_SEARCH_SHORTCUT: DEFAULT_SEARCH_SHORTCUT,
    COLORS: COLORS,
    STORAGE_KEY: STORAGE_KEY,
    CURRENT_VERSION: CURRENT_VERSION,
    RELEASES_PAGE: RELEASES_PAGE,
    getSettingsStamp: getSettingsStamp,
    defaultSettings: defaultSettings,
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    checkLatestRelease: checkLatestRelease,
    compareVersions: compareVersions,
    openExternalUrl: openExternalUrl,
    extractAlphaNumKey: extractAlphaNumKey,
    formatKeyComboFromEvent: formatKeyComboFromEvent,
    normalizeClickCombo: normalizeClickCombo,
    makeClickCombo: makeClickCombo,
    formatClickComboLabel: formatClickComboLabel,
    clickComboHasAlphaNum: clickComboHasAlphaNum,
    getModeClickCombo: getModeClickCombo
  };
})(typeof window !== "undefined" ? window : globalThis);
