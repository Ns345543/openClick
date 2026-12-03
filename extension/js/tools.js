(function (root) {
  "use strict";

  var TOOLS = [
    {
      id: "add-layer",
      name: "Adjustment Layer",
      about: "Click: per clip or 5s at playhead · Shift: combined · Alt: no Transform",
      modes: [
        { id: "add-layer", name: "Adjustment Layer", click: "click" },
        { id: "add-layer:shift", name: "Combined Adjustment Layer", click: "shift" },
        { id: "add-layer:alt", name: "Adjustment Layer (No Transform)", click: "alt" }
      ]
    },
    {
      id: "nest-clips",
      name: "Nested Clips",
      about: "Click: nest each · Shift: nest into one · Alt: unnest",
      modes: [
        { id: "nest-clips", name: "Nest Each Clip", click: "click" },
        { id: "nest-clips:shift", name: "Nest All Into One", click: "shift" },
        { id: "nest-clips:alt", name: "Unnest Clips", click: "alt" }
      ]
    },
    {
      id: "clip-attributes",
      name: "Clip Effects",
      about: "Click: copy effects · Shift: paste effects · Alt: clear effects",
      modes: [
        { id: "clip-attributes", name: "Copy Effects", click: "click" },
        { id: "clip-attributes:shift", name: "Paste Effects", click: "shift" },
        { id: "clip-attributes:alt", name: "Clear Effects", click: "alt" }
      ]
    },
    {
      id: "fit-frame",
      name: "Fit to Frame",
      about: "Click: fit to frame · Shift: fill frame · Alt: reset scale (100%)",
      modes: [
        { id: "fit-frame", name: "Fit to Frame", click: "click" },
        { id: "fit-frame:fill", name: "Fill Frame", click: "shift" },
        { id: "fit-frame:reset", name: "Reset Scale (100%)", click: "alt" }
      ]
    },
    {
      id: "delete-empty-tracks",
      name: "Delete Empty Tracks",
      about: "Click: remove all empty video & audio tracks",
      modes: [
        { id: "delete-empty-tracks", name: "Delete Empty Tracks", click: "click" }
      ]
    },
    {
      id: "staircase-clips",
      name: "Staircase / Unstaircase",
      about: "Click: staircase · Shift: video only · Alt: unstaircase",
      modes: [
        { id: "staircase-clips", name: "Staircase Up", click: "click" },
        { id: "staircase-clips:video", name: "Staircase Video Only", click: "shift" },
        { id: "staircase-clips:down", name: "Unstaircase Down", click: "alt" },
        { id: "staircase-clips:down-video", name: "Unstaircase Video Only", click: "shift+alt" }
      ]
    }
  ];

  var COLORS = [
    { name: "Blue", hex: "#0a7cff" },
    { name: "Mango", hex: "#e8a33d" },
    { name: "Rose", hex: "#e0607e" },
    { name: "Violet", hex: "#a879e0" },
    { name: "Iris", hex: "#6f86f0" },
    { name: "Cerulean", hex: "#2fa8d6" },
    { name: "Caribbean", hex: "#2fc29a" },
    { name: "Forest", hex: "#7fb33d" },
    { name: "Yellow", hex: "#d6c23a" }
  ];

  var STORAGE_KEY = "openClick.settings.v1";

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
      colorsEnabled: false,
      colorStyle: "tint",
      buttonColors: colors,
      spacing: "compact",
      align: "left",
      columns: "1",
      fill: false,
      flash: true,
      shortcuts: {}
    };
  }

  function loadSettings() {
    var def = defaultSettings();
    try {
      var raw = root.localStorage ? root.localStorage.getItem(STORAGE_KEY) : "";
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
        colorsEnabled: !!parsed.colorsEnabled,
        colorStyle: parsed.colorStyle === "solid" ? "solid" : "tint",
        buttonColors: buttonColors,
        spacing: (parsed.spacing === "standard" || parsed.spacing === "roomy") ? parsed.spacing : "compact",
        align: (parsed.align === "center" || parsed.align === "right") ? parsed.align : "left",
        columns: (parsed.columns === "auto" || parsed.columns === "2" || parsed.columns === "3" || parsed.columns === "4") ? parsed.columns : "1",
        fill: !!parsed.fill,
        flash: parsed.flash !== false,
        shortcuts: parsed.shortcuts && typeof parsed.shortcuts === "object" ? parsed.shortcuts : {}
      };
    } catch (e) {
      return def;
    }
  }

  function saveSettings(cfg) {
    try {
      if (root.localStorage) {
        root.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
      }
    } catch (e) {}
    try {
      var cep = root.__adobe_cep__;
      if (cep && typeof cep.dispatchEvent === "function") {
        cep.dispatchEvent({ type: "com.openclick2.settings.changed", scope: "APPLICATION", data: "{}" });
      }
    } catch (eEvt) {}
  }

  root.OpenClickConfig = {
    TOOLS: TOOLS,
    COLORS: COLORS,
    STORAGE_KEY: STORAGE_KEY,
    defaultSettings: defaultSettings,
    loadSettings: loadSettings,
    saveSettings: saveSettings
  };
})(typeof window !== "undefined" ? window : globalThis);
