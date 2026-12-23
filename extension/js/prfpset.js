(function (root) {
  "use strict";

  var CACHE_VERSION = 1;

  function modRequire(name) {
    if (typeof root.require === "function") return root.require(name);
    if (typeof require === "function") return require(name);
    throw new Error("require unavailable");
  }

  function collectPrfpsetsInDir(dirPath, outList, seenMap, versionLabel) {
    try {
      var fs = modRequire("fs");
      var path = modRequire("path");
      if (!dirPath || !fs.existsSync(dirPath)) return;
      var mainPreset = path.join(dirPath, "Effect Presets and Custom Items.prfpset");
      if (fs.existsSync(mainPreset) && !seenMap[mainPreset.toLowerCase()]) {
        seenMap[mainPreset.toLowerCase()] = true;
        outList.push({ version: versionLabel || "", path: mainPreset, isMain: true });
      }
      var entries = fs.readdirSync(dirPath);
      for (var i = 0; i < entries.length; i++) {
        var fp = path.join(dirPath, entries[i]);
        if (/\.prfpset$/i.test(entries[i]) && !seenMap[fp.toLowerCase()]) {
          try {
            if (fs.statSync(fp).isFile()) {
              seenMap[fp.toLowerCase()] = true;
              outList.push({ version: versionLabel || "", path: fp, isMain: false });
            }
          } catch (eS) {}
        }
      }
    } catch (e) {}
  }

  function findPrfpsetFiles(opts) {
    var files = [];
    try {
      var fs = modRequire("fs");
      var path = modRequire("path");
      var os = modRequire("os");
      var seen = {};
      var options = opts || {};

      // 1. Active running Premiere Pro profile path (from app.getAppPrefPath) takes highest priority
      if (options.appPrefPath) {
        var prefClean = String(options.appPrefPath).replace(/[\\/]+$/, "");
        collectPrfpsetsInDir(prefClean, files, seen, options.appVersion || "active");
        collectPrfpsetsInDir(path.join(prefClean, "Presets"), files, seen, options.appVersion || "active");
      }

      var home = process.env.USERPROFILE || os.homedir() || "";
      var appData = process.env.APPDATA || "";
      var bases = [];
      if (home) {
        bases.push(path.join(home, "Documents", "Adobe", "Premiere Pro"));
        bases.push(path.join(home, "Documents", "Adobe", "Premiere Pro (Beta)"));
        bases.push(path.join(home, "OneDrive", "Documents", "Adobe", "Premiere Pro"));
        bases.push(path.join(home, "OneDrive", "Documents", "Adobe", "Premiere Pro (Beta)"));
      }
      if (appData) {
        bases.push(path.join(appData, "Adobe", "Premiere Pro"));
        bases.push(path.join(appData, "Adobe", "Premiere Pro (Beta)"));
      }

      var prefMajor = options.appVersion ? parseInt(String(options.appVersion), 10) : NaN;
      for (var bi = 0; bi < bases.length; bi++) {
        var base = bases[bi];
        if (!fs.existsSync(base)) continue;
        var vers = fs.readdirSync(base);
        // Put running Premiere major version first, then sort newest versions first (27.0 > 26.0 > 25.0)
        vers.sort(function (a, b) {
          var ma = parseInt(a, 10), mb = parseInt(b, 10);
          if (isFinite(prefMajor)) {
            if (ma === prefMajor && mb !== prefMajor) return -1;
            if (mb === prefMajor && ma !== prefMajor) return 1;
          }
          return (parseFloat(b) || 0) - (parseFloat(a) || 0) || b.localeCompare(a);
        });
        for (var vi = 0; vi < vers.length; vi++) {
          var vdir = path.join(base, vers[vi]);
          try { if (!fs.statSync(vdir).isDirectory()) continue; } catch (eS) { continue; }
          collectPrfpsetsInDir(vdir, files, seen, vers[vi]);
          var sub = fs.readdirSync(vdir);
          for (var si = 0; si < sub.length; si++) {
            var pdir = path.join(vdir, sub[si]);
            try { if (!fs.statSync(pdir).isDirectory()) continue; } catch (eS2) { continue; }
            if (/^Profile-/i.test(sub[si]) || fs.existsSync(path.join(pdir, "Effect Presets and Custom Items.prfpset"))) {
              collectPrfpsetsInDir(pdir, files, seen, vers[vi]);
            }
          }
        }
      }
    } catch (e) {}
    return files;
  }

  function decodeXmlEntities(str) {
    return String(str || "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, "\"")
      .replace(/&apos;/g, "'");
  }

  function cacheFilePath() {
    try {
      var path = modRequire("path");
      var base = process.env.APPDATA || process.env.HOME || "";
      if (!base) return "";
      return path.join(base, "openClick", "prfpset-index-v1.json");
    } catch (e) {
      return "";
    }
  }

  // Fast streaming scanner: scans a .prfpset XML of any size (even 200+ MB)
  // in 64KB UTF-8 chunks without building a multi-hundred-MB DOM.
  function scanPrfpsetStream(filePath, cb) {
    try {
      var fs = modRequire("fs");
      var stat = fs.statSync(filePath);
      var mtimeMs = Math.round(stat.mtimeMs || 0);
      var size = stat.size || 0;

      // Check cached index first
      var cPath = cacheFilePath();
      if (cPath && fs.existsSync(cPath)) {
        try {
          var cached = JSON.parse(fs.readFileSync(cPath, "utf8"));
          if (cached && cached.version === CACHE_VERSION && cached.files && cached.files[filePath]) {
            var entry = cached.files[filePath];
            if (entry.mtimeMs === mtimeMs && entry.size === size && Array.isArray(entry.presets)) {
              cb(null, entry.presets);
              return;
            }
          }
        } catch (eC) {}
      }

      var fd = fs.openSync(filePath, "r");
      var CHUNK = 256 * 1024;
      var buf = Buffer.allocUnsafe(CHUNK);
      var pos = 0;
      var carry = "";
      var carryByteStart = 0;

      var binParents = {}; // childId -> binName
      var bins = {};       // binId -> { name, refs: [] }
      var treeItems = [];  // { id, name, dataRef, offset }

      // Object byte-offset table for fast random-access recipe extraction
      var objStarts = Object.create(null);

      function parseTagBlock(kind, id, body, approxByteStart) {
        if (kind === "BinTreeItem") {
          var nmM = /<Name>([^<]*)<\/Name>/.exec(body);
          var name = nmM ? decodeXmlEntities(nmM[1]) : "";
          var refs = [];
          var rm;
          var rRx = /<Item[^>]+ObjectRef="(\d+)"/g;
          while ((rm = rRx.exec(body)) !== null) {
            refs.push(rm[1]);
          }
          if (name && name !== "Root") {
            bins[id] = { name: name, refs: refs };
            for (var ri = 0; ri < refs.length; ri++) {
              binParents[refs[ri]] = id;
            }
          }
        } else if (kind === "TreeItem") {
          var tNm = /<Name>([^<]*)<\/Name>/.exec(body);
          var tRef = /<Data[^>]+ObjectRef="(\d+)"/.exec(body);
          if (tNm && tRef) {
            treeItems.push({
              id: id,
              name: decodeXmlEntities(tNm[1]),
              dataRef: tRef[1],
              offset: approxByteStart
            });
          }
        }
      }

      // First scan file line/tag chunks cleanly via regex on block boundaries
      while (pos < size) {
        var bytesRead = fs.readSync(fd, buf, 0, CHUNK, pos);
        if (bytesRead <= 0) break;
        var text = carry + buf.toString("utf8", 0, bytesRead);

        // Quick-index every top-level ObjectID="N" offset roughly within the file
        var idRx = /\t<([A-Za-z0-9_]+)\s+ObjectID="(\d+)"/g;
        var im;
        while ((im = idRx.exec(text)) !== null) {
          var oid = im[2];
          if (objStarts[oid] === undefined) {
            objStarts[oid] = Math.max(0, carryByteStart + im.index - 16);
          }
        }

        // Parse complete BinTreeItem and TreeItem elements
        var lastSafeCut = 0;
        var blockRx = /<(BinTreeItem|TreeItem)\s+ObjectID="(\d+)"[^>]*>([\s\S]*?)<\/\1>/g;
        var bm;
        while ((bm = blockRx.exec(text)) !== null) {
          parseTagBlock(bm[1], bm[2], bm[3], Math.max(0, carryByteStart + bm.index));
          lastSafeCut = bm.index + bm[0].length;
        }

        // Retain trailing unclosed tag tail (cap at 128KB so carry never bloats)
        var tailStart = Math.max(lastSafeCut, text.length - 65536);
        var openBin = text.lastIndexOf("<BinTreeItem ", text.length);
        var openTree = text.lastIndexOf("<TreeItem ", text.length);
        var openBest = Math.max(openBin, openTree);
        if (openBest > lastSafeCut) tailStart = Math.min(tailStart, openBest);
        else tailStart = Math.max(lastSafeCut, text.length - 1024);

        var consumed = tailStart;
        carry = text.slice(consumed);
        carryByteStart = pos + bytesRead - Buffer.byteLength(carry, "utf8");
        pos += bytesRead;
      }
      fs.closeSync(fd);

      // Build folder path helper
      function folderPathFor(itemId) {
        var parts = [];
        var cur = binParents[itemId];
        var guard = 0;
        while (cur && bins[cur] && guard++ < 12) {
          parts.unshift(bins[cur].name);
          cur = binParents[cur];
        }
        return parts.join(" / ");
      }

      var presets = [];
      for (var i = 0; i < treeItems.length; i++) {
        var it = treeItems[i];
        var fpiOff = objStarts[it.dataRef];
        presets.push({
          id: "preset:" + it.id,
          name: it.name,
          folder: folderPathFor(it.id),
          filePath: filePath,
          dataRef: it.dataRef,
          byteHint: fpiOff !== undefined ? fpiOff : Math.max(0, it.offset)
        });
      }

      // Persist index cache (without giant offset table)
      if (cPath) {
        try {
          var path = modRequire("path");
          var dir = path.dirname(cPath);
          if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
          var doc = { version: CACHE_VERSION, files: {} };
          if (fs.existsSync(cPath)) {
            try {
              var old = JSON.parse(fs.readFileSync(cPath, "utf8"));
              if (old && old.version === CACHE_VERSION && old.files) doc = old;
            } catch (eOld) {}
          }
          doc.files[filePath] = { mtimeMs: mtimeMs, size: size, presets: presets };
          fs.writeFileSync(cPath, JSON.stringify(doc), "utf8");
        } catch (eWrite) {}
      }

      cb(null, presets);
    } catch (e) {
      cb(e, []);
    }
  }

  function loadAllPresets(cb, opts) {
    var files = findPrfpsetFiles(opts);
    if (!files.length) { cb(null, []); return; }
    // Scan the highest-priority .prfpset; if empty (e.g. fresh Premiere 2027 profile), fall back to next file
    function tryNext(idx) {
      if (idx >= files.length) { cb(null, []); return; }
      scanPrfpsetStream(files[idx].path, function (err, list) {
        if (!err && Array.isArray(list) && list.length > 0) {
          cb(null, list);
          return;
        }
        tryNext(idx + 1);
      });
    }
    tryNext(0);
  }

  // Object references can span the entire library. Keep byte offsets, not the XML.
  var indexCache;
  function offsetsFor(fs, fd, file, stat) {
    var key = file + "|" + stat.size + "|" + stat.mtimeMs;
    if (indexCache && indexCache.key === key) return indexCache.map;
    var map = Object.create(null), pos = 0, tail = "";
    var buf = Buffer.allocUnsafe(256 * 1024);
    while (pos < stat.size) {
      var n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (!n) break;
      // Latin-1 preserves byte positions even with multilingual preset names.
      var text = tail + buf.toString("latin1", 0, n);
      var rx = /<[\w.-]+\s+[^<>]*?\bObjectID="(\d+)"/g, m;
      while ((m = rx.exec(text))) map[m[1]] = pos - tail.length + m.index;
      tail = text.slice(-2048);
      pos += n;
    }
    indexCache = {key:key, map:map};
    return map;
  }

  function extractPresetRecipe(presetItem) {
    if (!presetItem || !presetItem.filePath || !presetItem.dataRef) return null;
    try {
      var fs = modRequire("fs");
      var fd = fs.openSync(presetItem.filePath, "r");
      var stat = fs.fstatSync(fd);
      var offsets = offsetsFor(fs, fd, presetItem.filePath, stat);
      var chunk, base;
      function grabObject(oid) {
        var start = offsets[oid], length = 32768;
        if (start === undefined) throw Error("Missing preset object " + oid);
        for (;;) {
          if (!chunk || start < base || start + Math.min(256, stat.size-start) > base + chunk.length || length > chunk.length) {
            base = start;
            chunk = Buffer.allocUnsafe(Math.min(length, stat.size-start));
            chunk = chunk.slice(0, fs.readSync(fd, chunk, 0, chunk.length, start));
          }
          var at = start-base;
          var header = /^<([\w.-]+)\s/.exec(chunk.toString("utf8", at, at+256));
          if (!header) throw Error("Invalid preset object");
          var end = chunk.indexOf("</" + header[1] + ">", at);
          if (end >= 0) {
            var body = chunk.toString("utf8", at, end);
            return { tag:header[1], body:body.slice(body.indexOf(">")+1) };
          }
          if (base+chunk.length >= stat.size || !chunk.length || length >= stat.size) throw Error("Incomplete preset");
          chunk = null;
          length *= 2;
        }
      }

      function tagVal(body, tag) {
        var m = new RegExp("<" + tag + ">([\\s\\S]*?)<\\/" + tag + ">").exec(body);
        return m ? decodeXmlEntities(m[1]) : "";
      }

      function parseParamValue(rawStr, ctrlType, isPointTag) {
        var s = String(rawStr === null || rawStr === undefined ? "" : rawStr).replace(/^\s+|\s+$/g, "");
        if (!s) return null;
        // ControlType 5: 64-bit unsigned integer ARGB (16 bits per channel, big-endian)
        if (ctrlType === 5) {
          if (/^\d+$/.test(s)) {
            try {
              var bi = BigInt(s);
              return [
                Number((bi >> 56n) & 0xFFn),
                Number((bi >> 40n) & 0xFFn),
                Number((bi >> 24n) & 0xFFn),
                Number((bi >> 8n) & 0xFFn)
              ];
            } catch (eBi) {
              return null;
            }
          }
          return null;
        }
        if (s.indexOf(":") >= 0) {
          var xy = s.split(":");
          var x = parseFloat(xy[0]);
          var y = parseFloat(xy[1]);
          return (isFinite(x) && isFinite(y)) ? [x, y] : null;
        }
        if (isPointTag && s.indexOf(",") >= 0) {
          var cxy = s.split(",");
          var cx = parseFloat(cxy[0]);
          var cy = parseFloat(cxy[1]);
          return (isFinite(cx) && isFinite(cy)) ? [cx, cy] : null;
        }
        if (/^(true|false)$/i.test(s)) {
          return s.toLowerCase() === "true";
        }
        var num = parseFloat(s);
        return isFinite(num) ? num : null;
      }

      var fpi = grabObject(presetItem.dataRef);
      if (!fpi) return null;

      var fpRefs = [];
      var fpRx = /<FilterPreset[^>]+ObjectRef="(\d+)"/g;
      var fpm;
      while ((fpm = fpRx.exec(fpi.body)) !== null) fpRefs.push(fpm[1]);

      var components = [];
      for (var i = 0; i < fpRefs.length; i++) {
        var fp = grabObject(fpRefs[i]);
        if (!fp) continue;
        var compRefM = /<Component[^>]+ObjectRef="(\d+)"/.exec(fp.body);
        if (!compRefM) continue;
        var comp = grabObject(compRefM[1]);
        if (!comp) continue;

        var isAudio = /AudioFilterComponent/i.test(comp.tag);
        var matchName = tagVal(comp.body, "MatchName") || tagVal(fp.body, "FilterMatchName");
        var displayName = tagVal(comp.body, "DisplayName");
        var instanceName = tagVal(comp.body, "InstanceName").replace(/^\s+|\s+$/g, "");
        var anchorIn = parseFloat(tagVal(fp.body, "AnchorInPoint")) || 0;
        var anchorOut = parseFloat(tagVal(fp.body, "AnchorOutPoint")) || 0;
        // Premiere FilterPreset Type: 0=Scale, 1=AnchorInPoint, 2=AnchorOutPoint
        var presetType = parseInt(tagVal(fp.body, "Type"), 10) || 0;

        var params = [];
        var pRx = /<Param\b(?=[^>]*\bIndex="(\d+)")(?=[^>]*\bObjectRef="(\d+)")[^>]*>/g;
        var paramCount = 0;
        var pm;
        while ((pm = pRx.exec(comp.body)) !== null) {
          var pIdx = parseInt(pm[1], 10);
          paramCount = Math.max(paramCount, pIdx + 1);
          var pObj = grabObject(pm[2]);
          if (!pObj) continue;
          if (/ArbVideoComponentParam/i.test(pObj.tag)) continue;

          var pCtrl = parseInt(tagVal(pObj.body, "ParameterControlType"), 10) || 0;
          // Skip UI group headers, custom/arb controls, mask paths, and layer pickers
          if (!isAudio && pCtrl >= 9) continue;

          var isPointTag = /PointComponentParam/i.test(pObj.tag) || pCtrl === 6;
          var pName = tagVal(pObj.body, "Name");
          var pId = tagVal(pObj.body, "ParameterID");
          var timingFlag = tagVal(pObj.body, "IsTimeVarying");
          var isTV = /^\s*(true|1)\s*$/i.test(timingFlag);
          var startKf = tagVal(pObj.body, "StartKeyframe");
          var curVal = tagVal(pObj.body, "CurrentValue");
          var kfRaw = tagVal(pObj.body, "Keyframes");

          // Parse keyframe tuples from Premiere XML:
          // "<ticks>,<val>,<interpMode>,..." separated by ';'
          var keyframes = [];
          if ((isTV || !timingFlag) && kfRaw) {
            var entries = kfRaw.split(";");
            for (var ki = 0; ki < entries.length; ki++) {
              var e = entries[ki].replace(/^\s+|\s+$/g, "");
              if (!e) continue;
              var cols = e.split(",");
              if (cols.length < 2) continue;
              var tTicks = parseFloat(cols[0]);
              if (!isFinite(tTicks)) continue;
              var valParsed = parseParamValue(cols[1], pCtrl, false);
              if (valParsed === null) continue;
              var interp = cols.length > 2 ? (parseInt(cols[2], 10) || 0) : 0;
              var inSpeed = cols.length > 4 ? (parseFloat(cols[4]) || 0) : 0;
              var inInf = cols.length > 5 ? parseFloat(cols[5]) : 0.333333;
              var outSpeed = cols.length > 6 ? (parseFloat(cols[6]) || 0) : 0;
              var outInf = cols.length > 7 ? parseFloat(cols[7]) : 0.333333;
              if (!isFinite(inInf) || inInf <= 0) inInf = 0.333333;
              if (!isFinite(outInf) || outInf <= 0) outInf = 0.333333;
              if (inInf > 1) inInf = 1;
              if (outInf > 1) outInf = 1;
              keyframes.push({
                ticksOffset: tTicks - anchorIn,
                ticksFromOut: anchorOut - tTicks,
                val: valParsed,
                interp: interp,
                inSpeed: inSpeed,
                inInf: inInf,
                outSpeed: outSpeed,
                outInf: outInf
              });
            }
          }

          // Parse static value from StartKeyframe (preferred) or CurrentValue
          var staticVal = null;
          if (startKf) {
            var sCols = startKf.split(",");
            if (sCols.length >= 2) {
              staticVal = parseParamValue(sCols[1], pCtrl, false);
            }
          }
          if (staticVal === null && curVal) {
            staticVal = parseParamValue(curVal, pCtrl, isPointTag);
          }

          params.push({
            index: pIdx,
            parameterId: pId,
            name: pName,
            ctrlType: pCtrl,
            isTimeVarying: keyframes.length > 0,
            staticVal: staticVal,
            keyframes: keyframes
          });
        }

        components.push({
          isAudio: isAudio,
          matchName: matchName,
          displayName: displayName,
          instanceName: instanceName,
          presetType: presetType,
          anchorSpan: Math.max(0, anchorOut - anchorIn),
          paramCount: paramCount,
          params: params
        });
      }

      return { name: presetItem.name, components: components };
    } catch (e) {
      return null;
    } finally {
      if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
    }
  }

  root.OpenClickPrfpset = {
    findPrfpsetFiles: findPrfpsetFiles,
    loadAllPresets: loadAllPresets,
    extractPresetRecipe: extractPresetRecipe
  };
  if (typeof module !== "undefined" && module.exports) module.exports = root.OpenClickPrfpset;
})(typeof window !== "undefined" ? window : globalThis);
