(function () {
  "use strict";

  var Cfg = window.OpenClickConfig;
  var state = Cfg.loadSettings();
  var recordingTarget = null;
  var recordingClickTarget = null;
  var recordingClickBtn = null;
  var heldClickState = { ctrl: false, shift: false, alt: false, key: "" };
  var keysFilterMode = "all";
  var keysSearchQuery = "";
  var iconCounter = 0;

  var SEARCH_SVG = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle class="line s2" cx="8.5" cy="8.5" r="5.25"/><path class="line s2 round" d="M12.5,12.5 L16.75,16.75"/></svg>';

  var GRIP_SVG = '<svg viewBox="0 0 14 10" aria-hidden="true"><path d="M1,1.25 H13 M1,5 H13 M1,8.75 H13"/></svg>';

  function toolById(id) {
    for (var i = 0; i < Cfg.TOOLS.length; i++) {
      if (Cfg.TOOLS[i].id === id) return Cfg.TOOLS[i];
    }
    return null;
  }

  function uniqueSvg(svg) {
    iconCounter++;
    return String(svg || "")
      .replace(/id="([\w-]+)"/g, 'id="$1-' + iconCounter + '"')
      .replace(/url\(#([\w-]+)\)/g, 'url(#$1-' + iconCounter + ')');
  }

  function nextColor(currentHex) {
    for (var i = 0; i < Cfg.COLORS.length; i++) {
      if (Cfg.COLORS[i].hex.toLowerCase() === String(currentHex || "").toLowerCase()) {
        return Cfg.COLORS[(i + 1) % Cfg.COLORS.length];
      }
    }
    return Cfg.COLORS[0];
  }

  function commit(rebuildOrder) {
    Cfg.saveSettings(state);
    try {
      var cep = window.__adobe_cep__;
      if (cep && typeof cep.dispatchEvent === "function") {
        var appId = "PPRO";
        try {
          var env = JSON.parse(cep.getHostEnvironment());
          if (env && env.appId) appId = env.appId;
        } catch (eEnv) {}
        cep.dispatchEvent({
          type: "com.openclick2.settings.changed",
          scope: "APPLICATION",
          appId: appId,
          extensionId: "com.openclick2.settings",
          data: String(Date.now())
        });
      }
    } catch (eEvt) {}
    updateUI(!!rebuildOrder);
  }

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

  // Build Buttons rows once so switches & color dots animate smoothly in place.
  var buttonRows = {};
  var buttonsList = document.getElementById("buttons-list");
  var dragId = "";

  function buildButtonsRows() {
    if (!buttonsList) return;
    buttonsList.innerHTML = "";
    buttonRows = {};

    for (var i = 0; i < Cfg.TOOLS.length; i++) {
      (function (tool) {
        var id = tool.id;
        var row = document.createElement("div");
        row.className = "row";
        row.setAttribute("draggable", "true");

        row.addEventListener("dragstart", function (ev) {
          dragId = id;
          row.classList.add("dragging");
          if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = "move";
            ev.dataTransfer.setData("text/plain", id);
          }
        });
        row.addEventListener("dragend", function () {
          dragId = "";
          row.classList.remove("dragging");
        });
        row.addEventListener("dragover", function (ev) {
          if (!dragId || dragId === id) return;
          ev.preventDefault();
          row.classList.add("drag-over");
        });
        row.addEventListener("dragleave", function () {
          row.classList.remove("drag-over");
        });
        row.addEventListener("drop", function (ev) {
          row.classList.remove("drag-over");
          if (!dragId || dragId === id) return;
          ev.preventDefault();
          var from = state.order.indexOf(dragId);
          var to = state.order.indexOf(id);
          if (from !== -1 && to !== -1) {
            state.order.splice(from, 1);
            state.order.splice(to, 0, dragId);
            commit(true);
          }
        });

        var main = document.createElement("div");
        main.className = "row-main";

        var ico = document.createElement("div");
        ico.className = "tool-row-icon";
        ico.innerHTML = uniqueSvg(tool.svg);

        var lbl = document.createElement("span");
        lbl.className = "label";
        lbl.textContent = tool.name;

        main.appendChild(ico);
        main.appendChild(lbl);

        var controls = document.createElement("div");
        controls.className = "row-controls";

        var dot = document.createElement("button");
        dot.type = "button";
        dot.className = "color-dot";
        dot.title = "Change button color";
        dot.addEventListener("click", function () {
          state.buttonColors[id] = nextColor(state.buttonColors[id]).hex;
          commit(false);
        });

        var sw = document.createElement("button");
        sw.type = "button";
        sw.className = "switch";
        sw.setAttribute("role", "switch");
        sw.setAttribute("aria-label", "Show " + tool.name);
        sw.addEventListener("click", function () {
          state.hidden[id] = !state.hidden[id];
          commit(false);
        });

        var grip = document.createElement("span");
        grip.className = "grip";
        grip.title = "Drag to reorder";
        grip.innerHTML = GRIP_SVG;

        controls.appendChild(dot);
        controls.appendChild(sw);
        controls.appendChild(grip);

        row.appendChild(main);
        row.appendChild(controls);
        buttonRows[id] = { row: row, dot: dot, sw: sw };
      })(Cfg.TOOLS[i]);
    }
  }

  function updateButtonsPage(reorder) {
    if (buttonsList && (reorder || buttonsList.children.length === 0)) {
      for (var i = 0; i < state.order.length; i++) {
        var entry = buttonRows[state.order[i]];
        if (entry) buttonsList.appendChild(entry.row);
      }
    }
    for (var id in buttonRows) {
      var r = buttonRows[id];
      r.dot.style.backgroundColor = state.buttonColors[id] || Cfg.COLORS[0].hex;
      r.sw.setAttribute("aria-checked", state.hidden[id] ? "false" : "true");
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

  function clickBadge(click) {
    if (click === "shift") return "Shift+Click";
    if (click === "ctrl") return "Ctrl+Click";
    if (click === "alt") return "Alt+Click";
    if (click === "shift+alt") return "Shift+Alt+Click";
    return "";
  }

  function formatCombo(e) {
    if (Cfg.formatKeyComboFromEvent) return Cfg.formatKeyComboFromEvent(e);
    var key = e.key;
    if (!key || key === "Control" || key === "Shift" || key === "Alt" || key === "Meta") return "";
    var parts = [];
    if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    parts.push(key.length === 1 ? key.toUpperCase() : key);
    return parts.join("+");
  }

  function resetHeldClickState() {
    heldClickState.ctrl = false;
    heldClickState.shift = false;
    heldClickState.alt = false;
    heldClickState.key = "";
  }

  function currentHeldClickLabel() {
    if (Cfg.makeClickCombo && Cfg.formatClickComboLabel) {
      var previewCombo = Cfg.makeClickCombo(
        heldClickState.ctrl,
        heldClickState.shift,
        heldClickState.alt,
        heldClickState.key
      );
      if (previewCombo !== "click") {
        return Cfg.formatClickComboLabel(previewCombo) + "…";
      }
    }
    return "Hold keys & Click";
  }

  function updateRecordingClickPreview() {
    if (recordingClickBtn && recordingClickTarget) {
      recordingClickBtn.textContent = currentHeldClickLabel();
    }
  }

  function findModeEntry(modeId) {
    for (var i = 0; i < Cfg.TOOLS.length; i++) {
      var tObj = Cfg.TOOLS[i];
      if (!tObj || !tObj.modes) continue;
      for (var m = 0; m < tObj.modes.length; m++) {
        if (tObj.modes[m].id === modeId) return { tool: tObj, mode: tObj.modes[m] };
      }
    }
    return null;
  }

  function assignClickBinding(tool, mode, rawCombo) {
    if (!state.clickBindings || typeof state.clickBindings !== "object") {
      state.clickBindings = {};
    }
    var newCombo = Cfg.normalizeClickCombo ? Cfg.normalizeClickCombo(rawCombo) : String(rawCombo || "click");
    var defCombo = Cfg.normalizeClickCombo ? Cfg.normalizeClickCombo(mode.click || "click") : (mode.click || "click");
    var oldCombo = Cfg.getModeClickCombo ? Cfg.getModeClickCombo(state, mode) : defCombo;
    if (newCombo === oldCombo) return;

    if (tool && tool.modes) {
      for (var i = 0; i < tool.modes.length; i++) {
        var other = tool.modes[i];
        if (!other || other.id === mode.id) continue;
        var otherDef = Cfg.normalizeClickCombo ? Cfg.normalizeClickCombo(other.click || "click") : (other.click || "click");
        var otherCur = Cfg.getModeClickCombo ? Cfg.getModeClickCombo(state, other) : otherDef;
        if (otherCur === newCombo) {
          if (oldCombo === otherDef) delete state.clickBindings[other.id];
          else state.clickBindings[other.id] = oldCombo;
          break;
        }
      }
    }

    if (newCombo === defCombo) {
      delete state.clickBindings[mode.id];
    } else {
      state.clickBindings[mode.id] = newCombo;
    }
  }

  function renderKeysPage() {
    var searchList = document.getElementById("opensearch-keys-list");
    var searchTitle = document.getElementById("opensearch-keys-title");
    var toolsTitle = document.getElementById("tools-keys-title");
    var colsHdr = document.querySelector("#page-keys .keys-cols");
    var list = document.getElementById("keys-list");
    if (!list) return;
    if (searchList) searchList.innerHTML = "";
    list.innerHTML = "";
    recordingClickBtn = null;

    var q = String(keysSearchQuery || "").trim().toLowerCase();

    // Render openSearch shortcuts first (not part of the toolbar tools list)
    var searchShown = 0;
    if (searchList && Cfg && Array.isArray(Cfg.SEARCH_ACTIONS)) {
      for (var si = 0; si < Cfg.SEARCH_ACTIONS.length; si++) {
        (function (action) {
          var curKey = (state.shortcuts && state.shortcuts[action.id]) || "";
          var defKey = action.defaultShortcut || "";
          if (keysFilterMode === "assigned" && !curKey) return;
          if (q && (action.name.toLowerCase().indexOf(q) === -1 && curKey.toLowerCase().indexOf(q) === -1 && "opensearch".indexOf(q) === -1)) {
            return;
          }
          searchShown++;

          var row = document.createElement("div");
          row.className = "row";

          var main = document.createElement("div");
          main.className = "row-main";
          var ico = document.createElement("div");
          ico.className = "tool-row-icon";
          ico.innerHTML = uniqueSvg(SEARCH_SVG);
          main.appendChild(ico);

          var lbl = document.createElement("span");
          lbl.className = "label";
          lbl.textContent = action.name;
          main.appendChild(lbl);

          var controls = document.createElement("div");
          controls.className = "row-controls";

          // Restore default slot if defaultShortcut exists
          var clickSlot = document.createElement("div");
          clickSlot.className = "click-slot";
          if (defKey && curKey !== defKey) {
            var rstBtn = document.createElement("button");
            rstBtn.type = "button";
            rstBtn.className = "key-clear";
            rstBtn.textContent = "↺";
            rstBtn.title = "Restore default (" + defKey + ")";
            rstBtn.addEventListener("click", function () {
              state.shortcuts[action.id] = defKey;
              if (recordingTarget === action.id) recordingTarget = null;
              commit(true);
            });
            clickSlot.appendChild(rstBtn);
          } else {
            var spc = document.createElement("span");
            spc.className = "click-btn is-plain";
            spc.style.visibility = "hidden";
            spc.style.pointerEvents = "none";
            clickSlot.appendChild(spc);
          }
          controls.appendChild(clickSlot);

          var keySlot = document.createElement("div");
          keySlot.className = "key-slot";
          var hasKey = !!curKey;
          var isRecKey = recordingTarget === action.id;
          var btn = document.createElement("button");
          btn.type = "button";
          btn.className = "key-btn" + (hasKey ? " has-key" : "") + (isRecKey ? " recording" : "");
          btn.textContent = isRecKey ? "Press keys..." : (curKey || "None");
          btn.addEventListener("click", function () {
            recordingClickTarget = null;
            resetHeldClickState();
            recordingTarget = recordingTarget === action.id ? null : action.id;
            renderKeysPage();
          });
          keySlot.appendChild(btn);

          var clear = document.createElement("button");
          clear.type = "button";
          clear.className = "key-clear" + (hasKey ? "" : " spacer");
          clear.textContent = "✕";
          clear.title = hasKey ? "Clear hotkey" : "";
          if (hasKey) {
            clear.addEventListener("click", function () {
              if (action.defaultShortcut) state.shortcuts[action.id] = "";
              else delete state.shortcuts[action.id];
              if (recordingTarget === action.id) recordingTarget = null;
              commit(true);
            });
          } else {
            clear.tabIndex = -1;
            clear.setAttribute("aria-hidden", "true");
          }
          keySlot.appendChild(clear);
          controls.appendChild(keySlot);

          row.appendChild(main);
          row.appendChild(controls);
          searchList.appendChild(row);
        })(Cfg.SEARCH_ACTIONS[si]);
      }
    }

    var toolsShown = 0;
    if (keysFilterMode !== "search") {
      for (var i = 0; i < state.order.length; i++) {
        var tool = toolById(state.order[i]);
        if (!tool || !tool.modes || !tool.modes.length) continue;
        for (var m = 0; m < tool.modes.length; m++) {
          (function (tObj, mode, isPrimary) {
            var defClickCombo = Cfg.normalizeClickCombo ? Cfg.normalizeClickCombo(mode.click || "click") : (mode.click || "click");
            var curClickCombo = Cfg.getModeClickCombo ? Cfg.getModeClickCombo(state, mode) : defClickCombo;
            var hasCustomClick = curClickCombo !== defClickCombo;
            var hasKey = !!state.shortcuts[mode.id];
            if (keysFilterMode === "assigned" && !hasKey && !hasCustomClick) return;
            var rowText = (tObj.name + " " + mode.name + " " + (state.shortcuts[mode.id] || "") + " " + curClickCombo).toLowerCase();
            if (q && rowText.indexOf(q) === -1) return;

            toolsShown++;
            var row = document.createElement("div");
            row.className = "row" + (isPrimary ? "" : " sub-mode");

            var main = document.createElement("div");
            main.className = "row-main";
            if (isPrimary) {
              var ico = document.createElement("div");
              ico.className = "tool-row-icon";
              ico.innerHTML = uniqueSvg(tObj.svg);
              main.appendChild(ico);
            }

            var lbl = document.createElement("span");
            lbl.className = "label";
            lbl.textContent = isPrimary ? tObj.name : mode.name;
            main.appendChild(lbl);

            var controls = document.createElement("div");
            controls.className = "row-controls";

            var isRecClick = recordingClickTarget === mode.id;
            var clickSlot = document.createElement("div");
            clickSlot.className = "click-slot";

            var clickBtn = document.createElement("button");
            clickBtn.type = "button";
            clickBtn.className = "click-btn" +
              (curClickCombo === "click" && !isRecClick ? " is-plain" : "") +
              (hasCustomClick ? " has-custom" : "") +
              (isRecClick ? " recording" : "");
            clickBtn.textContent = isRecClick
              ? currentHeldClickLabel()
              : (Cfg.formatClickComboLabel ? Cfg.formatClickComboLabel(curClickCombo) : (clickBadge(curClickCombo) || "Click"));
            clickBtn.title = isRecClick
              ? "Hold Ctrl / Alt / Shift / letter / number and click here (Esc to cancel)"
              : "Click to customize mouse trigger (Ctrl / Alt / Shift / key + Click)";

            if (isRecClick) {
              recordingClickBtn = clickBtn;
            }

            clickBtn.addEventListener("click", function (ev) {
              if (recordingClickTarget === mode.id) {
                var combo = Cfg.makeClickCombo
                  ? Cfg.makeClickCombo(
                      !!(ev.ctrlKey || ev.metaKey || heldClickState.ctrl),
                      !!(ev.shiftKey || heldClickState.shift),
                      !!(ev.altKey || heldClickState.alt),
                      heldClickState.key
                    )
                  : "click";
                recordingClickTarget = null;
                resetHeldClickState();
                assignClickBinding(tObj, mode, combo);
                commit(true);
                return;
              }
              recordingTarget = null;
              recordingClickTarget = mode.id;
              resetHeldClickState();
              renderKeysPage();
            });
            clickSlot.appendChild(clickBtn);

            var clickReset = document.createElement("button");
            clickReset.type = "button";
            clickReset.className = "key-clear" + (hasCustomClick ? "" : " spacer");
            clickReset.textContent = "↺";
            clickReset.title = hasCustomClick ? "Restore default (" + (Cfg.formatClickComboLabel ? Cfg.formatClickComboLabel(defClickCombo) : defClickCombo) + ")" : "";
            if (hasCustomClick) {
              clickReset.addEventListener("click", function () {
                assignClickBinding(tObj, mode, defClickCombo);
                if (recordingClickTarget === mode.id) {
                  recordingClickTarget = null;
                  resetHeldClickState();
                }
                commit(true);
              });
            } else {
              clickReset.tabIndex = -1;
              clickReset.setAttribute("aria-hidden", "true");
            }
            clickSlot.appendChild(clickReset);
            controls.appendChild(clickSlot);

            // Keyboard hotkey slot
            var keySlot = document.createElement("div");
            keySlot.className = "key-slot";

            var isRecKey = recordingTarget === mode.id;
            var btn = document.createElement("button");
            btn.type = "button";
            btn.className = "key-btn" + (hasKey ? " has-key" : "") + (isRecKey ? " recording" : "");
            btn.textContent = isRecKey
              ? "Press keys..."
              : (state.shortcuts[mode.id] || "None");
            btn.addEventListener("click", function () {
              recordingClickTarget = null;
              resetHeldClickState();
              recordingTarget = recordingTarget === mode.id ? null : mode.id;
              renderKeysPage();
            });
            keySlot.appendChild(btn);

            var clear = document.createElement("button");
            clear.type = "button";
            clear.className = "key-clear" + (hasKey ? "" : " spacer");
            clear.textContent = "✕";
            clear.title = hasKey ? "Clear hotkey" : "";
            if (hasKey) {
              clear.addEventListener("click", function () {
                delete state.shortcuts[mode.id];
                if (recordingTarget === mode.id) recordingTarget = null;
                commit(true);
              });
            } else {
              clear.tabIndex = -1;
              clear.setAttribute("aria-hidden", "true");
            }
            keySlot.appendChild(clear);
            controls.appendChild(keySlot);

            row.appendChild(main);
            row.appendChild(controls);
            list.appendChild(row);
          })(tool, tool.modes[m], m === 0);
        }
      }
    }

    if (searchTitle) searchTitle.style.display = searchShown > 0 ? "" : "none";
    if (searchList) searchList.style.display = searchShown > 0 ? "" : "none";
    if (toolsTitle) toolsTitle.style.display = toolsShown > 0 ? "" : "none";
    if (colsHdr) colsHdr.style.display = toolsShown > 0 ? "" : "none";
    list.style.display = toolsShown > 0 ? "" : "none";
    setChoiceGroup("keys-filter", keysFilterMode, onKeysFilterChange);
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

  function bindStepper(id, getVal, setVal, min, max, unit, stepSize) {
    var step = stepSize || 1;
    var el = document.getElementById(id);
    if (!el) return;
    var valSpan = el.querySelector(".value");
    if (valSpan) {
      var v = getVal();
      valSpan.textContent = unit === "%" ? (v + "%") : (v + " " + (v === 1 ? unit.replace(/s$/, "") : unit));
    }
    var btns = el.querySelectorAll("button[data-step]");
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].dataset.bound) continue;
      btns[i].dataset.bound = "1";
      btns[i].addEventListener("click", function (ev) {
        var delta = (parseInt(ev.currentTarget.getAttribute("data-step"), 10) || 0) * step;
        var next = Math.max(min, Math.min(max, Math.round((getVal() + delta) * 10) / 10));
        setVal(next);
        commit(false);
      });
    }
  }

  function updateOptionsPage() {
    setChoiceGroup("opt-colorStyle", state.colorStyle, function (v) { state.colorStyle = v; commit(false); });
    setChoiceGroup("opt-spacing", state.spacing, function (v) { state.spacing = v; commit(false); });
    setChoiceGroup("opt-align", state.align, function (v) { state.align = v; commit(false); });
    setChoiceGroup("opt-columns", state.columns, function (v) { state.columns = v; commit(false); });

    var fillSw = document.getElementById("opt-fill");
    if (fillSw) fillSw.setAttribute("aria-checked", state.fill ? "true" : "false");

    var fitSw = document.getElementById("opt-fit");
    if (fitSw) fitSw.setAttribute("aria-checked", state.fit ? "true" : "false");

    var flashSw = document.getElementById("opt-flash");
    if (flashSw) flashSw.setAttribute("aria-checked", state.flash ? "true" : "false");

    var searchSw = document.getElementById("opt-searchEnabled");
    if (searchSw) searchSw.setAttribute("aria-checked", state.searchEnabled !== false ? "true" : "false");

    var searchFxSw = document.getElementById("opt-searchEffectsEnabled");
    if (searchFxSw) searchFxSw.setAttribute("aria-checked", state.searchEffectsEnabled !== false ? "true" : "false");

    var searchFxRow = document.getElementById("opt-searchEffectsRow");
    if (searchFxRow) searchFxRow.classList.toggle("disabled", state.searchEnabled === false);

    var searchAnimSw = document.getElementById("opt-searchAnimate");
    if (searchAnimSw) searchAnimSw.setAttribute("aria-checked", state.searchAnimate !== false ? "true" : "false");
    var searchAnimRow = document.getElementById("opt-searchAnimateRow");
    if (searchAnimRow) searchAnimRow.classList.toggle("disabled", state.searchEnabled === false);

    var searchCurSw = document.getElementById("opt-searchFollowCursor");
    if (searchCurSw) searchCurSw.setAttribute("aria-checked", state.searchFollowCursor !== false ? "true" : "false");
    var searchCurRow = document.getElementById("opt-searchFollowCursorRow");
    if (searchCurRow) searchCurRow.classList.toggle("disabled", state.searchEnabled === false);

    var searchThemeSw = document.getElementById("opt-searchLightTheme");
    if (searchThemeSw) searchThemeSw.setAttribute("aria-checked", state.searchLightTheme === true ? "true" : "false");
    var searchThemeRow = document.getElementById("opt-searchLightThemeRow");
    if (searchThemeRow) searchThemeRow.classList.toggle("disabled", state.searchEnabled === false);

    var clearMotionSw = document.getElementById("opt-clearMotion");
    if (clearMotionSw) clearMotionSw.setAttribute("aria-checked", state.clearMotion ? "true" : "false");

    var qcFixSw = document.getElementById("opt-qcFix");
    if (qcFixSw) qcFixSw.setAttribute("aria-checked", state.qcFix ? "true" : "false");

    var reverbMuteSw = document.getElementById("opt-reverbMute");
  if (reverbMuteSw) {
    reverbMuteSw.addEventListener("click", function () {
      state.reverbMute = state.reverbMute === false;
      commit(false);
    });
  }

  var checkUpdatesSw = document.getElementById("opt-checkUpdates");
    if (checkUpdatesSw) checkUpdatesSw.setAttribute("aria-checked", state.checkUpdates !== false ? "true" : "false");

    var reverbMuteSw = document.getElementById("opt-reverbMute");
    if (reverbMuteSw) reverbMuteSw.setAttribute("aria-checked", state.reverbMute !== false ? "true" : "false");

    setChoiceGroup("opt-reverbSpace", state.reverbSpace || "hall", function (v) { state.reverbSpace = v; commit(false); });
    bindStepper("opt-cutFrames", function () { return state.cutFrames; }, function (v) { state.cutFrames = v; }, 1, 120, "frames");
    bindStepper("opt-reverbSize", function () { return state.reverbSize !== undefined ? state.reverbSize : 60; }, function (v) { state.reverbSize = v; }, 0, 100, "%", 10);
    bindStepper("opt-reverbMix", function () { return state.reverbMix !== undefined ? state.reverbMix : 35; }, function (v) { state.reverbMix = v; }, 5, 100, "%", 5);
    bindStepper("opt-reverbSeconds", function () { return state.reverbSeconds !== undefined ? state.reverbSeconds : 3; }, function (v) { state.reverbSeconds = v; }, 0, 10, "seconds", 0.5);
    bindStepper("opt-stepDelay", function () { return state.stepDelay !== undefined ? state.stepDelay : 1; }, function (v) { state.stepDelay = v; }, 0.1, 30, "seconds", 0.1);
  }

  function updateUI(rebuildOrder) {
    updateButtonsPage(rebuildOrder);
    if (rebuildOrder || recordingTarget !== null || recordingClickTarget !== null) renderKeysPage();
    updateOptionsPage();
  }

  var colorsSw = document.getElementById("opt-colors");
  if (colorsSw) {
    colorsSw.addEventListener("click", function () {
      state.colorsEnabled = !state.colorsEnabled;
      commit(false);
    });
  }

  var fillSw = document.getElementById("opt-fill");
  if (fillSw) {
    fillSw.addEventListener("click", function () {
      state.fill = !state.fill;
      commit(false);
    });
  }

  var fitSw = document.getElementById("opt-fit");
  if (fitSw) {
    fitSw.addEventListener("click", function () {
      state.fit = !state.fit;
      commit(false);
    });
  }

  var flashSw = document.getElementById("opt-flash");
  if (flashSw) {
    flashSw.addEventListener("click", function () {
      state.flash = !state.flash;
      commit(false);
    });
  }

  var searchSw = document.getElementById("opt-searchEnabled");
  if (searchSw) {
    searchSw.addEventListener("click", function () {
      state.searchEnabled = state.searchEnabled === false;
      commit(false);
    });
  }

  var searchFxSw = document.getElementById("opt-searchEffectsEnabled");
  if (searchFxSw) {
    searchFxSw.addEventListener("click", function () {
      state.searchEffectsEnabled = state.searchEffectsEnabled === false;
      commit(false);
    });
  }

  var searchAnimSw = document.getElementById("opt-searchAnimate");
  if (searchAnimSw) {
    searchAnimSw.addEventListener("click", function () {
      state.searchAnimate = state.searchAnimate === false;
      commit(false);
    });
  }

  var searchCurSw = document.getElementById("opt-searchFollowCursor");
  if (searchCurSw) {
    searchCurSw.addEventListener("click", function () {
      state.searchFollowCursor = state.searchFollowCursor === false;
      commit(false);
    });
  }

  var searchThemeSw = document.getElementById("opt-searchLightTheme");
  if (searchThemeSw) {
    searchThemeSw.addEventListener("click", function () {
      state.searchLightTheme = state.searchLightTheme !== true;
      commit(false);
    });
  }


  function onKeysFilterChange(v) {
    keysFilterMode = v || "all";
    renderKeysPage();
  }

  var keysSearchEl = document.getElementById("keys-search");
  if (keysSearchEl) {
    keysSearchEl.addEventListener("input", function () {
      keysSearchQuery = keysSearchEl.value || "";
      renderKeysPage();
    });
  }
  setChoiceGroup("keys-filter", keysFilterMode, onKeysFilterChange);

  var clearMotionSw = document.getElementById("opt-clearMotion");
  if (clearMotionSw) {
    clearMotionSw.addEventListener("click", function () {
      state.clearMotion = !state.clearMotion;
      commit(false);
    });
  }

  var qcFixSw = document.getElementById("opt-qcFix");
  if (qcFixSw) {
    qcFixSw.addEventListener("click", function () {
      state.qcFix = !state.qcFix;
      commit(false);
    });
  }

  var reverbMuteSw = document.getElementById("opt-reverbMute");
  if (reverbMuteSw) {
    reverbMuteSw.addEventListener("click", function () {
      state.reverbMute = state.reverbMute === false;
      commit(false);
    });
  }

  var checkUpdatesSw = document.getElementById("opt-checkUpdates");
  if (checkUpdatesSw) {
    checkUpdatesSw.addEventListener("click", function () {
      state.checkUpdates = state.checkUpdates === false;
      commit(false);
    });
  }

  var pendingDownloadUrl = "";
  var checkNowBtn = document.getElementById("opt-checkNow");
  var updateStatusEl = document.getElementById("opt-updateStatus");
  if (checkNowBtn && updateStatusEl) {
    checkNowBtn.addEventListener("click", function () {
      if (pendingDownloadUrl) {
        Cfg.openExternalUrl(pendingDownloadUrl);
        return;
      }
      checkNowBtn.disabled = true;
      updateStatusEl.textContent = "Checking GitHub\u2026";
      updateStatusEl.style.color = "";
      Cfg.checkLatestRelease(function (err, res) {
        checkNowBtn.disabled = false;
        if (err || !res) {
          updateStatusEl.textContent = "Could not check for updates.";
          return;
        }
        if (res.hasUpdate) {
          state.availableUpdate = res.latest;
          commit(false);
          pendingDownloadUrl = res.url || Cfg.RELEASES_PAGE;
          updateStatusEl.textContent = "Update available: v" + res.latest;
          updateStatusEl.style.color = "#4ade80";
          checkNowBtn.textContent = "Download v" + res.latest;
          checkNowBtn.classList.add("primary");
        } else {
          if (state.availableUpdate) {
            state.availableUpdate = "";
            commit(false);
          }
          updateStatusEl.textContent = "Up to date (v" + res.current + ")";
          updateStatusEl.style.color = "";
        }
      });
    });
  }

  var doneBtn = document.getElementById("opt-done");
  if (doneBtn) {
    doneBtn.addEventListener("click", function () {
      try {
        if (window.__adobe_cep__ && typeof window.__adobe_cep__.closeExtension === "function") {
          window.__adobe_cep__.closeExtension();
          return;
        }
      } catch (e) {}
      window.close();
    });
  }

  var resetBtn = document.getElementById("opt-reset");
  if (resetBtn) {
    resetBtn.addEventListener("click", function () {
      state = Cfg.defaultSettings();
      recordingTarget = null;
      recordingClickTarget = null;
      resetHeldClickState();
      commit(true);
    });
  }

  document.addEventListener("mousedown", function (e) {
    if (!recordingTarget && !recordingClickTarget) return;
    var el = e.target;
    if (el && typeof el.closest === "function" && el.closest(".click-btn.recording, .key-btn.recording")) {
      return;
    }
    recordingTarget = null;
    recordingClickTarget = null;
    resetHeldClickState();
    renderKeysPage();
  });

  document.addEventListener("keydown", function (e) {
    if (recordingClickTarget) {
      if (e.key === "Escape") {
        e.preventDefault();
        recordingClickTarget = null;
        resetHeldClickState();
        renderKeysPage();
        return;
      }
      heldClickState.ctrl = !!(e.ctrlKey || e.metaKey);
      heldClickState.shift = !!e.shiftKey;
      heldClickState.alt = !!e.altKey;
      var alpha = Cfg.extractAlphaNumKey ? Cfg.extractAlphaNumKey(e) : "";
      if (alpha) {
        heldClickState.key = alpha;
        e.preventDefault();
      } else if (heldClickState.alt) {
        e.preventDefault();
      }
      updateRecordingClickPreview();
      return;
    }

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
    commit(true);
  });

  document.addEventListener("keyup", function (e) {
    if (!recordingClickTarget) return;
    heldClickState.ctrl = !!(e.ctrlKey || e.metaKey);
    heldClickState.shift = !!e.shiftKey;
    heldClickState.alt = !!e.altKey;
    var alpha = Cfg.extractAlphaNumKey ? Cfg.extractAlphaNumKey(e) : "";
    if (alpha && heldClickState.key === alpha) {
      heldClickState.key = "";
    }
    updateRecordingClickPreview();
  });

  window.addEventListener("blur", function () {
    if (!recordingClickTarget) return;
    resetHeldClickState();
    updateRecordingClickPreview();
  });

  // Keep Settings synced if user drags buttons in the panel.
  var lastStamp = Cfg.getSettingsStamp ? Cfg.getSettingsStamp() : "";
  setInterval(function () {
    if (!Cfg.getSettingsStamp) return;
    var s = Cfg.getSettingsStamp();
    if (s && s !== lastStamp) {
      lastStamp = s;
      state = Cfg.loadSettings();
      updateUI(true);
    }
  }, 250);

  function isEditableTarget(t) {
    var tag = t && t.tagName ? String(t.tagName).toUpperCase() : "";
    return tag === "INPUT" || tag === "TEXTAREA" || !!(t && t.isContentEditable);
  }
  window.addEventListener("contextmenu", function (ev) {
    if (isEditableTarget(ev.target)) return;
    ev.preventDefault();
  }, true);
  window.addEventListener("dragenter", function (ev) {
    if (dragId) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "none";
  }, false);
  window.addEventListener("dragover", function (ev) {
    if (dragId) return;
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

  buildButtonsRows();
  updateUI(true);
  renderKeysPage();
})();
