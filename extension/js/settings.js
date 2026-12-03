(function () {
  "use strict";

  var Cfg = window.OpenClickConfig;
  var state = Cfg.loadSettings();
  var recordingTarget = null;

  function toolById(id) {
    for (var i = 0; i < Cfg.TOOLS.length; i++) {
      if (Cfg.TOOLS[i].id === id) return Cfg.TOOLS[i];
    }
    return null;
  }

  function nextColor(currentHex) {
    for (var i = 0; i < Cfg.COLORS.length; i++) {
      if (Cfg.COLORS[i].hex.toLowerCase() === String(currentHex || "").toLowerCase()) {
        return Cfg.COLORS[(i + 1) % Cfg.COLORS.length];
      }
    }
    return Cfg.COLORS[0];
  }

  function commit() {
    Cfg.saveSettings(state);
    render();
  }

  // Tabs
  var tabs = [
    { tab: document.getElementById("tab-buttons"), page: document.getElementById("page-buttons") },
    { tab: document.getElementById("tab-keys"), page: document.getElementById("page-keys") },
    { tab: document.getElementById("tab-more"), page: document.getElementById("page-more") }
  ];

  function selectTab(index) {
    for (var i = 0; i < tabs.length; i++) {
      var active = i === index;
      tabs[i].tab.setAttribute("aria-selected", active ? "true" : "false");
      tabs[i].page.classList.toggle("hidden", !active);
    }
  }

  for (var t = 0; t < tabs.length; t++) {
    (function (idx) {
      tabs[idx].tab.addEventListener("click", function () { selectTab(idx); });
    })(t);
  }

  function renderButtonsPage() {
    var list = document.getElementById("buttons-list");
    if (!list) return;
    list.innerHTML = "";

    for (var i = 0; i < state.order.length; i++) {
      (function (idx, id) {
        var tool = toolById(id);
        if (!tool) return;

        var row = document.createElement("div");
        row.className = "row";

        var main = document.createElement("div");
        main.className = "row-main";

        var dot = document.createElement("button");
        dot.type = "button";
        dot.className = "color-dot";
        dot.style.backgroundColor = state.buttonColors[id] || Cfg.COLORS[0].hex;
        dot.title = "Change button color";
        dot.addEventListener("click", function () {
          state.buttonColors[id] = nextColor(state.buttonColors[id]).hex;
          commit();
        });

        var text = document.createElement("div");
        text.className = "row-text";
        var lbl = document.createElement("span");
        lbl.className = "label";
        lbl.textContent = tool.name;
        var sub = document.createElement("span");
        sub.className = "sub";
        sub.textContent = tool.about;
        text.appendChild(lbl);
        text.appendChild(sub);

        main.appendChild(dot);
        main.appendChild(text);

        var controls = document.createElement("div");
        controls.className = "row-controls";

        var up = document.createElement("button");
        up.type = "button";
        up.className = "move-btn";
        up.textContent = "▲";
        up.disabled = idx === 0;
        up.addEventListener("click", function () {
          var tmp = state.order[idx - 1];
          state.order[idx - 1] = state.order[idx];
          state.order[idx] = tmp;
          commit();
        });

        var down = document.createElement("button");
        down.type = "button";
        down.className = "move-btn";
        down.textContent = "▼";
        down.disabled = idx === state.order.length - 1;
        down.addEventListener("click", function () {
          var tmp = state.order[idx + 1];
          state.order[idx + 1] = state.order[idx];
          state.order[idx] = tmp;
          commit();
        });

        var sw = document.createElement("button");
        sw.type = "button";
        sw.className = "switch";
        sw.setAttribute("role", "switch");
        sw.setAttribute("aria-checked", state.hidden[id] ? "false" : "true");
        sw.setAttribute("aria-label", "Show " + tool.name);
        sw.addEventListener("click", function () {
          state.hidden[id] = !state.hidden[id];
          commit();
        });

        controls.appendChild(up);
        controls.appendChild(down);
        controls.appendChild(sw);

        row.appendChild(main);
        row.appendChild(controls);
        list.appendChild(row);
      })(i, state.order[i]);
    }

    var colorsSw = document.getElementById("opt-colors");
    if (colorsSw) {
      colorsSw.setAttribute("aria-checked", state.colorsEnabled ? "true" : "false");
    }
    var styleRow = document.querySelector(".row.color-style");
    if (styleRow) {
      styleRow.classList.toggle("disabled", !state.colorsEnabled);
    }
  }

  function formatCombo(e) {
    var key = e.key;
    if (!key || key === "Control" || key === "Shift" || key === "Alt" || key === "Meta") return "";
    var parts = [];
    if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    var cleanKey = key.length === 1 ? key.toUpperCase() : key;
    parts.push(cleanKey);
    return parts.join("+");
  }

  function renderKeysPage() {
    var list = document.getElementById("keys-list");
    if (!list) return;
    list.innerHTML = "";

    for (var i = 0; i < state.order.length; i++) {
      var tool = toolById(state.order[i]);
      if (!tool || !tool.modes) continue;
      for (var m = 0; m < tool.modes.length; m++) {
        (function (mode) {
          var row = document.createElement("div");
          row.className = "row";

          var lbl = document.createElement("span");
          lbl.className = "label";
          lbl.textContent = mode.name;

          var controls = document.createElement("div");
          controls.className = "row-controls";

          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "key-btn" + (recordingTarget === mode.id ? " recording" : "");
          btn.textContent = recordingTarget === mode.id
            ? "Press keys..."
            : (state.shortcuts[mode.id] || "Set shortcut");
          btn.addEventListener("click", function () {
            recordingTarget = recordingTarget === mode.id ? null : mode.id;
            renderKeysPage();
          });

          var clear = document.createElement("button");
          clear.type = "button";
          clear.className = "key-clear";
          clear.textContent = "✕";
          clear.title = "Clear shortcut";
          clear.style.visibility = state.shortcuts[mode.id] ? "visible" : "hidden";
          clear.addEventListener("click", function () {
            delete state.shortcuts[mode.id];
            if (recordingTarget === mode.id) recordingTarget = null;
            commit();
          });

          controls.appendChild(btn);
          controls.appendChild(clear);
          row.appendChild(lbl);
          row.appendChild(controls);
          list.appendChild(row);
        })(tool.modes[m]);
      }
    }
  }

  function setChoiceGroup(groupId, value, onChange) {
    var group = document.getElementById(groupId);
    if (!group) return;
    var btns = group.querySelectorAll("button[data-value]");
    for (var i = 0; i < btns.length; i++) {
      var b = btns[i];
      b.setAttribute("aria-checked", b.getAttribute("data-value") === value ? "true" : "false");
      if (!b.dataset.bound) {
        b.dataset.bound = "1";
        b.addEventListener("click", function (ev) {
          onChange(ev.currentTarget.getAttribute("data-value"));
        });
      }
    }
  }

  function renderOptionsPage() {
    setChoiceGroup("opt-colorStyle", state.colorStyle, function (v) { state.colorStyle = v; commit(); });
    setChoiceGroup("opt-spacing", state.spacing, function (v) { state.spacing = v; commit(); });
    setChoiceGroup("opt-align", state.align, function (v) { state.align = v; commit(); });
    setChoiceGroup("opt-columns", state.columns, function (v) { state.columns = v; commit(); });

    var fillSw = document.getElementById("opt-fill");
    if (fillSw) fillSw.setAttribute("aria-checked", state.fill ? "true" : "false");

    var flashSw = document.getElementById("opt-flash");
    if (flashSw) flashSw.setAttribute("aria-checked", state.flash ? "true" : "false");
  }

  function render() {
    renderButtonsPage();
    renderKeysPage();
    renderOptionsPage();
  }

  var colorsSw = document.getElementById("opt-colors");
  if (colorsSw) {
    colorsSw.addEventListener("click", function () {
      state.colorsEnabled = !state.colorsEnabled;
      commit();
    });
  }

  var fillSw = document.getElementById("opt-fill");
  if (fillSw) {
    fillSw.addEventListener("click", function () {
      state.fill = !state.fill;
      commit();
    });
  }

  var flashSw = document.getElementById("opt-flash");
  if (flashSw) {
    flashSw.addEventListener("click", function () {
      state.flash = !state.flash;
      commit();
    });
  }

  var resetBtn = document.getElementById("opt-reset");
  if (resetBtn) {
    resetBtn.addEventListener("click", function () {
      state = Cfg.defaultSettings();
      recordingTarget = null;
      commit();
    });
  }

  document.addEventListener("keydown", function (e) {
    if (!recordingTarget) return;
    e.preventDefault();
    if (e.key === "Escape") {
      recordingTarget = null;
      renderKeysPage();
      return;
    }
    var combo = formatCombo(e);
    if (!combo) return;
    state.shortcuts[recordingTarget] = combo;
    recordingTarget = null;
    commit();
  });

  render();
})();
