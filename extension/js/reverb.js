(function (root) {
  "use strict";

  var fs = root.require("fs");
  var path = root.require("path");
  var os = root.require("os");
  var cp = root.require("child_process");

  var SR = 48000;
  var MAX_REVERSE = 1200;

  var ROOMS = {
    room: { rt0: 0.3, rt1: 1.3, pre: 4, lp: 7500, hp: 80 },
    hall: { rt0: 1.2, rt1: 3.6, pre: 18, lp: 5200, hp: 60 },
    cathedral: { rt0: 3.0, rt1: 7.5, pre: 35, lp: 3800, hp: 50 },
    plate: { rt0: 0.8, rt1: 3.0, pre: 2, lp: 10000, hp: 220 }
  };

  var FF = { bin: null, caps: null };

  function isWin() {
    try { return os.platform() === "win32"; } catch (e) { return true; }
  }

  function clamp(v, a, b) {
    v = Number(v);
    if (!isFinite(v)) v = a;
    return v < a ? a : (v > b ? b : v);
  }

  function num(v, d) {
    var k = Math.pow(10, d === undefined ? 3 : d);
    var r = Math.round(Number(v) * k) / k;
    return String(isFinite(r) ? r : 0);
  }

  function exists(p) {
    try { return !!p && fs.existsSync(p); } catch (e) { return false; }
  }

  function isFile(p) {
    try { return !!p && fs.statSync(p).isFile(); } catch (e) { return false; }
  }

  function mkdirp(d) {
    try { fs.mkdirSync(d, { recursive: true }); } catch (e) {}
    return d;
  }

  function unlinkQuiet(p) {
    try { if (p && fs.existsSync(p)) fs.unlinkSync(p); } catch (e) {}
  }

  function stampOf(p) {
    try {
      var s = fs.statSync(p);
      return s.size + ":" + Math.round(+s.mtime);
    } catch (e) { return ""; }
  }

  function homeDir() {
    try { return os.homedir(); } catch (e) { return process.env.USERPROFILE || process.env.HOME || ""; }
  }

  function dataDir() {
    if (isWin()) {
      return path.join(process.env.APPDATA || path.join(homeDir(), "AppData", "Roaming"), "openClick");
    }
    return path.join(homeDir(), "Library", "Application Support", "openClick");
  }

  function fallbackOutDir() {
    return path.join(homeDir(), "Documents", "openClick", "Reverb");
  }

  function safeName(s) {
    var t = String(s || "").replace(/\.(wav|mp3|m4a|aac|aif|aiff|flac|ogg|mov|mp4|mxf|mkv|avi|mts|m2ts)$/i, "");
    t = t.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "");
    return t.slice(0, 72) || "clip";
  }

  function uniquePath(p) {
    if (!exists(p)) return p;
    var ext = path.extname(p);
    var base = p.slice(0, p.length - ext.length);
    for (var i = 2; i < 999; i++) {
      var cand = base + " " + i + ext;
      if (!exists(cand)) return cand;
    }
    return base + " " + Date.now() + ext;
  }

  function stampLabel() {
    var d = new Date();
    function two(n) { return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate()) + " " +
      two(d.getHours()) + "." + two(d.getMinutes()) + "." + two(d.getSeconds());
  }

  function ffCandidates() {
    var win = isWin();
    var exe = win ? "ffmpeg.exe" : "ffmpeg";
    var list = [path.join(homeDir(), ".flex_gui_bin", exe), path.join(dataDir(), "bin", exe)];
    if (win) {
      list.push("C:\\ffmpeg\\bin\\ffmpeg.exe");
      if (process.env.ProgramFiles) list.push(path.join(process.env.ProgramFiles, "ffmpeg", "bin", exe));
      if (process.env.LOCALAPPDATA) list.push(path.join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links", exe));
    } else {
      list.push("/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/opt/local/bin/ffmpeg", "/usr/bin/ffmpeg");
    }
    String(process.env.PATH || process.env.Path || "").split(win ? ";" : ":").forEach(function (d) {
      d = d.replace(/^"|"$/g, "");
      if (d) list.push(path.join(d, exe));
    });
    return list;
  }

  function findFfmpeg() {
    if (FF.bin && isFile(FF.bin)) return FF.bin;
    var list = ffCandidates();
    for (var i = 0; i < list.length; i++) {
      if (isFile(list[i])) {
        FF.bin = list[i];
        return FF.bin;
      }
    }
    FF.bin = null;
    return null;
  }

  function spawnBin(bin, args, done) {
    var out = "";
    var err = "";
    var fin = false;
    var p;
    try {
      p = cp.spawn(bin, args, { windowsHide: true });
    } catch (e) {
      done({ code: -1, message: e.message }, "", String(e.message));
      return;
    }
    if (p.stdout) {
      p.stdout.on("data", function (d) {
        out += String(d);
        if (out.length > 2e6) out = out.slice(-1e6);
      });
    }
    if (p.stderr) {
      p.stderr.on("data", function (d) {
        err += String(d);
        if (err.length > 65536) err = err.slice(-32768);
      });
    }
    function end(code) {
      if (fin) return;
      fin = true;
      done(code, out, err);
    }
    p.on("error", function (e) { end({ code: -1, message: e.message }); });
    p.on("close", function (code, sig) { end(code === 0 ? null : { code: code, signal: sig }); });
  }

  function ffError(err, code) {
    var s = String(err || "");
    if (/matches no streams|does not contain any stream|Stream specifier ':a/.test(s)) {
      return "Selected clip file has no readable audio stream.";
    }
    if (/No such file or directory/.test(s)) {
      return "The clip's source media file is missing.";
    }
    var m = /No such filter: '([^']+)'/.exec(s);
    if (m) return 'This FFmpeg build has no "' + m[1] + '" filter.';
    if (/Invalid data found/.test(s)) return "FFmpeg cannot read this media file.";
    if (/Permission denied/.test(s)) return "No permission to write output audio.";
    if (/No space left/.test(s)) return "Disk is full.";
    var lines = s.split(/\r?\n/).filter(function (l) { return /\S/.test(l); });
    return "FFmpeg failed" + (code && code.code !== undefined ? " (" + code.code + ")" : "") +
      (lines.length ? ": " + lines[lines.length - 1].slice(0, 140) : ".");
  }

  function probeCaps(bin, cb) {
    var st = stampOf(bin);
    if (FF.caps && FF.caps.bin === bin && FF.caps.stamp === st) {
      cb(FF.caps);
      return;
    }
    var caps = { bin: bin, stamp: st, filters: {}, known: false, irnorm: false, amixNorm: true };
    var left = 3;
    function one() {
      if (--left > 0) return;
      caps.known = Object.keys(caps.filters).length > 20;
      FF.caps = caps;
      cb(caps);
    }
    spawnBin(bin, ["-hide_banner", "-filters"], function (_e, out) {
      String(out).split(/\r?\n/).forEach(function (l) {
        var m = /^\s*[A-Z.|]{2,4}\s+([a-z0-9_]+)\s+\S*->\S*/.exec(l);
        if (m) caps.filters[m[1]] = 1;
      });
      one();
    });
    spawnBin(bin, ["-hide_banner", "-h", "filter=afir"], function (_e, out) {
      caps.irnorm = /\birnorm\b/.test(String(out));
      one();
    });
    spawnBin(bin, ["-hide_banner", "-h", "filter=amix"], function (_e, out) {
      caps.amixNorm = !out || /\bnormalize\b/.test(String(out));
      one();
    });
  }

  function irSpec(kind, size) {
    var r = ROOMS[kind] ? kind : "hall";
    var R = ROOMS[r];
    var q = Math.round(clamp(size, 0, 100) / 10) * 10;
    var s = q / 100;
    var rt = R.rt0 + (R.rt1 - R.rt0) * s;
    return {
      key: "ir1_" + r + "_" + q,
      kind: r,
      rt: Number(num(rt, 3)),
      len: Number(num(Math.min(8, Math.max(0.4, rt * 1.05)), 3)),
      pre: R.pre,
      lp: Math.round(R.lp * (1 - 0.25 * s)),
      hp: R.hp
    };
  }

  function irFilePath(spec) {
    return path.join(mkdirp(path.join(dataDir(), "ir")), spec.key + ".wav");
  }

  function irArgs(spec, out) {
    var rt = num(spec.rt, 3);
    var d = num(spec.len, 3);
    var ev = "val(0)*exp(-6.9078*t/" + rt + ")|val(1)*exp(-6.9078*t/" + rt + ")";
    return [
      "-hide_banner", "-nostdin", "-y", "-v", "error",
      "-f", "lavfi", "-i", "anoisesrc=d=" + d + ":c=white:r=" + SR + ":a=0.5:s=" + (1009 + spec.lp),
      "-f", "lavfi", "-i", "anoisesrc=d=" + d + ":c=white:r=" + SR + ":a=0.5:s=" + (7919 + spec.lp),
      "-filter_complex",
      "[0:a][1:a]amerge=inputs=2,aeval=" + ev + ":c=same,highpass=f=" + spec.hp +
      ",lowpass=f=" + spec.lp + ",lowpass=f=" + spec.lp +
      ",adelay=" + spec.pre + "|" + spec.pre + ",afade=t=in:d=0.003[ir]",
      "-map", "[ir]", "-ar", String(SR), "-c:a", "pcm_f32le", "-f", "wav", out
    ];
  }

  function wavInfo(b) {
    if (!b || b.length < 44 || b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") return null;
    var o = 12;
    var fmt = null;
    var data = null;
    while (o + 8 <= b.length) {
      var id = b.toString("ascii", o, o + 4);
      var sz = b.readUInt32LE(o + 4);
      if (id === "fmt ") fmt = o + 8;
      if (id === "data") {
        data = { off: o + 8, bytes: Math.min(sz, b.length - o - 8) };
        break;
      }
      o += 8 + sz + (sz & 1);
    }
    if (fmt === null || !data) return null;
    var tag = b.readUInt16LE(fmt);
    var bits = b.readUInt16LE(fmt + 14);
    if (tag === 65534) tag = b.readUInt16LE(fmt + 24);
    return {
      off: data.off,
      bytes: data.bytes,
      ch: b.readUInt16LE(fmt + 2),
      rate: b.readUInt32LE(fmt + 4),
      bits: bits,
      float: tag === 3
    };
  }

  function normalizeIR(file, done) {
    fs.readFile(file, function (e, b) {
      if (e) { done("Could not read generated impulse response."); return; }
      var w = wavInfo(b);
      if (!w || !w.float || w.bits !== 32) { done("Unexpected IR WAV format."); return; }
      var n = Math.floor(w.bytes / 4 / w.ch);
      var en = [];
      var c, i, v, at;
      for (c = 0; c < w.ch; c++) en.push(0);
      for (i = 0; i < n; i++) {
        for (c = 0; c < w.ch; c++) {
          v = b.readFloatLE(w.off + (i * w.ch + c) * 4);
          en[c] += v * v;
        }
      }
      var k = en.map(function (x) { return x > 1e-12 ? 1 / Math.sqrt(x) : 0; });
      for (i = 0; i < n; i++) {
        for (c = 0; c < w.ch; c++) {
          at = w.off + (i * w.ch + c) * 4;
          b.writeFloatLE(b.readFloatLE(at) * k[c], at);
        }
      }
      fs.writeFile(file, b, function (e2) {
        done(e2 ? "Could not save normalized impulse response." : "");
      });
    });
  }

  function ensureIR(bin, spec, done) {
    var file = irFilePath(spec);
    if (isFile(file) && fs.statSync(file).size > 1000) {
      done("", file);
      return;
    }
    var tmp = file + "." + Date.now() + ".tmp";
    spawnBin(bin, irArgs(spec, tmp), function (e, _out, err) {
      if (e) {
        unlinkQuiet(tmp);
        done(ffError(err, e));
        return;
      }
      normalizeIR(tmp, function (bad) {
        if (bad) {
          unlinkQuiet(tmp);
          done(bad);
          return;
        }
        try {
          if (exists(file)) fs.unlinkSync(file);
          fs.renameSync(tmp, file);
        } catch (eRn) {
          unlinkQuiet(tmp);
          done("Could not save cached IR file.");
          return;
        }
        done("", file);
      });
    });
  }

  function tempoFilters(r) {
    var out = [];
    var g = 0;
    r = Number(r) || 1;
    while (r > 2.0001 && g++ < 12) { out.push("atempo=2"); r /= 2; }
    while (r < 0.4999 && g++ < 24) { out.push("atempo=0.5"); r /= 0.5; }
    if (Math.abs(r - 1) > 0.0005) out.push("atempo=" + num(r, 6));
    return out;
  }

  function clipRatio(c) {
    var sd = Number(c.outPoint) - Number(c.inPoint);
    var td = Number(c.end) - Number(c.start);
    var sp = Number(c.speed) > 0 ? Number(c.speed) : 1;
    if (sd > 0.001 && td > 0.001) {
      var r = sd / td;
      if (Math.abs(r - sp) < 0.05 * sp || Math.abs(sp - 1) < 0.0005) return r;
    }
    return sp;
  }

  function srcRange(c) {
    var ratio = clipRatio(c);
    var td = Math.max(0.02, Number(c.end) - Number(c.start));
    var t = td * ratio;
    var ss = c.reversed ? (Number(c.outPoint) - td * ratio) : Number(c.inPoint);
    if (ss < 0) {
      t += ss;
      ss = 0;
    }
    return {
      ss: Number(num(ss, 6)),
      t: Number(num(Math.max(0.02, t), 6)),
      ratio: ratio
    };
  }

  function renderOneClip(bin, caps, irFile, spec, clip, opts, outPath, done) {
    if (!isFile(clip.path)) {
      done("Media file is missing: " + clip.name);
      return;
    }
    var dur = Math.max(0.02, Number(clip.end) - Number(clip.start));
    if (clip.reversed && dur > MAX_REVERSE) {
      done(clip.name + " is reversed and longer than 20 minutes.");
      return;
    }

    var rng = srcRange(clip);
    var mix = clamp(opts.mix, 5, 100) / 100;
    var tail = Math.max(0, clamp(opts.tail, 0, 15));
    var totalDur = dur + tail;

    var chain = ["aresample=" + SR, "aformat=sample_fmts=fltp:channel_layouts=stereo"];
    if (clip.reversed) chain.push("areverse");
    if (Math.abs(rng.ratio - 1) > 0.0005) chain = chain.concat(tempoFilters(rng.ratio));
    if (tail > 0.0005) chain.push("apad=pad_dur=" + num(tail, 3));

    var segs = [];
    var inputs = [];
    var hasAfir = !caps || !caps.known || !!caps.filters.afir;
    var amixNorm = !caps || caps.amixNorm !== false;
    var firOpt = (caps && caps.irnorm) ? "irnorm=-1" : "gtype=none";

    if (hasAfir && irFile) {
      inputs.push(irFile);
      var g = amixNorm ? 1 : 2;
      var dry = Math.cos(mix * Math.PI / 2) * g;
      var wet = Math.sin(mix * Math.PI / 2) * g;
      segs.push("[0:a:0]" + chain.concat("asplit=2[d0][w0]").join(","));
      segs.push("[w0][1:a]afir=" + firOpt + "[x0]");
      segs.push("[d0]volume=" + num(dry, 4) + "[dv0]");
      segs.push("[x0]volume=" + num(wet, 4) + "[xv0]");
      var tailChain = ["amix=inputs=2:duration=first" + (amixNorm ? ":normalize=0" : "")];
      if (tail > 0.0005) {
        var fd = Math.min(1, tail * 0.5);
        tailChain.push("afade=t=out:st=" + num(Math.max(0, totalDur - fd), 3) + ":d=" + num(fd, 3));
      }
      tailChain.push("apad=whole_dur=" + num(totalDur, 4), "atrim=duration=" + num(totalDur, 4));
      tailChain.push("alimiter=limit=0.977:level=0:attack=1", "aformat=sample_fmts=fltp:sample_rates=" + SR + ":channel_layouts=stereo");
      segs.push("[dv0][xv0]" + tailChain.join(",") + "[out]");
    } else {
      var pre = spec.pre;
      chain.push("aecho=0.8:0.9:" + [pre + 23, pre + 41, pre + 67, pre + 97].join("|") + ":" +
        [0.5, 0.4, 0.3, 0.25].map(function (x) { return num(x * mix, 3); }).join("|"));
      if (tail > 0.0005) {
        var fd2 = Math.min(1, tail * 0.5);
        chain.push("afade=t=out:st=" + num(Math.max(0, totalDur - fd2), 3) + ":d=" + num(fd2, 3));
      }
      chain.push("apad=whole_dur=" + num(totalDur, 4), "atrim=duration=" + num(totalDur, 4));
      chain.push("alimiter=limit=0.977:level=0:attack=1", "aformat=sample_fmts=fltp:sample_rates=" + SR + ":channel_layouts=stereo");
      segs.push("[0:a:0]" + chain.join(",") + "[out]");
    }

    var args = ["-hide_banner", "-nostdin", "-y", "-v", "error"];
    if (rng.ss > 0) args.push("-ss", num(rng.ss, 6));
    args.push("-t", num(rng.t, 6), "-i", clip.path);
    inputs.forEach(function (f) { args.push("-i", f); });
    args.push("-filter_complex", segs.join(";"), "-map", "[out]", "-ar", String(SR), "-ac", "2", "-c:a", "pcm_s24le", "-f", "wav");

    var part = outPath + ".part";
    args.push(part);
    mkdirp(path.dirname(outPath));
    spawnBin(bin, args, function (e, _out, err) {
      if (e) {
        unlinkQuiet(part);
        done(ffError(err, e));
        return;
      }
      try {
        if (exists(outPath)) fs.unlinkSync(outPath);
        fs.renameSync(part, outPath);
      } catch (eRn) {
        unlinkQuiet(part);
        done("Could not save rendered reverb audio.");
        return;
      }
      done("", {
        ids: clip.ids || [],
        start: Number(clip.start),
        prefTrack: Math.max(Number(clip.track), -1) + 1,
        mute: !!opts.mute && Array.isArray(clip.ids) && clip.ids.length > 0,
        filePath: outPath,
        dur: Number(num(totalDur, 4))
      });
    });
  }

  function applyToClips(sourceData, opts, cb) {
    var bin = findFfmpeg();
    if (!bin) {
      cb("FFmpeg was not found. Install ffmpeg (WinGet or PATH) to apply Reverb.");
      return;
    }
    var clips = (sourceData && Array.isArray(sourceData.clips)) ? sourceData.clips : [];
    if (!clips.length) {
      cb("Select at least one audio clip (or clip with audio) first.");
      return;
    }

    var space = ROOMS[opts.space] ? opts.space : "hall";
    var size = clamp(opts.size, 0, 100);
    var mix = clamp(opts.mix, 5, 100);
    var tail = clamp(opts.tail, 0, 15);
    var spec = irSpec(space, size);
    var spaceLabel = space.charAt(0).toUpperCase() + space.slice(1);

    var outDir;
    if (sourceData.projectDir) {
      outDir = path.join(sourceData.projectDir, "openClick Reverb");
    } else {
      outDir = path.join(fallbackOutDir(), stampLabel());
    }
    mkdirp(outDir);

    probeCaps(bin, function (caps) {
      var needIr = !caps || !caps.known || !!caps.filters.afir;
      function withIr(errIr, irFile) {
        if (errIr) {
          cb(errIr);
          return;
        }
        var results = [];
        var i = 0;
        (function next() {
          if (i >= clips.length) {
            cb("", { items: results, outDir: outDir });
            return;
          }
          var c = clips[i++];
          var outPath = uniquePath(path.join(outDir, safeName(c.name) + " - Reverb " + spaceLabel + ".wav"));
          renderOneClip(bin, caps, irFile, spec, c, { mix: mix, tail: tail, mute: opts.mute }, outPath, function (errClip, item) {
            if (errClip) {
              cb(errClip);
              return;
            }
            results.push(item);
            next();
          });
        })();
      }
      if (needIr) {
        ensureIR(bin, spec, withIr);
      } else {
        withIr("", "");
      }
    });
  }

  root.OpenClickReverb = {
    ROOMS: ROOMS,
    findFfmpeg: findFfmpeg,
    applyToClips: applyToClips
  };
})(typeof window !== "undefined" ? window : globalThis);
