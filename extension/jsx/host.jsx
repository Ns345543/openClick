(function () {
    var TICKS_PER_SECOND = 254016000000;
    var DONOR_TEMPLATE_NAME = "OpenClickLayerDonor.xml";
    var DONOR_BASE_RATE_TICKS = "4233600000";
    var DONOR_BASE_UID = "3c4a394b-8896-4840-8515-391db20b5da4";
    // Premiere matches imported objects by GUID. These are the donor's
    // adjustment layer project item, master clip and synthetic media. They
    // must be rewritten per frame format; otherwise a project that already
    // holds a landscape layer reuses it for a vertical sequence.
    var DONOR_LAYER_GUIDS = [
        "75972842-4d2b-4414-bdee-7e9200b41cf0",
        "a2515344-4b04-4414-9fab-a29f31169ffd",
        "9b3663b3-a143-41c9-854a-f4e76953b4ae"
    ];
    // Bumped when the donor's objects change shape. Old cached handles and
    // old donor sequences must not be reused across this change.
    var DONOR_LAYOUT_VERSION = 2;
    var DONOR_SEQUENCE_NAME = "openClick Layer Donor";
    var MARK_EPSILON = 0.001;
    // ProjectItem color labels: 7 = Mango. Every layer is placed from the same
    // donor item, so labelling it labels every adjustment layer.
    var LAYER_LABEL_MANGO = 7;

    function escape(text) {
        return String(text)
            .replace(/\\/g, "\\\\")
            .replace(/"/g, "\\\"")
            .replace(/\r/g, "\\r")
            .replace(/\n/g, "\\n")
            .replace(/\t/g, "\\t");
    }

    function response(ok, code, message) {
        return "{\"ok\":" + (ok ? "true" : "false") +
            ",\"code\":\"" + escape(code) + "\"" +
            ",\"message\":\"" + escape(message) + "\"}";
    }

    function normalizePath(path) {
        return String(path || "").replace(/\\/g, "/").toLowerCase();
    }

    function ticksOf(time) {
        if (!time) return NaN;
        return parseFloat(String(time.ticks));
    }

    // Temporary placement diagnostics: append one line per placement step to
    // %TEMP%/openClick-placement.log so a failed click can be traced without
    // a debugger attached to Premiere's ExtendScript engine.
    function diagLog(text) {
        try {
            var file = new File(Folder.temp.fsName + "/openClick-placement.log");
            file.encoding = "UTF-8";
            if (file.open("a")) {
                file.writeln(String(new Date()) + " " + text);
                file.close();
            }
        } catch (eDiag) {}
    }

    function diagError(e) {
        var name = "";
        var line = "";
        var message = "";
        try { name = String(e && e.name ? e.name : ""); } catch (eName) {}
        try { line = e && e.line ? String(e.line) : ""; } catch (eLine) {}
        try { message = String(e && e.message ? e.message : e); } catch (eMessage) {}
        return "name=" + name + " line=" + line + " message=" + message;
    }

    function diagClip(clip) {
        var name = "";
        var start = NaN;
        var end = NaN;
        var isLayer = false;
        try { name = String(clip.name); } catch (eName) {}
        try { start = ticksOf(clip.start); } catch (eStart) {}
        try { end = ticksOf(clip.end); } catch (eEnd) {}
        try { isLayer = clip.isAdjustmentLayer() === true; } catch (eLayer) {}
        return "\"" + name + "\"[" + start + "," + end + "]" + (isLayer ? " ADJ" : "");
    }

    function diagTrack(track) {
        var count = 0;
        try { count = track.clips.numItems; } catch (eCount) { count = -1; }
        var parts = [];
        for (var i = 0; i < count && i < 40; i++) {
            var clip = null;
            try { clip = track.clips[i]; } catch (eClip) { clip = null; }
            parts.push(i + ":" + diagClip(clip));
        }
        var locked = "";
        try { locked = track.isLocked() === true ? " locked" : " unlocked"; } catch (eLocked) { locked = ""; }
        return "count=" + count + locked + " {" + parts.join(" | ") + "}";
    }

    function state() {
        if (!$.global.__ALC_STATE__) {
            $.global.__ALC_STATE__ = {
                projectPath: "",
                rateTicks: "",
                adjustmentNodeId: "",
                donorSequenceId: "",
                adjustmentItem: null,
                effectCacheKey: "",
                effectLookup: "",
                presetKey: "",
                preset: null,
                copiedAttributes: null
            };
        }
        return $.global.__ALC_STATE__;
    }

    function invalidateAdjustmentCache() {
        var cache = state();
        cache.adjustmentNodeId = "";
        cache.donorSequenceId = "";
        cache.adjustmentItem = null;
    }

    function selectionItems(sequence) {
        var selection = null;
        try { selection = sequence.getSelection(); } catch (e) { selection = null; }
        if (!selection) return [];
        var count = -1;
        try { count = selection.length; } catch (eLen) { count = -1; }
        if (typeof count !== "number" || count < 0) {
            try { count = selection.numItems; } catch (eNum) { count = 0; }
        }
        var items = [];
        for (var i = 0; i < count; i++) {
            var item = null;
            try { item = selection[i]; } catch (eItem) { item = null; }
            if (item) items.push(item);
        }
        return items;
    }

    // Linked clips select both their video and audio TrackItems; only video
    // items count as clips. Current releases use "Video"/"Audio" strings,
    // older builds use the numeric TrackItemType enum where VIDEO === 1.
    function isVideoItem(item) {
        var mediaType = null;
        try { mediaType = item.mediaType; } catch (e) { return false; }
        if (typeof mediaType === "string") return mediaType.toLowerCase() === "video";
        if (typeof mediaType === "number") return mediaType === 1;
        return false;
    }

    function isAudioItem(item) {
        var mediaType = null;
        try { mediaType = item.mediaType; } catch (e) { return false; }
        if (typeof mediaType === "string") return mediaType.toLowerCase() === "audio";
        if (typeof mediaType === "number") return mediaType === 2;
        return false;
    }

    function audioItemsOf(items) {
        var result = [];
        var seen = {};
        for (var i = 0; i < items.length; i++) {
            if (!isAudioItem(items[i])) continue;
            var nodeId = "";
            try { nodeId = String(items[i].nodeId); } catch (eId) { nodeId = ""; }
            if (nodeId && seen[nodeId]) continue;
            if (nodeId) seen[nodeId] = true;
            result.push(items[i]);
        }
        return result;
    }

    function selectedAudioMap(sequence, selectedItems) {
        var wanted = {};
        var i;
        for (i = 0; i < selectedItems.length; i++) {
            var id = "";
            try { id = String(selectedItems[i].nodeId); } catch (eId) { id = ""; }
            if (id) wanted[id] = true;
        }
        var found = {};
        var trackCount = 0;
        try { trackCount = sequence.audioTracks.numTracks; } catch (eTracks) { trackCount = 0; }
        for (var t = 0; t < trackCount; t++) {
            var track = sequence.audioTracks[t];
            var clipCount = 0;
            try { clipCount = track.clips.numItems; } catch (eClips) { clipCount = 0; }
            for (var c = 0; c < clipCount; c++) {
                var clip = track.clips[c];
                var clipId = "";
                try { clipId = String(clip.nodeId); } catch (eClipId) { clipId = ""; }
                if (clipId && wanted[clipId] && !found[clipId]) {
                    found[clipId] = { clip: clip, trackIndex: t, position: c };
                }
            }
        }
        return found;
    }

    function videoItemsOf(items) {
        var result = [];
        var seen = {};
        for (var i = 0; i < items.length; i++) {
            if (!isVideoItem(items[i])) continue;
            var nodeId = "";
            try { nodeId = String(items[i].nodeId); } catch (e) { nodeId = ""; }
            if (nodeId && seen[nodeId]) continue;
            if (nodeId) seen[nodeId] = true;
            result.push(items[i]);
        }
        return result;
    }

    // Only the selected clips' tracks are needed. Scanning every video clip in
    // the timeline cost more the larger the project was, so this stops as soon
    // as each selected clip has been located.
    function selectedVideoMap(sequence, selectedItems) {
        var wanted = {};
        var ids = [];
        var i;
        for (i = 0; i < selectedItems.length; i++) {
            var selectedId = "";
            try { selectedId = String(selectedItems[i].nodeId); } catch (eSelectedId) { selectedId = ""; }
            if (!selectedId || wanted[selectedId]) continue;
            wanted[selectedId] = true;
            ids.push(selectedId);
        }

        var map = {};
        var remaining = ids.length;
        var trackCount = 0;
        try { trackCount = sequence.videoTracks.numTracks; } catch (eCount) { trackCount = 0; }
        for (var t = 0; t < trackCount && remaining > 0; t++) {
            var track = sequence.videoTracks[t];
            var clipCount = 0;
            try { clipCount = track.clips.numItems; } catch (eClips) { clipCount = 0; }
            for (var c = 0; c < clipCount && remaining > 0; c++) {
                var clip = track.clips[c];
                var nodeId = "";
                try { nodeId = String(clip.nodeId); } catch (eId) { nodeId = ""; }
                if (!nodeId || !wanted[nodeId] || map[nodeId]) continue;
                map[nodeId] = { trackIndex: t, clip: clip };
                remaining--;
            }
        }
        return map;
    }

    // With no clip selected, the Adjustment Layer tool follows the playhead and
    // matches the topmost video clip under it. Adjustment layers themselves are
    // skipped so the source clip they sit above is what gets matched.
    function videoClipUnderPlayhead(sequence, playheadTicks) {
        if (!isFinite(playheadTicks)) return null;
        var trackCount = 0;
        try { trackCount = sequence.videoTracks.numTracks; } catch (eTracks) { return null; }
        for (var t = trackCount - 1; t >= 0; t--) {
            var track = null;
            try { track = sequence.videoTracks[t]; } catch (eTrack) { continue; }
            if (!track) continue;

            var count = 0;
            try { count = track.clips.numItems; } catch (eCount) { continue; }
            for (var c = 0; c < count; c++) {
                var clip = null;
                try { clip = track.clips[c]; } catch (eClip) { continue; }
                if (!clip) continue;

                var startTicks = NaN;
                var endTicks = NaN;
                try {
                    startTicks = ticksOf(clip.start);
                    endTicks = ticksOf(clip.end);
                } catch (eTime) { continue; }
                if (!isFinite(startTicks) || !isFinite(endTicks) || endTicks <= startTicks) continue;
                if (!(startTicks <= playheadTicks && playheadTicks < endTicks)) continue;

                var isLayer = false;
                try { isLayer = clip.isAdjustmentLayer() === true; } catch (eLayer) { isLayer = false; }
                if (isLayer) continue;

                return {
                    trackIndex: t,
                    clip: clip,
                    startTicks: startTicks,
                    endTicks: endTicks
                };
            }
        }
        return null;
    }

    // project.activeSequence already belongs to this project, so scanning every
    // sequence only added cost on large projects. Readability is enough.
    function activeSequenceReadable(sequence) {
        if (!sequence) return false;
        var id = "";
        try { id = String(sequence.sequenceID); } catch (eId) { return false; }
        if (!id) return false;
        try { sequence.videoTracks.numTracks; } catch (eTracks) { return false; }
        return true;
    }

    function findSequenceById(project, sequenceId) {
        if (!sequenceId) return null;
        var count = 0;
        try { count = project.sequences.numSequences; } catch (eCount) { return null; }
        for (var i = 0; i < count; i++) {
            var sequence = null;
            try { sequence = project.sequences[i]; } catch (eSeq) { sequence = null; }
            var id = "";
            try { id = String(sequence.sequenceID); } catch (eId) { id = ""; }
            if (id === String(sequenceId)) return sequence;
        }
        return null;
    }

    // A single track's clip inventory. Verifying a placement only needs the
    // track that was written to; scanning the whole timeline twice per layer is
    // what made clicks slow in large projects.
    function snapshotTrackClips(track, type, trackIndex, withItemId) {
        var snapshot = [];
        var count = 0;
        try { count = track.clips.numItems; } catch (eCount) { count = 0; }
        for (var c = 0; c < count; c++) {
            var clip = track.clips[c];
            var nodeId = "";
            try { nodeId = String(clip.nodeId); } catch (eId) { nodeId = ""; }
            var itemNodeId = "";
            if (withItemId) {
                try {
                    var projectItem = clip.projectItem;
                    if (projectItem) itemNodeId = String(projectItem.nodeId);
                } catch (eItem) { itemNodeId = ""; }
            }
            snapshot.push({
                key: type + ":" + nodeId,
                type: type,
                trackIndex: trackIndex,
                nodeId: nodeId,
                projectItemNodeId: itemNodeId,
                startTicks: String(ticksOf(clip.start)),
                endTicks: String(ticksOf(clip.end))
            });
        }
        return snapshot;
    }

    // Every clip property read crosses into Premiere, so a click that touched a
    // busy track used to pay for several full scans of it. One inventory per
    // video track per click is built here and kept up to date as layers are
    // inserted, so collision checks and placement verification read plain
    // numbers instead of the timeline.
    function buildTimelineIndex(sequence) {
        return { sequence: sequence, tracks: [] };
    }

    function indexTrack(index, trackIndex) {
        if (index.tracks[trackIndex]) return index.tracks[trackIndex];
        var track = null;
        try { track = index.sequence.videoTracks[trackIndex]; } catch (eTrack) { track = null; }
        if (!track) {
            index.tracks[trackIndex] = null;
            return null;
        }
        var ranges = [];
        var count = 0;
        try { count = track.clips.numItems; } catch (eCount) { count = 0; }
        for (var i = 0; i < count; i++) {
            var clip = null;
            try { clip = track.clips[i]; } catch (eClip) { clip = null; }
            if (!clip) continue;
            var start = NaN;
            var end = NaN;
            try {
                start = ticksOf(clip.start);
                end = ticksOf(clip.end);
            } catch (eTime) {
                continue;
            }
            if (!isFinite(start) || !isFinite(end)) continue;
            ranges.push({ start: start, end: end });
        }
        var entry = { track: track, ranges: ranges };
        index.tracks[trackIndex] = entry;
        return entry;
    }

    function indexInsert(index, trackIndex, startTicks, endTicks) {
        var entry = index.tracks[trackIndex];
        if (!entry) return;
        var at = 0;
        while (at < entry.ranges.length && entry.ranges[at].start < startTicks) at++;
        entry.ranges.splice(at, 0, { start: startTicks, end: endTicks });
    }

    function dropTrackIndex(index, trackIndex) {
        if (index && typeof trackIndex === "number") index.tracks[trackIndex] = null;
    }

    function getClipAt(track, position) {
        if (position < 0) return null;
        try { return track.clips[position]; } catch (e) { return null; }
    }

    // Clips come back in timeline order, so the inserted layer sits at the
    // number of earlier starts. The guess is only a shortcut: if the clip there
    // is not an exact range match, fall back to a linear scan.
    function locateLayerAt(track, startTicks, endTicks, guess) {
        if (typeof guess === "number" && guess >= 0) {
            var guessed = getClipAt(track, guess);
            if (guessed && clipRangeMatches(guessed, startTicks, endTicks)) return guess;
        }
        var count = 0;
        try { count = track.clips.numItems; } catch (eCount) { count = 0; }
        for (var i = 0; i < count; i++) {
            var clip = getClipAt(track, i);
            if (clip && clipRangeMatches(clip, startTicks, endTicks)) return i;
        }
        return -1;
    }

    function clipRangeMatches(clip, startTicks, endTicks) {
        var start = NaN;
        var end = NaN;
        try {
            start = ticksOf(clip.start);
            end = ticksOf(clip.end);
        } catch (e) {
            return false;
        }
        return start === startTicks && end === endTicks;
    }

    function appendTrackSnapshot(snapshot, track, type, trackIndex) {
        var part = snapshotTrackClips(track, type, trackIndex, true);
        for (var k = 0; k < part.length; k++) snapshot.push(part[k]);
    }

    function snapshotTracks(sequence, videoIndices, audioIndices) {
        var snapshot = [];
        var seen = {};
        var i;
        for (i = 0; i < videoIndices.length; i++) {
            var videoIndex = videoIndices[i];
            if (seen["v" + videoIndex]) continue;
            seen["v" + videoIndex] = true;
            var videoTrack = null;
            try { videoTrack = sequence.videoTracks[videoIndex]; } catch (eVideo) { videoTrack = null; }
            if (!videoTrack) continue;
            appendTrackSnapshot(snapshot, videoTrack, "video", videoIndex);
        }
        for (i = 0; i < audioIndices.length; i++) {
            var audioIndex = audioIndices[i];
            if (seen["a" + audioIndex]) continue;
            seen["a" + audioIndex] = true;
            var audioTrack = null;
            try { audioTrack = sequence.audioTracks[audioIndex]; } catch (eAudio) { audioTrack = null; }
            if (!audioTrack) continue;
            appendTrackSnapshot(snapshot, audioTrack, "audio", audioIndex);
        }
        return snapshot;
    }

    function diffTimeline(before, after) {
        var beforeByKey = {};
        var afterByKey = {};
        var added = [];
        var removed = [];
        var changed = [];
        var i;
        for (i = 0; i < before.length; i++) beforeByKey[before[i].key] = before[i];
        for (i = 0; i < after.length; i++) afterByKey[after[i].key] = after[i];
        for (i = 0; i < after.length; i++) {
            if (!beforeByKey[after[i].key]) added.push(after[i]);
        }
        for (i = 0; i < before.length; i++) {
            var original = before[i];
            var current = afterByKey[original.key];
            if (!current) {
                removed.push(original);
                continue;
            }
            if (original.startTicks !== current.startTicks ||
                original.endTicks !== current.endTicks ||
                String(original.trackIndex) !== String(current.trackIndex)) {
                changed.push(original);
            }
        }
        return { added: added, removed: removed, changed: changed };
    }

    function findProjectItemInSequences(project, nodeId) {
        var count = 0;
        try { count = project.sequences.numSequences; } catch (eCount) { return null; }
        for (var i = 0; i < count; i++) {
            var sequence = null;
            try { sequence = project.sequences[i]; } catch (eSeq) { sequence = null; }
            var item = null;
            try { item = sequence.projectItem; } catch (eItem) { item = null; }
            var id = "";
            try { id = String(item.nodeId); } catch (eId) { id = ""; }
            if (id && id === String(nodeId)) return item;
        }
        return null;
    }

    function findProjectItemByNodeId(node, nodeId) {
        var count = 0;
        try { count = node.children.numItems; } catch (eCount) { return null; }
        for (var i = 0; i < count; i++) {
            var child = null;
            try { child = node.children[i]; } catch (eChild) { child = null; }
            if (!child) continue;
            var childId = "";
            try { childId = String(child.nodeId); } catch (eId) { childId = ""; }
            if (childId === String(nodeId)) return child;
            var type = -1;
            try { type = child.type; } catch (eType) { type = -1; }
            if (type === 2) {
                var nested = findProjectItemByNodeId(child, nodeId);
                if (nested) return nested;
            }
        }
        return null;
    }

    function sequenceHasAdjustmentLayer(sequence) {
        var trackCount = 0;
        try { trackCount = sequence.videoTracks.numTracks; } catch (eCount) { trackCount = 0; }
        for (var t = 0; t < trackCount; t++) {
            var track = sequence.videoTracks[t];
            var clipCount = 0;
            try { clipCount = track.clips.numItems; } catch (eClips) { clipCount = 0; }
            for (var c = 0; c < clipCount; c++) {
                var isLayer = false;
                try { isLayer = track.clips[c].isAdjustmentLayer() === true; } catch (eLayer) { isLayer = false; }
                if (isLayer) return true;
            }
        }
        return false;
    }

    function findAdjustmentClip(sequence) {
        var trackCount = 0;
        try { trackCount = sequence.videoTracks.numTracks; } catch (eCount) { trackCount = 0; }
        for (var t = 0; t < trackCount; t++) {
            var track = sequence.videoTracks[t];
            var clipCount = 0;
            try { clipCount = track.clips.numItems; } catch (eClips) { clipCount = 0; }
            for (var c = 0; c < clipCount; c++) {
                var clip = track.clips[c];
                var isLayer = false;
                try { isLayer = clip.isAdjustmentLayer() === true; } catch (eLayer) { isLayer = false; }
                if (isLayer) return clip;
            }
        }
        return null;
    }

    function sequenceIdSet(project) {
        var ids = {};
        var count = 0;
        try { count = project.sequences.numSequences; } catch (eCount) { count = 0; }
        for (var i = 0; i < count; i++) {
            try { ids[String(project.sequences[i].sequenceID)] = true; } catch (eId) {}
        }
        return ids;
    }

    function findImportedDonorSequence(project, existingIds, expectedUid) {
        var fallback = null;
        var count = 0;
        try { count = project.sequences.numSequences; } catch (eCount) { count = 0; }
        for (var i = 0; i < count; i++) {
            var sequence = project.sequences[i];
            var id = "";
            try { id = String(sequence.sequenceID); } catch (eId) { id = ""; }
            if (existingIds[id]) continue;
            if (!sequenceHasAdjustmentLayer(sequence)) continue;
            var name = "";
            try { name = String(sequence.name); } catch (eName) { name = ""; }
            if (name === DONOR_SEQUENCE_NAME) return sequence;
            if (!fallback) fallback = sequence;
        }
        if (fallback) return fallback;
        // Re-importing the same format does not create a second sequence;
        // match the exact UID instead of falling back to an older donor.
        if (expectedUid) {
            var existing = findSequenceByUid(project, expectedUid);
            if (existing && sequenceHasAdjustmentLayer(existing)) return existing;
        }
        return null;
    }

    function resolveDonorTemplate(hint) {
        var candidates = [];
        if (hint) candidates.push(String(hint));
        try {
            var hostFile = new File($.fileName);
            if (hostFile && hostFile.parent) {
                candidates.push(hostFile.parent.fsName + "/" + DONOR_TEMPLATE_NAME);
            }
        } catch (ePath) {}
        for (var i = 0; i < candidates.length; i++) {
            try {
                var file = new File(candidates[i]);
                if (file.exists) return file;
            } catch (eFile) {}
        }
        return null;
    }

    // The donor must use the sequence's frame rate. Otherwise item marks are
    // quantized to the donor rate and cannot reach the clip's exact end on
    // sequences with another rate.
    function rateTicksOf(sequence) {
        var ticks = NaN;
        try { ticks = parseFloat(String(sequence.getSettings().videoFrameRate.ticks)); } catch (e) {}
        if (!isFinite(ticks) || ticks <= 0) ticks = parseFloat(DONOR_BASE_RATE_TICKS);
        return ticks;
    }

    // Trim points can sit between the sequence's frame boundaries (for example
    // a 60 fps source trimmed inside a 23.976 sequence). Premiere snaps clips
    // it is given to the sequence grid, so a layer inserted at such a time no
    // longer matches the exact tick range it was asked to cover. Jobs are
    // widened to whole frames here so placement can be verified exactly.
    function snapTicks(value, frameTicks, roundUp) {
        if (!isFinite(value) || !isFinite(frameTicks) || frameTicks <= 0) return value;
        var frames = value / frameTicks;
        var nearest = Math.round(frames);
        if (Math.abs(frames - nearest) < 0.000001) return Math.round(nearest * frameTicks);
        return Math.round((roundUp ? Math.ceil(frames) : Math.floor(frames)) * frameTicks);
    }

    function sequenceFrameSize(sequence) {
        var w = 1920;
        var h = 1080;
        try {
            var sw = parseInt(sequence.frameSizeHorizontal, 10);
            if (isFinite(sw) && sw > 0) w = sw;
        } catch (eW) {}
        try {
            var sh = parseInt(sequence.frameSizeVertical, 10);
            if (isFinite(sh) && sh > 0) h = sh;
        } catch (eH) {}
        return { width: w, height: h, key: w + "x" + h };
    }

    function donorUidFor(rateTicks, width, height) {
        var hex = Math.round(rateTicks).toString(16);
        while (hex.length < 12) hex = "0" + hex;
        var wHex = (Math.round(width || 1920) & 0xFFFF).toString(16);
        while (wHex.length < 4) wHex = "0" + wHex;
        var hHex = (Math.round(height || 1080) & 0xFFFF).toString(16);
        while (hHex.length < 4) hHex = "0" + hHex;
        // The leading "a1c1" is the donor layout version. Bumping it keeps
        // sequences imported by older builds from being treated as current.
        return "a1c1" + wHex + "-" + hHex + "-4000-8000-" + hex;
    }

    // Deterministic 32-bit hash (FNV-1a). ExtendScript has no crypto, so the
    // per-format layer GUIDs are derived from this instead of SHA-1.
    function donorHash32(text) {
        var h = 0x811c9dc5;
        for (var i = 0; i < text.length; i++) {
            h ^= text.charCodeAt(i);
            h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
        }
        return h >>> 0;
    }

    function donorLayerGuids(rateTicks, width, height) {
        var seed = "openClickLayer|" + Math.round(rateTicks) + "|" +
            Math.round(width || 1920) + "x" + Math.round(height || 1080);
        var guids = [];
        for (var g = 0; g < DONOR_LAYER_GUIDS.length; g++) {
            var parts = [];
            for (var p = 0; p < 4; p++) {
                var hex = donorHash32(seed + "|" + g + "|" + p).toString(16);
                while (hex.length < 8) hex = "0" + hex;
                parts.push(hex);
            }
            var variant = ((parseInt(parts[2].charAt(0), 16) & 0x3) | 0x8).toString(16);
            guids.push(
                parts[0] + "-" + parts[1].slice(0, 4) + "-5" + parts[1].slice(4, 7) + "-" +
                variant + parts[2].slice(1, 4) + "-" + parts[2].slice(4) + parts[3]
            );
        }
        return guids;
    }

    // Premiere projects use gzip. Stored DEFLATE blocks need no external
    // compressor and keep the generated project readable by Premiere.
    function gzipProject(xml) {
        var bytes = unescape(encodeURIComponent(xml));
        function word(n) { return String.fromCharCode(n & 255, (n >>> 8) & 255); }
        function dword(n) { return word(n) + word(n >>> 16); }
        var table = [], crc = -1;
        for (var i = 0; i < 256; i++) {
            var v = i;
            for (var bit = 0; bit < 8; bit++) v = (v >>> 1) ^ ((v & 1) ? 0xedb88320 : 0);
            table.push(v);
        }
        for (var j = 0; j < bytes.length; j++) {
            crc = (crc >>> 8) ^ table[(crc ^ bytes.charCodeAt(j)) & 255];
        }
        var data = String.fromCharCode(31, 139, 8, 0, 0, 0, 0, 0, 0, 255);
        for (var offset = 0; offset < bytes.length; offset += 65535) {
            var block = bytes.substr(offset, 65535);
            data += String.fromCharCode(offset + block.length === bytes.length ? 1 : 0) +
                word(block.length) + word(~block.length) + block;
        }
        return data + dword(~crc) + dword(bytes.length);
    }

    // Premiere 25.x reads project schema 43. The 26.x template also
    // omits the legacy project video/audio defaults required by 25.x.
    function donorForPremiere25(text, width, height, ticks) {
        return text.replace(/(<Project ObjectID="1"[^>]* Version=")45"/, function (_, prefix) { return prefix + '43"'; })
            .replace(/(<VideoSettings ObjectID="[^"]+"[^>]* Version=")10">\s*<\/VideoSettings>/g,
                function (_, prefix) { return prefix + '9"><FrameRate>' + ticks + '</FrameRate><FrameSize>0,0,' +
                width + ',' + height + '</FrameSize><PixelAspectRatio>1,1</PixelAspectRatio>' +
                '<MaximumBitDepth>false</MaximumBitDepth></VideoSettings>'; })
            .replace(/(<AudioSettings ObjectID="[^"]+"[^>]* Version=")8">\s*<\/AudioSettings>/g,
                function (_, prefix) { return prefix + '7"><ChannelType>1</ChannelType><FrameRate>5760000</FrameRate></AudioSettings>'; });
    }

    function buildDonorFile(template, rateTicks, uid, width, height, compressed) {
        var text = "";
        try {
            template.encoding = "UTF-8";
            if (!template.open("r")) return null;
            text = template.read();
        } catch (eRead) {
            try { template.close(); } catch (eClose) {}
            return null;
        }
        try { template.close(); } catch (eClose2) {}
        if (!text) return null;

        var wStr = String(Math.round(width || 1920));
        var hStr = String(Math.round(height || 1080));
        text = text.split(DONOR_BASE_RATE_TICKS).join(String(Math.round(rateTicks)));
        text = text.split(DONOR_BASE_UID).join(uid);
        var layerGuids = donorLayerGuids(rateTicks, width, height);
        for (var g = 0; g < DONOR_LAYER_GUIDS.length; g++) {
            text = text.split(DONOR_LAYER_GUIDS[g]).join(layerGuids[g]);
        }
        text = text.split("<MZ.Sequence.PreviewFrameSizeWidth>1920</MZ.Sequence.PreviewFrameSizeWidth>")
                   .join("<MZ.Sequence.PreviewFrameSizeWidth>" + wStr + "</MZ.Sequence.PreviewFrameSizeWidth>");
        text = text.split("<MZ.Sequence.PreviewFrameSizeHeight>1080</MZ.Sequence.PreviewFrameSizeHeight>")
                   .join("<MZ.Sequence.PreviewFrameSizeHeight>" + hStr + "</MZ.Sequence.PreviewFrameSizeHeight>");
        text = text.split("<FrameRect>0,0,1920,1080</FrameRect>")
                   .join("<FrameRect>0,0," + wStr + "," + hStr + "</FrameRect>");

        // Try the system temp folder first, then the user's AppData folder.
        // Each folder gets a fixed name first and a unique name second, in
        // case a previous copy is still held open or is read-only.
        if (parseInt(app.version, 10) === 25) {
            text = donorForPremiere25(text, wStr, hStr, Math.round(rateTicks));
        }
        if (compressed) text = gzipProject(text);
        var folders = donorFolders();
        var baseName = (compressed ? "alc-gzip-" : "alc-donor-") + Math.round(rateTicks) + "-" + wStr + "x" + hStr;
        for (var f = 0; f < folders.length; f++) {
            var names = [baseName + ".prproj", baseName + "-" + (new Date().getTime()) + ".prproj"];
            for (var n = 0; n < names.length; n++) {
                var written = writeDonorFile(folders[f] + "/" + names[n], text, compressed);
                if (written) return written;
            }
        }
        return null;
    }

    function donorFolders() {
        var list = [];
        try { if (Folder.temp && Folder.temp.exists) list.push(Folder.temp.fsName); } catch (eTemp) {}
        try {
            var appData = new Folder(Folder.userData.fsName + "/openClick");
            if (!appData.exists) appData.create();
            if (appData.exists) list.push(appData.fsName);
        } catch (eAppData) {}
        try {
            var myDocs = new Folder(Folder.myDocuments.fsName + "/openClick");
            if (!myDocs.exists) myDocs.create();
            if (myDocs.exists) list.push(myDocs.fsName);
        } catch (eDocs) {}
        return list;
    }

    function writeDonorFile(path, text, compressed) {
        var outFile = null;
        try {
            outFile = new File(path);
            outFile.encoding = compressed ? "BINARY" : "UTF-8";
            if (!outFile.open("w")) return null;
            var ok = outFile.write(text);
            outFile.close();
            if (ok === false || !outFile.exists || outFile.length <= 0) return null;
            return outFile;
        } catch (eWrite) {
            try { if (outFile) outFile.close(); } catch (eClose) {}
            return null;
        }
    }

    function findSequenceByUid(project, uid) {
        var count = 0;
        try { count = project.sequences.numSequences; } catch (e) { return null; }
        for (var i = 0; i < count; i++) {
            var id = "";
            try { id = String(project.sequences[i].sequenceID); } catch (e2) { id = ""; }
            if (id === uid) return project.sequences[i];
        }
        return null;
    }

    function labelAdjustmentItem(item) {
        try { item.setColorLabel(LAYER_LABEL_MANGO); } catch (eLabel) {}
        return item;
    }

    // Only files and preset data are prepared before a click. Never import,
    // touch item marks, or change the active project during preparation.
    function preparedDonor(template, rate, uid, size) {
        var cache = state();
        var key = uid + "|" + app.version + "|" + template.fsName + "|" +
            String(template.modified) + "|" + template.length;
        var ready = cache.readyDonor;
        if (ready && ready.key === key && ready.file.exists &&
                ready.file.length === ready.length && String(ready.file.modified) === ready.stamp) {
            return ready.file;
        }
        var file = buildDonorFile(template, rate, uid, size.width, size.height, true);
        if (file) cache.readyDonor = { key: key, file: file, length: file.length, stamp: String(file.modified) };
        return file;
    }

    function prepareLayer(donorHint, presetHint) {
        try {
            var sequence = app.project.activeSequence;
            if (!activeSequenceReadable(sequence)) return "waiting";
            var size = sequenceFrameSize(sequence);
            var rate = rateTicksOf(sequence);
            var template = resolveDonorTemplate(donorHint);
            if (template) preparedDonor(template, rate, donorUidFor(rate, size.width, size.height), size);
            loadPreset(presetHint);
            return "ready";
        } catch (e) { return "unavailable"; }
    }

    // A saved hint is only a locator. Verify the actual timeline clip and
    // project item before using it, and never scan the entire project bin.
    function layerHint(project, sequence, uid) {
        if (!project.path || !sequence.sequenceID) return null;
        var key = normalizePath(project.path) + "|" + sequence.sequenceID + "|" + uid;
        var folder = new Folder(Folder.userData.fsName + "/openClick");
        if (!folder.exists && !folder.create()) return null;
        return new File(folder.fsName + "/layer-" + donorHash32(key).toString(16) + ".txt");
    }

    function rememberLayer(project, sequence, item, trackIndex, position) {
        var file;
        try {
            var size = sequenceFrameSize(sequence);
            var uid = donorUidFor(rateTicksOf(sequence), size.width, size.height);
            file = layerHint(project, sequence, uid);
            if (file && file.open("w")) {
                file.write([uid, sequence.sequenceID, item.nodeId, trackIndex, position].join("|"));
            }
        } catch (e) {} finally { try { if (file) file.close(); } catch (ignored) {} }
    }

    function savedLayer(project, sequence, uid) {
        var file;
        try {
            file = layerHint(project, sequence, uid);
            if (!file || !file.exists || file.length > 512 || !file.open("r")) return null;
            var fields = file.read().split("|");
            if (fields.length !== 5 || fields[0] !== uid || fields[1] !== String(sequence.sequenceID)) return null;
            var track = sequence.videoTracks[Number(fields[3])];
            var clip = getClipAt(track, Number(fields[4]));
            if (clip && clip.isAdjustmentLayer() === true && clip.projectItem &&
                    String(clip.projectItem.nodeId) === fields[2]) return clip.projectItem;
        } catch (e) {} finally { try { if (file) file.close(); } catch (ignored) {} }
        return null;
    }

    function acquireAdjustmentItem(project, sequence, donorHint) {
        var cache = state();
        var projectPath = normalizePath(project.path);
        var rateTicks = rateTicksOf(sequence);
        var fSize = sequenceFrameSize(sequence);
        var uid = donorUidFor(rateTicks, fSize.width, fSize.height);

        if (cache.projectPath === projectPath &&
            String(cache.rateTicks) === String(rateTicks) &&
            String(cache.frameSizeKey || "") === fSize.key &&
            String(cache.layoutVersion || 0) === String(DONOR_LAYOUT_VERSION)) {
            // Reuse the cached item handle: walking the project tree on every
            // click is expensive once a project holds thousands of items.
            var cachedItem = cache.adjustmentItem;
            var cachedId = "";
            if (cachedItem) {
                try { cachedId = String(cachedItem.nodeId); } catch (eCachedId) { cachedId = ""; }
            }
            if (cachedItem && cachedId && cachedId === String(cache.adjustmentNodeId)) {
                return { ok: true, item: labelAdjustmentItem(cachedItem), importedSequenceItem: null };
            }
            // The donor sequence holds exactly one layer clip, so re-reading it
            // is a cheap, reliable way to recover a lost handle.
            var cachedSequence = findSequenceById(project, cache.donorSequenceId);
            if (cachedSequence) {
                var cachedLayer = findAdjustmentClip(cachedSequence);
                if (cachedLayer) {
                    var recovered = null;
                    try { recovered = cachedLayer.projectItem; } catch (eRecovered) { recovered = null; }
                    if (recovered) {
                        cache.adjustmentItem = recovered;
                        cache.adjustmentNodeId = String(recovered.nodeId);
                        return { ok: true, item: labelAdjustmentItem(recovered), importedSequenceItem: null };
                    }
                }
            }
            cache.adjustmentNodeId = "";
            cache.donorSequenceId = "";
            cache.adjustmentItem = null;
        }

        var saved = savedLayer(project, sequence, uid);
        if (saved) {
            cache.projectPath = projectPath;
            cache.rateTicks = String(rateTicks);
            cache.frameSizeKey = fSize.key;
            cache.layoutVersion = DONOR_LAYOUT_VERSION;
            cache.adjustmentNodeId = String(saved.nodeId);
            cache.adjustmentItem = saved;
            cache.donorSequenceId = "";
            diagLog("ACQUIRE reused saved layer");
            return { ok: true, item: saved, importedSequenceItem: null };
        }
        var donorSequence = findSequenceByUid(project, uid);
        if (donorSequence && !sequenceHasAdjustmentLayer(donorSequence)) {
            donorSequence = null;
        }

        var imported = false;
        if (!donorSequence) {
            var template = resolveDonorTemplate(donorHint);
            if (!template) {
                return { ok: false, code: "DONOR_MISSING", message: "The adjustment layer source is missing. Reinstall the extension." };
            }
            var beforeCount = project.sequences.numSequences;
            var existingIds = sequenceIdSet(project);
            for (var attempt = 0; attempt < 2 && !donorSequence; attempt++) {
                try {
                    var donorFile = attempt === 0 ? preparedDonor(template, rateTicks, uid, fSize) :
                        buildDonorFile(template, rateTicks, uid, fSize.width, fSize.height, false);
                    if (!donorFile) continue;
                    var importStart = new Date().getTime();
                    var result = project.importSequences(donorFile.fsName, [uid]);
                    diagLog("IMPORT ms=" + (new Date().getTime() - importStart) + " version=" + app.version + " attempt=" + attempt +
                        " result=" + result + " sequences=" + beforeCount + "->" + project.sequences.numSequences);
                } catch (eImport) {
                    diagLog("IMPORT attempt=" + attempt + " " + diagError(eImport));
                }
                donorSequence = findImportedDonorSequence(project, existingIds, uid);
                // Never retry after Premiere has already added a sequence.
                if (project.sequences.numSequences > beforeCount) break;
            }
            if (!donorSequence) {
                return { ok: false, code: "DONOR_IMPORT_FAILED", message: "Premiere could not import the adjustment layer source." };
            }
            imported = !existingIds[String(donorSequence.sequenceID)];
        }

        var layerClip = findAdjustmentClip(donorSequence);
        if (!layerClip) {
            return { ok: false, code: "NO_ADJUSTMENT_ITEM", message: "The layer source is unavailable. Reinstall the extension." };
        }

        var item = null;
        try { item = layerClip.projectItem; } catch (eItem) { item = null; }
        if (!item) {
            var itemNodeId = "";
            try { itemNodeId = String(layerClip.projectItem.nodeId); } catch (eNode) { itemNodeId = ""; }
            // Last resort for builds that do not expose a clip's project item
            // directly: search the donor sequence item's containing bin first.
            if (itemNodeId) {
                item = findProjectItemInSequences(project, itemNodeId);
                if (!item) item = findProjectItemByNodeId(project.rootItem, itemNodeId);
            }
        }
        if (!item) {
            return { ok: false, code: "NO_ADJUSTMENT_ITEM", message: "The layer source is unavailable. Reinstall the extension." };
        }

        var diagItemName = "";
        var diagItemNode = "";
        try { diagItemName = String(item.name); } catch (eDiagName) {}
        try { diagItemNode = String(item.nodeId); } catch (eDiagNode) {}
        diagLog("ACQUIRE sequence=\"" + String(sequence.name) + "\" id=" + String(sequence.sequenceID) +
            " rate=" + rateTicks + " size=" + fSize.key +
            " item=\"" + diagItemName + "\" node=" + diagItemNode +
            " imported=" + (imported ? "yes" : "no"));

        var sequenceItem = null;
        try { sequenceItem = donorSequence.projectItem; } catch (eSeqItem) { sequenceItem = null; }

        cache.projectPath = projectPath;
        cache.rateTicks = String(rateTicks);
        cache.frameSizeKey = fSize.key;
        cache.layoutVersion = DONOR_LAYOUT_VERSION;
        cache.adjustmentNodeId = String(item.nodeId);
        cache.adjustmentItem = item;
        cache.donorSequenceId = "";
        try { cache.donorSequenceId = String(donorSequence.sequenceID); } catch (eDonorId) { cache.donorSequenceId = ""; }

        return {
            ok: true,
            item: labelAdjustmentItem(item),
            importedSequenceItem: imported ? sequenceItem : null
        };
    }

    function deleteProjectItem(project, item) {
        if (!item) return false;
        var holder = null;
        try {
            holder = project.rootItem.createBin("al-temp-" + (new Date().getTime()));
        } catch (eCreate) {
            holder = null;
        }
        if (!holder) return false;
        var moved = false;
        try {
            item.moveBin(holder);
            moved = true;
        } catch (eMove) {
            try { holder.deleteBin(); } catch (eCleanup) {}
            return false;
        }
        if (!moved) return false;
        try {
            holder.deleteBin();
            return true;
        } catch (eDelete) {
            return false;
        }
    }

    function addVideoTrack(sequence) {
        var before = 0;
        try { before = sequence.videoTracks.numTracks; } catch (eBefore) { return false; }
        try {
            app.enableQE();
            var qeSequence = qe.project.getActiveSequence();
            if (!qeSequence) return false;
            var audioCount = 0;
            try { audioCount = sequence.audioTracks.numTracks; } catch (eAudio) { audioCount = 0; }
            qeSequence.addTracks(1, before, 0, 1, audioCount, 0, 0);
        } catch (eAdd) {
            return false;
        }
        var after = 0;
        try { after = sequence.videoTracks.numTracks; } catch (eAfter) { return false; }
        return after > before;
    }

    // `guess` is the index of the inserted layer from the timeline index. When
    // it is correct this reads a single clip instead of scanning the track; the
    // linear scan remains as a correctness fallback.
    function findInsertedLayer(track, startTicks, endTicks, guess) {
        var position = locateLayerAt(track, startTicks, endTicks, guess);
        if (position >= 0) {
            var found = getClipAt(track, position);
            var foundIsLayer = false;
            try { foundIsLayer = found.isAdjustmentLayer() === true; } catch (eFound) { foundIsLayer = false; }
            if (foundIsLayer) return found;
        }
        var count = 0;
        try { count = track.clips.numItems; } catch (eCount) { return null; }
        for (var i = 0; i < count; i++) {
            var clip = track.clips[i];
            var isLayer = false;
            try { isLayer = clip.isAdjustmentLayer() === true; } catch (eLayer) { isLayer = false; }
            if (!isLayer) continue;
            var clipStart = ticksOf(clip.start);
            var clipEnd = ticksOf(clip.end);
            if (clipStart === startTicks && clipEnd === endTicks) return clip;
        }
        return null;
    }

    function rollbackLayer(track, startTicks, endTicks, timeline, trackIndex) {
        // With the timeline index the layer is at the slot before the first
        // later start; touching it directly avoids a full track scan on every
        // failure path.
        var entry = (timeline && typeof trackIndex === "number") ? indexTrack(timeline, trackIndex) : null;
        if (entry) {
            var guess = 0;
            while (guess < entry.ranges.length && entry.ranges[guess].start < startTicks) guess++;
            var candidate = getClipAt(track, guess);
            if (candidate && clipRangeMatches(candidate, startTicks, endTicks)) {
                var candidateIsLayer = false;
                try { candidateIsLayer = candidate.isAdjustmentLayer() === true; } catch (eCandidate) { candidateIsLayer = false; }
                if (candidateIsLayer) {
                    try {
                        candidate.remove(0, 0);
                        dropTrackIndex(timeline, trackIndex);
                        return true;
                    } catch (eRemoveTargeted) {
                        dropTrackIndex(timeline, trackIndex);
                        return false;
                    }
                }
            }
            dropTrackIndex(timeline, trackIndex);
        }

        var count = 0;
        try { count = track.clips.numItems; } catch (eCount) { return false; }
        for (var i = 0; i < count; i++) {
            var clip = track.clips[i];
            var isLayer = false;
            try { isLayer = clip.isAdjustmentLayer() === true; } catch (eLayer) { isLayer = false; }
            if (!isLayer) continue;
            var clipStart = ticksOf(clip.start);
            var clipEnd = ticksOf(clip.end);
            if (clipStart < endTicks && clipEnd > startTicks) {
                try {
                    clip.remove(0, 0);
                    dropTrackIndex(timeline, trackIndex);
                    return true;
                } catch (eRemove) {
                    return false;
                }
            }
        }
        return false;
    }

    // QE track items interleave empty gaps, so the inserted clip has to be
    // found by type and exact tick range rather than by a fixed index. The
    // caller passes the active sequence once per run instead of re-fetching it
    // for every lookup.
    function findQeClipItem(trackIndex, startTicks, endTicks, qeSequence, isAudio, tolerance) {
        if (typeof qe === "undefined" || !qe) return null;
        if (!qeSequence) {
            try { qeSequence = qe.project.getActiveSequence(); } catch (eSeq) { qeSequence = null; }
        }
        if (!qeSequence) return null;
        var qeTrack = null;
        try {
            qeTrack = isAudio ? qeSequence.getAudioTrackAt(trackIndex) : qeSequence.getVideoTrackAt(trackIndex);
        } catch (eTrack) { qeTrack = null; }
        if (!qeTrack) return null;

        var count = 0;
        try { count = qeTrack.numItems; } catch (eCount) { return null; }
        var best = null;
        var bestScore = Infinity;
        var maxTol = tolerance && tolerance > 10 ? tolerance : 10;
        for (var i = 0; i < count; i++) {
            var item = null;
            try { item = qeTrack.getItemAt(i); } catch (eItem) { item = null; }
            if (!item) continue;
            var type = "";
            try { type = String(item.type); } catch (eType) { continue; }
            if (type === "Empty") continue;
            var itemStart = NaN;
            var itemEnd = NaN;
            try {
                itemStart = ticksOf(item.start);
                itemEnd = ticksOf(item.end);
            } catch (eTime) {
                continue;
            }
            var dStart = Math.abs(itemStart - startTicks);
            var dEnd = Math.abs(itemEnd - endTicks);
            if (dStart <= 10 && dEnd <= 10) return item;
            if (dStart <= maxTol && dEnd <= maxTol) {
                var score = dStart + dEnd;
                if (score < bestScore) {
                    bestScore = score;
                    best = item;
                }
            }
        }
        return best;
    }

    // ---------------------------------------------------------------------
    // Preset support
    //
    // The preset file (Transform(openClick).prfpset) is read every time the
    // button is clicked, so whatever is saved in that file is what every new
    // adjustment layer receives. The file stores the effect's match name
    // (AE.ADBE Geometry2 = the current Transform effect) and every parameter
    // value. Premiere has two effects called "Transform" (the current one and
    // the legacy AE.ADBE Geometry), so the effect is verified by match name,
    // not by display name.
    // ---------------------------------------------------------------------

    var PRESET_FILE_NAME = "Transform(openClick).prfpset";
    var BASE_COMPONENTS = { "AE.ADBE Opacity": true, "AE.ADBE Motion": true };

    // Labels used when the preset stores a parameter without a name (Premiere
    // omits names for checkbox parameters). Keyed by match name, then
    // ParameterID. Only used when index matching is not possible.
    var UNNAMED_PARAM_LABELS = {
        "AE.ADBE Geometry2": { "4": "scale width", "9": "use composition's shutter angle", "11": "uniform scale" },
        "AE.ADBE Geometry": { "4": "scale width", "9": "use composition's shutter angle", "11": "uniform scale" }
    };

    function xmlText(block, tag) {
        var match = new RegExp("<" + tag + ">([\\s\\S]*?)</" + tag + ">").exec(block);
        if (!match) return null;
        return match[1]
            .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
            .replace(/&quot;/g, "\"").replace(/&apos;/g, "'")
            .replace(/&amp;/g, "&");
    }

    function objectBlock(text, objectId) {
        var re = new RegExp("<(\\w+) ObjectID=\"" + objectId + "\"[^>]*>([\\s\\S]*?)</\\1>");
        var match = re.exec(text);
        return match ? match[2] : null;
    }

    function parsePresetValue(raw) {
        var value = String(raw);
        if (value === "true") return true;
        if (value === "false") return false;
        if (value.indexOf(":") >= 0) {
            var parts = value.split(":");
            var point = [];
            for (var i = 0; i < parts.length; i++) point.push(parseFloat(parts[i]));
            return point;
        }
        var number = parseFloat(value);
        return isFinite(number) ? number : null;
    }

    function normalizeLabel(name) {
        return String(name || "")
            .replace(/[\u2018\u2019\u02BC`]/g, "'")
            .replace(/^\s+|\s+$/g, "")
            .toLowerCase();
    }

    function resolvePresetFile(hint) {
        var candidates = [];
        if (hint) candidates.push(String(hint));
        try {
            var hostFile = new File($.fileName);
            if (hostFile && hostFile.parent) {
                candidates.push(hostFile.parent.parent.fsName + "/presets/" + PRESET_FILE_NAME);
                candidates.push(hostFile.parent.fsName + "/" + PRESET_FILE_NAME);
            }
        } catch (ePath) {}
        for (var i = 0; i < candidates.length; i++) {
            try {
                var file = new File(candidates[i]);
                if (file.exists) return file;
            } catch (eFile) {}
        }
        return null;
    }

    function loadPreset(hint) {
        var file = resolvePresetFile(hint);
        if (!file) return null;
        var modified = "";
        try { modified = String(file.modified.getTime()); } catch (eModified) { modified = ""; }
        var filePath = "";
        try { filePath = String(file.fsName); } catch (ePath) { filePath = String(file); }

        // The preset only changes when the file is edited; parsing its XML on
        // every click was wasted work.
        var cache = state();
        var cacheKey = filePath + "|" + modified;
        if (cache.presetKey === cacheKey && cache.preset) return cache.preset;

        var text = "";
        try {
            file.encoding = "UTF-8";
            if (!file.open("r")) return null;
            text = file.read();
        } catch (eRead) {
            try { file.close(); } catch (eClose) {}
            return null;
        }
        try { file.close(); } catch (eClose2) {}
        if (!text) return null;

        var matchName = xmlText(text, "FilterMatchName");
        if (!matchName) return null;

        var componentMatch = /<VideoFilterComponent [^>]*>([\s\S]*?)<\/VideoFilterComponent>/.exec(text);
        if (!componentMatch) return null;
        var componentBlock = componentMatch[1];
        var displayName = xmlText(componentBlock, "DisplayName") || "";

        var params = [];
        var paramRe = /<Param Index="(\d+)" ObjectRef="(\d+)"\/>/g;
        var paramMatch;
        while ((paramMatch = paramRe.exec(componentBlock)) !== null) {
            var block = objectBlock(text, paramMatch[2]);
            if (!block) continue;
            var startKey = xmlText(block, "StartKeyframe");
            if (startKey === null) continue;
            var fields = startKey.split(",");
            if (fields.length < 2) continue;
            var parameterId = xmlText(block, "ParameterID") || "";
            var name = xmlText(block, "Name");
            if (name === null || normalizeLabel(name) === "") {
                var labels = UNNAMED_PARAM_LABELS[matchName];
                name = (labels && labels[parameterId]) || "";
            }
            params.push({
                index: parseInt(paramMatch[1], 10),
                id: parameterId,
                name: name,
                value: parsePresetValue(fields[1])
            });
        }
        params.sort(function (a, b) { return a.index - b.index; });
        if (params.length === 0) return null;

        var preset = { matchName: matchName, displayName: displayName, params: params, modified: modified };
        cache.presetKey = cacheKey;
        cache.preset = preset;
        return preset;
    }

    function valuesEqual(a, b) {
        if (a === null || a === undefined || b === null || b === undefined) return false;
        if (typeof a === "boolean" || typeof b === "boolean") {
            return String(a) === String(b);
        }
        if (a instanceof Array || b instanceof Array) {
            if (!(a instanceof Array) || !(b instanceof Array)) return false;
            if (a.length !== b.length) return false;
            for (var i = 0; i < a.length; i++) {
                if (Math.abs(Number(a[i]) - Number(b[i])) > 0.0001) return false;
            }
            return true;
        }
        return Math.abs(Number(a) - Number(b)) <= 0.0001;
    }

    // The effect that the last addVideoEffect call created: the fresh layer
    // only carries Opacity and Motion, so it is the last other component.
    function findAddedComponent(track, startTicks, endTicks, position) {
        var clip = findInsertedLayer(track, startTicks, endTicks, position);
        if (!clip) return null;
        var components = null;
        try { components = clip.components; } catch (eComponents) { return null; }
        if (!components) return null;
        var count = 0;
        try { count = components.numItems; } catch (eCount) { return null; }
        for (var i = count - 1; i >= 0; i--) {
            var component = components[i];
            var matchName = "";
            try { matchName = String(component.matchName); } catch (eMatch) { matchName = ""; }
            if (!BASE_COMPONENTS[matchName]) return { component: component, matchName: matchName };
        }
        return null;
    }

    function presetEffectCandidates(preset) {
        var names = [];
        var seen = {};
        function add(name) {
            if (!name || seen[name]) return;
            seen[name] = true;
            names.push(name);
        }
        add(preset.matchName);
        add(preset.matchName.replace(/^AE\./, ""));
        add(preset.displayName);
        add("Transform");

        var candidates = [];
        for (var i = 0; i < names.length; i++) {
            var effect = null;
            try { effect = qe.project.getVideoEffectByName(names[i]); } catch (eEffect) { effect = null; }
            if (!effect) continue;
            // Some QE builds expose the match name on the effect object; skip
            // ones that are clearly the wrong variant before touching the clip.
            var reported = "";
            try { reported = String(effect.matchName || ""); } catch (eReported) { reported = ""; }
            if (reported && reported !== preset.matchName &&
                ("AE." + reported) !== preset.matchName) {
                candidates.push({ effect: effect, lookup: names[i], preferred: false });
                continue;
            }
            candidates.push({ effect: effect, lookup: names[i], preferred: true });
        }
        candidates.sort(function (a, b) { return (b.preferred ? 1 : 0) - (a.preferred ? 1 : 0); });
        return candidates;
    }

    function writePresetValues(component, preset) {
        var properties = null;
        try { properties = component.properties; } catch (eProps) { return false; }
        if (!properties) return false;
        var count = 0;
        try { count = properties.numItems; } catch (eCount) { return false; }

        var list = [];
        for (var p = 0; p < count; p++) list.push(properties[p]);

        // Same parameter count: map by position (works in every UI language).
        // Otherwise fall back to matching by name.
        var byIndex = count === preset.params.length;
        var byName = {};
        if (!byIndex) {
            for (var q = 0; q < list.length; q++) {
                var label = "";
                try { label = normalizeLabel(list[q].displayName); } catch (eLabel) { label = ""; }
                if (label && !byName[label]) byName[label] = list[q];
            }
        }

        var applied = 0;
        for (var i = 0; i < preset.params.length; i++) {
            var wanted = preset.params[i];
            if (wanted.value === null) continue;
            var property = byIndex ? list[i] : byName[normalizeLabel(wanted.name)];
            if (!property) continue;

            var current = null;
            try { current = property.getValue(); } catch (eGet) { current = null; }
            if (!valuesEqual(current, wanted.value)) {
                try {
                    property.setValue(wanted.value, true);
                } catch (eSet) {
                    return false;
                }
                try { current = property.getValue(); } catch (eGet2) { current = null; }
                if (!valuesEqual(current, wanted.value)) return false;
            }
            applied++;
        }
        return applied > 0;
    }

    function propertyCount(component) {
        var count = 0;
        try { count = component.properties.numItems; } catch (eCount) { return 0; }
        return count;
    }

    // Adds the preset's effect to the freshly placed layer and writes every
    // parameter stored in the preset. Premiere has two effects called
    // "Transform" (the current AE.ADBE Geometry2 and the legacy
    // AE.ADBE Geometry) and its QE lookup only returns the legacy one. The two
    // expose the same controls, so a legacy variant with the preset's exact
    // parameter set is accepted in place instead of deleting and re-adding the
    // layer, which made the timeline flicker. Returns { ok, exact } where exact
    // means the effect match name equals the preset's.
    function applyLayerPreset(preset, trackIndex, track, startTicks, endTicks, replaceLayer, layerPosition) {
        try { app.enableQE(); } catch (eEnable) { return { ok: false }; }

        var qeSequence = null;
        try { qeSequence = qe.project.getActiveSequence(); } catch (eQeSequence) { qeSequence = null; }

        // Remember which lookup produced a working effect so later clicks go
        // straight to it instead of probing every name again.
        var cache = state();
        var cacheKey = preset.matchName + "|" + preset.params.length + "|" + preset.modified;
        var cachedLookup = cache.effectCacheKey === cacheKey ? cache.effectLookup : "";

        var candidates = [];
        if (cachedLookup) {
            var cachedEffect = null;
            try { cachedEffect = qe.project.getVideoEffectByName(cachedLookup); } catch (eCachedEffect) { cachedEffect = null; }
            if (cachedEffect) candidates.push({ effect: cachedEffect, lookup: cachedLookup, preferred: true });
        }

        function tryCandidates(list) {
            var qeItem = findQeClipItem(trackIndex, startTicks, endTicks, qeSequence);
            for (var c = 0; c < list.length; c++) {
                if (!qeItem) {
                    qeItem = findQeClipItem(trackIndex, startTicks, endTicks, qeSequence);
                    if (!qeItem) return { ok: false };
                }
                try {
                    qeItem.addVideoEffect(list[c].effect);
                } catch (eAdd) {
                    continue;
                }

                var added = findAddedComponent(track, startTicks, endTicks, layerPosition);
                if (!added) {
                    layerPosition = replaceLayer();
                    if (layerPosition < 0) return { ok: false };
                    qeItem = null;
                    continue;
                }

                var exact = added.matchName === preset.matchName;
                var sameEffect = /Geometry/.test(added.matchName) && /Geometry/.test(preset.matchName);
                var sameControls = sameEffect && propertyCount(added.component) === preset.params.length;
                if (!exact && !sameControls) {
                    layerPosition = replaceLayer();
                    if (layerPosition < 0) return { ok: false };
                    qeItem = null;
                    continue;
                }

                if (!writePresetValues(added.component, preset)) {
                    layerPosition = replaceLayer();
                    if (layerPosition < 0) return { ok: false };
                    qeItem = null;
                    continue;
                }
                cache.effectCacheKey = cacheKey;
                cache.effectLookup = list[c].lookup;
                return { ok: true, exact: exact };
            }
            return { ok: false };
        }

        // The cached lookup is just an optimisation; if it stops working (new
        // project, different effect set) fall back to a full lookup once.
        if (candidates.length > 0) {
            var cachedResult = tryCandidates(candidates);
            if (cachedResult.ok) return cachedResult;
        }
        return tryCandidates(presetEffectCandidates(preset));
    }

    // A clip collides only when its range actually intersects the target range.
    // Ranges are half-open, so a clip ending exactly at startTicks (or starting
    // exactly at endTicks) does not block the insertion.
    function isTrackFree(track, startTicks, endTicks, timeline, trackIndex) {
        var locked = false;
        try { locked = track.isLocked() === true; } catch (eLocked) { locked = false; }
        if (locked) return false;

        var entry = (timeline && typeof trackIndex === "number") ? indexTrack(timeline, trackIndex) : null;
        if (entry) {
            var ranges = entry.ranges;
            for (var r = 0; r < ranges.length; r++) {
                if (ranges[r].start < endTicks && ranges[r].end > startTicks) return false;
            }
            return true;
        }

        var count = 0;
        try { count = track.clips.numItems; } catch (eCount) { count = 0; }
        for (var i = 0; i < count; i++) {
            var clipStart = ticksOf(track.clips[i].start);
            var clipEnd = ticksOf(track.clips[i].end);
            if (clipStart < endTicks && clipEnd > startTicks) return false;
        }
        return true;
    }

    function createAdjustmentLayer(donorHint, combined, presetHint, skipPreset, searchAction) {
        var insertedLayers = [];
        var trackAdded = false;
        var usedLegacyTransform = false;
        var timeline = null;
        var acquired = null;

        function cleanupDonor(project) {
            if (acquired && acquired.importedSequenceItem && project) {
                try { deleteProjectItem(project, acquired.importedSequenceItem); } catch (eCleanup) {}
                acquired.importedSequenceItem = null;
            }
        }

        function restoreInserted() {
            var restored = true;
            for (var k = insertedLayers.length - 1; k >= 0; k--) {
                var record = insertedLayers[k];
                if (!rollbackLayer(record.track, record.startTicks, record.endTicks, timeline, record.trackIndex)) restored = false;
            }
            insertedLayers = [];
            return restored;
        }

        function fail(code, base) {
            diagLog("RESULT FAIL " + code + " (" + base + ")");
            cleanupDonor(project);
            var restored = restoreInserted();
            if (!restored) return response(false, code, base + " Check the timeline.");
            if (trackAdded) return response(false, code, base + " An empty video track was added.");
            return response(false, code, base + " Nothing was changed.");
        }

        try {
            var project = null;
            try { project = app.project; } catch (eProject) { project = null; }
            if (!project) {
                return response(false, "NO_PROJECT", "Open a project first.");
            }

            var version = 0;
            try { version = parseFloat(app.version); } catch (eVersion) { version = 0; }
            if (version && version < 22) {
                return response(false, "UNSUPPORTED_VERSION", "This version of Premiere Pro is not supported.");
            }

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eSequence) { sequence = null; }
            if (!activeSequenceReadable(sequence)) {
                return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");
            }

            timeline = buildTimelineIndex(sequence);

            var selection = selectionItems(sequence);
            var jobs = [];
            if (selection.length === 0) {
                var playheadTicks = NaN;
                try { playheadTicks = ticksOf(sequence.getPlayerPosition()); } catch (ePos) { playheadTicks = NaN; }
                if (!isFinite(playheadTicks) || playheadTicks < 0) playheadTicks = 0;

                // Match the clip under the playhead on the active sequence. If
                // there is no clip there, keep the existing 5-second fallback.
                var underPlayhead = videoClipUnderPlayhead(sequence, playheadTicks);
                if (underPlayhead) {
                    jobs.push({
                        trackIndex: underPlayhead.trackIndex,
                        startTicks: underPlayhead.startTicks,
                        endTicks: underPlayhead.endTicks,
                        durationTicks: underPlayhead.endTicks - underPlayhead.startTicks
                    });
                } else {
                    var fiveSecTicks = Math.round(5 * TICKS_PER_SECOND);
                    jobs.push({
                        trackIndex: -1,
                        startTicks: playheadTicks,
                        endTicks: playheadTicks + fiveSecTicks,
                        durationTicks: fiveSecTicks
                    });
                }
            } else {
                var videoSelection = videoItemsOf(selection);
                var audioOnlySelection = videoSelection.length === 0 ? audioItemsOf(selection) : [];
                if (videoSelection.length === 0 && audioOnlySelection.length === 0) {
                    return response(false, "NOT_CLIP", "Select a video or audio clip first.");
                }

                var targetItems = videoSelection.length > 0 ? videoSelection : audioOnlySelection;
                var map = videoSelection.length > 0
                    ? selectedVideoMap(sequence, targetItems)
                    : selectedAudioMap(sequence, targetItems);
                var seen = {};
                for (var s = 0; s < targetItems.length; s++) {
                    var selectedNodeId = "";
                    try { selectedNodeId = String(targetItems[s].nodeId); } catch (eSelectedId) { selectedNodeId = ""; }
                    if (selectedNodeId && seen[selectedNodeId]) continue;
                    if (selectedNodeId) seen[selectedNodeId] = true;

                    var entry = map[selectedNodeId];
                    if (!entry) {
                        return response(false, "NOT_CLIP", "Select clips from the timeline and try again.");
                    }

                    var startTicks = ticksOf(entry.clip.start);
                    var endTicks = ticksOf(entry.clip.end);
                    var durationTicks = endTicks - startTicks;
                    if (!isFinite(startTicks) || !isFinite(endTicks) || durationTicks <= 0) {
                        return response(false, "UNREADABLE_TIMING", "Could not read a selected clip's timing. Nothing was changed.");
                    }

                    jobs.push({
                        trackIndex: videoSelection.length > 0 ? entry.trackIndex : -1,
                        startTicks: startTicks,
                        endTicks: endTicks,
                        durationTicks: durationTicks
                    });
                }
                if (jobs.length === 0) {
                    return response(false, "NOT_CLIP", "Select a video or audio clip first.");
                }
            }

            // Snap every job to whole sequence frames. Off-grid clip edges
            // would otherwise make Premiere move the inserted layer and the
            // exact-range check below would reject a correct placement.
            var jobFrameTicks = rateTicksOf(sequence);
            for (var q = 0; q < jobs.length; q++) {
                var gridStart = snapTicks(jobs[q].startTicks, jobFrameTicks, false);
                var gridEnd = snapTicks(jobs[q].endTicks, jobFrameTicks, true);
                if (!isFinite(gridStart)) gridStart = jobs[q].startTicks;
                if (!isFinite(gridEnd)) gridEnd = jobs[q].endTicks;
                if (gridEnd <= gridStart) gridEnd = gridStart + Math.round(jobFrameTicks);
                if (gridStart !== jobs[q].startTicks || gridEnd !== jobs[q].endTicks) {
                    diagLog("SNAP range [" + jobs[q].startTicks + "," + jobs[q].endTicks +
                        "] -> [" + gridStart + "," + gridEnd + "] frame=" + jobFrameTicks);
                }
                jobs[q].startTicks = gridStart;
                jobs[q].endTicks = gridEnd;
                jobs[q].durationTicks = gridEnd - gridStart;
            }

            // Insert lower tracks first so every later search sees the layers
            // already placed and can step above them instead of overwriting.
            jobs.sort(function (a, b) {
                if (a.trackIndex !== b.trackIndex) return a.trackIndex - b.trackIndex;
                return a.startTicks - b.startTicks;
            });

            // Shift+click asks for one layer covering every selected clip. It
            // must sit above the highest selected track so it affects them all.
            var targets;
            if (combined && jobs.length > 1) {
                var spanStart = jobs[0].startTicks;
                var spanEnd = jobs[0].endTicks;
                for (var u = 1; u < jobs.length; u++) {
                    if (jobs[u].startTicks < spanStart) spanStart = jobs[u].startTicks;
                    if (jobs[u].endTicks > spanEnd) spanEnd = jobs[u].endTicks;
                }
                targets = [{
                    trackIndex: jobs[jobs.length - 1].trackIndex,
                    startTicks: spanStart,
                    endTicks: spanEnd,
                    durationTicks: spanEnd - spanStart
                }];
            } else {
                targets = jobs;
            }

            var preset = null;
            if (!skipPreset) {
                preset = loadPreset(presetHint);
                if (!preset) {
                    return response(false, "PRESET_MISSING", "The Transform(openClick) preset file is missing or unreadable. Nothing was changed.");
                }
            }

            acquired = acquireAdjustmentItem(project, sequence, donorHint);
            if (!acquired.ok) {
                diagLog("RESULT FAIL " + acquired.code + " (acquisition)");
                return response(false, acquired.code, acquired.message);
            }
            var item = acquired.item;

            for (var j = 0; j < targets.length; j++) {
                var job = targets[j];
                var durationSeconds = job.durationTicks / TICKS_PER_SECOND;
                try {
                    item.setInPoint(MARK_EPSILON, 1);
                    item.setOutPoint(durationSeconds + MARK_EPSILON, 1);
                } catch (eMarks) {
                    return fail("MARK_FAILED", "Could not prepare an adjustment layer.");
                }

                var markIn = NaN;
                var markOut = NaN;
                try {
                    markIn = ticksOf(item.getInPoint(1));
                    markOut = ticksOf(item.getOutPoint(1));
                } catch (eReadMarks) {
                    markIn = NaN;
                    markOut = NaN;
                }
                if (markIn !== 0 || markOut !== job.durationTicks) {
                    return fail("MARK_MISMATCH", "Could not match a layer's timing to its clip.");
                }

                var videoTrackCount = 0;
                try { videoTrackCount = sequence.videoTracks.numTracks; } catch (eTrackCount) { videoTrackCount = 0; }
                diagLog("JOB track=V" + (job.trackIndex + 1) + " range=[" + job.startTicks + "," + job.endTicks +
                    "] duration=" + job.durationTicks + " tracks=" + videoTrackCount +
                    " markIn=" + markIn + " markOut=" + markOut);

                var targetTrack = null;
                for (var targetIndex = job.trackIndex + 1; ; targetIndex++) {
                    if (targetIndex >= videoTrackCount) {
                        if (!addVideoTrack(sequence)) {
                            return fail("TRACK_CREATE_FAILED", "Could not add a video track above a selected clip.");
                        }
                        trackAdded = true;
                        try { videoTrackCount = sequence.videoTracks.numTracks; } catch (eAfterAdd) { videoTrackCount = 0; }
                        if (targetIndex >= videoTrackCount) {
                            return fail("TRACK_CREATE_FAILED", "Could not add a video track above a selected clip.");
                        }
                    }

                    var candidate = sequence.videoTracks[targetIndex];
                    if (isTrackFree(candidate, job.startTicks, job.endTicks, timeline, targetIndex)) {
                        targetTrack = candidate;
                        diagLog("PLACE target V" + (targetIndex + 1));
                        break;
                    }
                    diagLog("PLACE skip V" + (targetIndex + 1) + " not free");
                }

                var placedPosition = -1;
                var placeLayer = (function (track, trackIndex, startTicks, endTicks) {
                    return function () {
                        placedPosition = -1;
                        var entry = indexTrack(timeline, trackIndex);
                        var countBefore = -1;
                        try { countBefore = track.clips.numItems; } catch (eBefore) { countBefore = -1; }
                        diagLog("PLACE try V" + (trackIndex + 1) + " range=[" + startTicks + "," + endTicks +
                            "] countBefore=" + countBefore + " track=" + diagTrack(track));
                        var insertTime = new Time();
                        insertTime.ticks = String(startTicks);
                        try {
                            track.overwriteClip(item, insertTime);
                        } catch (eInsert) {
                            diagLog("PLACE overwrite THREW " + diagError(eInsert) + " after=" + diagTrack(track));
                            dropTrackIndex(timeline, trackIndex);
                            return false;
                        }
                        var countAfter = -1;
                        try { countAfter = track.clips.numItems; } catch (eAfter) { countAfter = -1; }
                        diagLog("PLACE overwrite returned countAfter=" + countAfter + " after=" + diagTrack(track));

                        // The range was checked empty, so a correct insert adds
                        // exactly one clip. Anything else means the timeline
                        // changed underneath us: remove only the layer we put
                        // here and fail instead of touching other clips.
                        if (countBefore < 0 || countAfter !== countBefore + 1) {
                            diagLog("PLACE fail COUNT countBefore=" + countBefore + " countAfter=" + countAfter);
                            rollbackLayer(track, startTicks, endTicks, timeline, trackIndex);
                            return false;
                        }

                        var guess = -1;
                        if (entry) {
                            guess = 0;
                            while (guess < entry.ranges.length && entry.ranges[guess].start < startTicks) guess++;
                        }
                        var position = locateLayerAt(track, startTicks, endTicks, guess);
                        var layer = getClipAt(track, position);
                        var isLayer = false;
                        if (layer) {
                            try { isLayer = layer.isAdjustmentLayer() === true; } catch (eLayer) { isLayer = false; }
                        }
                        diagLog("PLACE verify guess=" + guess + " position=" + position +
                            " clip=" + diagClip(layer) + " isAdjustment=" + isLayer);
                        if (!isLayer) {
                            diagLog("PLACE fail VERIFY");
                            rollbackLayer(track, startTicks, endTicks, timeline, trackIndex);
                            return false;
                        }
                        placedPosition = position;
                        if (entry) indexInsert(timeline, trackIndex, startTicks, endTicks);
                        return true;
                    };
                })(targetTrack, targetIndex, job.startTicks, job.endTicks);

                var replaceLayer = (function (track, trackIdx, startTicks, endTicks) {
                    return function () {
                        if (!rollbackLayer(track, startTicks, endTicks, timeline, trackIdx)) return -1;
                        if (!placeLayer()) return -1;
                        return placedPosition;
                    };
                })(targetTrack, targetIndex, job.startTicks, job.endTicks);

                if (!placeLayer()) {
                    // A stale cached item is the likely cause; rebuild it on
                    // the next click instead of failing the same way again.
                    invalidateAdjustmentCache();
                    return fail("PLACEMENT_FAILED", "An adjustment layer could not be placed.");
                }

                if (!skipPreset) {
                    var presetResult = applyLayerPreset(preset, targetIndex, targetTrack, job.startTicks, job.endTicks, replaceLayer, placedPosition);
                    if (!presetResult.ok) {
                        rollbackLayer(targetTrack, job.startTicks, job.endTicks, timeline, targetIndex);
                        return fail("PRESET_FAILED", "Could not apply the Transform(openClick) preset.");
                    }
                    if (!presetResult.exact) usedLegacyTransform = true;
                }

                insertedLayers.push({
                    track: targetTrack,
                    trackIndex: targetIndex,
                    startTicks: job.startTicks,
                    endTicks: job.endTicks
                });
            }

            cleanupDonor(project);
            if (searchAction) {
                var placed = getClipAt(targetTrack, placedPosition);
                if (!placed || !placed.isAdjustmentLayer()) return fail("LAYER_FAILED", "Cannot locate the new layer.");
                var actionResult = searchAction([{clip:placed, trackIndex:targetIndex, isAudio:false,
                    startTicks:job.startTicks, endTicks:job.endTicks}]);
                if (actionResult.indexOf('"ok":true') < 0) {
                    restoreInserted();
                    return actionResult;
                }
                rememberLayer(project, sequence, item, targetIndex, placedPosition);
                return actionResult;
            }
            rememberLayer(project, sequence, item, targetIndex, placedPosition);
            diagLog("RESULT OK layers=" + insertedLayers.length + " trackAdded=" + (trackAdded ? "yes" : "no"));

            var note = skipPreset
                ? " (without Transform)"
                : (usedLegacyTransform
                    ? " (preset values applied, but Premiere only offered the legacy Transform effect)"
                    : "");
            if (combined && jobs.length > 1) {
                return response(true, "OK", "Added 1 adjustment layer across " + jobs.length + " clips." + note);
            }
            if (jobs.length === 1) {
                return response(true, "OK", "Added 1 adjustment layer." + note);
            }
            return response(true, "OK", "Added " + jobs.length + " adjustment layers." + note);
        } catch (e) {
            diagLog("RESULT FAIL UNEXPECTED_ERROR " + diagError(e));
            cleanupDonor(project);
            if (!restoreInserted()) {
                return response(false, "UNEXPECTED_ERROR", "An unexpected error occurred. Check the timeline.");
            }
            if (trackAdded) {
                return response(false, "UNEXPECTED_ERROR", "An unexpected error occurred. An empty video track was added.");
            }
            return response(false, "UNEXPECTED_ERROR", "An unexpected error occurred. Nothing was changed.");
        }
    }

    // ---------------------------------------------------------------------
    // Nested Clips
    //
    // Premiere has no direct "nest selection" call. createSubsequence() builds
    // a sequence from the current in/out range, respecting track targeting and
    // the clip selection; the scripting guide's nest example then overwrites
    // the range with that sequence's project item. This tool follows the same
    // path, but every subsequence is inspected first: only when it contains
    // exactly the selected clips (and their linked audio) does the timeline get
    // touched.
    // ---------------------------------------------------------------------

    var NEST_TOLERANCE_TICKS = 1;

    function failNest(code, message) {
        throw { openClickCode: code, message: message };
    }

    function clipNodeId(item) {
        var id = "";
        try { id = String(item.nodeId); } catch (e) { id = ""; }
        return id;
    }

    function clipProjectItemId(item) {
        var id = "";
        try {
            var projectItem = item.projectItem;
            if (projectItem) id = String(projectItem.nodeId);
        } catch (e) { id = ""; }
        return id;
    }

    // Reading in/out points is two extra host calls per clip, and only nest
    // expansion needs them. Everything else scans without marks so long
    // timelines stay quick.
    function allClipEntries(sequence, needMarks) {
        var entries = [];
        var groups = [
            { type: "video", tracks: sequence.videoTracks },
            { type: "audio", tracks: sequence.audioTracks }
        ];
        for (var g = 0; g < groups.length; g++) {
            var trackCount = 0;
            try { trackCount = groups[g].tracks.numTracks; } catch (eCount) { trackCount = 0; }
            for (var t = 0; t < trackCount; t++) {
                var track = groups[g].tracks[t];
                var clipCount = 0;
                try { clipCount = track.clips.numItems; } catch (eClips) { clipCount = 0; }
                for (var c = 0; c < clipCount; c++) {
                    var clip = track.clips[c];
                    var inTicks = NaN;
                    var outTicks = NaN;
                    if (needMarks) {
                        try { inTicks = ticksOf(clip.inPoint); } catch (eIn) { inTicks = NaN; }
                        try { outTicks = ticksOf(clip.outPoint); } catch (eOut) { outTicks = NaN; }
                    }
                    entries.push({
                        type: groups[g].type,
                        trackIndex: t,
                        track: track,
                        clip: clip,
                        nodeId: clipNodeId(clip),
                        projectItemNodeId: clipProjectItemId(clip),
                        startTicks: ticksOf(clip.start),
                        endTicks: ticksOf(clip.end),
                        inTicks: inTicks,
                        outTicks: outTicks
                    });
                }
            }
        }
        return entries;
    }

    function selectedNodeIdMap(sequence) {
        var map = {};
        var items = selectionItems(sequence);
        for (var i = 0; i < items.length; i++) {
            var id = clipNodeId(items[i]);
            if (id) map[id] = true;
        }
        return map;
    }

    // byNodeId, when supplied, is the map built once from the timeline scan the
    // caller already performed, so selecting a plan does not rescan every clip.
    function applySelection(sequence, wanted, byNodeId) {
        if (byNodeId) {
            var current = selectionItems(sequence);
            var i;
            for (i = 0; i < current.length; i++) {
                var currentId = clipNodeId(current[i]);
                if (currentId && wanted[currentId]) continue;
                // Every change is flushed: Premiere can keep the previous
                // plan's clips selected if only the final item updates the UI,
                // and then createSubsequence() would include the wrong clips.
                try { current[i].setSelected(false, true); } catch (eDeselect) {}
            }
            for (var id in wanted) {
                if (!wanted[id]) continue;
                var entry = byNodeId[id];
                if (!entry) continue;
                var selected = false;
                try { selected = !!entry.clip.isSelected(); } catch (eSelected) { selected = false; }
                if (!selected) {
                    try { entry.clip.setSelected(true, true); } catch (eSelect) {}
                }
            }
            return;
        }

        var entries = allClipEntries(sequence);
        for (var e = 0; e < entries.length; e++) {
            var entry = entries[e];
            var want = !!(entry.nodeId && wanted[entry.nodeId]);
            var isSelected = false;
            try { isSelected = !!entry.clip.isSelected(); } catch (eSel) { isSelected = false; }
            if (isSelected === want) continue;
            try { entry.clip.setSelected(want, true); } catch (eSet) {}
        }
    }

    function selectionMatches(sequence, wanted) {
        var actual = selectedNodeIdMap(sequence);
        for (var id in wanted) {
            if (wanted[id] && !actual[id]) return false;
        }
        for (var other in actual) {
            if (!wanted[other]) return false;
        }
        return true;
    }

    function ensureSelection(sequence, wanted, byNodeId) {
        applySelection(sequence, wanted, byNodeId);
        if (!selectionMatches(sequence, wanted)) {
            applySelection(sequence, wanted, byNodeId);
        }
    }

    // createSubsequence() can leave the new nest active, so this only opens the
    // sequence when it is not already in front. Reopening on every click made
    // the panel lag in large projects.
    function activateSequence(project, sequence) {
        if (!project || !sequence) return;
        var activeId = "";
        try { activeId = String(project.activeSequence.sequenceID); } catch (eActive) { activeId = ""; }
        var wantedId = "";
        try { wantedId = String(sequence.sequenceID); } catch (eWanted) { wantedId = ""; }
        if (activeId && wantedId && activeId === wantedId) return;
        try { project.openSequence(sequence.sequenceID); } catch (eOpen) {}
    }

    function readSequenceMarks(sequence) {
        var marks = { inPoint: null, outPoint: null };
        try { marks.inPoint = String(sequence.getInPoint()); } catch (eIn) { marks.inPoint = null; }
        try { marks.outPoint = String(sequence.getOutPoint()); } catch (eOut) { marks.outPoint = null; }
        return marks;
    }

    function restoreSequenceMarks(sequence, marks) {
        if (!marks) return;
        if (marks.inPoint !== null) {
            try { sequence.setInPoint(parseFloat(marks.inPoint)); } catch (eIn) {}
        }
        if (marks.outPoint !== null) {
            try { sequence.setOutPoint(parseFloat(marks.outPoint)); } catch (eOut) {}
        }
    }

    function readTargeting(sequence) {
        var saved = { video: [], audio: [], supported: true };
        var t;
        var videoCount = 0;
        try { videoCount = sequence.videoTracks.numTracks; } catch (eVideo) { videoCount = 0; }
        for (t = 0; t < videoCount; t++) {
            try { saved.video.push(!!sequence.videoTracks[t].isTargeted()); }
            catch (eV) { saved.video.push(null); saved.supported = false; }
        }
        var audioCount = 0;
        try { audioCount = sequence.audioTracks.numTracks; } catch (eAudio) { audioCount = 0; }
        for (t = 0; t < audioCount; t++) {
            try { saved.audio.push(!!sequence.audioTracks[t].isTargeted()); }
            catch (eA) { saved.audio.push(null); saved.supported = false; }
        }
        return saved;
    }

    function applyTargeting(sequence, videoWanted, audioWanted) {
        var ok = true;
        var t;
        for (t = 0; t < videoWanted.length; t++) {
            var wantVideo = !!videoWanted[t];
            try {
                if (!!sequence.videoTracks[t].isTargeted() === wantVideo) continue;
                sequence.videoTracks[t].setTargeted(wantVideo, true);
            } catch (eV) { ok = false; }
        }
        for (t = 0; t < audioWanted.length; t++) {
            var wantAudio = !!audioWanted[t];
            try {
                if (!!sequence.audioTracks[t].isTargeted() === wantAudio) continue;
                sequence.audioTracks[t].setTargeted(wantAudio, true);
            } catch (eA) { ok = false; }
        }
        return ok;
    }

    function targetingFlags(set, count) {
        var flags = [];
        for (var i = 0; i < count; i++) flags.push(!!set[i]);
        return flags;
    }

    function trackCounts(sequence) {
        var counts = { video: 0, audio: 0 };
        try { counts.video = sequence.videoTracks.numTracks; } catch (eVideo) { counts.video = 0; }
        try { counts.audio = sequence.audioTracks.numTracks; } catch (eAudio) { counts.audio = 0; }
        return counts;
    }

    // The subsequence copies the tracks that are targeted, so only the tracks
    // used by this plan may be targeted while it is created.
    function applyCreationTargeting(sequence, plan) {
        var counts = trackCounts(sequence);
        return applyTargeting(sequence,
            targetingFlags(plan.videoTrackSet, counts.video),
            targetingFlags(plan.audioTrackSet, counts.audio));
    }

    // Placement only needs the destination tracks targeted, so stray linked
    // media lands where the plan can verify and clean it up.
    function applyInsertionTargeting(sequence, plan) {
        var counts = trackCounts(sequence);
        var videoFlags = [];
        var audioFlags = [];
        var i;
        for (i = 0; i < counts.video; i++) videoFlags.push(i === plan.destVideoTrackIndex);
        for (i = 0; i < counts.audio; i++) {
            audioFlags.push(plan.destAudioTrackIndex >= 0 && i === plan.destAudioTrackIndex);
        }
        return applyTargeting(sequence, videoFlags, audioFlags);
    }

    function restoreTargeting(sequence, saved) {
        if (!saved || !saved.supported) return;
        applyTargeting(sequence, saved.video, saved.audio);
    }

    function trackIsLocked(track) {
        var locked = false;
        try { locked = track.isLocked() === true; } catch (e) { locked = false; }
        return locked;
    }

    function withLockedTracks(tracks, fn) {
        var saved = [];
        var count = 0;
        try { count = tracks.numTracks; } catch (eCount) { count = 0; }
        var i;
        for (i = 0; i < count; i++) {
            var track = tracks[i];
            var wasLocked = trackIsLocked(track);
            saved.push({ track: track, locked: wasLocked });
            if (!wasLocked) {
                try { track.setLocked(1); } catch (eLock) {}
            }
        }
        try {
            return fn();
        } finally {
            for (i = 0; i < saved.length; i++) {
                if (!saved[i].locked) {
                    try { saved[i].track.setLocked(0); } catch (eUnlock) {}
                }
            }
        }
    }

    function nestTrackLabel(type, index) {
        return (type === "video" ? "V" : "A") + (index + 1);
    }

    function rangesOverlap(startA, endA, startB, endB) {
        return startA < endB && endA > startB;
    }

    function sameNestRange(entry, plan) {
        return Math.abs(Number(entry.startTicks) - plan.startTicks) <= NEST_TOLERANCE_TICKS &&
            Math.abs(Number(entry.endTicks) - plan.endTicks) <= NEST_TOLERANCE_TICKS;
    }

    function pushExpectedClip(list, type, projectItemNodeId, clipStartTicks, clipEndTicks, planStartTicks, planEndTicks) {
        var start = Math.max(clipStartTicks, planStartTicks);
        var end = Math.min(clipEndTicks, planEndTicks);
        if (!(end > start)) return;
        list.push({
            type: type,
            projectItemNodeId: projectItemNodeId,
            startTicks: start - planStartTicks,
            endTicks: end - planStartTicks
        });
    }

    function addTrackIndex(list, set, index) {
        if (!set[index]) {
            set[index] = true;
            list.push(index);
        }
    }

    // Scan only the tracks until every selected item has been mapped to its
    // trackIndex and timing, avoiding four DOM reads per unselected clip on long
    // timelines.
    function locateSelectedEntries(sequence, selectedItems) {
        var wanted = {};
        var totalWanted = 0;
        var i;
        for (i = 0; i < selectedItems.length; i++) {
            var sId = clipNodeId(selectedItems[i]);
            if (!sId || wanted[sId]) continue;
            wanted[sId] = true;
            totalWanted++;
        }

        var entries = [];
        var byNodeId = {};
        var audioEntries = [];
        var remaining = totalWanted;
        var groups = [
            { type: "video", tracks: sequence.videoTracks },
            { type: "audio", tracks: sequence.audioTracks }
        ];
        for (var g = 0; g < groups.length && remaining > 0; g++) {
            var trackCount = 0;
            try { trackCount = groups[g].tracks.numTracks; } catch (eCount) { trackCount = 0; }
            for (var t = 0; t < trackCount && remaining > 0; t++) {
                var track = groups[g].tracks[t];
                var clipCount = 0;
                try { clipCount = track.clips.numItems; } catch (eClips) { clipCount = 0; }
                for (var c = 0; c < clipCount && remaining > 0; c++) {
                    var clip = track.clips[c];
                    var nodeId = clipNodeId(clip);
                    if (!nodeId || !wanted[nodeId] || byNodeId[nodeId]) continue;
                    var entry = {
                        type: groups[g].type,
                        trackIndex: t,
                        track: track,
                        clip: clip,
                        nodeId: nodeId,
                        projectItemNodeId: clipProjectItemId(clip),
                        startTicks: ticksOf(clip.start),
                        endTicks: ticksOf(clip.end),
                        inTicks: NaN,
                        outTicks: NaN
                    };
                    entries.push(entry);
                    byNodeId[nodeId] = entry;
                    if (entry.type === "audio") audioEntries.push(entry);
                    remaining--;
                }
            }
        }
        return {
            entries: entries,
            byNodeId: byNodeId,
            audioEntries: audioEntries,
            selectedIdMap: wanted
        };
    }

    function deselectSequenceClips(sequence) {
        var current = selectionItems(sequence);
        for (var i = 0; i < current.length; i++) {
            try { current[i].setSelected(false, true); } catch (eDeselect) {}
        }
    }

    function buildNestPlans(sequence, combined) {
        var selected = selectionItems(sequence);
        if (selected.length === 0) {
            failNest("NO_SELECTION", "Please select a video or audio clip first.");
        }
        var located = locateSelectedEntries(sequence, selected);
        var entries = located.entries;
        var byNodeId = located.byNodeId;
        var audioEntries = located.audioEntries;
        var selectedIdMap = located.selectedIdMap;
        var i;
        var selectedVideo = videoItemsOf(selected);
        var selectedAudioOnly = selectedVideo.length === 0 ? audioItemsOf(selected) : [];
        if (selectedVideo.length === 0 && selectedAudioOnly.length === 0) {
            failNest("NOT_CLIP", "Select a video or audio clip first.");
        }

        if (selectedVideo.length === 0) {
            var aJobs = [];
            var seenA = {};
            for (i = 0; i < selectedAudioOnly.length; i++) {
                var aNodeId = clipNodeId(selectedAudioOnly[i]);
                if (!aNodeId || seenA[aNodeId]) continue;
                seenA[aNodeId] = true;
                var aEntry = byNodeId[aNodeId];
                if (!aEntry || aEntry.type !== "audio") {
                    failNest("NOT_CLIP", "Select clips from the timeline and try again.");
                }
                if (!isFinite(aEntry.startTicks) || !isFinite(aEntry.endTicks) || aEntry.endTicks <= aEntry.startTicks) {
                    failNest("UNREADABLE_TIMING", "Could not read a selected clip's timing.");
                }
                aJobs.push(aEntry);
            }
            if (!aJobs.length) failNest("NOT_CLIP", "Select a video or audio clip first.");

            var aPlans = [];
            if (combined && aJobs.length > 1) {
                var aStart = aJobs[0].startTicks;
                var aEnd = aJobs[0].endTicks;
                var aDestTrack = aJobs[0].trackIndex;
                var aIndices = [];
                var aSet = {};
                var aSel = {};
                var aExp = [];
                for (i = 0; i < aJobs.length; i++) {
                    if (aJobs[i].startTicks < aStart) aStart = aJobs[i].startTicks;
                    if (aJobs[i].endTicks > aEnd) aEnd = aJobs[i].endTicks;
                    if (aJobs[i].trackIndex < aDestTrack) aDestTrack = aJobs[i].trackIndex;
                    addTrackIndex(aIndices, aSet, aJobs[i].trackIndex);
                    aSel[aJobs[i].nodeId] = true;
                }
                for (i = 0; i < aJobs.length; i++) {
                    pushExpectedClip(aExp, "audio", aJobs[i].projectItemNodeId, aJobs[i].startTicks, aJobs[i].endTicks, aStart, aEnd);
                }
                aPlans.push({
                    type: "combined",
                    startTicks: aStart,
                    endTicks: aEnd,
                    videoJobs: [],
                    audioJobs: aJobs,
                    destVideoTrackIndex: -1,
                    destAudioTrackIndex: aDestTrack,
                    videoTrackIndices: [],
                    videoTrackSet: {},
                    audioTrackIndices: aIndices,
                    audioTrackSet: aSet,
                    selection: aSel,
                    expected: aExp
                });
            } else {
                for (i = 0; i < aJobs.length; i++) {
                    var aj = aJobs[i];
                    var sAIdx = [];
                    var sASet = {};
                    var sASel = {};
                    var sAExp = [];
                    addTrackIndex(sAIdx, sASet, aj.trackIndex);
                    sASel[aj.nodeId] = true;
                    pushExpectedClip(sAExp, "audio", aj.projectItemNodeId, aj.startTicks, aj.endTicks, aj.startTicks, aj.endTicks);
                    aPlans.push({
                        type: "single",
                        startTicks: aj.startTicks,
                        endTicks: aj.endTicks,
                        videoJobs: [],
                        audioJobs: [aj],
                        destVideoTrackIndex: -1,
                        destAudioTrackIndex: aj.trackIndex,
                        videoTrackIndices: [],
                        videoTrackSet: {},
                        audioTrackIndices: sAIdx,
                        audioTrackSet: sASet,
                        selection: sASel,
                        expected: sAExp
                    });
                }
            }
            return { plans: aPlans, byNodeId: byNodeId };
        }

        var jobs = [];
        var seenJobs = {};
        for (i = 0; i < selectedVideo.length; i++) {
            var nodeId = clipNodeId(selectedVideo[i]);
            if (!nodeId || seenJobs[nodeId]) continue;
            seenJobs[nodeId] = true;
            var videoEntry = byNodeId[nodeId];
            if (!videoEntry || videoEntry.type !== "video") {
                failNest("NOT_VIDEO_CLIP", "Select video clips from the timeline and try again.");
            }
            if (!isFinite(videoEntry.startTicks) || !isFinite(videoEntry.endTicks) ||
                videoEntry.endTicks <= videoEntry.startTicks) {
                failNest("UNREADABLE_TIMING", "Could not read a selected clip's timing.");
            }
            jobs.push({
                entry: videoEntry,
                nodeId: videoEntry.nodeId,
                trackIndex: videoEntry.trackIndex,
                startTicks: videoEntry.startTicks,
                endTicks: videoEntry.endTicks,
                projectItemNodeId: videoEntry.projectItemNodeId,
                audioEntries: []
            });
        }
        if (jobs.length === 0) {
            failNest("NOT_VIDEO_CLIP", "Select a video clip, not an audio or other item.");
        }

        // Linked video + audio are both present in sequence.getSelection().
        // Only pull in audio clips that are actually selected, so unlinked
        // video-only or audio-only selections stay independent.
        var j;
        var pairedAudio = {};
        for (i = 0; i < audioEntries.length; i++) {
            var audioEntry = audioEntries[i];
            if (!audioEntry.nodeId || !selectedIdMap[audioEntry.nodeId]) continue;
            if (!audioEntry.projectItemNodeId) continue;
            for (j = 0; j < jobs.length; j++) {
                var job = jobs[j];
                if (!job.projectItemNodeId || job.projectItemNodeId !== audioEntry.projectItemNodeId) continue;
                if (!rangesOverlap(job.startTicks, job.endTicks, audioEntry.startTicks, audioEntry.endTicks)) continue;
                job.audioEntries.push(audioEntry);
                pairedAudio[audioEntry.nodeId] = true;
                break;
            }
        }
        // Fallback for selected audio clips whose projectItem differs from the video
        // (e.g. unnested audio subclips or separate audio under a selected video clip).
        for (i = 0; i < audioEntries.length; i++) {
            var remAudio = audioEntries[i];
            if (!remAudio.nodeId || !selectedIdMap[remAudio.nodeId] || pairedAudio[remAudio.nodeId]) continue;
            var bestJob = null;
            var bestOverlap = -1;
            for (j = 0; j < jobs.length; j++) {
                var candJob = jobs[j];
                if (!rangesOverlap(candJob.startTicks, candJob.endTicks, remAudio.startTicks, remAudio.endTicks)) continue;
                var ov = Math.min(candJob.endTicks, remAudio.endTicks) - Math.max(candJob.startTicks, remAudio.startTicks);
                if (ov > bestOverlap) {
                    bestOverlap = ov;
                    bestJob = candJob;
                }
            }
            if (bestJob) {
                bestJob.audioEntries.push(remAudio);
                pairedAudio[remAudio.nodeId] = true;
            }
        }

        for (j = 0; j < jobs.length; j++) {
            var audioTracks = {};
            var audioTrackCount = 0;
            for (i = 0; i < jobs[j].audioEntries.length; i++) {
                addTrackIndex([], audioTracks, jobs[j].audioEntries[i].trackIndex);
            }
            for (var trackKey in audioTracks) {
                if (audioTracks.hasOwnProperty && audioTracks.hasOwnProperty(trackKey)) audioTrackCount++;
            }
            if (audioTrackCount > 1) {
                failNest("MULTI_AUDIO_UNSUPPORTED", "A selected clip has linked audio on more than one track. Nest the clips separately.");
            }
        }

        var plans = [];
        if (combined && jobs.length > 1) {
            var rangeStart = jobs[0].startTicks;
            var rangeEnd = jobs[0].endTicks;
            var destVideoTrack = jobs[0].trackIndex;
            var destAudioTrack = -1;
            var videoIndices = [];
            var videoSet = {};
            var audioIndices = [];
            var audioSet = {};
            var selection = {};
            var audioJobs = [];
            var seenAudio = {};
            var k;

            for (j = 0; j < jobs.length; j++) {
                var combinedJob = jobs[j];
                if (combinedJob.startTicks < rangeStart) rangeStart = combinedJob.startTicks;
                if (combinedJob.endTicks > rangeEnd) rangeEnd = combinedJob.endTicks;
                if (combinedJob.trackIndex > destVideoTrack) destVideoTrack = combinedJob.trackIndex;
                addTrackIndex(videoIndices, videoSet, combinedJob.trackIndex);
                selection[combinedJob.nodeId] = true;
                for (k = 0; k < combinedJob.audioEntries.length; k++) {
                    var combinedAudio = combinedJob.audioEntries[k];
                    if (combinedAudio.startTicks < rangeStart) rangeStart = combinedAudio.startTicks;
                    if (combinedAudio.endTicks > rangeEnd) rangeEnd = combinedAudio.endTicks;
                    if (destAudioTrack < 0) destAudioTrack = combinedAudio.trackIndex;
                    addTrackIndex(audioIndices, audioSet, combinedAudio.trackIndex);
                    selection[combinedAudio.nodeId] = true;
                    if (!seenAudio[combinedAudio.nodeId]) {
                        seenAudio[combinedAudio.nodeId] = true;
                        audioJobs.push(combinedAudio);
                    }
                }
            }

            if (audioIndices.length > 1) {
                failNest("MULTI_AUDIO_UNSUPPORTED", "The selected clips have linked audio on more than one track. Nest them separately.");
            }

            var combinedExpected = [];
            for (j = 0; j < jobs.length; j++) {
                pushExpectedClip(combinedExpected, "video", jobs[j].projectItemNodeId,
                    jobs[j].startTicks, jobs[j].endTicks, rangeStart, rangeEnd);
            }
            for (j = 0; j < audioJobs.length; j++) {
                pushExpectedClip(combinedExpected, "audio", audioJobs[j].projectItemNodeId,
                    audioJobs[j].startTicks, audioJobs[j].endTicks, rangeStart, rangeEnd);
            }

            plans.push({
                type: "combined",
                startTicks: rangeStart,
                endTicks: rangeEnd,
                videoJobs: jobs,
                audioJobs: audioJobs,
                destVideoTrackIndex: destVideoTrack,
                destAudioTrackIndex: destAudioTrack,
                videoTrackIndices: videoIndices,
                videoTrackSet: videoSet,
                audioTrackIndices: audioIndices,
                audioTrackSet: audioSet,
                selection: selection,
                expected: combinedExpected
            });
        } else {
            for (j = 0; j < jobs.length; j++) {
                var singleJob = jobs[j];
                var startTicks = singleJob.startTicks;
                var endTicks = singleJob.endTicks;
                var singleAudioIndices = [];
                var singleAudioSet = {};
                var singleSelection = {};
                var singleAudioJobs = [];
                var singleExpected = [];
                var singleDestAudio = -1;
                var m;

                singleSelection[singleJob.nodeId] = true;
                for (m = 0; m < singleJob.audioEntries.length; m++) {
                    var singleAudio = singleJob.audioEntries[m];
                    if (singleAudio.startTicks < startTicks) startTicks = singleAudio.startTicks;
                    if (singleAudio.endTicks > endTicks) endTicks = singleAudio.endTicks;
                    if (singleDestAudio < 0) singleDestAudio = singleAudio.trackIndex;
                    addTrackIndex(singleAudioIndices, singleAudioSet, singleAudio.trackIndex);
                    singleSelection[singleAudio.nodeId] = true;
                    singleAudioJobs.push(singleAudio);
                }

                pushExpectedClip(singleExpected, "video", singleJob.projectItemNodeId,
                    singleJob.startTicks, singleJob.endTicks, startTicks, endTicks);
                for (m = 0; m < singleAudioJobs.length; m++) {
                    pushExpectedClip(singleExpected, "audio", singleAudioJobs[m].projectItemNodeId,
                        singleAudioJobs[m].startTicks, singleAudioJobs[m].endTicks, startTicks, endTicks);
                }

                var singleVideoIndices = [];
                var singleVideoSet = {};
                addTrackIndex(singleVideoIndices, singleVideoSet, singleJob.trackIndex);

                plans.push({
                    type: "single",
                    startTicks: startTicks,
                    endTicks: endTicks,
                    videoJobs: [singleJob],
                    audioJobs: singleAudioJobs,
                    destVideoTrackIndex: singleJob.trackIndex,
                    destAudioTrackIndex: singleDestAudio,
                    videoTrackIndices: singleVideoIndices,
                    videoTrackSet: singleVideoSet,
                    audioTrackIndices: singleAudioIndices,
                    audioTrackSet: singleAudioSet,
                    selection: singleSelection,
                    expected: singleExpected
                });
            }
        }

        return { plans: plans, entries: entries, byNodeId: byNodeId };
    }

    // Cache touched tracks across plans so nesting N clips on the same track
    // scans each track's clips once instead of N times.
    function cachedTrackRangeScan(sequence, cache, type, index) {
        var key = type + ":" + index;
        if (cache[key]) return cache[key];
        var tracks = type === "video" ? sequence.videoTracks : sequence.audioTracks;
        var track = null;
        try { track = tracks[index]; } catch (eTrack) { track = null; }
        var info = { track: track, locked: false, clips: [] };
        if (track) {
            info.locked = trackIsLocked(track);
            var count = 0;
            try { count = track.clips.numItems; } catch (eC) { count = 0; }
            for (var c = 0; c < count; c++) {
                var clip = track.clips[c];
                info.clips.push({
                    nodeId: clipNodeId(clip),
                    startTicks: ticksOf(clip.start),
                    endTicks: ticksOf(clip.end)
                });
            }
        }
        cache[key] = info;
        return info;
    }

    function validateNestPlan(sequence, plan, entries, trackCache) {
        var cache = trackCache || {};
        var allowed = {};
        var i;
        for (i = 0; i < plan.videoJobs.length; i++) allowed[plan.videoJobs[i].nodeId] = true;
        for (i = 0; i < plan.audioJobs.length; i++) allowed[plan.audioJobs[i].nodeId] = true;

        for (i = 0; i < plan.videoTrackIndices.length; i++) {
            var videoIndex = plan.videoTrackIndices[i];
            var vInfo = cachedTrackRangeScan(sequence, cache, "video", videoIndex);
            if (!vInfo.track) failNest("TRACK_MISSING", "A selected video track is unavailable.");
            if (vInfo.locked) {
                failNest("TRACK_LOCKED", "Unlock " + nestTrackLabel("video", videoIndex) + " before nesting.");
            }
            for (var v = 0; v < vInfo.clips.length; v++) {
                var vClip = vInfo.clips[v];
                if (!rangesOverlap(vClip.startTicks, vClip.endTicks, plan.startTicks, plan.endTicks)) continue;
                if (!allowed[vClip.nodeId]) {
                    failNest("RANGE_CONFLICT", "Another clip is inside the selected range on " +
                        nestTrackLabel("video", videoIndex) + ". Move it or include it in the selection.");
                }
            }
        }

        for (i = 0; i < plan.audioTrackIndices.length; i++) {
            var audioIndex = plan.audioTrackIndices[i];
            var aInfo = cachedTrackRangeScan(sequence, cache, "audio", audioIndex);
            if (!aInfo.track) failNest("TRACK_MISSING", "A selected audio track is unavailable.");
            if (aInfo.locked) {
                failNest("TRACK_LOCKED", "Unlock " + nestTrackLabel("audio", audioIndex) + " before nesting.");
            }
            for (var a = 0; a < aInfo.clips.length; a++) {
                var aClip = aInfo.clips[a];
                if (!rangesOverlap(aClip.startTicks, aClip.endTicks, plan.startTicks, plan.endTicks)) continue;
                if (!allowed[aClip.nodeId]) {
                    failNest("RANGE_CONFLICT", "Another audio clip is inside the selected range on " +
                        nestTrackLabel("audio", audioIndex) + ". Move it or include it in the selection.");
                }
            }
        }
    }

    function nestItemDurationTicks(item) {
        var inTicks = NaN;
        var outTicks = NaN;
        try { inTicks = ticksOf(item.getInPoint()); } catch (eIn) { inTicks = NaN; }
        try { outTicks = ticksOf(item.getOutPoint()); } catch (eOut) { outTicks = NaN; }
        if (!isFinite(inTicks) || !isFinite(outTicks)) return NaN;
        if (inTicks < 0 || outTicks < 0) return NaN;
        if (outTicks <= inTicks) return NaN;
        return outTicks - inTicks;
    }

    function verifyNestedContent(nested, plan) {
        var actual = allClipEntries(nested);
        var used = [];
        var wantedDuration = plan.endTicks - plan.startTicks;
        var maxEnd = 0;
        var i;
        var j;

        for (i = 0; i < actual.length; i++) {
            if (isFinite(actual[i].endTicks) && actual[i].endTicks > maxEnd) maxEnd = actual[i].endTicks;
        }
        if (!isFinite(maxEnd) || Math.abs(maxEnd - wantedDuration) > NEST_TOLERANCE_TICKS) {
            return {
                ok: false,
                code: "NEST_DURATION_MISMATCH",
                message: "The nested sequence's timing did not match the selected clip."
            };
        }

        var itemDuration = nestItemDurationTicks(plan.nestedItem);
        if (isFinite(itemDuration) && Math.abs(itemDuration - wantedDuration) > NEST_TOLERANCE_TICKS) {
            return {
                ok: false,
                code: "NEST_DURATION_MISMATCH",
                message: "The nested sequence's duration did not match the selected clip."
            };
        }

        for (i = 0; i < plan.expected.length; i++) {
            var want = plan.expected[i];
            var found = false;
            for (j = 0; j < actual.length; j++) {
                if (used[j]) continue;
                var have = actual[j];
                if (have.type !== want.type) continue;
                if (have.projectItemNodeId !== want.projectItemNodeId) continue;
                if (Math.abs(have.startTicks - want.startTicks) > NEST_TOLERANCE_TICKS) continue;
                if (Math.abs(have.endTicks - want.endTicks) > NEST_TOLERANCE_TICKS) continue;
                used[j] = true;
                found = true;
                break;
            }
            if (!found) {
                return {
                    ok: false,
                    code: "NEST_CONTENT_MISMATCH",
                    message: "The nested sequence did not contain the selected clip exactly."
                };
            }
        }
        for (j = 0; j < actual.length; j++) {
            if (!used[j]) {
                return {
                    ok: false,
                    code: "NEST_CONTENT_MISMATCH",
                    message: "The selected range also contained other timeline content."
                };
            }
        }
        return { ok: true, code: "OK", message: "" };
    }

    function nestSequenceName(sequence, plan, index, planCount) {
        var name = "";
        if (plan.type === "combined") {
            try { name = String(sequence.name); } catch (eSeq) { name = ""; }
            name = name ? name + " Nest" : "Nested Clips";
        } else {
            var nameEntry = plan.videoJobs.length ? plan.videoJobs[0].entry : (plan.audioJobs.length ? plan.audioJobs[0] : null);
            try { name = nameEntry ? String(nameEntry.clip.name) : ""; } catch (eClip) { name = ""; }
            if (name) {
                name = name.replace(/\.[A-Za-z0-9]{1,5}$/, "");
                name = name + " Nest";
            } else {
                name = "Nested Clip";
            }
        }
        if (planCount > 1) name = name + " " + (index + 1);
        return name;
    }

    function setNestInOutRange(sequence, startTicks, endTicks, halfFrameSec) {
        var inSec = startTicks / TICKS_PER_SECOND;
        var outSec = endTicks / TICKS_PER_SECOND;
        sequence.setInPoint(inSec);
        sequence.setOutPoint(outSec);

        // Premiere can quantize In/Out inward by up to half a frame on non-grid
        // cuts; mirror Excalibur's ±halfFrame nudge only if getInPoint/OutPoint drifted.
        if (halfFrameSec > 0) {
            try {
                var actualIn = sequence.getInPointAsTime ? ticksOf(sequence.getInPointAsTime()) : Math.round(parseFloat(sequence.getInPoint()) * TICKS_PER_SECOND);
                if (isFinite(actualIn) && actualIn > startTicks + NEST_TOLERANCE_TICKS) {
                    sequence.setInPoint(inSec - halfFrameSec);
                }
            } catch (eInCheck) {}
            try {
                var actualOut = sequence.getOutPointAsTime ? ticksOf(sequence.getOutPointAsTime()) : Math.round(parseFloat(sequence.getOutPoint()) * TICKS_PER_SECOND);
                if (isFinite(actualOut) && actualOut < endTicks - NEST_TOLERANCE_TICKS) {
                    sequence.setOutPoint(outSec + halfFrameSec);
                }
            } catch (eOutCheck) {}
        }
    }

    function applyTargetingDiff(sequence, ctx, videoSet, audioSet) {
        if (!ctx.savedTargeting || !ctx.savedTargeting.supported) return;
        if (!ctx.currentTargeting) {
            ctx.currentTargeting = {
                video: ctx.savedTargeting.video.slice(),
                audio: ctx.savedTargeting.audio.slice()
            };
        }
        var t;
        for (t = 0; t < ctx.currentTargeting.video.length; t++) {
            var wantV = !!videoSet[t];
            if (ctx.currentTargeting.video[t] === wantV) continue;
            try {
                sequence.videoTracks[t].setTargeted(wantV, true);
                ctx.currentTargeting.video[t] = wantV;
            } catch (eTv) {}
        }
        for (t = 0; t < ctx.currentTargeting.audio.length; t++) {
            var wantA = !!audioSet[t];
            if (ctx.currentTargeting.audio[t] === wantA) continue;
            try {
                sequence.audioTracks[t].setTargeted(wantA, true);
                ctx.currentTargeting.audio[t] = wantA;
            } catch (eTa) {}
        }
    }

    // Prune any unselected overlapping clips that createSubsequence(true) or
    // shared tracks may have pulled into the new subsequence, then verify in
    // the same pass.
    function pruneAndVerifyNested(nested, plan) {
        var wantedDuration = plan.endTicks - plan.startTicks;
        var groups = [
            { type: "video", tracks: nested.videoTracks },
            { type: "audio", tracks: nested.audioTracks }
        ];
        var used = [];
        var maxEnd = 0;
        var g, t, c, j;
        for (g = 0; g < groups.length; g++) {
            var tCount = 0;
            try { tCount = groups[g].tracks.numTracks; } catch (eTc) { tCount = 0; }
            for (t = 0; t < tCount; t++) {
                var track = groups[g].tracks[t];
                var cCount = 0;
                try { cCount = track.clips.numItems; } catch (eCc) { cCount = 0; }
                for (c = cCount - 1; c >= 0; c--) {
                    var clip = track.clips[c];
                    var itemId = clipProjectItemId(clip);
                    var sTicks = ticksOf(clip.start);
                    var eTicks = ticksOf(clip.end);
                    var matchedIdx = -1;
                    for (j = 0; j < plan.expected.length; j++) {
                        if (used[j]) continue;
                        var want = plan.expected[j];
                        if (groups[g].type !== want.type) continue;
                        if (itemId !== want.projectItemNodeId) continue;
                        if (Math.abs(sTicks - want.startTicks) > NEST_TOLERANCE_TICKS) continue;
                        if (Math.abs(eTicks - want.endTicks) > NEST_TOLERANCE_TICKS) continue;
                        matchedIdx = j;
                        break;
                    }
                    if (matchedIdx >= 0) {
                        used[matchedIdx] = true;
                        if (isFinite(eTicks) && eTicks > maxEnd) maxEnd = eTicks;
                    } else {
                        try { clip.remove(0, 0); } catch (eRm) {}
                    }
                }
            }
        }
        for (j = 0; j < plan.expected.length; j++) {
            if (!used[j]) {
                return { ok: false, code: "NEST_CONTENT_MISMATCH", message: "The nested sequence did not contain the selected clip exactly." };
            }
        }
        if (!isFinite(maxEnd) || Math.abs(maxEnd - wantedDuration) > NEST_TOLERANCE_TICKS) {
            return { ok: false, code: "NEST_DURATION_MISMATCH", message: "The nested sequence's timing did not match the selected clip." };
        }
        var itemDuration = nestItemDurationTicks(plan.nestedItem);
        if (isFinite(itemDuration) && Math.abs(itemDuration - wantedDuration) > NEST_TOLERANCE_TICKS) {
            return { ok: false, code: "NEST_DURATION_MISMATCH", message: "The nested sequence's duration did not match the selected clip." };
        }
        return { ok: true, code: "OK", message: "" };
    }

    function createIndividualNestFast(ctx, plan, index, planCount) {
        var sequence = ctx.sequence;
        activateSequence(ctx.project, sequence);
        if (ctx.savedTargeting && ctx.savedTargeting.supported) {
            applyTargetingDiff(sequence, ctx, plan.videoTrackSet, plan.audioTrackSet);
        }
        setNestInOutRange(sequence, plan.startTicks, plan.endTicks, ctx.halfFrameSec || 0);

        var ignoreTargeting = !(ctx.savedTargeting && ctx.savedTargeting.supported);
        var nested = null;
        try { nested = sequence.createSubsequence(ignoreTargeting); } catch (eCreate) { nested = null; }
        if (!nested) {
            failNest("SUBSEQUENCE_FAILED", "Could not create a nested sequence for a selected clip.");
        }

        plan.nested = nested;
        plan.nestedItem = null;
        try { plan.nestedItem = nested.projectItem; } catch (eItem) { plan.nestedItem = null; }
        if (!plan.nestedItem) {
            failNest("SUBSEQUENCE_FAILED", "Could not prepare the nested sequence.");
        }
        plan.nestedItemNodeId = clipNodeId(plan.nestedItem);
        if (!plan.nestedItemNodeId) {
            failNest("SUBSEQUENCE_FAILED", "Could not read the nested sequence's identity.");
        }

        ctx.created.push(plan);
        try { nested.name = nestSequenceName(sequence, plan, index, planCount); } catch (eName) {}

        var check = pruneAndVerifyNested(nested, plan);
        if (!check.ok) {
            failNest(check.code, check.message);
        }
    }

    function createNestPlanSubsequence(ctx, plan, index, planCount) {
        var sequence = ctx.sequence;
        activateSequence(ctx.project, sequence);
        ensureSelection(sequence, plan.selection, ctx.byNodeId);
        if (ctx.savedTargeting && ctx.savedTargeting.supported) {
            applyCreationTargeting(sequence, plan);
        }
        sequence.setInPoint(plan.startTicks / TICKS_PER_SECOND);
        sequence.setOutPoint(plan.endTicks / TICKS_PER_SECOND);

        var nested = null;
        try { nested = sequence.createSubsequence(false); } catch (eCreate) { nested = null; }
        if (!nested) {
            failNest("SUBSEQUENCE_FAILED", "Could not create a nested sequence for a selected clip.");
        }

        plan.nested = nested;
        plan.nestedItem = null;
        try { plan.nestedItem = nested.projectItem; } catch (eItem) { plan.nestedItem = null; }
        if (!plan.nestedItem) {
            failNest("SUBSEQUENCE_FAILED", "Could not prepare the nested sequence.");
        }
        plan.nestedItemNodeId = clipNodeId(plan.nestedItem);
        if (!plan.nestedItemNodeId) {
            failNest("SUBSEQUENCE_FAILED", "Could not read the nested sequence's identity.");
        }
        ctx.created.push(plan);

        try { nested.name = nestSequenceName(sequence, plan, index, planCount); } catch (eName) {}

        var check = verifyNestedContent(nested, plan);
        if (!check.ok) {
            failNest(check.code, check.message);
        }
    }

    function snapshotNestTimeline(sequence) {
        var entries = allClipEntries(sequence);
        var snapshot = [];
        for (var i = 0; i < entries.length; i++) {
            snapshot.push({
                key: entries[i].type + ":" + entries[i].nodeId,
                type: entries[i].type,
                trackIndex: entries[i].trackIndex,
                nodeId: entries[i].nodeId,
                projectItemNodeId: entries[i].projectItemNodeId,
                startTicks: String(entries[i].startTicks),
                endTicks: String(entries[i].endTicks)
            });
        }
        return snapshot;
    }

    // A nest insert only writes to the destination tracks and removes the
    // plan's own source clips, so those are the only tracks that need a
    // before/after inventory. This keeps the check cheap on long timelines.
    function nestSnapshotTracks(sequence, plan) {
        var videoIndices = [];
        var audioIndices = [];
        var i;
        for (i = 0; i < plan.videoTrackIndices.length; i++) videoIndices.push(plan.videoTrackIndices[i]);
        if (plan.destVideoTrackIndex >= 0) videoIndices.push(plan.destVideoTrackIndex);
        for (i = 0; i < plan.audioTrackIndices.length; i++) audioIndices.push(plan.audioTrackIndices[i]);
        if (plan.destAudioTrackIndex >= 0) audioIndices.push(plan.destAudioTrackIndex);
        return snapshotTracks(sequence, videoIndices, audioIndices);
    }

    function findNestClip(sequence, nodeId) {
        if (!nodeId) return null;
        var entries = allClipEntries(sequence);
        for (var i = 0; i < entries.length; i++) {
            if (entries[i].nodeId === nodeId) return entries[i];
        }
        return null;
    }

    function findNestClipOnTrack(sequence, nodeId, type, trackIndex) {
        if (!nodeId) return null;
        var tracks = type === "video" ? sequence.videoTracks : sequence.audioTracks;
        var track = null;
        try { track = tracks[trackIndex]; } catch (eTrack) { track = null; }
        if (!track) return null;
        var entries = entriesOnTrack(track, type, trackIndex);
        for (var i = 0; i < entries.length; i++) {
            if (entries[i].nodeId === nodeId) return entries[i];
        }
        return null;
    }

    function removeNestClip(sequence, nodeId) {
        var entry = findNestClip(sequence, nodeId);
        if (!entry) return true;
        try { entry.clip.remove(0, 0); } catch (e) { return false; }
        return !findNestClip(sequence, nodeId);
    }

    // Removals happen on known tracks; scanning just that track keeps multi-clip
    // nests linear instead of scanning the whole timeline per clip.
    function removeNestClipAt(sequence, nodeId, type, trackIndex) {
        var entry = findNestClipOnTrack(sequence, nodeId, type, trackIndex);
        if (!entry) return true;
        try { entry.clip.remove(0, 0); } catch (e) { return false; }
        return !findNestClipOnTrack(sequence, nodeId, type, trackIndex);
    }

    function entriesOnTrack(track, type, trackIndex) {
        var entries = [];
        var count = 0;
        try { count = track.clips.numItems; } catch (eCount) { count = 0; }
        for (var c = 0; c < count; c++) {
            var clip = track.clips[c];
            entries.push({
                type: type,
                trackIndex: trackIndex,
                track: track,
                clip: clip,
                nodeId: clipNodeId(clip),
                projectItemNodeId: clipProjectItemId(clip),
                startTicks: ticksOf(clip.start),
                endTicks: ticksOf(clip.end)
            });
        }
        return entries;
    }

    // The nest insert only writes the destination video track; linked audio can
    // only appear on audio tracks. Scanning just those beats reading every
    // video clip in a long sequence.
    function nestedEntriesForPlan(sequence, plan) {
        var result = [];
        if (!plan.nestedItemNodeId) return result;

        var videoTrack = null;
        try { videoTrack = sequence.videoTracks[plan.destVideoTrackIndex]; } catch (eVideo) { videoTrack = null; }
        if (videoTrack) {
            var videos = entriesOnTrack(videoTrack, "video", plan.destVideoTrackIndex);
            for (var v = 0; v < videos.length; v++) {
                if (videos[v].projectItemNodeId === plan.nestedItemNodeId) result.push(videos[v]);
            }
        }

        var audioCount = trackCountOf(sequence.audioTracks);
        for (var a = 0; a < audioCount; a++) {
            var audios = entriesOnTrack(sequence.audioTracks[a], "audio", a);
            for (var i = 0; i < audios.length; i++) {
                if (audios[i].projectItemNodeId === plan.nestedItemNodeId) result.push(audios[i]);
            }
        }
        return result;
    }

    function pruneNestedClips(sequence, plan, wantsAudio) {
        var nested = nestedEntriesForPlan(sequence, plan);
        var keepVideo = null;
        var keepAudio = null;
        var fallbackVideo = null;
        var i;

        for (i = 0; i < nested.length; i++) {
            var entry = nested[i];
            if (entry.type === "video") {
                if (!fallbackVideo) fallbackVideo = entry;
                if (!keepVideo && entry.trackIndex === plan.destVideoTrackIndex && sameNestRange(entry, plan)) {
                    keepVideo = entry;
                }
            } else if (entry.type === "audio" && wantsAudio) {
                if (!keepAudio && entry.trackIndex === plan.destAudioTrackIndex && sameNestRange(entry, plan)) {
                    keepAudio = entry;
                }
            }
        }
        if (!keepVideo) keepVideo = fallbackVideo;

        for (i = 0; i < nested.length; i++) {
            var current = nested[i];
            if (keepVideo && current.nodeId === keepVideo.nodeId) continue;
            if (keepAudio && current.nodeId === keepAudio.nodeId) continue;
            try { current.clip.remove(0, 0); } catch (eRemove) {}
        }
        return { video: keepVideo, audio: keepAudio };
    }

    function nestedVideoAt(sequence, plan) {
        var entries = nestedEntriesForPlan(sequence, plan);
        for (var i = 0; i < entries.length; i++) {
            var entry = entries[i];
            if (entry.type === "video" && entry.trackIndex === plan.destVideoTrackIndex && sameNestRange(entry, plan)) {
                return entry;
            }
        }
        return null;
    }

    function findPlacedOnTrack(track, type, trackIndex, itemNodeId, plan, originalIdMap) {
        if (!track) return { placed: null, extras: [], originalFound: false };
        var count = 0;
        try { count = track.clips.numItems; } catch (eC) { count = 0; }
        var placed = null;
        var extras = [];
        var originalFound = false;
        for (var c = 0; c < count; c++) {
            var clip = track.clips[c];
            var nId = clipNodeId(clip);
            if (originalIdMap[nId]) {
                originalFound = true;
            }
            var pId = clipProjectItemId(clip);
            if (pId !== itemNodeId) continue;
            var sTicks = ticksOf(clip.start);
            var eTicks = ticksOf(clip.end);
            if (!placed && Math.abs(sTicks - plan.startTicks) <= NEST_TOLERANCE_TICKS &&
                Math.abs(eTicks - plan.endTicks) <= NEST_TOLERANCE_TICKS) {
                placed = {
                    type: type,
                    trackIndex: trackIndex,
                    clip: clip,
                    nodeId: nId
                };
            } else if (rangesOverlap(sTicks, eTicks, plan.startTicks, plan.endTicks)) {
                extras.push(clip);
            }
        }
        return { placed: placed, extras: extras, originalFound: originalFound };
    }

    // Fast Excalibur-style overwriteClip placement for individual nests: targets
    // and checks only the destination track(s) in a single pass instead of
    // snapshotting and diffing all tracks multiple times per clip.
    function insertIndividualNestFast(ctx, plan) {
        var sequence = ctx.sequence;
        var insertTime = new Time();
        insertTime.ticks = String(plan.startTicks);
        ctx.timelineTouched = true;

        var wantsVideo = plan.videoJobs && plan.videoJobs.length > 0;
        var wantsAudio = false;
        var e;
        for (e = 0; e < plan.expected.length; e++) {
            if (plan.expected[e].type === "audio") { wantsAudio = true; break; }
        }

        if (ctx.savedTargeting && ctx.savedTargeting.supported) {
            var vSet = {};
            var aSet = {};
            if (plan.destVideoTrackIndex >= 0) vSet[plan.destVideoTrackIndex] = true;
            if (wantsAudio && plan.destAudioTrackIndex >= 0) aSet[plan.destAudioTrackIndex] = true;
            applyTargetingDiff(sequence, ctx, vSet, aSet);
        }

        if (wantsVideo) {
            var doVideoOverwrite = function () {
                try {
                    sequence.videoTracks[plan.destVideoTrackIndex].overwriteClip(plan.nestedItem, insertTime);
                } catch (eOv) {}
            };
            if (!wantsAudio && !ctx.batchAudioLocked) {
                withLockedTracks(sequence.audioTracks, doVideoOverwrite);
            } else {
                doVideoOverwrite();
            }
        } else {
            var doAudioOverwrite = function () {
                try {
                    sequence.audioTracks[plan.destAudioTrackIndex].overwriteClip(plan.nestedItem, insertTime);
                } catch (eAo) {}
            };
            if (!ctx.batchVideoLocked) {
                withLockedTracks(sequence.videoTracks, doAudioOverwrite);
            } else {
                doAudioOverwrite();
            }
        }

        plan.keepSequence = true;

        var origMap = {};
        var i;
        for (i = 0; i < plan.videoJobs.length; i++) origMap[plan.videoJobs[i].nodeId] = true;
        for (i = 0; i < plan.audioJobs.length; i++) origMap[plan.audioJobs[i].nodeId] = true;

        var placedVideo = null;
        if (wantsVideo) {
            var vTrack = sequence.videoTracks[plan.destVideoTrackIndex];
            var vRes = findPlacedOnTrack(vTrack, "video", plan.destVideoTrackIndex, plan.nestedItemNodeId, plan, origMap);
            if (!vRes.placed) {
                failNest("INSERT_FAILED", "A nested clip could not be placed on the timeline.");
            }
            if (vRes.originalFound) {
                failNest("ORIGINAL_REMAINS", "An original clip could not be replaced. Check the timeline.");
            }
            for (i = 0; i < vRes.extras.length; i++) {
                try { vRes.extras[i].remove(0, 0); } catch (eVExtra) {}
            }
            placedVideo = vRes.placed;
            plan.insertedVideoNodeId = placedVideo.nodeId;
        }

        var placedAudio = null;
        if (wantsAudio) {
            var aTrack = sequence.audioTracks[plan.destAudioTrackIndex];
            var aRes = findPlacedOnTrack(aTrack, "audio", plan.destAudioTrackIndex, plan.nestedItemNodeId, plan, origMap);
            if (!aRes.placed) {
                try { aTrack.overwriteClip(plan.nestedItem, insertTime); } catch (eAudioRetry) {}
                aRes = findPlacedOnTrack(aTrack, "audio", plan.destAudioTrackIndex, plan.nestedItemNodeId, plan, origMap);
            }
            if (!aRes.placed) {
                failNest("NEST_AUDIO_MISSING", "The nested clip's audio could not be placed.");
            }
            if (aRes.originalFound) {
                failNest("ORIGINAL_REMAINS", "An original audio clip could not be replaced. Check the timeline.");
            }
            for (i = 0; i < aRes.extras.length; i++) {
                try { aRes.extras[i].remove(0, 0); } catch (eAExtra) {}
            }
            placedAudio = aRes.placed;
            plan.insertedAudioNodeId = placedAudio.nodeId;
            ctx.expectedAudioNodeByItem[plan.nestedItemNodeId] = placedAudio.nodeId;

            // videoTracks[v].overwriteClip can mirror linked audio onto audioTracks[v];
            // prune that track right away if it differs from destAudioTrackIndex.
            var aTrackCount = trackCountOf(sequence.audioTracks);
            if (wantsVideo && aTrackCount > 0) {
                var mirroredAudioIdx = plan.destVideoTrackIndex < aTrackCount ? plan.destVideoTrackIndex : (aTrackCount - 1);
                if (mirroredAudioIdx >= 0 && mirroredAudioIdx !== plan.destAudioTrackIndex) {
                    pruneNestedItemOnTrack(sequence.audioTracks[mirroredAudioIdx], plan.nestedItemNodeId, "");
                }
            }
        } else {
            ctx.expectedAudioNodeByItem[plan.nestedItemNodeId] = "__NONE__";
        }

        if (placedVideo && placedVideo.clip) {
            ctx.placedClips.push(placedVideo.clip);
        } else if (placedAudio && placedAudio.clip) {
            ctx.placedClips.push(placedAudio.clip);
        }

        plan.inserted = true;
        ctx.insertedCount++;
    }

    function pruneNestedItemOnTrack(track, nestedItemNodeId, keepClipNodeId) {
        if (!track || !nestedItemNodeId) return;
        var count = 0;
        try { count = track.clips.numItems; } catch (eC) { count = 0; }
        for (var c = count - 1; c >= 0; c--) {
            var clip = track.clips[c];
            if (clipProjectItemId(clip) !== nestedItemNodeId) continue;
            if (keepClipNodeId && clipNodeId(clip) === keepClipNodeId) continue;
            try { clip.remove(0, 0); } catch (eRm) {}
        }
    }

    function sweepStrayNestedAudio(sequence, expectedAudioNodeByItem) {
        if (!sequence || !expectedAudioNodeByItem) return;
        var hasKeys = false;
        for (var k in expectedAudioNodeByItem) {
            if (expectedAudioNodeByItem.hasOwnProperty && expectedAudioNodeByItem.hasOwnProperty(k)) {
                hasKeys = true;
                break;
            }
        }
        if (!hasKeys) return;
        var aCount = trackCountOf(sequence.audioTracks);
        for (var a = 0; a < aCount; a++) {
            var track = sequence.audioTracks[a];
            var count = 0;
            try { count = track.clips.numItems; } catch (eC) { count = 0; }
            for (var c = count - 1; c >= 0; c--) {
                var clip = track.clips[c];
                var itemId = clipProjectItemId(clip);
                if (!itemId) continue;
                var keepId = expectedAudioNodeByItem[itemId];
                if (!keepId) continue;
                if (keepId !== "__NONE__" && clipNodeId(clip) === keepId) continue;
                try { clip.remove(0, 0); } catch (eRm) {}
            }
        }
    }

    function insertNestPlan(ctx, plan) {
        var sequence = ctx.sequence;
        var insertTime = new Time();
        insertTime.ticks = String(plan.startTicks);

        var before = nestSnapshotTracks(sequence, plan);
        ctx.timelineTouched = true;
        if (ctx.savedTargeting && ctx.savedTargeting.supported) {
            applyInsertionTargeting(sequence, plan);
        }

        // Track.overwriteClip is the only placement call used here: it takes
        // the same Time object the adjustment-layer path already uses, while
        // Sequence.overwriteClip has been observed to ignore a seconds string
        // and overwrite from time zero.
        var wantsVideo = plan.videoJobs && plan.videoJobs.length > 0;
        var wantsAudio = false;
        for (var e = 0; e < plan.expected.length; e++) {
            if (plan.expected[e].type === "audio") { wantsAudio = true; break; }
        }

        if (wantsVideo) {
            var doVideoOverwrite = function () {
                try {
                    sequence.videoTracks[plan.destVideoTrackIndex].overwriteClip(plan.nestedItem, insertTime);
                } catch (eTrackOverwrite) {}
            };
            if (!wantsAudio) {
                withLockedTracks(sequence.audioTracks, doVideoOverwrite);
            } else {
                doVideoOverwrite();
            }
            var placed = nestedVideoAt(sequence, plan);
            if (!placed) {
                failNest("INSERT_FAILED", "A nested clip could not be placed on the timeline.");
            }
        } else {
            withLockedTracks(sequence.videoTracks, function () {
                try {
                    sequence.audioTracks[plan.destAudioTrackIndex].overwriteClip(plan.nestedItem, insertTime);
                } catch (eAudioOverwrite) {}
            });
            var placedAudioCheck = pruneNestedClips(sequence, plan, true);
            if (!placedAudioCheck.audio) {
                failNest("INSERT_FAILED", "A nested audio clip could not be placed on the timeline.");
            }
        }

        // From here on the sequence is referenced by a timeline clip, so it
        // must never be deleted during cleanup.
        plan.keepSequence = true;

        if (plan.type === "combined") {
            var i;
            for (i = 0; i < plan.videoJobs.length; i++) {
                var videoJob = plan.videoJobs[i];
                if (videoJob.trackIndex === plan.destVideoTrackIndex) continue;
                if (!removeNestClipAt(sequence, videoJob.nodeId, "video", videoJob.trackIndex)) {
                    failNest("REMOVE_FAILED", "An original clip could not be removed from the timeline.");
                }
            }
            for (i = 0; i < plan.audioJobs.length; i++) {
                var audioJob = plan.audioJobs[i];
                if (audioJob.trackIndex === plan.destAudioTrackIndex) continue;
                if (!removeNestClipAt(sequence, audioJob.nodeId, "audio", audioJob.trackIndex)) {
                    failNest("REMOVE_FAILED", "An original audio clip could not be removed from the timeline.");
                }
            }
        }

        var pruned = pruneNestedClips(sequence, plan, wantsAudio);

        if (wantsAudio && !pruned.audio) {
            try {
                sequence.audioTracks[plan.destAudioTrackIndex].overwriteClip(plan.nestedItem, insertTime);
            } catch (eAudioFallback) {}
            pruned = pruneNestedClips(sequence, plan, wantsAudio);
        }

        if (wantsVideo && !pruned.video) {
            failNest("NEST_CLIP_MISSING", "The nested clip was not placed at the selected range.");
        }
        if (wantsAudio && !pruned.audio) {
            failNest("NEST_AUDIO_MISSING", "The nested clip's audio could not be placed.");
        }

        plan.insertedVideoNodeId = pruned.video ? pruned.video.nodeId : "";
        plan.insertedAudioNodeId = pruned.audio ? pruned.audio.nodeId : "";

        var after = nestSnapshotTracks(sequence, plan);
        var difference = diffTimeline(before, after);
        var verified = verifyNestDiff(difference, plan, wantsAudio);
        if (!verified.ok) {
            failNest(verified.code, verified.message);
        }

        plan.inserted = true;
        ctx.insertedCount++;
    }

    function verifyNestDiff(difference, plan, wantsAudio) {
        var expectedRemoved = [];
        var expectedMap = {};
        var i;

        for (i = 0; i < plan.videoJobs.length; i++) {
            expectedMap[plan.videoJobs[i].nodeId] = true;
            expectedRemoved.push(plan.videoJobs[i].nodeId);
        }
        for (i = 0; i < plan.audioJobs.length; i++) {
            if (!expectedMap[plan.audioJobs[i].nodeId]) {
                expectedMap[plan.audioJobs[i].nodeId] = true;
                expectedRemoved.push(plan.audioJobs[i].nodeId);
            }
        }

        for (i = 0; i < difference.removed.length; i++) {
            if (!expectedMap[difference.removed[i].nodeId]) {
                return {
                    ok: false,
                    code: "COLLATERAL_CHANGE",
                    message: "An unrelated clip was changed. Check the timeline."
                };
            }
        }
        var removedMap = {};
        for (i = 0; i < difference.removed.length; i++) removedMap[difference.removed[i].nodeId] = true;
        for (i = 0; i < expectedRemoved.length; i++) {
            if (!removedMap[expectedRemoved[i]]) {
                return {
                    ok: false,
                    code: "ORIGINAL_REMAINS",
                    message: "An original clip could not be replaced. Check the timeline."
                };
            }
        }

        if (difference.changed.length > 0) {
            return {
                ok: false,
                code: "COLLATERAL_CHANGE",
                message: "Another clip was trimmed or moved. Check the timeline."
            };
        }

        var addedVideo = null;
        var addedAudio = null;
        for (i = 0; i < difference.added.length; i++) {
            var added = difference.added[i];
            if (added.projectItemNodeId !== plan.nestedItemNodeId) {
                return {
                    ok: false,
                    code: "COLLATERAL_CHANGE",
                    message: "Another clip appeared on the timeline. Check it before continuing."
                };
            }
            if (added.type === "video") {
                if (addedVideo) {
                    return { ok: false, code: "DUPLICATE_NEST", message: "More than one nested clip was placed. Check the timeline." };
                }
                addedVideo = added;
            } else if (added.type === "audio") {
                if (addedAudio) {
                    return { ok: false, code: "DUPLICATE_NEST", message: "The nested audio was placed more than once. Check the timeline." };
                }
                addedAudio = added;
            }
        }

        var wantsVideo = plan.videoJobs && plan.videoJobs.length > 0;
        if (wantsVideo) {
            if (!addedVideo) {
                return { ok: false, code: "NEST_CLIP_MISSING", message: "The nested clip was not found on the timeline." };
            }
            if (addedVideo.trackIndex !== plan.destVideoTrackIndex ||
                !sameNestRange({ startTicks: parseFloat(addedVideo.startTicks), endTicks: parseFloat(addedVideo.endTicks) }, plan)) {
                return {
                    ok: false,
                    code: "NEST_RANGE_MISMATCH",
                    message: "The nested clip did not land at the selected range. Check the timeline."
                };
            }
        }

        if (wantsAudio) {
            if (!addedAudio) {
                return { ok: false, code: "NEST_AUDIO_MISSING", message: "The nested clip's audio was not found on the timeline." };
            }
            if (addedAudio.trackIndex !== plan.destAudioTrackIndex ||
                !sameNestRange({ startTicks: parseFloat(addedAudio.startTicks), endTicks: parseFloat(addedAudio.endTicks) }, plan)) {
                return {
                    ok: false,
                    code: "NEST_AUDIO_RANGE_MISMATCH",
                    message: "The nested clip's audio did not land at the selected range. Check the timeline."
                };
            }
        } else if (addedAudio) {
            return {
                ok: false,
                code: "STRAY_NEST_AUDIO",
                message: "Unexpected audio was added inside the nest. Check the timeline."
            };
        }

        return { ok: true, code: "OK", message: "" };
    }

    function cleanupNest(ctx) {
        try {
            if (ctx.batchAudioLocked && ctx.sequence) {
                unlockBatchTracks(ctx.batchAudioLocked);
                ctx.batchAudioLocked = null;
            }
            if (ctx.batchVideoLocked && ctx.sequence) {
                unlockBatchTracks(ctx.batchVideoLocked);
                ctx.batchVideoLocked = null;
            }
            if (ctx.sequence) {
                activateSequence(ctx.project, ctx.sequence);
                try { restoreSequenceMarks(ctx.sequence, ctx.savedMarks); } catch (eMarks) {}
                try { restoreTargeting(ctx.sequence, ctx.savedTargeting); } catch (eTarget) {}
                try {
                    if (ctx.success && ctx.placedClips && ctx.placedClips.length > 0) {
                        deselectSequenceClips(ctx.sequence);
                        for (var pc = 0; pc < ctx.placedClips.length; pc++) {
                            try { ctx.placedClips[pc].setSelected(true, true); } catch (eSelPc) {}
                        }
                    } else if (ctx.success && ctx.resultSelection) {
                        applySelection(ctx.sequence, ctx.resultSelection);
                    } else if (ctx.savedSelection) {
                        applySelection(ctx.sequence, ctx.savedSelection);
                    }
                } catch (eSelection) {}
                try {
                    var pos = ctx.sequence.getPlayerPosition();
                    if (pos && pos.ticks) ctx.sequence.setPlayerPosition(String(pos.ticks));
                } catch (eRefresh) {}
                // Audio-only overwriteClip while video tracks are locked can leave
                // Premiere's video render cache black for overlapping video clips;
                // toggling disabled forces a clean re-composite without altering the clip.
                if (ctx.success && ctx.created && ctx.created.length) {
                    var hasAudioOnly = false;
                    for (var pIdx = 0; pIdx < ctx.created.length; pIdx++) {
                        if (!ctx.created[pIdx].videoJobs || ctx.created[pIdx].videoJobs.length === 0) {
                            hasAudioOnly = true;
                            break;
                        }
                    }
                    if (hasAudioOnly) {
                        try {
                            var vCount = trackCountOf(ctx.sequence.videoTracks);
                            for (var vt = 0; vt < vCount; vt++) {
                                var vTrack = ctx.sequence.videoTracks[vt];
                                var vcCount = 0;
                                try { vcCount = vTrack.clips.numItems; } catch (eVc) { vcCount = 0; }
                                for (var vc = 0; vc < vcCount; vc++) {
                                    var vClip = vTrack.clips[vc];
                                    var vStart = ticksOf(vClip.start);
                                    var vEnd = ticksOf(vClip.end);
                                    for (var p2 = 0; p2 < ctx.created.length; p2++) {
                                        var pl = ctx.created[p2];
                                        if (pl.videoJobs && pl.videoJobs.length > 0) continue;
                                        if (rangesOverlap(vStart, vEnd, pl.startTicks, pl.endTicks)) {
                                            try {
                                                if (!vClip.disabled) {
                                                    vClip.disabled = true;
                                                    vClip.disabled = false;
                                                }
                                            } catch (eDis) {}
                                            break;
                                        }
                                    }
                                }
                            }
                        } catch (eFixV) {}
                    }
                }
            }
            for (var i = 0; i < ctx.created.length; i++) {
                var plan = ctx.created[i];
                if (plan.keepSequence) continue;
                try {
                    if (plan.nestedItem) deleteProjectItem(ctx.project, plan.nestedItem);
                } catch (eDelete) {}
            }
        } catch (eCleanup) {}
    }

    function nestFailureSuffix(ctx) {
        if (ctx.insertedCount === 1) {
            return " 1 clip was nested before the error. Check the timeline.";
        }
        if (ctx.insertedCount > 1) {
            return " " + ctx.insertedCount + " clips were nested before the error. Check the timeline.";
        }
        if (ctx.timelineTouched) {
            return " The timeline may have changed. Check it before continuing.";
        }
        return " Nothing was changed.";
    }

    function lockBatchTracks(tracks) {
        var saved = [];
        var count = 0;
        try { count = tracks.numTracks; } catch (eC) { count = 0; }
        for (var i = 0; i < count; i++) {
            var track = tracks[i];
            var wasLocked = trackIsLocked(track);
            saved.push({ track: track, locked: wasLocked });
            if (!wasLocked) {
                try { track.setLocked(1); } catch (eL) {}
            }
        }
        return saved;
    }

    function unlockBatchTracks(saved) {
        if (!saved) return;
        for (var i = 0; i < saved.length; i++) {
            if (!saved[i].locked) {
                try { saved[i].track.setLocked(0); } catch (eU) {}
            }
        }
    }

    function computeHalfFrameSeconds(sequence) {
        try {
            var tb = Number(sequence.timebase);
            if (isFinite(tb) && tb > 0) return (tb * 0.5) / TICKS_PER_SECOND;
        } catch (eTb) {}
        return 0;
    }

    function nestClips(combined, unnest) {
        if (unnest) {
            return unnestClips();
        }
        var ctx = {
            project: null,
            sequence: null,
            savedMarks: null,
            savedSelection: null,
            savedTargeting: null,
            currentTargeting: null,
            halfFrameSec: 0,
            batchAudioLocked: null,
            batchVideoLocked: null,
            expectedAudioNodeByItem: {},
            created: [],
            placedClips: [],
            insertedCount: 0,
            timelineTouched: false,
            success: false,
            resultSelection: null
        };

        try {
            var project = null;
            try { project = app.project; } catch (eProject) { project = null; }
            if (!project) {
                failNest("NO_PROJECT", "Open a project first.");
            }
            ctx.project = project;
            var version = 0;
            try { version = parseFloat(app.version); } catch (eVersion) { version = 0; }
            if (version && version < 22) {
                failNest("UNSUPPORTED_VERSION", "This version of Premiere Pro is not supported.");
            }

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eSequence) { sequence = null; }
            if (!activeSequenceReadable(sequence)) {
                failNest("NO_ACTIVE_SEQUENCE", "Open a sequence first.");
            }
            ctx.sequence = sequence;

            var built = buildNestPlans(sequence, combined);
            ctx.byNodeId = built.byNodeId;
            var plans = built.plans;
            var trackCache = {};
            var i;
            for (i = 0; i < plans.length; i++) {
                validateNestPlan(sequence, plans[i], built.entries, trackCache);
            }

            ctx.savedMarks = readSequenceMarks(sequence);
            ctx.savedSelection = selectedNodeIdMap(sequence);
            ctx.savedTargeting = readTargeting(sequence);
            ctx.halfFrameSec = computeHalfFrameSeconds(sequence);

            if (!combined) {
                var anyAudio = false;
                var anyVideo = false;
                for (i = 0; i < plans.length; i++) {
                    if (plans[i].videoJobs && plans[i].videoJobs.length > 0) anyVideo = true;
                    for (var e = 0; e < plans[i].expected.length; e++) {
                        if (plans[i].expected[e].type === "audio") { anyAudio = true; break; }
                    }
                }
                deselectSequenceClips(sequence);
                for (i = 0; i < plans.length; i++) {
                    createIndividualNestFast(ctx, plans[i], i, plans.length);
                }
                activateSequence(project, sequence);
                if (!anyAudio) {
                    ctx.batchAudioLocked = lockBatchTracks(sequence.audioTracks);
                } else if (!anyVideo) {
                    ctx.batchVideoLocked = lockBatchTracks(sequence.videoTracks);
                }
                for (i = 0; i < plans.length; i++) {
                    insertIndividualNestFast(ctx, plans[i]);
                }
                if (anyAudio || !ctx.batchAudioLocked) {
                    sweepStrayNestedAudio(sequence, ctx.expectedAudioNodeByItem);
                }
                if (ctx.batchAudioLocked) {
                    unlockBatchTracks(ctx.batchAudioLocked);
                    ctx.batchAudioLocked = null;
                }
                if (ctx.batchVideoLocked) {
                    unlockBatchTracks(ctx.batchVideoLocked);
                    ctx.batchVideoLocked = null;
                }
            } else {
                for (i = 0; i < plans.length; i++) {
                    createNestPlanSubsequence(ctx, plans[i], i, plans.length);
                }
                for (i = 0; i < plans.length; i++) {
                    insertNestPlan(ctx, plans[i]);
                }
            }

            var clipCount = 0;
            ctx.resultSelection = {};
            for (i = 0; i < plans.length; i++) {
                clipCount += plans[i].videoJobs.length > 0 ? plans[i].videoJobs.length : plans[i].audioJobs.length;
                if (plans[i].insertedVideoNodeId) {
                    ctx.resultSelection[plans[i].insertedVideoNodeId] = true;
                } else if (plans[i].insertedAudioNodeId) {
                    ctx.resultSelection[plans[i].insertedAudioNodeId] = true;
                }
            }

            ctx.success = true;
            if (plans.length === 1 && plans[0].type === "single") {
                return response(true, "OK", "Clip nested.");
            }
            if (plans.length === 1 && plans[0].type === "combined") {
                return response(true, "OK", "Nested " + clipCount + " clips into one clip.");
            }
            return response(true, "OK", "Nested " + clipCount + " clips.");
        } catch (e) {
            var code = e && e.openClickCode ? e.openClickCode : "UNEXPECTED_ERROR";
            var message = e && e.message ? e.message : "An unexpected error occurred.";
            return response(false, code, message + nestFailureSuffix(ctx));
        } finally {
            cleanupNest(ctx);
        }
    }

    // ---------------------------------------------------------------------
    // Unnest (Alt+click)
    //
    // Premiere has no unnest call. Every nested sequence clip on the active
    // sequence is measured first, then its source clips are overwritten back
    // onto the timeline at the nest position, trimmed to their original source
    // range. Nothing is touched unless every nest can be expanded safely.
    // ---------------------------------------------------------------------

    function failUnnest(code, message) {
        throw { openClickCode: code, message: message };
    }

    function sequenceByProjectItem(project) {
        var map = {};
        var count = 0;
        try { count = project.sequences.numSequences; } catch (eCount) { count = 0; }
        for (var i = 0; i < count; i++) {
            var seq = null;
            try { seq = project.sequences[i]; } catch (eSeq) { seq = null; }
            if (!seq) continue;
            var item = null;
            try { item = seq.projectItem; } catch (eItem) { item = null; }
            var id = item ? clipNodeId(item) : "";
            if (id) map[id] = seq;
        }
        return map;
    }

    function sameNestClipRange(a, b) {
        return Math.abs(a.startTicks - b.startTicks) <= NEST_TOLERANCE_TICKS &&
            Math.abs(a.endTicks - b.endTicks) <= NEST_TOLERANCE_TICKS;
    }

    function collectNestGroups(sequence, seqByItem, outEntries) {
        var entries = allClipEntries(sequence);
        if (outEntries) {
            for (var oe = 0; oe < entries.length; oe++) outEntries.push(entries[oe]);
        }
        var groups = [];
        var used = {};
        var i;
        var j;

        for (i = 0; i < entries.length; i++) {
            var anchor = entries[i];
            if (anchor.type !== "video" || used[anchor.nodeId]) continue;
            var nestedSeq = seqByItem[anchor.projectItemNodeId];
            if (!nestedSeq) continue;
            used[anchor.nodeId] = true;
            var group = { anchor: anchor, nestSequence: nestedSeq, audioParts: [] };
            for (j = 0; j < entries.length; j++) {
                var partner = entries[j];
                if (partner.type !== "audio" || used[partner.nodeId]) continue;
                if (partner.projectItemNodeId !== anchor.projectItemNodeId) continue;
                if (!sameNestClipRange(partner, anchor)) continue;
                used[partner.nodeId] = true;
                group.audioParts.push(partner);
            }
            groups.push(group);
        }

        for (i = 0; i < entries.length; i++) {
            var audioAnchor = entries[i];
            if (audioAnchor.type !== "audio" || used[audioAnchor.nodeId]) continue;
            var audioNest = seqByItem[audioAnchor.projectItemNodeId];
            if (!audioNest) continue;
            used[audioAnchor.nodeId] = true;
            groups.push({ anchor: audioAnchor, nestSequence: audioNest, audioParts: [] });
        }
        return groups;
    }

    function frameTicksOf(sequence) {
        var ticks = NaN;
        try { ticks = parseFloat(String(sequence.getSettings().videoFrameRate.ticks)); } catch (eSettings) { ticks = NaN; }
        return isFinite(ticks) && ticks > 0 ? ticks : NEST_TOLERANCE_TICKS;
    }

    function trackCountOf(tracks) {
        var count = 0;
        try { count = tracks.numTracks; } catch (eCount) { count = 0; }
        return count;
    }

    var UNNEST_BIN_NAME = "openClick Unnest";

    function ensureUnnestBin(project) {
        var root = null;
        try { root = project.rootItem; } catch (eRoot) { root = null; }
        if (!root) return null;
        var count = 0;
        try { count = root.children.numItems; } catch (eCount) { count = 0; }
        for (var i = 0; i < count; i++) {
            var child = null;
            try { child = root.children[i]; } catch (eChild) { child = null; }
            if (!child) continue;
            var type = -1;
            try { type = child.type; } catch (eType) { type = -1; }
            var name = "";
            try { name = String(child.name); } catch (eName) { name = ""; }
            if (type === 2 && name === UNNEST_BIN_NAME) return child;
        }
        try { return root.createBin(UNNEST_BIN_NAME); } catch (eCreateBin) { return null; }
    }

    // Track.overwriteClip ignores a project item's in/out points in current
    // Premiere builds, so trimmed restores need a subclip, which carries its
    // source range by construction. The subclip is kept (a timeline clip uses
    // it) and parked in one bin so the project stays tidy.
    function trimmedItemDurationTicks(item) {
        var inTicks = NaN;
        var outTicks = NaN;
        try { inTicks = ticksOf(item.getInPoint()); } catch (eIn) { inTicks = NaN; }
        try { outTicks = ticksOf(item.getOutPoint(4)); } catch (eOut) { outTicks = NaN; }
        return outTicks - inTicks;
    }

    function createTrimmedItem(ctx, tolerance, sourceItem, kind, inTicks, outTicks, softBoundaries) {
        var sourceName = "";
        try { sourceName = String(sourceItem.name); } catch (eName) { sourceName = ""; }
        var wanted = outTicks - inTicks;
        var hardBounds = softBoundaries ? 0 : 1;
        // Documented units are tick strings, but some builds clamp or misread
        // them; measuring the new item shows which encoding actually took.
        var attempts = [
            { via: "subclip-ticks", start: String(Math.round(inTicks)), end: String(Math.round(outTicks)) },
            { via: "subclip-seconds", start: inTicks / TICKS_PER_SECOND, end: outTicks / TICKS_PER_SECOND }
        ];
        for (var i = 0; i < attempts.length; i++) {
            var sub = null;
            try {
                sub = sourceItem.createSubClip(
                    sourceName || "openClick clip",
                    attempts[i].start,
                    attempts[i].end,
                    hardBounds,
                    kind === "video" ? 1 : 0,
                    kind === "audio" ? 1 : 0
                );
            } catch (eCreate) { sub = null; }
            if (!sub) continue;
            var nodeId = clipNodeId(sub);
            if (!nodeId) continue;
            var measured = trimmedItemDurationTicks(sub);
            if (softBoundaries || !isFinite(measured) || Math.abs(measured - wanted) <= tolerance) {
                return { item: sub, nodeId: nodeId, via: attempts[i].via };
            }
            ctx.trimDetail = attempts[i].via + "-duration=" + secondsText(measured);
            if (nodeId !== clipNodeId(sourceItem)) {
                deleteProjectItem(ctx.project, sub);
            }
        }
        return null;
    }

    function secondsText(ticks) {
        return (ticks / TICKS_PER_SECOND).toFixed(3) + "s";
    }

    function parkTrimmedItem(ctx, sub) {
        if (!ctx.unnestBin) ctx.unnestBin = ensureUnnestBin(ctx.project);
        if (ctx.unnestBin) { try { sub.moveBin(ctx.unnestBin); } catch (eMove) {} }
    }

    function removeEmptyUnnestBin(project) {
        var root = null;
        try { root = project.rootItem; } catch (eRoot) { return; }
        var count = 0;
        try { count = root.children.numItems; } catch (eCount) { return; }
        for (var i = 0; i < count; i++) {
            var child = null;
            try { child = root.children[i]; } catch (eChild) { continue; }
            var type = -1;
            var name = "";
            try { type = child.type; } catch (eType) { type = -1; }
            try { name = String(child.name); } catch (eName) { name = ""; }
            if (type !== 2 || name !== UNNEST_BIN_NAME) continue;
            var inner = 0;
            try { inner = child.children.numItems; } catch (eInner) { inner = 0; }
            if (inner === 0) deleteProjectItem(project, child);
            return;
        }
    }

    function discardTrimmedItem(ctx, record) {
        if (!record || !record.owned || !record.item) return;
        var itemNodeId = clipNodeId(record.item);
        if (!itemNodeId) return;
        var entries = allClipEntries(ctx.sequence);
        for (var i = 0; i < entries.length; i++) {
            if (entries[i].projectItemNodeId === itemNodeId) return;
        }
        deleteProjectItem(ctx.project, record.item);
    }

    function trackClipIds(track) {
        var ids = {};
        var count = 0;
        try { count = track.clips.numItems; } catch (eCount) { count = 0; }
        for (var c = 0; c < count; c++) {
            var id = clipNodeId(track.clips[c]);
            if (id) ids[id] = true;
        }
        return ids;
    }

    // An overwrite can only change the track it targets, so placement checks
    // stay on that track instead of rescanning the whole sequence.
    function newClipOnTrack(track, kind, trackIndex, baseIds, match) {
        var entries = entriesOnTrack(track, kind, trackIndex);
        for (var i = 0; i < entries.length; i++) {
            if (baseIds[entries[i].nodeId]) continue;
            if (match(entries[i])) return entries[i];
        }
        return null;
    }

    function removeNewClipsOnTrack(track, kind, trackIndex, baseIds) {
        for (;;) {
            var found = newClipOnTrack(track, kind, trackIndex, baseIds, function () { return true; });
            if (!found) return;
            baseIds[found.nodeId] = true;
            try { found.clip.remove(0, 0); } catch (eRemove) {}
        }
    }

    function describeNewClipOnTrack(track, kind, trackIndex, baseIds) {
        var entry = newClipOnTrack(track, kind, trackIndex, baseIds, function () { return true; });
        if (!entry) return "no-new-clip";
        return "at " + secondsText(entry.startTicks) + " for " +
            secondsText(entry.endTicks - entry.startTicks);
    }

    function insertTrimmed(ctx, tolerance, trackIndex, track, sourceItem, kind, startTicks, inTicks, outTicks, softBoundaries) {
        var duration = outTicks - inTicks;
        var time = new Time();
        time.ticks = String(Math.round(startTicks));

        var fullIn = NaN;
        var fullOut = NaN;
        try { fullIn = ticksOf(sourceItem.getInPoint()); } catch (eFullIn) { fullIn = NaN; }
        try { fullOut = ticksOf(sourceItem.getOutPoint(4)); } catch (eFullOut) { fullOut = NaN; }
        var untrimmed = isFinite(fullIn) && isFinite(fullOut) &&
            Math.abs(inTicks - fullIn) <= tolerance &&
            Math.abs(outTicks - fullOut) <= tolerance;

        var item = sourceItem;
        var owned = false;
        var via = "source";
        if (!untrimmed) {
            var sub = createTrimmedItem(ctx, tolerance, sourceItem, kind, inTicks, outTicks, softBoundaries);
            if (!sub) {
                ctx.trimDetail = ctx.trimDetail || "subclip-unavailable";
                ctx.trimFailed = true;
                return null;
            }
            item = sub.item;
            owned = true;
            via = sub.via;
        }

        var itemNodeId = clipNodeId(item);
        var itemDur = trimmedItemDurationTicks(item);
        if (owned && (!isFinite(itemDur) || Math.abs(itemDur - duration) > tolerance)) {
            try {
                item.setInPoint(String(Math.round(inTicks)), 4);
                item.setOutPoint(String(Math.round(outTicks)), 4);
                itemDur = trimmedItemDurationTicks(item);
            } catch (eSetIo) {}
            if (!isFinite(itemDur) || Math.abs(itemDur - duration) > tolerance) {
                try {
                    var mt = kind === "video" ? 1 : 2;
                    item.setInPoint(String(Math.round(inTicks)), mt);
                    item.setOutPoint(String(Math.round(outTicks)), mt);
                    itemDur = trimmedItemDurationTicks(item);
                } catch (eSetIo2) {}
            }
        }

        // If a soft-boundary item (e.g. still image or adjustment layer) is still
        // longer than `duration`, overwriting directly at `startTicks` would
        // clobber neighbor clips to the right before we trim `end`. When any
        // clip sits in that danger zone, stage at `sequence.end`, trim, then move.
        var placeTicks = startTicks;
        var staged = false;
        if (softBoundaries && (!isFinite(itemDur) || itemDur > duration + tolerance)) {
            var dangerEnd = startTicks + (isFinite(itemDur) ? itemDur : TICKS_PER_SECOND * 10) + tolerance;
            var hasRightNeighbor = false;
            var tc = 0;
            try { tc = track.clips.numItems; } catch (eTc) { tc = 0; }
            for (var ci = 0; ci < tc; ci++) {
                var c = track.clips[ci];
                if (!c) continue;
                var cs = ticksOf(c.start);
                var ce = ticksOf(c.end);
                if (ce > startTicks + duration - tolerance && cs < dangerEnd) {
                    hasRightNeighbor = true;
                    break;
                }
            }
            if (hasRightNeighbor) {
                var seqEnd = ticksOf(ctx.sequence.end);
                if (!isFinite(seqEnd)) seqEnd = startTicks + duration;
                placeTicks = Math.max(seqEnd, startTicks + duration) + tolerance * 8;
                time.ticks = String(Math.round(placeTicks));
                staged = true;
            }
        }

        var base = trackClipIds(track);
        var matchesTarget = function (entry) {
            if (softBoundaries) {
                return Math.abs(entry.startTicks - placeTicks) <= tolerance;
            }
            return Math.abs(entry.startTicks - placeTicks) <= tolerance &&
                Math.abs((entry.endTicks - entry.startTicks) - duration) <= tolerance;
        };

        var placed = false;
        var found = null;
        try {
            placed = !!track.overwriteClip(item, time);
        } catch (eOverwrite) { placed = false; }
        found = newClipOnTrack(track, kind, trackIndex, base, matchesTarget);

        // Some builds drop the first overwrite after a project change, and
        // nothing has been placed yet, so retrying once is safe.
        if (!found) {
            try { placed = !!track.overwriteClip(item, time); } catch (eRetry) { placed = false; }
            found = newClipOnTrack(track, kind, trackIndex, base, matchesTarget);
        }

        if (found) {
            if (softBoundaries && (staged || Math.abs((found.endTicks - found.startTicks) - duration) > tolerance)) {
                try {
                    var tIn = new Time();
                    tIn.ticks = String(Math.round(inTicks));
                    var tOut = new Time();
                    tOut.ticks = String(Math.round(outTicks));
                    var tEnd = new Time();
                    tEnd.ticks = String(Math.round(placeTicks + duration));
                    found.clip.inPoint = tIn;
                    found.clip.outPoint = tOut;
                    found.clip.end = tEnd;
                } catch (eTrimSoft) {}
            }
            if (staged) {
                try {
                    var moveDelta = new Time();
                    moveDelta.seconds = (startTicks - placeTicks) / TICKS_PER_SECOND;
                    found.clip.move(moveDelta);
                } catch (eMoveBack) {}
            }
            if (owned) parkTrimmedItem(ctx, item);
            return { nodeId: found.nodeId, item: owned ? item : null, owned: owned, via: via };
        }

        // Placement is verified by position, not by project-item id: Premiere
        // can hand the timeline a different item reference than the one passed
        // in. An item match at another time is still worth reporting.
        var wrongTime = newClipOnTrack(track, kind, trackIndex, base, function (entry) {
            return !!itemNodeId && entry.projectItemNodeId === itemNodeId;
        });
        ctx.trimDetail = via + (placed ? "-misplaced " : "-not-placed ") +
            (wrongTime
                ? "at " + secondsText(wrongTime.startTicks)
                : describeNewClipOnTrack(track, kind, trackIndex, base));
        removeNewClipsOnTrack(track, kind, trackIndex, base);
        if (owned) deleteProjectItem(ctx.project, item);
        return null;
    }

    function findClipAt(sequence, type, trackIndex, itemNodeId, startTicks, duration, tolerance) {
        var tracks = type === "video" ? sequence.videoTracks : sequence.audioTracks;
        var track = null;
        try { track = tracks[trackIndex]; } catch (eTrack) { track = null; }
        if (!track) return null;
        var entries = entriesOnTrack(track, type, trackIndex);
        for (var i = 0; i < entries.length; i++) {
            var entry = entries[i];
            if (entry.projectItemNodeId !== itemNodeId) continue;
            if (Math.abs(entry.startTicks - startTicks) > tolerance) continue;
            if (Math.abs((entry.endTicks - entry.startTicks) - duration) > tolerance) continue;
            return entry;
        }
        return null;
    }

    function findNewAudioAt(sequence, startTicks, duration, tolerance, beforeIds) {
        var audioCount = trackCountOf(sequence.audioTracks);
        for (var t = 0; t < audioCount; t++) {
            var entries = entriesOnTrack(sequence.audioTracks[t], "audio", t);
            for (var i = 0; i < entries.length; i++) {
                var entry = entries[i];
                if (beforeIds[entry.nodeId]) continue;
                if (Math.abs(entry.startTicks - startTicks) > tolerance) continue;
                if (Math.abs((entry.endTicks - entry.startTicks) - duration) > tolerance) continue;
                return entry;
            }
        }
        return null;
    }

    function snapshotAllComponents(clip) {
        var list = [];
        var components = null;
        try { components = clip.components; } catch (eC) { return list; }
        if (!components) return list;
        var clipInTicks = NaN;
        try { clipInTicks = ticksOf(clip.inPoint); } catch (eIn) { clipInTicks = NaN; }
        var count = 0;
        try { count = components.numItems; } catch (eCount) { count = 0; }
        for (var i = 0; i < count; i++) {
            var comp = components[i];
            var matchName = "";
            var displayName = "";
            try { matchName = String(comp.matchName || ""); } catch (eM) { matchName = ""; }
            try { displayName = String(comp.displayName || ""); } catch (eD) { displayName = ""; }
            var props = [];
            var compProps = null;
            try { compProps = comp.properties; } catch (eP) { compProps = null; }
            if (compProps) {
                var pCount = 0;
                try { pCount = compProps.numItems; } catch (ePc) { pCount = 0; }
                for (var p = 0; p < pCount; p++) {
                    props.push(snapshotPropertyValue(compProps[p], clipInTicks));
                }
            }
            list.push({
                matchName: matchName,
                displayName: displayName,
                intrinsic: !!INTRINSIC_COMPONENTS[matchName],
                params: props
            });
        }
        return list;
    }

    function applyComponentsToPlacedClip(sequence, clip, type, trackIndex, startTicks, endTicks, snapList) {
        if (!clip || !snapList || !snapList.length) return;
        var targetInTicks = NaN;
        try { targetInTicks = ticksOf(clip.inPoint); } catch (eIn) { targetInTicks = NaN; }
        var isAudio = type === "audio";
        var qeItem = null;
        var qeSeq = null;

        for (var c = 0; c < snapList.length; c++) {
            var compSnap = snapList[c];
            if (compSnap.intrinsic) {
                try {
                    for (var ec = 0; ec < clip.components.numItems; ec++) {
                        if (String(clip.components[ec].matchName) === compSnap.matchName) {
                            writeComponentSnapshot(clip.components[ec], compSnap, targetInTicks);
                            break;
                        }
                    }
                } catch (eFind) {}
                continue;
            }
            if (!qeItem) {
                try { app.enableQE(); qeSeq = qe.project.getActiveSequence(); } catch (eQe) { qeSeq = null; }
                if (qeSeq) qeItem = findQeClipItem(trackIndex, startTicks, endTicks, qeSeq, isAudio);
            }
            if (!qeItem) continue;
            var candidates = effectCandidatesFor(compSnap, isAudio);
            for (var k = 0; k < candidates.length; k++) {
                var beforeCount = 0;
                try { beforeCount = clip.components.numItems; } catch (eBc) { beforeCount = 0; }
                try {
                    if (isAudio) qeItem.addAudioEffect(candidates[k]);
                    else qeItem.addVideoEffect(candidates[k]);
                } catch (eAdd) { continue; }
                var afterCount = 0;
                try { afterCount = clip.components.numItems; } catch (eAc) { afterCount = 0; }
                if (afterCount > beforeCount) {
                    writeComponentSnapshot(clip.components[afterCount - 1], compSnap, targetInTicks);
                    break;
                }
            }
        }
    }

    function planNestGroup(ctx, group, seqByItem, tolerance) {
        var nestedEntries = allClipEntries(group.nestSequence, true);
        if (!nestedEntries.length) {
            failUnnest("EMPTY_NEST", "One of the nested clips is empty and cannot be expanded.");
        }

        var nestStart = group.anchor.startTicks;
        var nestEnd = group.anchor.endTicks;
        var anchorInTicks = 0;
        try {
            var ai = ticksOf(group.anchor.clip.inPoint);
            if (isFinite(ai) && ai > 0) anchorInTicks = ai;
        } catch (eAi) { anchorInTicks = 0; }
        var anchorOutTicks = anchorInTicks + (nestEnd - nestStart);

        var plan = { items: [], video: 0, audio: 0 };
        for (var i = 0; i < nestedEntries.length; i++) {
            var entry = nestedEntries[i];
            if (seqByItem[entry.projectItemNodeId]) {
                failUnnest("NESTED_NEST", "A nest contains another nest. Unnest the inner nest first.");
            }
            var rawDuration = entry.outTicks - entry.inTicks;
            if (!isFinite(rawDuration) || rawDuration <= 0) {
                failUnnest("UNNEST_TRIM_UNKNOWN", "A clip inside a nest could not be measured.");
            }
            var entryEnd = entry.startTicks + rawDuration;
            // Skip clips completely outside a trimmed nest's visible window.
            if (entryEnd <= anchorInTicks + tolerance || entry.startTicks >= anchorOutTicks - tolerance) {
                continue;
            }
            var visStart = Math.max(entry.startTicks, anchorInTicks);
            var visEnd = Math.min(entryEnd, anchorOutTicks);
            var trimLeft = Math.max(0, visStart - entry.startTicks);
            var trimRight = Math.max(0, entryEnd - visEnd);
            var clampedIn = entry.inTicks + trimLeft;
            var clampedOut = entry.outTicks - trimRight;
            var duration = clampedOut - clampedIn;
            if (!isFinite(duration) || duration <= 0) continue;

            var targetStart = nestStart + (visStart - anchorInTicks);
            var targetTrackIndex = entry.trackIndex;
            if (nestedEntries.length === 1 && entry.type === group.anchor.type) {
                targetTrackIndex = group.anchor.trackIndex;
            }
            var tracks = entry.type === "video" ? ctx.sequence.videoTracks : ctx.sequence.audioTracks;
            if (targetTrackIndex >= trackCountOf(tracks)) {
                failUnnest("UNNEST_TRACK_MISSING", "A track used inside a nest is missing from this sequence.");
            }
            var item = null;
            try { item = entry.clip.projectItem; } catch (eItem) { item = null; }
            if (!item) {
                failUnnest("UNNEST_SOURCE_MISSING", "A clip inside a nest has no source media.");
            }
            plan.items.push({
                type: entry.type,
                trackIndex: targetTrackIndex,
                item: item,
                itemNodeId: entry.projectItemNodeId,
                startTicks: targetStart,
                inTicks: clampedIn,
                outTicks: clampedOut,
                duration: duration,
                effectsSnap: snapshotAllComponents(entry.clip)
            });
            if (entry.type === "video") plan.video++;
            else plan.audio++;
        }
        if (!plan.items.length) {
            failUnnest("EMPTY_NEST", "No visible clips were found inside the trimmed nest.");
        }
        return plan;
    }

    // Premiere can refuse a trimmed overwrite. Probing it by inserting beyond
    // the sequence end produced false failures (the insert was clipped or
    // dropped there), so the real placement is the only verification: the
    // subclip's duration is validated first, then the resulting timeline clip
    // is checked by position, and a failed group rolls back.
    function removeNestGroupClips(sequence, group) {
        removeNestClipAt(sequence, group.anchor.nodeId, group.anchor.type, group.anchor.trackIndex);
        for (var i = 0; i < group.audioParts.length; i++) {
            var part = group.audioParts[i];
            removeNestClipAt(sequence, part.nodeId, "audio", part.trackIndex);
        }
    }

    function rollbackNestGroup(ctx, group, inserted) {
        var sequence = ctx.sequence;
        var i;
        for (i = 0; i < inserted.length; i++) {
            if (inserted[i].preExisting) continue;
            removeNestClip(sequence, inserted[i].nodeId);
        }
        for (i = 0; i < inserted.length; i++) {
            discardTrimmedItem(ctx, inserted[i]);
        }

        var anchor = group.anchor;
        var tracks = anchor.type === "video" ? sequence.videoTracks : sequence.audioTracks;
        var item = null;
        try { item = anchor.clip.projectItem; } catch (eItem) { item = null; }
        if (!item) return false;

        var time = new Time();
        time.ticks = String(anchor.startTicks);
        try { tracks[anchor.trackIndex].overwriteClip(item, time); } catch (eAnchor) {}

        for (i = 0; i < group.audioParts.length; i++) {
            var part = group.audioParts[i];
            if (findNestClip(sequence, part.nodeId)) continue;
            var audioTracks = sequence.audioTracks;
            if (part.trackIndex >= trackCountOf(audioTracks)) continue;
            time = new Time();
            time.ticks = String(part.startTicks);
            try { audioTracks[part.trackIndex].overwriteClip(item, time); } catch (ePart) {}
        }

        var restored = !!findNestClip(sequence, anchor.nodeId);
        for (i = 0; i < group.audioParts.length; i++) {
            if (!findNestClip(sequence, group.audioParts[i].nodeId)) restored = false;
        }
        return restored;
    }

    function expandNestGroup(ctx, group, plan, tolerance) {
        var sequence = ctx.sequence;
        var inserted = [];
        var i;
        try {
            removeNestGroupClips(sequence, group);

            if (findNestClipOnTrack(sequence, group.anchor.nodeId, group.anchor.type, group.anchor.trackIndex)) {
                failUnnest("UNNEST_NEST_REMAINS", "A nested clip could not be removed from the timeline.");
            }

            for (i = 0; i < plan.items.length; i++) {
                var item = plan.items[i];
                var tracks = item.type === "video" ? sequence.videoTracks : sequence.audioTracks;
                var record = null;

                if (item.type === "audio") {
                    var existing = findClipAt(sequence, "audio", item.trackIndex, item.itemNodeId,
                        item.startTicks, item.duration, tolerance);
                    if (existing) {
                        record = { nodeId: existing.nodeId, item: null, owned: false, preExisting: true };
                    }
                    if (!record) {
                        // A video insert may have added linked audio already.
                        var auto = findNewAudioAt(sequence, item.startTicks, item.duration, tolerance, ctx.beforeIds);
                        if (auto) {
                            if (auto.trackIndex === item.trackIndex) {
                                record = { nodeId: auto.nodeId, item: null, owned: false };
                            } else {
                                try { auto.clip.remove(0, 0); } catch (eAuto) {}
                            }
                        }
                    }
                }

                if (!record) {
                    var doInsert = function () {
                        return insertTrimmed(ctx, tolerance, item.trackIndex, tracks[item.trackIndex],
                            item.item, item.type, item.startTicks, item.inTicks, item.outTicks, true);
                    };
                    if (item.type === "video" && plan.audio === 0) {
                        record = withLockedTracks(sequence.audioTracks, doInsert);
                    } else if (item.type === "audio" && plan.video === 0) {
                        record = withLockedTracks(sequence.videoTracks, doInsert);
                    } else {
                        record = doInsert();
                    }
                }

                if (!record) {
                    if (ctx.trimFailed) {
                        failUnnest("UNNEST_TRIM_UNSUPPORTED",
                            "Premiere did not accept the trimmed source range for unnesting. Nothing was changed. (" +
                            (ctx.trimDetail || "no-subclip") + ")");
                    }
                    failUnnest(item.type === "audio" ? "UNNEST_AUDIO_FAILED" : "UNNEST_INSERT_FAILED",
                        "A clip inside a nest could not be placed back on the timeline. (" +
                        (ctx.trimDetail || "no-detail") + ")");
                }
                if (record && record.nodeId && !record.preExisting && item.effectsSnap && item.effectsSnap.length) {
                    var placedEntry = findNestClipOnTrack(sequence, record.nodeId, item.type, item.trackIndex);
                    if (placedEntry && placedEntry.clip) {
                        applyComponentsToPlacedClip(sequence, placedEntry.clip, item.type, item.trackIndex,
                            item.startTicks, item.startTicks + item.duration, item.effectsSnap);
                    }
                }
                inserted.push(record);
            }
            return inserted;
        } catch (e) {
            rollbackNestGroup(ctx, group, inserted);
            throw e;
        }
    }

    function verifyUnnest(before, after, groups, beforeIds, tolerance) {
        var difference = diffTimeline(before, after);
        var nestIds = {};
        var ranges = [];
        var i;

        for (i = 0; i < groups.length; i++) {
            nestIds[groups[i].anchor.nodeId] = true;
            for (var j = 0; j < groups[i].audioParts.length; j++) {
                nestIds[groups[i].audioParts[j].nodeId] = true;
            }
            ranges.push({ startTicks: groups[i].anchor.startTicks, endTicks: groups[i].anchor.endTicks });
        }

        for (i = 0; i < difference.removed.length; i++) {
            if (!nestIds[difference.removed[i].nodeId]) {
                return { ok: false, code: "UNNEST_COLLATERAL", message: "An unrelated clip was changed. Check the timeline." };
            }
        }
        if (difference.changed.length) {
            return { ok: false, code: "UNNEST_COLLATERAL", message: "An unrelated clip was changed. Check the timeline." };
        }

        for (i = 0; i < difference.added.length; i++) {
            var entry = difference.added[i];
            if (beforeIds[entry.nodeId]) continue;
            var inside = false;
            for (var r = 0; r < ranges.length; r++) {
                if (entry.startTicks >= ranges[r].startTicks - tolerance &&
                    entry.endTicks <= ranges[r].endTicks + tolerance) {
                    inside = true;
                    break;
                }
            }
            if (!inside) {
                return { ok: false, code: "UNNEST_COLLATERAL", message: "A clip was added outside the nest. Check the timeline." };
            }
        }
        return { ok: true, code: "OK", message: "" };
    }

    function unnestClips() {
        var ctx = {
            project: null,
            sequence: null,
            beforeIds: {},
            seqByItem: null,
            expandedGroups: 0,
            totalGroups: 0,
            selection: null,
            trimDetail: "",
            trimFailed: false
        };

        try {
            var project = null;
            try { project = app.project; } catch (eProject) { project = null; }
            if (!project) {
                failUnnest("NO_PROJECT", "Open a project first.");
            }
            ctx.project = project;

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eSequence) { sequence = null; }
            if (!activeSequenceReadable(sequence)) {
                failUnnest("NO_ACTIVE_SEQUENCE", "Open a sequence first.");
            }
            ctx.sequence = sequence;

            var seqByItem = sequenceByProjectItem(project);
            ctx.seqByItem = seqByItem;
            var allEntries = [];
            var allGroups = collectNestGroups(sequence, seqByItem, allEntries);
            if (!allGroups.length) {
                failUnnest("NO_NESTS", "No nested clips were found on the active sequence.");
            }

            var selectedIds = selectedNodeIdMap(sequence);
            var selectedGroups = [];
            var i;
            for (i = 0; i < allGroups.length; i++) {
                var grp = allGroups[i];
                var grpSelected = !!(grp.anchor.nodeId && selectedIds[grp.anchor.nodeId]);
                if (!grpSelected && grp.audioParts) {
                    var ap;
                    for (ap = 0; ap < grp.audioParts.length; ap++) {
                        if (grp.audioParts[ap].nodeId && selectedIds[grp.audioParts[ap].nodeId]) {
                            grpSelected = true;
                            break;
                        }
                    }
                }
                if (grpSelected) selectedGroups.push(grp);
            }

            var onlySelected = selectedGroups.length > 0;
            var groups = onlySelected ? selectedGroups : allGroups;

            var tolerance = frameTicksOf(sequence) + NEST_TOLERANCE_TICKS;
            var plans = [];
            var vTouched = [];
            var vTouchedSet = {};
            var aTouched = [];
            var aTouchedSet = {};

            for (i = 0; i < groups.length; i++) {
                var uPlan = planNestGroup(ctx, groups[i], seqByItem, tolerance);
                plans.push(uPlan);
                addTrackIndex(vTouched, vTouchedSet, groups[i].anchor.trackIndex);
                for (var apIdx = 0; apIdx < groups[i].audioParts.length; apIdx++) {
                    addTrackIndex(aTouched, aTouchedSet, groups[i].audioParts[apIdx].trackIndex);
                }
                for (var pi = 0; pi < uPlan.items.length; pi++) {
                    if (uPlan.items[pi].type === "video") addTrackIndex(vTouched, vTouchedSet, uPlan.items[pi].trackIndex);
                    else addTrackIndex(aTouched, aTouchedSet, uPlan.items[pi].trackIndex);
                }
            }
            ctx.totalGroups = groups.length;

            var before = [];
            for (i = 0; i < allEntries.length; i++) {
                var ae = allEntries[i];
                if (ae.nodeId) ctx.beforeIds[ae.nodeId] = true;
                var keepTrack = ae.type === "video" ? !!vTouchedSet[ae.trackIndex] : !!aTouchedSet[ae.trackIndex];
                if (!keepTrack) continue;
                before.push({
                    key: ae.type + ":" + ae.nodeId,
                    type: ae.type,
                    trackIndex: ae.trackIndex,
                    nodeId: ae.nodeId,
                    projectItemNodeId: ae.projectItemNodeId,
                    startTicks: String(ae.startTicks),
                    endTicks: String(ae.endTicks)
                });
            }

            var selection = {};
            var clipCount = 0;
            for (i = 0; i < groups.length; i++) {
                var inserted = expandNestGroup(ctx, groups[i], plans[i], tolerance);
                var j;
                for (j = 0; j < inserted.length; j++) selection[inserted[j].nodeId] = true;
                clipCount += plans[i].video > 0 ? plans[i].video : plans[i].audio;
                ctx.expandedGroups++;
            }
            ctx.selection = selection;

            var after = snapshotTracks(sequence, vTouched, aTouched);
            var checked = verifyUnnest(before, after, groups, ctx.beforeIds, tolerance);
            if (!checked.ok) {
                failUnnest(checked.code, checked.message);
            }

            applySelection(sequence, selection);
            var scope = onlySelected ? " selected" : "";
            return response(true, "OK", clipCount === 1
                ? "Unnested 1" + scope + " clip."
                : "Unnested " + clipCount + scope + " clips.");
        } catch (e) {
            var code = e && e.openClickCode ? e.openClickCode : "UNEXPECTED_ERROR";
            var message = e && e.message ? e.message : "The clips could not be unnested.";
            if (ctx.expandedGroups > 0) {
                message += " " + ctx.expandedGroups + " of " + ctx.totalGroups + " nests were expanded before the error.";
            }
            removeEmptyUnnestBin(ctx.project);
            return response(false, code, message);
        }
    }

    function removeAdjustmentLayers() {
        try {
            var project = null;
            try { project = app.project; } catch (eProject) { project = null; }
            if (!project) {
                return response(false, "NO_PROJECT", "Open a project first.");
            }

            var version = 0;
            try { version = parseFloat(app.version); } catch (eVersion) { version = 0; }
            if (version && version < 22) {
                return response(false, "UNSUPPORTED_VERSION", "This version of Premiere Pro is not supported.");
            }

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eSequence) { sequence = null; }
            if (!activeSequenceReadable(sequence)) {
                return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");
            }

            var selected = selectionItems(sequence);
            if (!selected.length) {
                return response(false, "NO_SELECTION", "Select adjustment layer(s) to remove.");
            }

            var layers = [];
            var seen = {};
            var i;
            for (i = 0; i < selected.length; i++) {
                var item = selected[i];
                var isLayer = false;
                try { isLayer = item.isAdjustmentLayer() === true; } catch (eLayer) { isLayer = false; }
                if (!isLayer) continue;

                var nodeId = clipNodeId(item);
                if (nodeId && seen[nodeId]) continue;
                if (nodeId) seen[nodeId] = true;
                layers.push(item);
            }

            if (!layers.length) {
                return response(false, "NO_ADJUSTMENT_LAYERS", "No adjustment layers in the current selection.");
            }

            var removed = 0;
            for (i = layers.length - 1; i >= 0; i--) {
                try {
                    layers[i].remove(0, 0);
                    removed++;
                } catch (eRemove) {}
            }

            if (removed === 0) {
                return response(false, "REMOVE_FAILED", "Could not remove the selected adjustment layers. Check if tracks are locked.");
            }
            if (removed < layers.length) {
                return response(true, "OK", "Removed " + removed + " of " + layers.length + " adjustment layers (some tracks may be locked).");
            }
            return response(true, "OK", removed === 1 ? "Removed 1 adjustment layer." : "Removed " + removed + " adjustment layers.");
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not remove adjustment layers.");
        }
    }

    // ---------------------------------------------------------------------
    // Copy / Paste / Remove Clip Attributes
    // ---------------------------------------------------------------------

    var INTRINSIC_COMPONENTS = {
        "AE.ADBE Motion": true,
        "AE.ADBE Opacity": true,
        "AE.ADBE Time Remapping": true,
        "AE.ADBE Volume": true,
        "AE.ADBE Audio Pan": true,
        "PR.ADBE Audio Pan": true,
        "AE.ADBE Pan": true,
        "AE.ADBE Channel Volume": true
    };

    function selectedTimelineClips(sequence) {
        var selected = selectionItems(sequence);
        if (!selected.length) return [];
        var wanted = {};
        var wantedCount = 0;
        var i;
        for (i = 0; i < selected.length; i++) {
            var id = clipNodeId(selected[i]);
            if (id && !wanted[id]) {
                wanted[id] = true;
                wantedCount++;
            }
        }
        var results = [];
        var seen = {};
        function scanTracks(tracks, mediaType) {
            if (results.length >= wantedCount) return;
            var tc = 0;
            try { tc = tracks.numTracks; } catch (eTc) { tc = 0; }
            for (var t = 0; t < tc; t++) {
                if (results.length >= wantedCount) return;
                var track = tracks[t];
                var cc = 0;
                try { cc = track.clips.numItems; } catch (eCc) { cc = 0; }
                for (var c = 0; c < cc; c++) {
                    var clip = track.clips[c];
                    var cid = clipNodeId(clip);
                    if (!cid || !wanted[cid] || seen[cid]) continue;
                    seen[cid] = true;
                    results.push({
                        clip: clip,
                        mediaType: mediaType,
                        trackIndex: t,
                        startTicks: ticksOf(clip.start),
                        endTicks: ticksOf(clip.end)
                    });
                    if (results.length >= wantedCount) return;
                }
            }
        }
        try { if (sequence.videoTracks) scanTracks(sequence.videoTracks, "video"); } catch (eV) {}
        try { if (sequence.audioTracks) scanTracks(sequence.audioTracks, "audio"); } catch (eA) {}
        return results;
    }

    function snapshotPropertyValue(prop, clipInTicks) {
        var name = "";
        try { name = String(prop.displayName || ""); } catch (eN) { name = ""; }
        var isTimeVarying = false;
        try { isTimeVarying = prop.isTimeVarying() === true; } catch (eTv) { isTimeVarying = false; }

        var keyframes = [];
        if (isTimeVarying) {
            var keys = null;
            try { keys = prop.getKeys(); } catch (eK) { keys = null; }
            if (keys && keys.length) {
                for (var k = 0; k < keys.length; k++) {
                    try {
                        var kt = ticksOf(keys[k]);
                        var kv = prop.getValueAtKey(keys[k]);
                        if (isFinite(kt) && kv !== undefined) {
                            keyframes.push({
                                offsetTicks: isFinite(clipInTicks) ? (kt - clipInTicks) : kt,
                                value: kv
                            });
                        }
                    } catch (eKv) {}
                }
            }
        }

        var val = null;
        var hasVal = false;
        if (!keyframes.length) {
            try {
                val = prop.getValue();
                if (val !== undefined) hasVal = true;
            } catch (eVal) { hasVal = false; }
        }

        return {
            name: name,
            isTimeVarying: isTimeVarying && keyframes.length > 0,
            keyframes: keyframes,
            hasValue: hasVal,
            value: val
        };
    }

    function applyPropertySnapshot(prop, snap, targetInTicks) {
        if (!prop || !snap) return;
        if (snap.isTimeVarying && snap.keyframes && snap.keyframes.length) {
            try { prop.setTimeVarying(true); } catch (eTv) {}
            for (var k = 0; k < snap.keyframes.length; k++) {
                var kf = snap.keyframes[k];
                var t = new Time();
                var targetTicks = isFinite(targetInTicks) ? (targetInTicks + kf.offsetTicks) : kf.offsetTicks;
                t.ticks = String(Math.round(targetTicks));
                try { prop.addKey(t); } catch (eAddK) {}
                try { prop.setValueAtKey(t, kf.value, true); } catch (eSetK) {}
            }
            return;
        }
        if (snap.hasValue) {
            var cur = null;
            try { cur = prop.getValue(); } catch (eCur) { cur = null; }
            if (valuesEqual(cur, snap.value)) return;
            try {
                if (prop.isTimeVarying()) prop.setTimeVarying(false);
            } catch (eTvOff) {}
            try { prop.setValue(snap.value, true); } catch (eSet) {}
        }
    }

    function snapshotClipEffects(clip) {
        var list = [];
        var components = null;
        try { components = clip.components; } catch (eC) { return list; }
        if (!components) return list;
        var clipInTicks = NaN;
        try { clipInTicks = ticksOf(clip.inPoint); } catch (eIn) { clipInTicks = NaN; }
        var count = 0;
        try { count = components.numItems; } catch (eCount) { count = 0; }
        for (var i = 0; i < count; i++) {
            var comp = components[i];
            var matchName = "";
            var displayName = "";
            try { matchName = String(comp.matchName || ""); } catch (eM) { matchName = ""; }
            if (INTRINSIC_COMPONENTS[matchName]) continue;
            try { displayName = String(comp.displayName || ""); } catch (eD) { displayName = ""; }
            var props = [];
            var compProps = null;
            try { compProps = comp.properties; } catch (eP) { compProps = null; }
            if (compProps) {
                var pCount = 0;
                try { pCount = compProps.numItems; } catch (ePc) { pCount = 0; }
                for (var p = 0; p < pCount; p++) {
                    props.push(snapshotPropertyValue(compProps[p], clipInTicks));
                }
            }
            list.push({
                matchName: matchName,
                displayName: displayName,
                params: props
            });
        }
        return list;
    }

    function writeComponentSnapshot(component, snap, targetInTicks) {
        if (!component || !snap) return;
        var props = null;
        try { props = component.properties; } catch (eP) { return; }
        if (!props) return;
        var count = 0;
        try { count = props.numItems; } catch (eC) { return; }
        var byIndex = count === snap.params.length;
        var byName = {};
        if (!byIndex) {
            for (var q = 0; q < count; q++) {
                var lbl = "";
                try { lbl = normalizeLabel(props[q].displayName); } catch (eL) { lbl = ""; }
                if (lbl && !byName[lbl]) byName[lbl] = props[q];
            }
        }
        for (var i = 0; i < snap.params.length; i++) {
            var pSnap = snap.params[i];
            var targetProp = byIndex ? props[i] : byName[normalizeLabel(pSnap.name)];
            if (targetProp) applyPropertySnapshot(targetProp, pSnap, targetInTicks);
        }
    }

    function effectCandidatesFor(compSnap, isAudio) {
        var names = [];
        var seen = {};
        function pushName(n) {
            if (!n || seen[n]) return;
            seen[n] = true;
            names.push(n);
        }
        // QE getVideoEffectByName/getAudioEffectByName expects the effect's
        // display name first; matchName variants act as fallbacks.
        pushName(compSnap.displayName);
        pushName(compSnap.matchName);
        pushName(String(compSnap.matchName || "").replace(/^AE\./, ""));

        var out = [];
        for (var i = 0; i < names.length; i++) {
            var eff = null;
            try {
                eff = isAudio ? qe.project.getAudioEffectByName(names[i]) : qe.project.getVideoEffectByName(names[i]);
            } catch (eEff) { eff = null; }
            if (eff) out.push(eff);
        }
        return out;
    }

    function copyAttributes() {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var selected = selectionItems(sequence);
            if (!selected.length) return response(false, "NO_SELECTION", "Select a clip to copy effects from.");

            var sourceClip = null;
            var effects = [];
            for (var s = 0; s < selected.length; s++) {
                var candidateEffects = snapshotClipEffects(selected[s]);
                if (candidateEffects.length) {
                    sourceClip = selected[s];
                    effects = candidateEffects;
                    break;
                }
            }
            if (!sourceClip || !effects.length) {
                return response(false, "NO_EFFECTS", "No effects found on the selected clip.");
            }

            var mediaType = isAudioItem(sourceClip) ? "audio" : "video";

            state().copiedAttributes = {
                mediaType: mediaType,
                components: effects
            };
            var clipName = "";
            try { clipName = String(sourceClip.name || "clip"); } catch (eN) { clipName = "clip"; }
            return response(true, "OK", "Copied " + effects.length + (effects.length === 1 ? " effect" : " effects") + " from " + clipName + ".");
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not copy effects.");
        }
    }

    function pasteAttributes() {
        try {
            var copied = state().copiedAttributes;
            if (!copied || !copied.components || !copied.components.length) {
                return response(false, "NO_COPIED_ATTRIBUTES", "Copy effects from a clip first.");
            }

            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var clips = selectedTimelineClips(sequence);
            if (!clips.length) return response(false, "NO_SELECTION", "Select target clip(s) to paste effects.");

            var targets = [];
            var i;
            for (i = 0; i < clips.length; i++) {
                if (clips[i].mediaType === copied.mediaType) targets.push(clips[i]);
            }
            if (!targets.length) {
                return response(false, "TYPE_MISMATCH", "Select " + copied.mediaType + " clip(s) to paste these effects.");
            }

            try { app.enableQE(); } catch (eQe) {}
            var qeSequence = null;
            try { qeSequence = qe.project.getActiveSequence(); } catch (eQs) { qeSequence = null; }
            if (!qeSequence) return response(false, "QE_UNAVAILABLE", "Could not access Premiere effect engine.");

            var isAudio = copied.mediaType === "audio";
            var appliedClips = 0;
            var missedQeItems = 0;
            var missedEffects = 0;
            var candidateCache = {};

            for (i = 0; i < targets.length; i++) {
                var target = targets[i];
                var clip = target.clip;
                var targetInTicks = NaN;
                try { targetInTicks = ticksOf(clip.inPoint); } catch (eIn) { targetInTicks = NaN; }
                var qeItem = findQeClipItem(target.trackIndex, target.startTicks, target.endTicks, qeSequence, isAudio);
                if (!qeItem) {
                    missedQeItems++;
                    continue;
                }

                var pastedAny = false;
                for (var c = 0; c < copied.components.length; c++) {
                    var compSnap = copied.components[c];
                    var cacheKey = (isAudio ? "a:" : "v:") + (compSnap.matchName || compSnap.displayName);
                    var candidates = candidateCache[cacheKey];
                    if (!candidates) {
                        candidates = effectCandidatesFor(compSnap, isAudio);
                        candidateCache[cacheKey] = candidates;
                    }
                    if (!candidates.length) {
                        missedEffects++;
                        continue;
                    }
                    var addedComp = null;
                    for (var k = 0; k < candidates.length; k++) {
                        var beforeCount = 0;
                        try { beforeCount = clip.components.numItems; } catch (eBc) { beforeCount = 0; }
                        try {
                            if (isAudio) qeItem.addAudioEffect(candidates[k]);
                            else qeItem.addVideoEffect(candidates[k]);
                        } catch (eAddEff) { continue; }
                        var afterCount = 0;
                        try { afterCount = clip.components.numItems; } catch (eAc) { afterCount = 0; }
                        if (afterCount > beforeCount) {
                            addedComp = clip.components[afterCount - 1];
                            break;
                        }
                    }
                    if (addedComp) {
                        writeComponentSnapshot(addedComp, compSnap, targetInTicks);
                        pastedAny = true;
                    } else {
                        missedEffects++;
                    }
                }
                if (pastedAny) appliedClips++;
            }

            if (!appliedClips) {
                if (missedQeItems === targets.length) {
                    return response(false, "QE_ITEM_NOT_FOUND", "Could not locate target clip(s) in Premiere's effect engine.");
                }
                if (missedEffects > 0) {
                    return response(false, "EFFECT_ADD_FAILED", "Could not add the copied effect(s) to the target clip(s).");
                }
                return response(false, "PASTE_FAILED", "Could not paste effects to the selected clip(s).");
            }
            return response(true, "OK", appliedClips === 1 ? "Pasted effects to 1 clip." : "Pasted effects to " + appliedClips + " clips.");
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not paste effects.");
        }
    }

    var INTRINSIC_QE_NAMES = {
        "Motion": true,
        "Opacity": true,
        "Time Remapping": true,
        "Volume": true,
        "Channel Volume": true,
        "Panner": true,
        "Audio Pan": true
    };

    function removeAttributes(resetMotion) {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var clips = selectedTimelineClips(sequence);
            if (!clips.length) return response(false, "NO_SELECTION", "Select clip(s) to remove effects from.");

            try { app.enableQE(); } catch (eQe) {}
            var qeSequence = null;
            try { qeSequence = qe.project.getActiveSequence(); } catch (eQs) { qeSequence = null; }

            var clearedClips = 0;
            for (var i = 0; i < clips.length; i++) {
                var target = clips[i];
                var clip = target.clip;
                var isAudio = target.mediaType === "audio";
                var qeItem = findQeClipItem(target.trackIndex, target.startTicks, target.endTicks, qeSequence, isAudio);
                if (!qeItem) continue;

                var touched = false;
                var qeCount = 0;
                try { qeCount = qeItem.numComponents; } catch (eQc) { qeCount = 0; }
                for (var q = qeCount - 1; q >= 0; q--) {
                    var qeComp = null;
                    try { qeComp = qeItem.getComponentAt(q); } catch (eQget) { qeComp = null; }
                    if (!qeComp) continue;
                    var qName = "";
                    try { qName = String(qeComp.name || ""); } catch (eQn) { qName = ""; }
                    if (!qName || INTRINSIC_QE_NAMES[qName]) continue;
                    try {
                        if (typeof qeComp.remove === "function") {
                            qeComp.remove();
                            touched = true;
                            continue;
                        }
                    } catch (eQrem) {}
                    try {
                        if (isAudio && typeof qeItem.removeAudioEffect === "function") {
                            qeItem.removeAudioEffect(qeComp);
                            touched = true;
                        } else if (!isAudio && typeof qeItem.removeVideoEffect === "function") {
                            qeItem.removeVideoEffect(qeComp);
                            touched = true;
                        }
                    } catch (eQeRem) {}
                }
                if (resetMotion && !isAudio && clip && clip.components) {
                    var comps = clip.components;
                    var cCount = 0;
                    try { cCount = comps.numItems; } catch (eCc) { cCount = 0; }
                    for (var ci = 0; ci < cCount; ci++) {
                        var comp = comps[ci];
                        if (!comp) continue;
                        var mn = "";
                        try { mn = String(comp.matchName || ""); } catch (eMn) { mn = ""; }
                        if (mn === "ADBE Motion") {
                            var posP = findComponentParam(comp, ["ADBE Position"], ["Position"]);
                            var uniP = findComponentParam(comp, ["ADBE Uniform Scale"], ["Uniform Scale"]);
                            var scP = findComponentParam(comp, ["ADBE Scale"], ["Scale"]);
                            var rotP = findComponentParam(comp, ["ADBE Rotation"], ["Rotation"]);
                            if (posP) { try { posP.setValue([0.5, 0.5], 1); touched = true; } catch (e1) {} }
                            if (uniP) { try { uniP.setValue(true, 1); touched = true; } catch (e2) {} }
                            if (scP) { try { scP.setValue(100, 1); touched = true; } catch (e3) {} }
                            if (rotP) { try { rotP.setValue(0, 1); touched = true; } catch (e4) {} }
                        } else if (mn === "AE.ADBE Opacity" || mn === "ADBE Opacity") {
                            var opP = findComponentParam(comp, ["ADBE Opacity", "AE.ADBE Opacity"], ["Opacity"]);
                            if (opP) { try { opP.setValue(100, 1); touched = true; } catch (e5) {} }
                        }
                    }
                }
                if (touched) clearedClips++;
            }

            if (!clearedClips) return response(false, "NO_EFFECTS_REMOVED", "No removable effects found on selected clips.");
            return response(true, "OK", clearedClips === 1 ? "Removed effects from 1 clip." : "Removed effects from " + clearedClips + " clips.");
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not remove effects.");
        }
    }

    // ---------------------------------------------------------------------
    // Auto Sync Audio (Click)
    // ---------------------------------------------------------------------

    function addAudioTrack(sequence) {
        var before = trackCountOf(sequence.audioTracks);
        try {
            if (typeof sequence.addAudioTrack === "function") {
                sequence.addAudioTrack();
                if (trackCountOf(sequence.audioTracks) > before) return true;
            }
        } catch (eDom) {}
        try {
            app.enableQE();
            var qeSeq = qe.project.getActiveSequence();
            if (qeSeq && typeof qeSeq.addTracks === "function") {
                try { qeSeq.addTracks(0, 0, 1, 1, before); } catch (e5) {}
                if (trackCountOf(sequence.audioTracks) > before) return true;
                try { qeSeq.addTracks(0, 0, 1); } catch (e3) {}
                if (trackCountOf(sequence.audioTracks) > before) return true;
            }
        } catch (eQe) {}
        return false;
    }

    function isAudioTrackFree(track, startTicks, endTicks, ignoreMap) {
        if (!track || trackIsLocked(track)) return false;
        var count = 0;
        try { count = track.clips.numItems; } catch (e) { return false; }
        for (var i = 0; i < count; i++) {
            var c = track.clips[i];
            var cid = clipNodeId(c);
            if (cid && ignoreMap && ignoreMap[cid]) continue;
            var cs = ticksOf(c.start);
            var ce = ticksOf(c.end);
            if (cs < endTicks && ce > startTicks) return false;
        }
        return true;
    }

    function isVideoTrackFreeSimple(track, startTicks, endTicks, ignoreMap) {
        if (!track || trackIsLocked(track)) return false;
        var count = 0;
        try { count = track.clips.numItems; } catch (e) { return false; }
        for (var i = 0; i < count; i++) {
            var c = track.clips[i];
            var cid = clipNodeId(c);
            if (cid && ignoreMap && ignoreMap[cid]) continue;
            var cs = ticksOf(c.start);
            var ce = ticksOf(c.end);
            if (cs < endTicks && ce > startTicks) return false;
        }
        return true;
    }

    // ---------------------------------------------------------------------
    // Fit / Fill Frame (Click: Fit, Shift: Fill, Alt: Reset 100%)
    // ---------------------------------------------------------------------

    function sequenceDisplaySize(sequence) {
        var w = 0;
        var h = 0;
        try { w = Number(sequence.frameSizeHorizontal); } catch (eW) { w = 0; }
        try { h = Number(sequence.frameSizeVertical); } catch (eH) { h = 0; }
        if (!isFinite(w) || !isFinite(h) || w <= 0 || h <= 0) return null;
        var par = 1.0;
        try {
            var settings = sequence.getSettings();
            if (settings) {
                var rawPar = Number(settings.videoPixelAspectRatio);
                if (isFinite(rawPar) && rawPar > 0) par = rawPar;
            }
        } catch (ePar) {}
        return { w: w, h: h, par: par, displayW: w * par, displayH: h };
    }

    function clipMediaFrameSize(project, clip, cache) {
        var pItem = null;
        try { pItem = clip.projectItem; } catch (ePi) { pItem = null; }
        if (!pItem) return null;

        var key = clipNodeId(pItem);
        if (key && cache[key] !== undefined) return cache[key];

        var result = null;
        try {
            if (typeof pItem.isSequence === "function" && pItem.isSequence()) {
                var seqCount = 0;
                try { seqCount = project.sequences.numSequences; } catch (eSc) { seqCount = 0; }
                var targetName = "";
                try { targetName = String(pItem.name || ""); } catch (eTn) { targetName = ""; }
                for (var s = 0; s < seqCount; s++) {
                    var cand = project.sequences[s];
                    if (!cand) continue;
                    var candPi = null;
                    try { candPi = cand.projectItem; } catch (eCp) { candPi = null; }
                    if ((candPi && key && clipNodeId(candPi) === key) || (targetName && String(cand.name || "") === targetName)) {
                        result = sequenceDisplaySize(cand);
                        break;
                    }
                }
            }
        } catch (eSeq) {}

        if (!result) {
            var meta = "";
            try { if (typeof pItem.getProjectMetadata === "function") meta = String(pItem.getProjectMetadata() || ""); } catch (eM1) { meta = ""; }
            if (!meta) {
                try { if (typeof pItem.getProjectItemMetadata === "function") meta = String(pItem.getProjectItemMetadata() || ""); } catch (eM2) { meta = ""; }
            }
            if (meta) {
                var mInfo = meta.match(/Column\.Intrinsic\.VideoInfo[^>]*>([^<]+)</);
                if (mInfo && mInfo[1]) {
                    var mDim = mInfo[1].match(/(\d+)\s*[x\u00d7]\s*(\d+)/i);
                    if (mDim) {
                        var cw = parseInt(mDim[1], 10);
                        var ch = parseInt(mDim[2], 10);
                        if (cw > 0 && ch > 0) {
                            var cPar = 1.0;
                            var mPar = mInfo[1].match(/\(\s*([0-9]+(?:\.[0-9]+)?)\s*\)/);
                            if (mPar) {
                                var pVal = parseFloat(mPar[1]);
                                if (isFinite(pVal) && pVal > 0) cPar = pVal;
                            } else {
                                try {
                                    if (typeof pItem.getFootageInterpretation === "function") {
                                        var interp = pItem.getFootageInterpretation();
                                        if (interp && isFinite(Number(interp.pixelAspectRatio)) && Number(interp.pixelAspectRatio) > 0) {
                                            cPar = Number(interp.pixelAspectRatio);
                                        }
                                    }
                                } catch (eFi) {}
                            }
                            result = { w: cw, h: ch, par: cPar, displayW: cw * cPar, displayH: ch };
                        }
                    }
                }
            }
        }

        if (key) cache[key] = result;
        return result;
    }

    function findMotionComponent(clip) {
        var comps = null;
        try { comps = clip.components; } catch (eC) { return null; }
        if (!comps) return null;
        var count = 0;
        try { count = comps.numItems; } catch (eN) { return null; }
        for (var i = 0; i < count; i++) {
            var c = comps[i];
            if (!c) continue;
            var mn = "";
            var dn = "";
            try { mn = String(c.matchName || ""); } catch (eMn) {}
            try { dn = String(c.displayName || ""); } catch (eDn) {}
            if (mn === "ADBE Motion" || dn === "Motion") return c;
        }
        return null;
    }

    function findComponentParam(comp, matchNames, displayNames) {
        var props = null;
        try { props = comp.properties; } catch (eP) { return null; }
        if (!props) return null;
        var count = 0;
        try { count = props.numItems; } catch (eN) { return null; }
        for (var i = 0; i < count; i++) {
            var p = props[i];
            if (!p) continue;
            var mn = "";
            var dn = "";
            try { mn = String(p.matchName || ""); } catch (eMn) {}
            try { dn = String(p.displayName || ""); } catch (eDn) {}
            var j;
            for (j = 0; j < matchNames.length; j++) {
                if (mn === matchNames[j]) return p;
            }
            for (j = 0; j < displayNames.length; j++) {
                if (dn === displayNames[j]) return p;
            }
        }
        return null;
    }

    function fitFrame(mode) {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var seqSize = sequenceDisplaySize(sequence);
            if (!seqSize) return response(false, "NO_SEQ_SIZE", "Could not read sequence frame size.");

            var selection = selectionItems(sequence);
            var videoSelection = videoItemsOf(selection);
            if (!videoSelection.length) {
                return response(false, "NO_SELECTION", "Select at least 1 video clip first.");
            }

            var isFill = mode === "fill";
            var isReset = mode === "reset";
            var sizeCache = {};
            var updated = 0;
            var skipped = 0;
            var playerPos = null;
            try { playerPos = sequence.getPlayerPosition(); } catch (ePos) { playerPos = null; }

            for (var i = 0; i < videoSelection.length; i++) {
                var clip = videoSelection[i];
                var motion = findMotionComponent(clip);
                if (!motion) { skipped++; continue; }

                var uniformProp = findComponentParam(motion, ["ADBE Uniform Scale"], ["Uniform Scale"]);
                var scaleProp = findComponentParam(motion, ["ADBE Scale"], ["Scale"]);
                if (!scaleProp) { skipped++; continue; }

                var targetScale = 100;
                if (!isReset) {
                    var cSize = clipMediaFrameSize(project, clip, sizeCache);
                    if (!cSize || cSize.displayW <= 0 || cSize.displayH <= 0) {
                        skipped++;
                        continue;
                    }
                    var cw = cSize.displayW;
                    var ch = cSize.displayH;

                    var rotProp = findComponentParam(motion, ["ADBE Rotation"], ["Rotation"]);
                    if (rotProp) {
                        try {
                            var rot = Number(rotProp.getValue());
                            if (isFinite(rot)) {
                                var normRot = Math.abs(Math.round(rot)) % 180;
                                if (normRot >= 45 && normRot <= 135) {
                                    var tmp = cw; cw = ch; ch = tmp;
                                }
                            }
                        } catch (eRot) {}
                    }

                    var rw = seqSize.displayW / cw;
                    var rh = seqSize.displayH / ch;
                    var ratio = isFill ? Math.max(rw, rh) : Math.min(rw, rh);
                    if (!isFinite(ratio) || ratio <= 0) { skipped++; continue; }
                    targetScale = Math.round(ratio * 10000) / 100;
                }

                if (uniformProp) {
                    try { uniformProp.setValue(true, 1); } catch (eU) {}
                }
                var setOk = false;
                try {
                    if (typeof scaleProp.isTimeVarying === "function" && scaleProp.isTimeVarying() && playerPos) {
                        scaleProp.setValueAtKey(playerPos, targetScale, 1);
                    } else {
                        scaleProp.setValue(targetScale, 1);
                    }
                    setOk = true;
                } catch (eSet) {
                    try {
                        scaleProp.setValue(targetScale, 1);
                        setOk = true;
                    } catch (eSet2) {
                        setOk = false;
                    }
                }
                if (setOk) updated++;
                else skipped++;
            }

            if (!updated) {
                return response(false, "FIT_FAILED", "Could not scale selected clip(s).");
            }
            var verb = isReset ? "Reset scale on " : (isFill ? "Filled frame for " : "Fitted to frame: ");
            return response(true, "OK", verb + updated + (updated === 1 ? " clip." : " clips."));
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not fit clip to frame.");
        }
    }

    // ---------------------------------------------------------------------
    // Delete Empty Tracks (Click)
    // ---------------------------------------------------------------------

    function isTrackEmptyAndUnlocked(track) {
        if (!track || trackIsLocked(track)) return false;
        var clipsCount = 0;
        try { clipsCount = track.clips.numItems; } catch (eC) { return false; }
        if (clipsCount > 0) return false;
        var transCount = 0;
        try { transCount = track.transitions ? track.transitions.numItems : 0; } catch (eT) { transCount = 0; }
        return transCount === 0;
    }

    function deleteEmptyTracks() {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            try { app.enableQE(); } catch (eQe) {}
            var qeSeq = null;
            try { qeSeq = qe.project.getActiveSequence(); } catch (eQs) { qeSeq = null; }
            if (!qeSeq) return response(false, "QE_UNAVAILABLE", "Could not access Premiere track engine.");

            var vCount = trackCountOf(sequence.videoTracks);
            var aCount = trackCountOf(sequence.audioTracks);
            var remainingV = vCount;
            var remainingA = aCount;
            var removed = 0;
            var i;

            for (i = vCount - 1; i >= 0; i--) {
                if (remainingV <= 1) break;
                var vTrack = sequence.videoTracks[i];
                if (!isTrackEmptyAndUnlocked(vTrack)) continue;
                var okV = false;
                try {
                    if (typeof qeSeq.removeVideoTrack === "function") {
                        qeSeq.removeVideoTrack(i);
                        okV = true;
                    }
                } catch (eRv) { okV = false; }
                if (okV) {
                    remainingV--;
                    removed++;
                }
            }

            for (i = aCount - 1; i >= 0; i--) {
                if (remainingA <= 1) break;
                var aTrack = sequence.audioTracks[i];
                if (!isTrackEmptyAndUnlocked(aTrack)) continue;
                var okA = false;
                try {
                    if (typeof qeSeq.removeAudioTrack === "function") {
                        qeSeq.removeAudioTrack(i);
                        okA = true;
                    }
                } catch (eRa) { okA = false; }
                if (okA) {
                    remainingA--;
                    removed++;
                }
            }

            if (!removed) return response(true, "OK", "No empty tracks to remove.");
            return response(true, "OK", removed === 1 ? "Deleted 1 empty track." : "Deleted " + removed + " empty tracks.");
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not delete empty tracks.");
        }
    }

    // ---------------------------------------------------------------------
    // Staircase / Unstaircase (Click: Staircase up, Shift/Alt: Unstaircase down)
    // ---------------------------------------------------------------------

    function staircaseTrackGroup(project, sequence, kind, rawItems, down) {
        var isAudio = kind === "audio";
        var tracks = isAudio ? sequence.audioTracks : sequence.videoTracks;
        var otherTracks = isAudio ? sequence.videoTracks : sequence.audioTracks;
        var prefix = isAudio ? "A" : "V";
        var map = isAudio ? selectedAudioMap(sequence, rawItems) : selectedVideoMap(sequence, rawItems);
        var jobs = [];
        var seen = {};
        var i;

        for (i = 0; i < rawItems.length; i++) {
            var id = clipNodeId(rawItems[i]);
            if (!id || seen[id]) continue;
            seen[id] = true;
            var entry = map[id];
            if (!entry) continue;
            var startTicks = ticksOf(entry.clip.start);
            var endTicks = ticksOf(entry.clip.end);
            if (!isFinite(startTicks) || !isFinite(endTicks) || endTicks <= startTicks) continue;
            var pItem = null;
            try { pItem = entry.clip.projectItem; } catch (ePi) { pItem = null; }
            if (!pItem) continue;
            var inTicks = ticksOf(entry.clip.inPoint);
            var outTicks = ticksOf(entry.clip.outPoint);
            if (!isFinite(inTicks) || !isFinite(outTicks) || outTicks <= inTicks) {
                inTicks = 0;
                outTicks = endTicks - startTicks;
            }
            jobs.push({
                nodeId: id,
                clip: entry.clip,
                projectItem: pItem,
                trackIndex: entry.trackIndex,
                startTicks: startTicks,
                endTicks: endTicks,
                inTicks: inTicks,
                outTicks: outTicks,
                effectsSnap: snapshotAllComponents(entry.clip)
            });
        }

        if (!jobs.length) return { ok: true, moved: 0, selection: {} };
        if (down && jobs.length < 2) {
            return { ok: false, code: "NEED_TWO_CLIPS", message: "Select at least 2 " + kind + " clips to unstaircase." };
        }

        jobs.sort(function (a, b) {
            if (a.startTicks !== b.startTicks) return a.startTicks - b.startTicks;
            return a.trackIndex - b.trackIndex;
        });

        var ignoreMap = {};
        for (i = 0; i < jobs.length; i++) ignoreMap[jobs[i].nodeId] = true;

        function trackFree(track, sTicks, eTicks) {
            return isAudio
                ? isAudioTrackFree(track, sTicks, eTicks, ignoreMap)
                : isVideoTrackFreeSimple(track, sTicks, eTicks, ignoreMap);
        }

        function addTrack() {
            return isAudio ? addAudioTrack(sequence) : addVideoTrack(sequence);
        }

        var targets = [];
        if (down) {
            var destTrack = jobs[0].trackIndex;
            for (i = 1; i < jobs.length; i++) {
                if (jobs[i].trackIndex < destTrack) destTrack = jobs[i].trackIndex;
            }
            while (destTrack < trackCountOf(tracks) && trackIsLocked(tracks[destTrack])) {
                destTrack++;
            }
            if (destTrack >= trackCountOf(tracks)) {
                return { ok: false, code: "TRACK_LOCKED", message: "Destination " + kind + " track is locked." };
            }
            for (i = 1; i < jobs.length; i++) {
                if (jobs[i].startTicks < jobs[i - 1].endTicks - NEST_TOLERANCE_TICKS) {
                    return { ok: false, code: "OVERLAPPING_CLIPS", message: "Overlapping clips cannot be unstaircased onto one track." };
                }
            }
            for (i = 0; i < jobs.length; i++) {
                if (!trackFree(tracks[destTrack], jobs[i].startTicks, jobs[i].endTicks)) {
                    return { ok: false, code: "TRACK_OCCUPIED", message: "Another clip is in the way on " + prefix + (destTrack + 1) + "." };
                }
                targets.push(destTrack);
            }
        } else {
            var baseTrack = jobs[0].trackIndex;
            for (i = 0; i < jobs.length; i++) {
                var stepTrack = jobs.length === 1 ? (baseTrack + 1) : (baseTrack + i);
                while (trackCountOf(tracks) <= stepTrack) {
                    if (!addTrack()) return { ok: false, code: "TRACK_CREATE_FAILED", message: "Could not create a " + kind + " track." };
                }
                while (trackIsLocked(tracks[stepTrack]) || !trackFree(tracks[stepTrack], jobs[i].startTicks, jobs[i].endTicks)) {
                    stepTrack++;
                    while (trackCountOf(tracks) <= stepTrack) {
                        if (!addTrack()) return { ok: false, code: "TRACK_CREATE_FAILED", message: "Could not create a " + kind + " track." };
                    }
                }
                targets.push(stepTrack);
            }
        }

        tracks = isAudio ? sequence.audioTracks : sequence.videoTracks;
        try { app.enableQE(); } catch (eQe) {}
        var qeSeq = null;
        try { qeSeq = qe.project.getActiveSequence(); } catch (eQs) { qeSeq = null; }

        var tolerance = frameTicksOf(sequence) + NEST_TOLERANCE_TICKS;
        var selection = {};
        var moved = 0;

        for (i = 0; i < jobs.length; i++) {
            var job = jobs[i];
            var dest = targets[i];
            if (job.trackIndex === dest) {
                selection[job.nodeId] = true;
                moved++;
                continue;
            }

            var movedOk = false;
            var placedNodeId = "";
            var trackDelta = dest - job.trackIndex;
            var diag = "";

            // Primary path (discovered from Mako): qeItem.moveToTrack(trackDelta, "00:00:00:00")
            if (!qeSeq) {
                diag = "no-qeSeq";
            } else {
                var qeItem = findQeClipItem(job.trackIndex, job.startTicks, job.endTicks, qeSeq, isAudio, tolerance);
                if (!qeItem) {
                    var qTrk = null;
                    var qCnt = -1;
                    try { qTrk = isAudio ? qeSeq.getAudioTrackAt(job.trackIndex) : qeSeq.getVideoTrackAt(job.trackIndex); } catch (eQt) { qTrk = null; }
                    if (!qTrk) {
                        diag = "no-qeTrack(" + prefix + (job.trackIndex + 1) + ")";
                    } else {
                        try { qCnt = qTrk.numItems; } catch (eQc) { qCnt = -1; }
                        diag = "no-qeItem(" + prefix + (job.trackIndex + 1) + ", items=" + qCnt + ", s=" + Math.round(job.startTicks) + ", e=" + Math.round(job.endTicks) + ")";
                    }
                } else {
                    var baseDestIds = trackClipIds(tracks[dest]);
                    var vDelta = isAudio ? 0 : trackDelta;
                    var aDelta = isAudio ? trackDelta : 0;
                    var err1 = "";
                    try {
                        qeItem.moveToTrack(vDelta, aDelta, "00:00:00:00", false);
                    } catch (eMt) {
                        err1 = String(eMt);
                    }
                    var landed = newClipOnTrack(tracks[dest], kind, dest, baseDestIds, function (entry) {
                        return Math.abs(entry.startTicks - job.startTicks) <= tolerance &&
                            Math.abs((entry.endTicks - entry.startTicks) - (job.endTicks - job.startTicks)) <= tolerance;
                    });
                    if (landed && landed.nodeId) {
                        placedNodeId = landed.nodeId;
                        movedOk = true;
                    } else {
                        var destAfter = 0;
                        try { destAfter = tracks[dest].clips.numItems; } catch (eDa) { destAfter = -1; }
                        diag = "not-landed(v=" + vDelta + ", a=" + aDelta + ", destClips=" + destAfter + (err1 ? ", err=" + err1 : "") + ")";
                    }
                }
            }

            if (!movedOk) {
                return { ok: false, code: "MOVE_FAILED", message: "Could not move clip to " + prefix + (dest + 1) + " [" + diag + "]." };
            }

            selection[placedNodeId] = true;
            moved++;
        }

        return { ok: true, moved: moved, selection: selection };
    }

    function wasClipLinked(clip) {
        try {
            if (typeof clip.getLinkedItems === "function") {
                var linked = clip.getLinkedItems();
                return !!(linked && linked.length > 1);
            }
        } catch (e) {}
        return false;
    }

    function staircaseClips(down, videoOnly) {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var selection = selectionItems(sequence);
            var videoSelection = videoItemsOf(selection);
            var audioSelection = videoOnly ? [] : audioItemsOf(selection);
            if (!videoSelection.length && !audioSelection.length) {
                return response(false, "NO_SELECTION", videoOnly ? "Select video clip(s) first." : "Select video or audio clip(s) first.");
            }

            // Record which video clips were originally linked to an audio clip.
            var linkedByStart = {};
            var vi;
            if (videoSelection.length && audioSelection.length) {
                for (vi = 0; vi < videoSelection.length; vi++) {
                    var vc = videoSelection[vi];
                    if (wasClipLinked(vc)) {
                        var vs = Math.round(ticksOf(vc.start));
                        linkedByStart[String(vs)] = true;
                    }
                }
            }

            var vRes = videoSelection.length
                ? staircaseTrackGroup(project, sequence, "video", videoSelection, down)
                : { ok: true, moved: 0, selection: {} };
            if (!vRes.ok) return response(false, vRes.code, vRes.message);

            var aRes = audioSelection.length
                ? staircaseTrackGroup(project, sequence, "audio", audioSelection, down)
                : { ok: true, moved: 0, selection: {} };
            if (!aRes.ok) return response(false, aRes.code, aRes.message);

            // Re-link pairs that were originally linked before staircasing.
            if (vRes.selection.byStart && aRes.selection.byStart) {
                for (var idx = 0; idx < vRes.selection.byStart.length; idx++) {
                    var vInfo = vRes.selection.byStart[idx];
                    if (!linkedByStart[String(Math.round(vInfo.startTicks))]) continue;
                    for (var aIdx = 0; aIdx < aRes.selection.byStart.length; aIdx++) {
                        var aInfo = aRes.selection.byStart[aIdx];
                        if (Math.abs(aInfo.startTicks - vInfo.startTicks) <= NEST_TOLERANCE_TICKS &&
                            Math.abs(aInfo.endTicks - vInfo.endTicks) <= NEST_TOLERANCE_TICKS) {
                            var pair = {};
                            pair[vInfo.nodeId] = true;
                            pair[aInfo.nodeId] = true;
                            applySelection(sequence, pair);
                            try { sequence.linkSelection(); } catch (eLink) {}
                            break;
                        }
                    }
                }
            }

            var newSelection = {};
            var k;
            for (k in vRes.selection) {
                if (k !== "byStart" && vRes.selection[k]) newSelection[k] = true;
            }
            for (k in aRes.selection) {
                if (k !== "byStart" && aRes.selection[k]) newSelection[k] = true;
            }
            var totalMoved = vRes.moved + aRes.moved;
            if (!totalMoved) {
                return response(false, "NO_SELECTION", "Select clips from the timeline.");
            }

            applySelection(sequence, newSelection);
            return response(true, "OK", down
                ? ("Unstaircased " + totalMoved + " clips.")
                : (totalMoved === 1 ? "Moved clip 1 track up." : "Staircased " + totalMoved + " clips."));
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not staircase clips.");
        }
    }

    // ---------------------------------------------------------------------
    // Mako-parity Tools: Adjustment Cuts, Color Matte, New Sequence,
    // Freeze Frame, Clear Effects, QC Check, Transparency Grid, Reverb Cut
    // ---------------------------------------------------------------------

    function findHighestOccupiedVideoTrackInRange(sequence, startTicks, endTicks) {
        var vCount = trackCountOf(sequence.videoTracks);
        var highest = -1;
        for (var t = 0; t < vCount; t++) {
            var tr = sequence.videoTracks[t];
            if (!tr) continue;
            if (!isVideoTrackFreeSimple(tr, startTicks, endTicks)) {
                highest = t;
            }
        }
        return highest;
    }

    function placeProjectItemOnTrack(track, trackIndex, projectItem, startTicks, endTicks) {
        if (!track || !projectItem) return null;
        var durSec = (endTicks - startTicks) / TICKS_PER_SECOND;
        if (durSec > 0) {
            try {
                projectItem.setInPoint(MARK_EPSILON, 1);
                projectItem.setOutPoint(durSec + MARK_EPSILON, 1);
            } catch (eMk) {
                try {
                    projectItem.setInPoint("0", 4);
                    projectItem.setOutPoint(String(Math.round(endTicks - startTicks)), 4);
                } catch (eMk2) {}
            }
        }
        var baseIds = trackClipIds(track);
        var insertTime = new Time();
        insertTime.ticks = String(Math.round(startTicks));
        try {
            track.overwriteClip(projectItem, insertTime);
        } catch (eOv) {
            return null;
        }
        var placed = newClipOnTrack(track, "video", trackIndex, baseIds, function () { return true; });
        if (!placed || !placed.clip) return null;
        var placedEnd = ticksOf(placed.clip.end);
        if (!isFinite(placedEnd) || Math.abs(placedEnd - endTicks) > 2) {
            try {
                var endTime = new Time();
                endTime.ticks = String(Math.round(endTicks));
                placed.clip.end = endTime;
            } catch (eEnd) {}
        }
        return placed;
    }

    function adjustmentLayerOnCuts(donorPath, cutFrames, presetPath) {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var frames = parseInt(cutFrames, 10);
            if (!isFinite(frames) || frames < 1) frames = 10;
            var fTicks = frameTicksOf(sequence);
            if (!isFinite(fTicks) || fTicks <= 0) fTicks = TICKS_PER_SECOND / 30;
            var spanTicks = Math.round(frames * fTicks);
            var halfTicks = Math.round(spanTicks / 2);

            var sel = videoItemsOf(selectionItems(sequence));
            if (!sel.length) {
                return response(false, "NO_VIDEO_SELECTION", "Select at least one video clip in the timeline.");
            }
            var map = selectedVideoMap(sequence, sel);
            var cutMap = {};
            var cuts = [];
            var vCount = trackCountOf(sequence.videoTracks);
            var t, c;
            for (t = 0; t < vCount; t++) {
                var tr = sequence.videoTracks[t];
                var cCount = 0;
                try { cCount = tr.clips.numItems; } catch (eCc) { cCount = 0; }
                for (c = 0; c < cCount; c++) {
                    var cl = tr.clips[c];
                    if (!cl) continue;
                    var cid = clipNodeId(cl);
                    if (map && !map[cid]) continue;
                    var cs = ticksOf(cl.start);
                    var ce = ticksOf(cl.end);
                    if (!isFinite(cs) || !isFinite(ce) || ce <= cs) continue;
                    var ks = String(Math.round(cs));
                    if (cs > halfTicks && !cutMap[ks]) {
                        cutMap[ks] = true;
                        cuts.push(cs);
                    }
                }
            }
            cuts.sort(function (a, b) { return a - b; });
            if (!cuts.length) return response(false, "NO_CUTS", "No cuts found on the timeline.");

            var acquired = acquireAdjustmentItem(project, sequence, donorPath);
            if (!acquired || !acquired.ok || !acquired.item) {
                return response(false, (acquired && acquired.code) || "NO_ADJUSTMENT_ITEM", (acquired && acquired.message) || "Could not prepare adjustment layer.");
            }
            var donorItem = acquired.item;
            var preset = presetPath ? loadPreset(presetPath) : null;

            var placedCount = 0;
            for (var i = 0; i < cuts.length; i++) {
                var sTicks = Math.max(0, cuts[i] - halfTicks);
                var eTicks = sTicks + spanTicks;
                var targetTrack = findHighestOccupiedVideoTrackInRange(sequence, sTicks, eTicks) + 1;
                while (trackCountOf(sequence.videoTracks) <= targetTrack) {
                    if (!addVideoTrack(sequence)) break;
                }
                if (targetTrack >= trackCountOf(sequence.videoTracks)) continue;
                var destTrack = sequence.videoTracks[targetTrack];
                var placedEntry = placeProjectItemOnTrack(destTrack, targetTrack, donorItem, sTicks, eTicks);
                if (placedEntry && placedEntry.clip) {
                    if (preset) {
                        applyLayerPreset(preset, targetTrack, destTrack, sTicks, eTicks, function () { return -1; }, 0);
                    }
                    placedCount++;
                }
            }
            if (acquired.importedSequenceItem) {
                deleteProjectItem(project, acquired.importedSequenceItem);
            }
            if (!placedCount) return response(false, "INSERT_FAILED", "Could not add adjustment layers on cuts.");
            return response(true, "OK", "Added " + placedCount + " adjustment layer(s) on cuts.");
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not add adjustment layers on cuts.");
        }
    }

    function projectItemKey(item) {
        if (!item) return "";
        var nid = "";
        var tp = "";
        try { if (item.nodeId) nid = String(item.nodeId); } catch (e1) {}
        try { if (item.treePath) tp = String(item.treePath); } catch (e2) {}
        if (nid && nid !== "undefined") return "n:" + nid;
        if (tp && tp !== "undefined") return "p:" + tp;
        return "";
    }

    function collectProjectItems(folder, outList) {
        if (!folder || !folder.children) return;
        var count = 0;
        try { count = folder.children.numItems; } catch (eC) { count = 0; }
        for (var i = 0; i < count; i++) {
            var ch = folder.children[i];
            if (!ch) continue;
            var t = -1;
            try { t = ch.type; } catch (eT) { t = -1; }
            if (t === 2) {
                collectProjectItems(ch, outList);
            } else {
                outList.push(ch);
            }
        }
    }

    function findNewProjectItem(beforeList, afterList) {
        var beforeKeys = {};
        var i, k;
        for (i = 0; i < beforeList.length; i++) {
            k = projectItemKey(beforeList[i]);
            if (k) beforeKeys[k] = true;
        }
        for (i = 0; i < afterList.length; i++) {
            var item = afterList[i];
            k = projectItemKey(item);
            if (k) {
                if (!beforeKeys[k]) return item;
            } else {
                var matched = false;
                for (var j = 0; j < beforeList.length; j++) {
                    if (beforeList[j] === item) { matched = true; break; }
                }
                if (!matched) return item;
            }
        }
        return null;
    }

    function colorMatte() {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var beforeList = [];
            collectProjectItems(project.rootItem, beforeList);

            try { app.enableQE(); } catch (eQe) {}
            var qeErr = "";
            if (typeof qe === "undefined" || !qe || !qe.project) {
                qeErr = "QE project unavailable";
            } else {
                var w = 1920;
                var h = 1080;
                try { w = Number(sequence.frameSizeHorizontal) || 1920; } catch (eW) { w = 1920; }
                try { h = Number(sequence.frameSizeVertical) || 1080; } catch (eH) { h = 1080; }
                var fps = 30;
                try {
                    var ft = frameTicksOf(sequence);
                    if (isFinite(ft) && ft > 0) fps = Math.round((TICKS_PER_SECOND / ft) * 1000) / 1000;
                } catch (eFps) { fps = 30; }
                try {
                    qe.project.newColorMatte(w, h, fps, 1, 1);
                    qeErr = "";
                } catch (eCm) {
                    try {
                        qe.project.newColorMatte(w, h, 1, 1, 1);
                        qeErr = "";
                    } catch (eCm2) {
                        qeErr = String(eCm2 && eCm2.message ? eCm2.message : eCm2);
                    }
                }
            }

            var afterList = [];
            collectProjectItems(project.rootItem, afterList);
            var matteItem = findNewProjectItem(beforeList, afterList);
            if (!matteItem) {
                if (qeErr) {
                    return response(false, "NO_COLOR_MATTE", "Color matte failed: " + qeErr);
                }
                return response(false, "NO_COLOR_MATTE", "No color matte added.");
            }

            var sel = videoItemsOf(selectionItems(sequence));
            var sTicks = 0;
            var eTicks = 0;
            var targetTrack = 0;
            if (sel.length) {
                var minS = Infinity;
                var maxE = -Infinity;
                var map = selectedVideoMap(sequence, sel);
                for (var id in map) {
                    var ent = map[id];
                    var cs = ticksOf(ent.clip.start);
                    var ce = ticksOf(ent.clip.end);
                    if (cs < minS) minS = cs;
                    if (ce > maxE) maxE = ce;
                }
                sTicks = minS;
                eTicks = maxE;
            } else {
                var pPos = sequence.getPlayerPosition();
                sTicks = ticksOf(pPos);
                if (!isFinite(sTicks)) sTicks = 0;
                eTicks = sTicks + 5 * TICKS_PER_SECOND;
            }

            targetTrack = findHighestOccupiedVideoTrackInRange(sequence, sTicks, eTicks) + 1;
            while (trackCountOf(sequence.videoTracks) <= targetTrack) {
                if (!addVideoTrack(sequence)) break;
            }
            if (targetTrack >= trackCountOf(sequence.videoTracks)) {
                return response(false, "TRACK_CREATE_FAILED", "Could not create a video track.");
            }
            var track = sequence.videoTracks[targetTrack];
            var placed = placeProjectItemOnTrack(track, targetTrack, matteItem, sTicks, eTicks);
            if (!placed) return response(false, "INSERT_FAILED", "Could not place color matte.");
            return response(true, "OK", "Color matte added.");
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not add color matte.");
        }
    }

    function newSequence() {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var settings = null;
            try { settings = sequence.getSettings(); } catch (eSet) { settings = null; }

            var baseName = "Sequence";
            try { if (sequence.name) baseName = String(sequence.name) + " Copy"; } catch (eN) {}
            var seqNames = {};
            var sc = 0;
            try { sc = project.sequences.numSequences; } catch (eSc) { sc = 0; }
            for (var i = 0; i < sc; i++) {
                try { seqNames[String(project.sequences[i].name)] = true; } catch (eSn) {}
            }
            var finalName = baseName;
            var n = 2;
            while (seqNames[finalName]) {
                finalName = baseName + " " + n;
                n++;
            }

            var createdSeq = null;
            try {
                if (typeof project.createNewSequence === "function") {
                    createdSeq = project.createNewSequence(finalName, "");
                }
            } catch (eCr1) { createdSeq = null; }

            if (!createdSeq) {
                try {
                    app.enableQE();
                    if (typeof qe !== "undefined" && qe && qe.project && typeof qe.project.newSequence === "function") {
                        qe.project.newSequence(finalName, "");
                        createdSeq = project.activeSequence;
                    }
                } catch (eCr2) { createdSeq = null; }
            }

            if (!createdSeq) {
                return response(false, "NEW_SEQUENCE_FAILED", "Could not create a new sequence.");
            }
            if (settings && typeof createdSeq.setSettings === "function") {
                try { createdSeq.setSettings(settings); } catch (eApply) {}
            }
            return response(true, "OK", "Created sequence \"" + finalName + "\".");
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not create a new sequence.");
        }
    }

    function ticksToTimecode(sequence, ticks) {
        var fTicks = frameTicksOf(sequence);
        if (!isFinite(fTicks) || fTicks <= 0) fTicks = TICKS_PER_SECOND / 30;
        var fps = Math.round(TICKS_PER_SECOND / fTicks);
        if (fps < 1) fps = 30;
        var totalFrames = Math.max(0, Math.round(ticks / fTicks));
        var ff = totalFrames % fps;
        var totalSec = Math.floor(totalFrames / fps);
        var ss = totalSec % 60;
        var totalMin = Math.floor(totalSec / 60);
        var mm = totalMin % 60;
        var hh = Math.floor(totalMin / 60);
        function pad(v) { return v < 10 ? "0" + v : String(v); }
        return pad(hh) + ":" + pad(mm) + ":" + pad(ss) + ":" + pad(ff);
    }

    var FRAMES_BIN_NAME = "Frames openClick";

    function ensureRootSubBin(project, binName) {
        var root = null;
        try { root = project.rootItem; } catch (eRoot) { root = null; }
        if (!root) return null;
        var count = 0;
        try { count = root.children.numItems; } catch (eCount) { count = 0; }
        for (var i = 0; i < count; i++) {
            var child = null;
            try { child = root.children[i]; } catch (eChild) { child = null; }
            if (!child) continue;
            var type = -1;
            try { type = child.type; } catch (eType) { type = -1; }
            var name = "";
            try { name = String(child.name); } catch (eName) { name = ""; }
            if (type === 2 && name === binName) return child;
        }
        try { return root.createBin(binName); } catch (eCreateBin) { return null; }
    }

    function resolveFramesExportFolder(project) {
        var targetPath = "";
        try {
            var projPath = project && project.path ? String(project.path) : "";
            if (projPath) {
                var projFile = new File(projPath);
                if (projFile && projFile.parent && projFile.parent.exists) {
                    targetPath = projFile.parent.fsName + "/Frames openClick";
                }
            }
        } catch (eProj) {}
        if (!targetPath) {
            try {
                if (typeof Folder !== "undefined" && Folder.userData) {
                    targetPath = Folder.userData.fsName + "/openClick/Frames";
                }
            } catch (eUd) {}
        }
        if (!targetPath) {
            try {
                if (typeof Folder !== "undefined" && Folder.temp) {
                    targetPath = Folder.temp.fsName + "/openClick_Frames";
                }
            } catch (eTmp) {}
        }
        if (!targetPath) return null;
        var folder = new Folder(targetPath);
        if (!folder.exists) {
            try { folder.create(); } catch (eCreate) {}
        }
        if (folder.exists) return folder;

        try {
            if (typeof Folder !== "undefined" && Folder.temp) {
                var fallback = new Folder(Folder.temp.fsName + "/openClick_Frames");
                if (!fallback.exists) fallback.create();
                if (fallback.exists) return fallback;
            }
        } catch (eFb) {}
        return null;
    }

    function findImportedFrameItem(bin, targetFsPath, prevCount) {
        if (!bin || !bin.children) return null;
        var normTarget = normalizePath(targetFsPath);
        var count = 0;
        try { count = bin.children.numItems; } catch (eN) { count = 0; }
        for (var i = count - 1; i >= 0; i--) {
            var ch = bin.children[i];
            if (!ch) continue;
            var type = -1;
            try { type = ch.type; } catch (eT) { type = -1; }
            if (type === 2) continue;
            try {
                var mp = ch.getMediaPath ? normalizePath(ch.getMediaPath()) : "";
                if (mp && mp === normTarget) return ch;
            } catch (eMp) {}
        }
        if (count > prevCount) {
            for (var j = count - 1; j >= prevCount; j--) {
                var recent = bin.children[j];
                if (!recent) continue;
                var rType = -1;
                try { rType = recent.type; } catch (eRt) { rType = -1; }
                if (rType !== 2) return recent;
            }
        }
        return null;
    }

    function findFreeVideoTrackAbove(sequence, startTicks, endTicks, startFromTrackIndex) {
        var vCount = trackCountOf(sequence.videoTracks);
        var begin = Math.max(0, startFromTrackIndex);
        for (var t = begin; t < vCount; t++) {
            var tr = sequence.videoTracks[t];
            if (isVideoTrackFreeSimple(tr, startTicks, endTicks)) {
                return { trackIndex: t, track: tr };
            }
        }
        return null;
    }

    function setStillRangeTicks(projectItem, durTicks) {
        if (!projectItem || !isFinite(durTicks) || durTicks <= 0) return;
        var durStr = String(Math.round(durTicks));
        var durSec = durTicks / TICKS_PER_SECOND;
        try {
            if (typeof projectItem.clearInPoint === "function") projectItem.clearInPoint();
            if (typeof projectItem.clearOutPoint === "function") projectItem.clearOutPoint();
        } catch (eClr) {}
        try {
            projectItem.setInPoint("0", 4);
            projectItem.setOutPoint(durStr, 4);
        } catch (eTicks4) {}
        var curDur = trimmedItemDurationTicks(projectItem);
        if (!isFinite(curDur) || Math.abs(curDur - durTicks) > 25401600) {
            try {
                projectItem.setInPoint(0, 1);
                projectItem.setOutPoint(durSec, 1);
            } catch (eSec1) {}
        }
    }

    function findWrittenPng(candidateFsPath) {
        var f1 = new File(candidateFsPath);
        if (f1.exists && f1.length > 0) return f1;
        var f2 = new File(candidateFsPath + ".png");
        if (f2.exists && f2.length > 0) return f2;
        return null;
    }

    function freezeFrame(holdMode) {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var playerPos = null;
            try { playerPos = sequence.getPlayerPosition(); } catch (ePos) { playerPos = null; }
            var posTicks = ticksOf(playerPos);
            if (!isFinite(posTicks)) return response(false, "NO_PLAYHEAD", "Could not read playhead position.");

            var fTicks = frameTicksOf(sequence);
            var tolerance = fTicks + NEST_TOLERANCE_TICKS;
            var sel = videoItemsOf(selectionItems(sequence));
            var targetEntry = null;
            var i, c;
            if (sel.length) {
                var map = selectedVideoMap(sequence, sel);
                for (var id in map) {
                    var ent = map[id];
                    var cs = ticksOf(ent.clip.start);
                    var ce = ticksOf(ent.clip.end);
                    if (posTicks >= cs && posTicks < ce) {
                        targetEntry = ent;
                        break;
                    }
                    if (!targetEntry) targetEntry = ent;
                }
            }
            if (!targetEntry) {
                var vCount = trackCountOf(sequence.videoTracks);
                for (i = vCount - 1; i >= 0; i--) {
                    var tr = sequence.videoTracks[i];
                    var cc = 0;
                    try { cc = tr.clips.numItems; } catch (eCc) { cc = 0; }
                    for (c = 0; c < cc; c++) {
                        var cl = tr.clips[c];
                        if (!cl) continue;
                        var sT = ticksOf(cl.start);
                        var eT = ticksOf(cl.end);
                        if (posTicks >= sT && posTicks < eT) {
                            targetEntry = { clip: cl, trackIndex: i, nodeId: clipNodeId(cl) };
                            break;
                        }
                    }
                    if (targetEntry) break;
                }
            }

            if (!targetEntry) {
                return response(false, "NO_CLIP_AT_PLAYHEAD", "Place the playhead over a video clip.");
            }

            var clipEnd = ticksOf(targetEntry.clip.end);
            var freezeTicks = 2 * TICKS_PER_SECOND;
            if (holdMode && isFinite(clipEnd) && clipEnd > posTicks + fTicks) {
                freezeTicks = clipEnd - posTicks;
            }
            var endTicks = posTicks + freezeTicks;

            var outFolder = resolveFramesExportFolder(project);
            if (!outFolder) {
                return response(false, "FRAME_FOLDER_FAILED", "Could not create a Frames folder for the exported PNG.");
            }

            var seqName = "Frame";
            try {
                if (sequence.name) {
                    seqName = String(sequence.name).replace(/[\\\/:*?"<>|\r\n\t]+/g, "_").replace(/^\s+|\s+$/g, "") || "Frame";
                }
            } catch (eSeqN) {}

            var tcFormatted = "";
            try {
                var seqSettings = sequence.getSettings();
                if (playerPos && typeof playerPos.getFormatted === "function" && seqSettings) {
                    tcFormatted = String(playerPos.getFormatted(seqSettings.videoFrameRate, seqSettings.videoDisplayFormat));
                }
            } catch (eFmt) {}
            if (!tcFormatted) tcFormatted = ticksToTimecode(sequence, posTicks);

            try { app.enableQE(); } catch (eQe) {}
            var qeSeq = typeof qe !== "undefined" && qe && qe.project ? qe.project.getActiveSequence() : null;
            var qeTc = "";
            try {
                if (qeSeq && qeSeq.CTI && qeSeq.CTI.timecode) {
                    qeTc = String(qeSeq.CTI.timecode);
                }
            } catch (eCti) {}

            var exportTc = qeTc || tcFormatted;
            var tcSlug = (tcFormatted || exportTc).replace(/[:;]+/g, "-").replace(/[^A-Za-z0-9_-]+/g, "");
            var stamp = String(new Date().getTime()).slice(-5);
            var basePath = outFolder.fsName + "/" + seqName + "_" + (tcSlug || "frame") + "_" + stamp + ".png";
            var baseFile = new File(basePath);
            var targetFsPath = baseFile.fsName;
            var exportedFile = null;

            if (qeSeq && typeof qeSeq.exportFramePNG === "function") {
                try {
                    qeSeq.exportFramePNG(exportTc, targetFsPath);
                } catch (eExpQe) {}
                exportedFile = findWrittenPng(targetFsPath);
            }

            if (!exportedFile && typeof sequence.exportFramePNG === "function") {
                try {
                    sequence.exportFramePNG(playerPos, targetFsPath);
                } catch (eExpDom) {}
                exportedFile = findWrittenPng(targetFsPath);
            }

            if (!exportedFile) {
                return response(false, "EXPORT_FRAME_FAILED", "Premiere Pro could not export the playhead frame as PNG.");
            }

            var framesBin = ensureRootSubBin(project, FRAMES_BIN_NAME);
            if (!framesBin) {
                return response(false, "BIN_FAILED", "Could not create the \"" + FRAMES_BIN_NAME + "\" bin.");
            }

            var prevBinCount = 0;
            try { prevBinCount = framesBin.children ? framesBin.children.numItems : 0; } catch (ePbc) { prevBinCount = 0; }

            var importOk = false;
            try {
                importOk = !!project.importFiles([exportedFile.fsName], true, framesBin, false);
            } catch (eImp) {
                try {
                    importOk = !!project.importFiles([exportedFile.fsName], true, framesBin);
                } catch (eImp2) { importOk = false; }
            }

            var frameItem = findImportedFrameItem(framesBin, exportedFile.fsName, prevBinCount);
            if (!frameItem) {
                return response(false, "IMPORT_FRAME_FAILED", "Exported frame PNG could not be imported into \"" + FRAMES_BIN_NAME + "\".");
            }

            setStillRangeTicks(frameItem, freezeTicks);
            var itemDurTicks = trimmedItemDurationTicks(frameItem);
            var checkEndTicks = (isFinite(itemDurTicks) && itemDurTicks > 0)
                ? Math.max(endTicks, posTicks + itemDurTicks)
                : endTicks;

            var highestOccupied = findHighestOccupiedVideoTrackInRange(sequence, posTicks, checkEndTicks);
            var dest = findFreeVideoTrackAbove(sequence, posTicks, checkEndTicks, highestOccupied + 1);
            if (!dest) {
                var beforeTracks = trackCountOf(sequence.videoTracks);
                if (addVideoTrack(sequence)) {
                    try { sequence = project.activeSequence; } catch (eRefSeq) {}
                    var afterTracks = trackCountOf(sequence.videoTracks);
                    if (afterTracks > beforeTracks) {
                        var newIdx = afterTracks - 1;
                        dest = { trackIndex: newIdx, track: sequence.videoTracks[newIdx] };
                    }
                }
            }
            if (!dest || !dest.track) {
                return response(false, "NO_FREE_TRACK", "Unlock or add a video track above the clip for the freeze frame.");
            }

            var placed = placeProjectItemOnTrack(dest.track, dest.trackIndex, frameItem, posTicks, endTicks);
            if (!placed || !placed.clip) {
                return response(false, "PLACE_FRAME_FAILED", "Exported frame to \"" + FRAMES_BIN_NAME + "\", but could not place it on the timeline.");
            }

            return response(
                true,
                "OK",
                holdMode
                    ? "Freeze frame held from playhead (" + exportedFile.name + ")."
                    : "Freeze frame added (" + exportedFile.name + ")."
            );
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not create freeze frame: " + String(e && e.message ? e.message : e));
        }
    }

    function clearEffects(resetMotion) {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var sel = selectionItems(sequence);
            if (!sel.length) return response(false, "NO_SELECTION", "Select clip(s) first.");

            var cleared = 0;
            for (var i = 0; i < sel.length; i++) {
                var clip = sel[i];
                if (!clip || !clip.components) continue;
                var comps = clip.components;
                var count = 0;
                try { count = comps.numItems; } catch (eN) { count = 0; }
                for (var c = count - 1; c >= 0; c--) {
                    var comp = comps[c];
                    if (!comp) continue;
                    var mn = "";
                    try { mn = String(comp.matchName || ""); } catch (eMn) { mn = ""; }
                    if (mn === "ADBE Motion" || mn === "AE.ADBE Opacity" || mn === "ADBE Opacity") {
                        if (resetMotion) {
                            if (mn === "ADBE Motion") {
                                var posP = findComponentParam(comp, ["ADBE Position"], ["Position"]);
                                var uniP = findComponentParam(comp, ["ADBE Uniform Scale"], ["Uniform Scale"]);
                                var scP = findComponentParam(comp, ["ADBE Scale"], ["Scale"]);
                                var rotP = findComponentParam(comp, ["ADBE Rotation"], ["Rotation"]);
                                if (posP) { try { posP.setValue([0.5, 0.5], 1); } catch (e1) {} }
                                if (uniP) { try { uniP.setValue(true, 1); } catch (e2) {} }
                                if (scP) { try { scP.setValue(100, 1); } catch (e3) {} }
                                if (rotP) { try { rotP.setValue(0, 1); } catch (e4) {} }
                            } else {
                                var opP = findComponentParam(comp, ["ADBE Opacity", "AE.ADBE Opacity"], ["Opacity"]);
                                if (opP) { try { opP.setValue(100, 1); } catch (e5) {} }
                            }
                        }
                        continue;
                    }
                    if (mn === "ADBE Volume" || mn === "ADBE Channel Volume") continue;
                    try {
                        if (typeof clip.removeComponent === "function") clip.removeComponent(comp);
                        else if (typeof comps.remove === "function") comps.remove(comp);
                    } catch (eRem) {}
                }
                cleared++;
            }
            return response(true, "OK", "Cleared effects on " + cleared + (cleared === 1 ? " clip." : " clips."));
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not clear effects.");
        }
    }

    function mergeSpans(spans) {
        if (!spans || !spans.length) return [];
        spans.sort(function (a, b) { return a.s - b.s; });
        var out = [{ s: spans[0].s, e: spans[0].e }];
        for (var i = 1; i < spans.length; i++) {
            var last = out[out.length - 1];
            if (spans[i].s <= last.e) {
                if (spans[i].e > last.e) last.e = spans[i].e;
            } else {
                out.push({ s: spans[i].s, e: spans[i].e });
            }
        }
        return out;
    }

    function sequenceClipSpans(sequence, includeAudio) {
        var spans = [];
        var sets = includeAudio ? [sequence.videoTracks, sequence.audioTracks] : [sequence.videoTracks];
        for (var sIdx = 0; sIdx < sets.length; sIdx++) {
            var tracks = sets[sIdx];
            var tCount = trackCountOf(tracks);
            for (var t = 0; t < tCount; t++) {
                var tr = tracks[t];
                if (!tr) continue;
                var cc = 0;
                try { cc = tr.clips.numItems; } catch (eCc) { cc = 0; }
                for (var c = 0; c < cc; c++) {
                    var cl = tr.clips[c];
                    if (!cl) continue;
                    var st = ticksOf(cl.start);
                    var en = ticksOf(cl.end);
                    if (isFinite(st) && isFinite(en) && en > st) {
                        spans.push({ s: st, e: en });
                    }
                }
            }
        }
        return mergeSpans(spans);
    }

    function emptyGapsFromSpans(merged, minTicks) {
        var gaps = [];
        var cursor = 0;
        for (var i = 0; i < merged.length; i++) {
            if (merged[i].s - cursor >= minTicks) {
                gaps.push({ s: cursor, e: merged[i].s });
            }
            if (merged[i].e > cursor) cursor = merged[i].e;
        }
        return gaps;
    }

    function lockedTrackCoversRange(sequence, sTicks, eTicks) {
        var sets = [sequence.videoTracks, sequence.audioTracks];
        for (var sIdx = 0; sIdx < sets.length; sIdx++) {
            var tracks = sets[sIdx];
            var tCount = trackCountOf(tracks);
            for (var t = 0; t < tCount; t++) {
                var tr = tracks[t];
                if (!tr || !trackIsLocked(tr)) continue;
                var cc = 0;
                try { cc = tr.clips.numItems; } catch (eCc) { cc = 0; }
                for (var c = 0; c < cc; c++) {
                    var cl = tr.clips[c];
                    if (!cl) continue;
                    var st = ticksOf(cl.start);
                    var en = ticksOf(cl.end);
                    if (en > sTicks && st < eTicks) return true;
                }
            }
        }
        return false;
    }

    function findQeEmptyItem(qeSeq, sSec, eSec, tolSec) {
        if (!qeSeq) return null;
        var vCount = 0;
        var aCount = 0;
        try { vCount = qeSeq.numVideoTracks; } catch (eV) { vCount = 0; }
        try { aCount = qeSeq.numAudioTracks; } catch (eA) { aCount = 0; }

        for (var pass = 0; pass < 2; pass++) {
            var count = pass === 0 ? vCount : aCount;
            for (var t = 0; t < count; t++) {
                var qt = null;
                try { qt = pass === 0 ? qeSeq.getVideoTrackAt(t) : qeSeq.getAudioTrackAt(t); } catch (eTr) { qt = null; }
                if (!qt) continue;
                var nItems = 0;
                try { nItems = qt.numItems; } catch (eN) { nItems = 0; }
                for (var i = 0; i < nItems; i++) {
                    var it = null;
                    try { it = qt.getItemAt(i); } catch (eIt) { it = null; }
                    if (!it) continue;
                    var typ = "";
                    try { typ = String(it.type || ""); } catch (eTy) { typ = ""; }
                    if (typ !== "Empty") continue;
                    var is = NaN, ie = NaN;
                    try { is = Number(it.start.seconds); } catch (eS) {}
                    try { ie = Number(it.end.seconds); } catch (eE) {}
                    if (isFinite(is) && isFinite(ie) && Math.abs(is - sSec) <= tolSec && Math.abs(ie - eSec) <= tolSec) {
                        return it;
                    }
                }
            }
        }
        return null;
    }

    function closeSequenceGaps(sequence, fTicks) {
        try { app.enableQE(); } catch (eQe) {}
        var closed = 0;
        var tolSec = Math.max(0.02, (fTicks / TICKS_PER_SECOND) * 0.75);
        var blocked = {};
        for (var guard = 0; guard < 100; guard++) {
            var merged = sequenceClipSpans(sequence, true);
            var gaps = emptyGapsFromSpans(merged, fTicks * 0.5);
            if (!gaps.length) break;

            var targetGap = null;
            for (var gi = 0; gi < gaps.length; gi++) {
                var g = gaps[gi];
                var gk = Math.round(g.s) + ":" + Math.round(g.e);
                if (blocked[gk]) continue;
                if (lockedTrackCoversRange(sequence, g.s, g.e)) {
                    blocked[gk] = true;
                    continue;
                }
                targetGap = g;
                break;
            }
            if (!targetGap) break;

            var qeSeq = null;
            try { qeSeq = qe.project.getActiveSequence(); } catch (eQs) { qeSeq = null; }
            var emptyItem = findQeEmptyItem(qeSeq, targetGap.s / TICKS_PER_SECOND, targetGap.e / TICKS_PER_SECOND, tolSec);
            var didRipple = false;
            if (emptyItem && typeof emptyItem.rippleDelete === "function") {
                try {
                    emptyItem.rippleDelete();
                    didRipple = true;
                } catch (eRd) { didRipple = false; }
            }
            if (didRipple) {
                closed++;
            } else {
                blocked[Math.round(targetGap.s) + ":" + Math.round(targetGap.e)] = true;
            }
        }
        return closed;
    }

    function qcCheck(fixGaps, clearMarkers) {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var markers = null;
            try { markers = sequence.markers; } catch (eM) { markers = null; }

            if (clearMarkers) {
                if (!markers) return response(true, "OK", "No markers to clear.");
                var toDel = [];
                var mk = markers.getFirstMarker();
                while (mk) {
                    var nm = "";
                    try { nm = String(mk.name || ""); } catch (eNm) {}
                    if (nm.indexOf("QC:") === 0) toDel.push(mk);
                    mk = markers.getNextMarker(mk);
                }
                for (var d = 0; d < toDel.length; d++) {
                    try { markers.deleteMarker(toDel[d]); } catch (eDm) {}
                }
                return response(true, "OK", toDel.length ? ("Removed " + toDel.length + " QC marker(s).") : "No QC markers.");
            }

            var fTicks = frameTicksOf(sequence);
            if (!isFinite(fTicks) || fTicks <= 0) fTicks = TICKS_PER_SECOND / 30;
            var tinyThreshold = fTicks * 2.5;
            var issues = 0;
            var fixed = 0;
            var seen = {};

            function addQcMarker(ticks, title, colorIdx, comment, kindKey) {
                if (!markers) return false;
                var dk = Math.round(ticks / fTicks) + "|" + kindKey;
                if (seen[dk]) return false;
                seen[dk] = true;
                try {
                    var m = markers.createMarker(ticks / TICKS_PER_SECOND);
                    m.name = title;
                    m.comments = comment || "";
                    if (typeof m.setColorByIndex === "function") m.setColorByIndex(colorIdx);
                    return true;
                } catch (eCm) {
                    return false;
                }
            }

            if (fixGaps) {
                fixed = closeSequenceGaps(sequence, fTicks);
            }

            // Mark any remaining black video gaps across all video tracks
            var videoSpans = sequenceClipSpans(sequence, false);
            var videoGaps = emptyGapsFromSpans(videoSpans, fTicks * 0.5);
            for (var gi = 0; gi < videoGaps.length; gi++) {
                var vg = videoGaps[gi];
                var gapFrames = Math.max(1, Math.round((vg.e - vg.s) / fTicks));
                if (addQcMarker(vg.s, "QC: Gap", 2, gapFrames + " frame gap of black", "gap")) {
                    issues++;
                }
            }

            // Check offline, switched-off, and tiny clips across all video & audio tracks
            var sets = [sequence.videoTracks, sequence.audioTracks];
            for (var sIdx = 0; sIdx < sets.length; sIdx++) {
                var tracks = sets[sIdx];
                var tCount = trackCountOf(tracks);
                for (var t = 0; t < tCount; t++) {
                    var tr = tracks[t];
                    if (!tr) continue;
                    var trackTag = (sIdx === 0 ? "V" : "A") + (t + 1);
                    var cc = 0;
                    try { cc = tr.clips.numItems; } catch (eCc) { cc = 0; }
                    for (var c = 0; c < cc; c++) {
                        var cl = tr.clips[c];
                        if (!cl) continue;
                        var st = ticksOf(cl.start);
                        var en = ticksOf(cl.end);
                        if (!isFinite(st) || !isFinite(en) || en <= st) continue;

                        try {
                            if (cl.projectItem && typeof cl.projectItem.isOffline === "function" && cl.projectItem.isOffline()) {
                                if (addQcMarker(st, "QC: Offline Media", 1, "Media is offline (" + trackTag + ")", "offline")) {
                                    issues++;
                                }
                            }
                        } catch (eOff) {}

                        var isDis = false;
                        try { isDis = cl.disabled === true; } catch (eDis) {}
                        if (isDis) {
                            if (addQcMarker(st, "QC: Switched Off", 3, "Clip is disabled (" + trackTag + ")", "disabled")) {
                                issues++;
                            }
                        }

                        if (en - st <= tinyThreshold) {
                            var fLen = Math.max(1, Math.round((en - st) / fTicks));
                            if (addQcMarker(st, "QC: Tiny Clip", 5, fLen + " frame clip (" + trackTag + ")", "tiny")) {
                                issues++;
                            }
                        }
                    }
                }
            }

            if (!issues && !fixed) return response(true, "OK", "No gaps, offline media, switched-off, or tiny clips.");
            if (fixed && !issues) return response(true, "OK", "Closed " + fixed + " gap(s). Nothing else to mark.");
            if (fixed && issues) return response(true, "OK", "Closed " + fixed + " gap(s), marked " + issues + " issue(s).");
            return response(true, "OK", "Marked " + issues + " QC issue(s).");
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "QC Check failed.");
        }
    }

    function toggleTransparencyGrid(forceBlack) {
        try {
            if (typeof app === "undefined" || !app || !app.properties) {
                return response(false, "UNSUPPORTED", "Transparency Grid toggle is unavailable in this Premiere build.");
            }
            var keys = [
                "ProgramMonitor.DrawTransparencyGrid",
                "FE.Prefs.ProgramMonitor.TransparencyGrid",
                "FE.Prefs.EnableTransparencyGrid"
            ];
            var targetKey = "ProgramMonitor.DrawTransparencyGrid";
            for (var i = 0; i < keys.length; i++) {
                try {
                    if (app.properties.doesPropertyExist(keys[i])) {
                        targetKey = keys[i];
                        break;
                    }
                } catch (eK) {}
            }
            var cur = false;
            try {
                if (app.properties.doesPropertyExist(targetKey)) {
                    cur = String(app.properties.getProperty(targetKey)).toLowerCase() === "true";
                }
            } catch (eG) { cur = false; }
            var nextVal = "false";
            var msg = "Transparency Grid off (black screen).";
            if (!forceBlack) {
                nextVal = cur ? "false" : "true";
                msg = cur ? "Transparency Grid off." : "Transparency Grid on.";
            }
            app.properties.setProperty(targetKey, nextVal, 1, true);
            try {
                if (typeof app.broadcastPrefsChanged === "function") {
                    app.broadcastPrefsChanged(targetKey);
                } else if (app.broadcastPrefsChanged) {
                    app.broadcastPrefsChanged(targetKey);
                }
            } catch (eB) {}

            var reopenId = "";
            var posTicks = -1;
            try {
                var proj = app.project;
                var seq = proj ? proj.activeSequence : null;
                if (seq && seq.sequenceID && typeof proj.openSequence === "function" && typeof seq.close === "function") {
                    var sid = String(seq.sequenceID);
                    var pt = ticksOf(seq.getPlayerPosition());
                    try {
                        seq.close();
                        reopenId = sid;
                        if (isFinite(pt) && pt >= 0) posTicks = Math.round(pt);
                    } catch (eCl) {}
                }
            } catch (eSeq) {}

            return rvJstr({
                ok: true,
                code: "OK",
                message: msg,
                reopen: reopenId,
                at: posTicks
            });
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not toggle Transparency Grid.");
        }
    }

    function reopenSequence(seqId, atTicks) {
        try {
            var proj = null;
            try { proj = app.project; } catch (eP) { proj = null; }
            if (!proj || !seqId) return response(false, "NO_PROJECT", "No sequence to reopen.");
            if (typeof proj.openSequence !== "function") {
                return response(false, "UNSUPPORTED", "Premiere cannot reopen sequence via script.");
            }
            var opened = false;
            for (var attempt = 0; attempt < 3; attempt++) {
                try { opened = !!proj.openSequence(String(seqId)); } catch (eOp) { opened = false; }
                try {
                    var cur = proj.activeSequence;
                    if (cur && String(cur.sequenceID) === String(seqId)) {
                        opened = true;
                        break;
                    }
                } catch (eCur) {}
                if (opened) break;
                try { $.sleep(80); } catch (eSl) {}
            }
            if (!opened) return response(false, "REOPEN_FAILED", "Premiere did not reopen the sequence.");
            var at = Number(atTicks);
            if (isFinite(at) && at >= 0) {
                try {
                    var reopened = proj.activeSequence;
                    if (reopened) reopened.setPlayerPosition(String(Math.round(at)));
                } catch (ePos) {}
            }
            return response(true, "OK", "Sequence reopened.");
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not reopen sequence.");
        }
    }

    function rvJstr(v) {
        if (v === null || v === undefined) return "null";
        if (typeof v === "number") return isFinite(v) ? String(v) : "null";
        if (typeof v === "boolean") return v ? "true" : "false";
        if (typeof v === "string") {
            return '"' + v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t") + '"';
        }
        if (v instanceof Array) {
            var arr = [];
            for (var i = 0; i < v.length; i++) arr.push(rvJstr(v[i]));
            return "[" + arr.join(",") + "]";
        }
        var obj = [];
        for (var k in v) {
            if (v.hasOwnProperty(k)) obj.push(rvJstr(String(k)) + ":" + rvJstr(v[k]));
        }
        return "{" + obj.join(",") + "}";
    }

    function audioTrackMap(sequence) {
        var map = {};
        var aTracks = sequence.audioTracks;
        var aCount = trackCountOf(aTracks);
        for (var t = 0; t < aCount; t++) {
            var tr = aTracks[t];
            if (!tr || !tr.clips) continue;
            var cc = 0;
            try { cc = tr.clips.numItems; } catch (eCc) { cc = 0; }
            for (var c = 0; c < cc; c++) {
                var cl = tr.clips[c];
                var cid = clipNodeId(cl);
                if (cid) map[cid] = { track: t, clip: cl };
            }
        }
        return map;
    }

    function readReverbSource() {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var sel = selectionItems(sequence);
            if (!sel.length) return response(false, "NO_SELECTION", "Select audio clip(s) first.");

            var WIN = false;
            try { WIN = String($.os).indexOf("Win") >= 0; } catch (eOs) { WIN = true; }
            function normPath(p) {
                var s = String(p || "").replace(/\\/g, "/");
                return WIN ? s.toLowerCase() : s;
            }
            function rndMs(s) { return String(Math.round(Number(s) * 1000)); }

            var aMap = audioTrackMap(sequence);
            var candidates = [];
            var i, j;
            for (i = 0; i < sel.length; i++) {
                var item = sel[i];
                if (!item) continue;
                var mt = "";
                try { mt = String(item.mediaType || ""); } catch (eMt) { mt = ""; }
                if (mt === "Audio") {
                    candidates.push({ clip: item, fromVideo: false });
                } else if (mt === "Video") {
                    var linkedAudio = [];
                    try {
                        if (typeof item.getLinkedItems === "function") {
                            var linked = item.getLinkedItems();
                            if (linked && linked.numItems) {
                                for (j = 0; j < linked.numItems; j++) {
                                    if (linked[j] && String(linked[j].mediaType || "") === "Audio") {
                                        linkedAudio.push(linked[j]);
                                    }
                                }
                            }
                        }
                    } catch (eLnk) {}
                    if (!linkedAudio.length) {
                        var vKey = "";
                        try { vKey = item.projectItem ? projectItemKey(item.projectItem) : ""; } catch (eVk) { vKey = ""; }
                        var vs = ticksOf(item.start);
                        var ve = ticksOf(item.end);
                        var tol = frameTicksOf(sequence) + NEST_TOLERANCE_TICKS;
                        for (var ak in aMap) {
                            if (!aMap.hasOwnProperty(ak)) continue;
                            var ac = aMap[ak].clip;
                            try {
                                if (vKey && ac.projectItem && projectItemKey(ac.projectItem) === vKey &&
                                    Math.abs(ticksOf(ac.start) - vs) <= tol && Math.abs(ticksOf(ac.end) - ve) <= tol) {
                                    linkedAudio.push(ac);
                                }
                            } catch (eAm) {}
                        }
                    }
                    if (linkedAudio.length) {
                        for (j = 0; j < linkedAudio.length; j++) {
                            candidates.push({ clip: linkedAudio[j], fromVideo: false });
                        }
                    } else {
                        candidates.push({ clip: item, fromVideo: true });
                    }
                }
            }

            if (!candidates.length) {
                return response(false, "NO_SELECTION", "Select audio clip(s) first.");
            }

            var seenNids = {};
            var byKey = {};
            var groups = [];
            var problems = [];

            for (i = 0; i < candidates.length; i++) {
                var ent = candidates[i];
                var cl = ent.clip;
                var nid = clipNodeId(cl);
                if (!nid || seenNids[nid]) continue;
                seenNids[nid] = true;

                var cname = "clip";
                try { cname = String(cl.name || "clip"); } catch (eNm) {}
                var pItem = null;
                try { pItem = cl.projectItem; } catch (ePi) { pItem = null; }
                if (!pItem) {
                    problems.push(cname + " has no source media.");
                    continue;
                }
                var isSeq = false;
                try { isSeq = typeof pItem.isSequence === "function" && pItem.isSequence(); } catch (eSq) { isSeq = false; }
                if (!isSeq && findSequenceByProjectItem(project, pItem)) isSeq = true;
                if (isSeq) {
                    problems.push(cname + " is a nested sequence; open it and select clip(s) inside.");
                    continue;
                }
                try {
                    if (typeof pItem.isOffline === "function" && pItem.isOffline()) {
                        problems.push(cname + " is offline.");
                        continue;
                    }
                } catch (eOff) {}

                var mediaPath = "";
                try { mediaPath = String(pItem.getMediaPath() || ""); } catch (eMp) { mediaPath = ""; }
                if (!mediaPath) {
                    problems.push(cname + " has no media file on disk.");
                    continue;
                }

                var sp = 1;
                var rev = false;
                try { sp = Number(cl.getSpeed()); } catch (eSp) { sp = 1; }
                try { rev = !!cl.isSpeedReversed(); } catch (eRv) { rev = false; }
                if (sp < 0) { rev = true; sp = -sp; }
                if (!isFinite(sp) || sp <= 0) sp = 1;

                var cin = ticksOf(cl.inPoint) / TICKS_PER_SECOND;
                var cout = ticksOf(cl.outPoint) / TICKS_PER_SECOND;
                var st = ticksOf(cl.start) / TICKS_PER_SECOND;
                var en = ticksOf(cl.end) / TICKS_PER_SECOND;
                if (!isFinite(cin) || !isFinite(cout) || !isFinite(st) || !isFinite(en) || en <= st) continue;

                var trk = ent.fromVideo ? -1 : (aMap[nid] ? aMap[nid].track : -1);
                var gKey = normPath(mediaPath) + "|" + rndMs(cin) + "|" + rndMs(cout) + "|" + rndMs(st) + "|" + rndMs(en) + "|" + (ent.fromVideo ? "v" : "a");
                if (byKey[gKey] !== undefined) {
                    var grp = groups[byKey[gKey]];
                    if (!ent.fromVideo) grp.ids.push(nid);
                    if (trk > grp.track) grp.track = trk;
                    continue;
                }
                byKey[gKey] = groups.length;
                groups.push({
                    ids: ent.fromVideo ? [] : [nid],
                    name: cname,
                    path: mediaPath,
                    inPoint: cin,
                    outPoint: cout,
                    start: st,
                    end: en,
                    track: trk,
                    speed: sp,
                    reversed: rev,
                    fromVideo: !!ent.fromVideo
                });
            }

            if (!groups.length) {
                return response(false, "NO_USABLE_CLIPS", problems[0] || "No usable audio clips selected.");
            }
            groups.sort(function (a, b) { return a.start - b.start; });

            var projPath = "";
            var projectDir = "";
            try { projPath = String(project.path || ""); } catch (ePp) { projPath = ""; }
            if (projPath) {
                var pf = new File(projPath);
                if (pf.parent && pf.parent.exists) projectDir = pf.parent.fsName;
            }

            return rvJstr({
                ok: true,
                code: "OK",
                data: {
                    projectDir: projectDir,
                    clips: groups,
                    problems: problems
                }
            });
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not read selected clips for Reverb.");
        }
    }

    function placeReverbClips(rawPayload) {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var data = (typeof rawPayload === "string") ? eval("(" + rawPayload + ")") : rawPayload;
            var items = data && data.items ? data.items : [];
            if (!items.length) return response(false, "NO_ITEMS", "Nothing rendered to place.");

            var bin = findOrCreateProjectBin(project.rootItem, "openClick Reverb");
            var aTracks = sequence.audioTracks;
            var EPS = 0.0005;

            function trackFree(tr, a, b) {
                if (!tr || trackIsLocked(tr)) return false;
                var cc = 0;
                try { cc = tr.clips.numItems; } catch (eCc) { cc = 0; }
                for (var c = 0; c < cc; c++) {
                    var cl = tr.clips[c];
                    if (!cl) continue;
                    var cs = ticksOf(cl.start) / TICKS_PER_SECOND;
                    var ce = ticksOf(cl.end) / TICKS_PER_SECOND;
                    if (isFinite(cs) && isFinite(ce) && cs < b - EPS && ce > a + EPS) return false;
                }
                return true;
            }

            function firstFreeAudioTrack(pref, a, b) {
                var n = trackCountOf(aTracks);
                var startIdx = Math.max(0, Math.min(pref, n));
                var t;
                for (t = startIdx; t < n; t++) {
                    if (trackFree(aTracks[t], a, b)) return t;
                }
                for (t = 0; t < startIdx; t++) {
                    if (trackFree(aTracks[t], a, b)) return t;
                }
                return -1;
            }

            function addOneAudioTrack() {
                var before = trackCountOf(aTracks);
                try {
                    app.enableQE();
                    var vLen = trackCountOf(sequence.videoTracks);
                    qe.project.getActiveSequence().addTracks(0, Math.max(0, vLen - 1), 1, 1, Math.max(0, before - 1));
                } catch (eAdd) {}
                return trackCountOf(aTracks) > before;
            }

            var placedCount = 0;
            var mutedCount = 0;
            var placedSel = {};
            var trackLabels = [];
            var trackSeen = {};

            for (var i = 0; i < items.length; i++) {
                var it = items[i];
                var fileObj = new File(it.filePath);
                if (!fileObj.exists) continue;

                var pItem = findImportedFileInFolder(bin, fileObj.fsName);
                if (!pItem) {
                    try { project.importFiles([fileObj.fsName], true, bin, false); } catch (eImp) {}
                    pItem = findImportedFileInFolder(bin, fileObj.fsName);
                }
                if (!pItem) continue;

                var dur = Math.max(0.02, Number(it.dur) || 0.02);
                var startSec = Math.max(0, Number(it.start) || 0);
                try { pItem.setInPoint(0, 4); pItem.setOutPoint(dur, 4); } catch (ePts) {}

                var tIdx = firstFreeAudioTrack(Number(it.prefTrack) || 0, startSec, startSec + dur);
                if (tIdx < 0) {
                    if (addOneAudioTrack()) {
                        tIdx = firstFreeAudioTrack(Number(it.prefTrack) || 0, startSec, startSec + dur);
                    }
                }
                if (tIdx < 0) continue;

                var destTr = aTracks[tIdx];
                var beforeIds = trackClipIds(destTr);
                var insTime = new Time();
                insTime.ticks = String(Math.round(startSec * TICKS_PER_SECOND));
                try { destTr.overwriteClip(pItem, insTime); } catch (eOv) { continue; }

                var landed = newClipOnTrack(destTr, "audio", tIdx, beforeIds, function (entry) {
                    return Math.abs(entry.startTicks - startSec * TICKS_PER_SECOND) <= (frameTicksOf(sequence) * 2 + NEST_TOLERANCE_TICKS);
                });
                if (landed && landed.clip) {
                    var actualDur = (landed.endTicks - landed.startTicks) / TICKS_PER_SECOND;
                    if (actualDur > dur + 0.002) {
                        try {
                            var endT = new Time();
                            endT.ticks = String(Math.round((startSec + dur) * TICKS_PER_SECOND));
                            landed.clip.end = endT;
                        } catch (eEnd) {}
                    }
                    if (landed.nodeId) placedSel[landed.nodeId] = true;
                }
                placedCount++;
                var lbl = "A" + (tIdx + 1);
                if (!trackSeen[lbl]) {
                    trackSeen[lbl] = true;
                    trackLabels.push(lbl);
                }

                if (it.mute && it.ids && it.ids.length) {
                    var mapNow = audioTrackMap(sequence);
                    for (var k = 0; k < it.ids.length; k++) {
                        var hit = mapNow[String(it.ids[k])];
                        if (hit && hit.clip) {
                            try {
                                hit.clip.disabled = true;
                                mutedCount++;
                            } catch (eDis) {}
                        }
                    }
                }
            }

            if (!placedCount) {
                return response(false, "PLACE_FAILED", "Could not place rendered Reverb audio on timeline.");
            }
            applySelection(sequence, placedSel);
            return response(true, "OK", "Applied Reverb to " + placedCount + (placedCount === 1 ? " clip" : " clips") +
                (trackLabels.length ? " on " + trackLabels.join(", ") : "") + (mutedCount ? " (original muted)." : "."));
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not place Reverb audio.");
        }
    }

    function findTrackIndexForClip(sequence, clip, isAudio) {
        if (!sequence || !clip) return -1;
        var targetId = clipNodeId(clip);
        var tracks = isAudio ? sequence.audioTracks : sequence.videoTracks;
        var tCount = trackCountOf(tracks);
        for (var t = 0; t < tCount; t++) {
            var tr = tracks[t];
            if (!tr || !tr.clips) continue;
            var cCount = 0;
            try { cCount = tr.clips.numItems; } catch (eC) { cCount = 0; }
            for (var c = 0; c < cCount; c++) {
                var item = tr.clips[c];
                if (!item) continue;
                if (item === clip) return t;
                if (targetId && clipNodeId(item) === targetId) return t;
            }
        }
        return -1;
    }

    function findOrCreateProjectBin(rootFolder, binName) {
        if (!rootFolder || !rootFolder.children) return null;
        var count = 0;
        try { count = rootFolder.children.numItems; } catch (eC) { count = 0; }
        for (var i = 0; i < count; i++) {
            var ch = rootFolder.children[i];
            if (!ch) continue;
            var t = -1;
            try { t = ch.type; } catch (eT) { t = -1; }
            var nm = "";
            try { nm = String(ch.name || ""); } catch (eN) { nm = ""; }
            if (t === 2 && nm === binName) return ch;
        }
        try {
            return rootFolder.createBin(binName);
        } catch (eCr) {}
        return rootFolder;
    }

    function findSequenceByProjectItem(project, item) {
        if (!project || !project.sequences || !item) return null;
        var targetKey = projectItemKey(item);
        var targetName = "";
        try { targetName = String(item.name || ""); } catch (eN) {}
        var count = 0;
        try { count = project.sequences.numSequences; } catch (eC) { count = 0; }
        for (var i = 0; i < count; i++) {
            var seq = project.sequences[i];
            if (!seq) continue;
            try {
                var pItem = seq.projectItem;
                if (pItem && targetKey && projectItemKey(pItem) === targetKey) return seq;
            } catch (eS) {}
        }
        try {
            if (typeof item.isSequence === "function" && item.isSequence()) {
                for (var j = 0; j < count; j++) {
                    var s2 = project.sequences[j];
                    if (s2 && String(s2.name || "") === targetName) return s2;
                }
            }
        } catch (eIs) {}
        return null;
    }

    function collectSequenceIds(project) {
        var map = {};
        var count = 0;
        try { count = project.sequences.numSequences; } catch (eC) { count = 0; }
        for (var i = 0; i < count; i++) {
            var s = project.sequences[i];
            if (!s) continue;
            try { map[String(s.sequenceID)] = true; } catch (eId) {}
        }
        return map;
    }

    function findNewSequence(project, beforeMap) {
        var count = 0;
        try { count = project.sequences.numSequences; } catch (eC) { count = 0; }
        for (var i = count - 1; i >= 0; i--) {
            var s = project.sequences[i];
            if (!s) continue;
            var id = "";
            try { id = String(s.sequenceID); } catch (eId) {}
            if (id && !beforeMap[id]) return s;
        }
        return null;
    }

    function uniqueSequenceCopyName(project, baseName) {
        var clean = String(baseName || "Sequence").replace(/\s+Copy(?:\s+\d+)?$/i, "");
        var existing = {};
        var count = 0;
        try { count = project.sequences.numSequences; } catch (eC) { count = 0; }
        for (var i = 0; i < count; i++) {
            var s = project.sequences[i];
            if (s && s.name) existing[String(s.name)] = true;
        }
        var cand = clean + " Copy";
        if (!existing[cand]) return cand;
        var n = 2;
        while (existing[clean + " Copy " + n]) n++;
        return clean + " Copy " + n;
    }

    function sequenceHasAudioClips(seq) {
        if (!seq || !seq.audioTracks) return false;
        var count = trackCountOf(seq.audioTracks);
        for (var t = 0; t < count; t++) {
            var tr = seq.audioTracks[t];
            if (!tr || !tr.clips) continue;
            try {
                if (tr.clips.numItems > 0) return true;
            } catch (e) {}
        }
        return false;
    }

    function findMatchingOuterAudio(sequence, videoClip, pItemKey, startTicks, endTicks, tol) {
        var matches = [];
        if (!sequence || !sequence.audioTracks) return matches;
        var aLen = trackCountOf(sequence.audioTracks);
        var seen = {};
        try {
            if (videoClip && typeof videoClip.getLinkedItems === "function") {
                var linked = videoClip.getLinkedItems();
                if (linked && linked.numItems) {
                    for (var li = 0; li < linked.numItems; li++) {
                        var lc = linked[li];
                        if (!lc) continue;
                        var lt = findTrackIndexForClip(sequence, lc, true);
                        if (lt < 0) continue;
                        var lcid = clipNodeId(lc);
                        if (lcid && seen[lcid]) continue;
                        if (lcid) seen[lcid] = true;
                        matches.push({ clip: lc, trackIndex: lt, nodeId: lcid });
                    }
                }
            }
        } catch (eLnk) {}
        if (matches.length) return matches;

        for (var at = 0; at < aLen; at++) {
            var tr = sequence.audioTracks[at];
            if (!tr || !tr.clips) continue;
            var cc = 0;
            try { cc = tr.clips.numItems; } catch (eCc) { cc = 0; }
            for (var ci = 0; ci < cc; ci++) {
                var ac = tr.clips[ci];
                if (!ac) continue;
                var acid = clipNodeId(ac);
                if (acid && seen[acid]) continue;
                var cs = ticksOf(ac.start);
                var ce = ticksOf(ac.end);
                if (!isFinite(cs) || !isFinite(ce)) continue;
                if (Math.abs(cs - startTicks) > tol || Math.abs(ce - endTicks) > tol) continue;
                var apItem = null;
                try { apItem = ac.projectItem; } catch (eAp) { apItem = null; }
                if (pItemKey && apItem && projectItemKey(apItem) === pItemKey) {
                    if (acid) seen[acid] = true;
                    matches.push({ clip: ac, trackIndex: at, nodeId: acid });
                }
            }
        }
        return matches;
    }

    function withUnwantedAudioLocked(sequence, keepTrackMap, fn) {
        var tracks = sequence && sequence.audioTracks;
        var saved = [];
        var count = trackCountOf(tracks);
        var i;
        for (i = 0; i < count; i++) {
            var tr = tracks[i];
            var wasLocked = trackIsLocked(tr);
            var keepOpen = keepTrackMap && keepTrackMap[i];
            saved.push({ track: tr, locked: wasLocked });
            if (!keepOpen && !wasLocked) {
                try { tr.setLocked(1); } catch (eLock) {}
            }
        }
        try {
            return fn();
        } finally {
            for (i = 0; i < saved.length; i++) {
                if (!saved[i].locked) {
                    try { saved[i].track.setLocked(0); } catch (eUnlock) {}
                }
            }
        }
    }

    function trueDuplicate() {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var sel = selectionItems(sequence);
            var vSel = videoItemsOf(sel);
            var aSel = audioItemsOf(sel);
            if (!vSel.length && !aSel.length) {
                return response(false, "NO_NEST_SELECTION", "Select one or more nested sequence clip(s) first.");
            }

            var tol = frameTicksOf(sequence) + NEST_TOLERANCE_TICKS;
            var jobs = [];
            var seenAudioIds = {};
            var i;

            for (i = 0; i < vSel.length; i++) {
                var cl = vSel[i];
                var pItem = null;
                try { pItem = cl.projectItem; } catch (ePi) { pItem = null; }
                var innerSeq = findSequenceByProjectItem(project, pItem);
                if (!innerSeq) continue;
                var cs = ticksOf(cl.start);
                var ce = ticksOf(cl.end);
                var cin = ticksOf(cl.inPoint);
                var cout = ticksOf(cl.outPoint);
                var tIdx = findTrackIndexForClip(sequence, cl, false);
                if (!isFinite(cs) || !isFinite(ce) || tIdx < 0) continue;

                var pKey = pItem ? projectItemKey(pItem) : "";
                var outerAudio = findMatchingOuterAudio(sequence, cl, pKey, cs, ce, tol);
                var innerHasAudio = sequenceHasAudioClips(innerSeq);
                var keepAudio = innerHasAudio && outerAudio.length > 0;
                for (var oa = 0; oa < outerAudio.length; oa++) {
                    if (outerAudio[oa].nodeId) seenAudioIds[outerAudio[oa].nodeId] = true;
                }

                jobs.push({
                    isAudioOnly: false,
                    clip: cl,
                    innerSeq: innerSeq,
                    trackIndex: tIdx,
                    startTicks: cs,
                    endTicks: ce,
                    inTicks: isFinite(cin) ? cin : 0,
                    outTicks: isFinite(cout) ? cout : (ce - cs),
                    wantsAudio: keepAudio,
                    outerAudio: keepAudio ? outerAudio : []
                });
            }

            // Also support duplicating audio-only nested clip selections
            for (i = 0; i < aSel.length; i++) {
                var acl = aSel[i];
                var acid = clipNodeId(acl);
                if (acid && seenAudioIds[acid]) continue;
                var apItem = null;
                try { apItem = acl.projectItem; } catch (eApi) { apItem = null; }
                var aInnerSeq = findSequenceByProjectItem(project, apItem);
                if (!aInnerSeq) continue;
                var acs = ticksOf(acl.start);
                var ace = ticksOf(acl.end);
                var acin = ticksOf(acl.inPoint);
                var acout = ticksOf(acl.outPoint);
                var atIdx = findTrackIndexForClip(sequence, acl, true);
                if (!isFinite(acs) || !isFinite(ace) || atIdx < 0) continue;
                if (!sequenceHasAudioClips(aInnerSeq)) continue;

                jobs.push({
                    isAudioOnly: true,
                    clip: acl,
                    innerSeq: aInnerSeq,
                    trackIndex: atIdx,
                    startTicks: acs,
                    endTicks: ace,
                    inTicks: isFinite(acin) ? acin : 0,
                    outTicks: isFinite(acout) ? acout : (ace - acs),
                    wantsAudio: true,
                    outerAudio: [{ clip: acl, trackIndex: atIdx, nodeId: acid }]
                });
            }

            if (!jobs.length) {
                return response(false, "NOT_A_NEST", "Select nested sequence clip(s), not raw footage.");
            }

            var vTracks = sequence.videoTracks;
            var aTracks = sequence.audioTracks;
            for (var li = 0; li < jobs.length; li++) {
                var jbCheck = jobs[li];
                if (!jbCheck.isAudioOnly && trackIsLocked(vTracks[jbCheck.trackIndex])) {
                    return response(false, "TRACK_LOCKED", "Unlock video track V" + (jbCheck.trackIndex + 1) + " first.");
                }
                if (jbCheck.wantsAudio) {
                    for (var ai = 0; ai < jbCheck.outerAudio.length; ai++) {
                        var aIdx = jbCheck.outerAudio[ai].trackIndex;
                        if (trackIsLocked(aTracks[aIdx])) {
                            return response(false, "TRACK_LOCKED", "Unlock audio track A" + (aIdx + 1) + " first.");
                        }
                    }
                }
            }

            var duplicated = 0;
            var newSelection = {};
            var savedTargeting = readTargeting(sequence);
            var aLen = trackCountOf(aTracks);

            try {
                for (var j = 0; j < jobs.length; j++) {
                    var job = jobs[j];
                    var beforeIds = collectSequenceIds(project);
                    var clOk = true;
                    try { job.innerSeq.clone(); } catch (eCl) { clOk = false; }
                    if (!clOk) continue;
                    var clonedSeq = findNewSequence(project, beforeIds);
                    if (!clonedSeq) continue;

                    // Immediately restore original active sequence tab
                    try { project.openSequence(sequence.sequenceID); } catch (eOpen) {}
                    try { project.activeSequence = sequence; } catch (eAct) {}

                    var clonedItem = null;
                    try { clonedItem = clonedSeq.projectItem; } catch (eCi) { clonedItem = null; }
                    if (!clonedItem) continue;

                    var newName = uniqueSequenceCopyName(project, job.innerSeq.name || clonedSeq.name);
                    try { clonedSeq.name = newName; } catch (eNm1) {}
                    try { clonedItem.name = newName; } catch (eNm2) {}

                    try {
                        clonedItem.setInPoint(String(Math.round(job.inTicks)), 4);
                        clonedItem.setOutPoint(String(Math.round(job.outTicks)), 4);
                    } catch (ePts) {
                        try {
                            clonedItem.setInPoint(job.inTicks / TICKS_PER_SECOND, 1);
                            clonedItem.setOutPoint(job.outTicks / TICKS_PER_SECOND, 1);
                        } catch (ePts2) {}
                    }

                    var keepAudioMap = {};
                    if (job.wantsAudio) {
                        for (var k = 0; k < job.outerAudio.length; k++) {
                            keepAudioMap[job.outerAudio[k].trackIndex] = true;
                        }
                    }

                    for (var at = 0; at < aLen; at++) {
                        try { aTracks[at].setTargeted(!!keepAudioMap[at], true); } catch (eAt) {}
                    }

                    var beforeAudioIds = [];
                    for (at = 0; at < aLen; at++) {
                        beforeAudioIds.push(trackClipIds(aTracks[at]));
                    }

                    var insTime = new Time();
                    insTime.ticks = String(Math.round(job.startTicks));

                    if (job.isAudioOnly) {
                        var destATrack = aTracks[job.trackIndex];
                        var ovAOk = true;
                        withLockedTracks(vTracks, function () {
                            try {
                                destATrack.overwriteClip(clonedItem, insTime);
                            } catch (eOvA) {
                                ovAOk = false;
                            }
                        });
                        if (!ovAOk) continue;

                        var landedAudioOnly = newClipOnTrack(destATrack, "audio", job.trackIndex, beforeAudioIds[job.trackIndex], function (entry) {
                            return Math.abs(entry.startTicks - job.startTicks) <= tol;
                        });
                        if (landedAudioOnly && landedAudioOnly.nodeId) {
                            newSelection[landedAudioOnly.nodeId] = true;
                            duplicated++;
                        }
                        continue;
                    }

                    var destTrack = vTracks[job.trackIndex];
                    var baseIds = trackClipIds(destTrack);
                    var ovOk = true;
                    withUnwantedAudioLocked(sequence, keepAudioMap, function () {
                        try {
                            destTrack.overwriteClip(clonedItem, insTime);
                        } catch (eOv) {
                            ovOk = false;
                        }
                    });
                    if (!ovOk) continue;

                    var landed = newClipOnTrack(destTrack, "video", job.trackIndex, baseIds, function (entry) {
                        return Math.abs(entry.startTicks - job.startTicks) <= tol;
                    });
                    if (landed && landed.nodeId) {
                        newSelection[landed.nodeId] = true;
                        duplicated++;
                    }

                    // Ensure audio tracks match wantsAudio: keep/replace only on original audio track(s), purge any unwanted audio
                    if (job.wantsAudio) {
                        for (k = 0; k < job.outerAudio.length; k++) {
                            var oaEntry = job.outerAudio[k];
                            var targetATrack = aTracks[oaEntry.trackIndex];
                            var landedA = newClipOnTrack(targetATrack, "audio", oaEntry.trackIndex, beforeAudioIds[oaEntry.trackIndex], function (entry) {
                                return Math.abs(entry.startTicks - job.startTicks) <= tol;
                            });
                            if (!landedA) {
                                try {
                                    if (oaEntry.clip) oaEntry.clip.remove(0, 0);
                                } catch (eRmOldA) {}
                                withLockedTracks(vTracks, function () {
                                    try { targetATrack.overwriteClip(clonedItem, insTime); } catch (eOvAFb) {}
                                });
                                landedA = newClipOnTrack(targetATrack, "audio", oaEntry.trackIndex, beforeAudioIds[oaEntry.trackIndex], function (entry) {
                                    return Math.abs(entry.startTicks - job.startTicks) <= tol;
                                });
                            }
                            if (landedA && landedA.nodeId) {
                                newSelection[landedA.nodeId] = true;
                            }
                        }
                    }

                    // Remove any stray audio clip created outside allowed tracks (or any new audio clip when !wantsAudio)
                    for (at = 0; at < aLen; at++) {
                        if (job.wantsAudio && keepAudioMap[at]) continue;
                        var trCheck = aTracks[at];
                        var ccCheck = 0;
                        try { ccCheck = trCheck.clips.numItems; } catch (eCc2) { ccCheck = 0; }
                        for (var ci2 = ccCheck - 1; ci2 >= 0; ci2--) {
                            var cand = trCheck.clips[ci2];
                            if (!cand) continue;
                            var cid2 = clipNodeId(cand);
                            if (cid2 && beforeAudioIds[at][cid2]) continue;
                            var cs2 = ticksOf(cand.start);
                            var ce2 = ticksOf(cand.end);
                            if (isFinite(cs2) && isFinite(ce2) && cs2 < job.endTicks + tol && ce2 > job.startTicks - tol) {
                                try { cand.remove(0, 0); } catch (eRmStray) {}
                            }
                        }
                    }
                }
            } finally {
                try { project.activeSequence = sequence; } catch (eRst) {}
                try { restoreTargeting(sequence, savedTargeting); } catch (eRstTgt) {}
            }

            if (!duplicated) {
                return response(false, "CLONE_FAILED", "Premiere could not clone the selected nested clip.");
            }
            applySelection(sequence, newSelection);
            return response(true, "OK", duplicated === 1
                ? "Created unlinked duplicate nest."
                : ("Created " + duplicated + " unlinked duplicate nests."));
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "True Duplicate failed.");
        }
    }

    function pad2(n) {
        return n < 10 ? "0" + n : String(n);
    }

    function getPasteImageTarget() {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var projPath = "";
            try { projPath = String(project.path || ""); } catch (ePath) { projPath = ""; }

            var baseFolder = null;
            var projName = "Unsaved Project";
            if (projPath) {
                var pFile = new File(projPath);
                if (pFile.parent && pFile.parent.exists) {
                    baseFolder = pFile.parent;
                }
                var decodedName = "";
                try { decodedName = decodeURI(String(pFile.name || "")); } catch (eDec) { decodedName = String(pFile.name || ""); }
                var rawName = decodedName.replace(/\.prproj$/i, "").replace(/[\\\/:*?"<>|]+/g, "_");
                if (rawName) projName = rawName;
            }
            if (!baseFolder) {
                baseFolder = Folder.desktop && Folder.desktop.exists ? Folder.desktop : Folder.myDocuments;
            }
            if (!baseFolder || !baseFolder.exists) {
                return response(false, "NO_FOLDER", "Could not resolve folder for pasted images.");
            }

            var pasteRoot = new Folder(baseFolder.fsName + "/openClick Paste");
            if (!pasteRoot.exists) pasteRoot.create();
            var projFolder = new Folder(pasteRoot.fsName + "/" + projName);
            if (!projFolder.exists) projFolder.create();
            if (!projFolder.exists) {
                return response(false, "FOLDER_CREATE_FAILED", "Could not create openClick Paste folder.");
            }

            var now = new Date();
            var ms = ("00" + String(now.getMilliseconds())).slice(-3);
            var stamp = String(now.getFullYear()) +
                pad2(now.getMonth() + 1) +
                pad2(now.getDate()) + "_" +
                pad2(now.getHours()) +
                pad2(now.getMinutes()) +
                pad2(now.getSeconds()) + "_" +
                ms;
            var filePath = projFolder.fsName + "\\openClick_paste_" + stamp + ".png";

            return '{"ok":true,"filePath":"' + filePath.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '","projectName":"' + projName.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"}';
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not prepare paste path.");
        }
    }

    function findImportedFileInFolder(folder, fsTarget) {
        if (!folder || !folder.children) return null;
        var normTarget = String(fsTarget || "").replace(/\//g, "\\").toLowerCase();
        var fileName = normTarget.split("\\").pop();
        var count = 0;
        try { count = folder.children.numItems; } catch (eC) { count = 0; }
        for (var i = count - 1; i >= 0; i--) {
            var ch = folder.children[i];
            if (!ch) continue;
            var mp = "";
            try { mp = String(ch.getMediaPath() || "").replace(/\//g, "\\").toLowerCase(); } catch (eM) { mp = ""; }
            if (mp && mp === normTarget) return ch;
            var nm = "";
            try { nm = String(ch.name || "").toLowerCase(); } catch (eN) { nm = ""; }
            if (nm && nm === fileName) return ch;
        }
        return null;
    }

    function placePastedImage(filePath) {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var f = new File(filePath);
            if (!f.exists) return response(false, "FILE_MISSING", "Pasted image file was not found.");

            var pasteBin = findOrCreateProjectBin(project.rootItem, "openClick Paste");
            var targetFolder = pasteBin || project.rootItem;

            var beforeList = [];
            collectProjectItems(targetFolder, beforeList);

            var importedOk = false;
            try {
                importedOk = project.importFiles([f.fsName], true, targetFolder, false);
            } catch (eImp) {
                importedOk = false;
            }

            var afterList = [];
            collectProjectItems(targetFolder, afterList);
            var item = findNewProjectItem(beforeList, afterList) || findImportedFileInFolder(targetFolder, f.fsName);
            if (!item && !importedOk) {
                return response(false, "IMPORT_FAILED", "Premiere could not import the clipboard image.");
            }
            if (!item) {
                return response(false, "ITEM_NOT_FOUND", "Could not find imported image in project.");
            }

            var phTicks = 0;
            try { phTicks = ticksOf(sequence.getPlayerPosition()); } catch (ePh) { phTicks = 0; }
            if (!isFinite(phTicks) || phTicks < 0) phTicks = 0;

            var durTicks = 5 * TICKS_PER_SECOND;
            var endTicks = phTicks + durTicks;
            var targetTrack = findHighestOccupiedVideoTrackInRange(sequence, phTicks, endTicks) + 1;
            while (trackCountOf(sequence.videoTracks) <= targetTrack) {
                if (!addVideoTrack(sequence)) break;
            }
            if (targetTrack >= trackCountOf(sequence.videoTracks)) {
                return response(false, "NO_TRACK", "Could not find or create a free video track.");
            }

            var destTrack = sequence.videoTracks[targetTrack];
            var placed = placeProjectItemOnTrack(destTrack, targetTrack, item, phTicks, endTicks);
            if (!placed || !placed.nodeId) {
                return response(false, "PLACE_FAILED", "Image imported to openClick Paste bin, could not place on timeline.");
            }

            var selMap = {};
            selMap[placed.nodeId] = true;
            applySelection(sequence, selMap);
            return response(true, "OK", "Pasted image into openClick Paste on V" + (targetTrack + 1) + ".");
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not paste image from clipboard.");
        }
    }

    function stepDelay(seconds, reverse) {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");

            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            var sec = Math.abs(Number(seconds));
            if (!isFinite(sec) || sec <= 0) sec = 1;
            var stepTicks = sec * TICKS_PER_SECOND;

            var sel = selectionItems(sequence);
            var vSel = videoItemsOf(sel);
            var aSel = audioItemsOf(sel);
            if (!vSel.length && !aSel.length) {
                return response(false, "NO_SELECTION", "Select at least 2 stacked clips first.");
            }

            var vJobs = [];
            var aJobs = [];
            var selectedIds = {};
            var i;
            var tol = frameTicksOf(sequence) * 0.25 + 100;

            for (i = 0; i < vSel.length; i++) {
                var vcl = vSel[i];
                var vcid = clipNodeId(vcl);
                if (!vcid || selectedIds[vcid]) continue;
                var vcs = ticksOf(vcl.start);
                var vce = ticksOf(vcl.end);
                var vtIdx = findTrackIndexForClip(sequence, vcl, false);
                if (!isFinite(vcs) || !isFinite(vce) || vtIdx < 0) continue;
                var vtr = sequence.videoTracks[vtIdx];
                if (trackIsLocked(vtr)) {
                    return response(false, "TRACK_LOCKED", "Unlock track V" + (vtIdx + 1) + " first.");
                }
                selectedIds[vcid] = true;
                vJobs.push({
                    clip: vcl,
                    track: vtr,
                    trackIndex: vtIdx,
                    isAudio: false,
                    nodeId: vcid,
                    startTicks: vcs,
                    endTicks: vce,
                    linked: wasClipLinked(vcl)
                });
            }

            for (i = 0; i < aSel.length; i++) {
                var acl = aSel[i];
                var acid = clipNodeId(acl);
                if (!acid || selectedIds[acid]) continue;
                var acs = ticksOf(acl.start);
                var ace = ticksOf(acl.end);
                var atIdx = findTrackIndexForClip(sequence, acl, true);
                if (!isFinite(acs) || !isFinite(ace) || atIdx < 0) continue;
                var atr = sequence.audioTracks[atIdx];
                if (trackIsLocked(atr)) {
                    return response(false, "TRACK_LOCKED", "Unlock track A" + (atIdx + 1) + " first.");
                }
                selectedIds[acid] = true;
                aJobs.push({
                    clip: acl,
                    track: atr,
                    trackIndex: atIdx,
                    isAudio: true,
                    nodeId: acid,
                    startTicks: acs,
                    endTicks: ace,
                    linked: wasClipLinked(acl)
                });
            }

            // Sort bottom-to-top by track index (then earliest start time)
            vJobs.sort(function (a, b) {
                return (a.trackIndex - b.trackIndex) || (a.startTicks - b.startTicks);
            });
            aJobs.sort(function (a, b) {
                return (a.trackIndex - b.trackIndex) || (a.startTicks - b.startTicks);
            });

            var jobs = [];
            var maxStep = 0;
            for (i = 0; i < vJobs.length; i++) {
                var vj = vJobs[i];
                var vStep = reverse ? -i : i;
                var vTarget = vj.startTicks + vStep * stepTicks;
                if (vTarget < -tol) {
                    return response(false, "BEFORE_START", "Cannot step delay before 00:00:00:00.");
                }
                vj.targetStartTicks = Math.max(0, vTarget);
                if (i > maxStep) maxStep = i;
                jobs.push(vj);
            }

            var freeAudioIdx = 0;
            for (i = 0; i < aJobs.length; i++) {
                var aj = aJobs[i];
                var matchedVideo = null;
                if (aj.linked) {
                    for (var vi = 0; vi < vJobs.length; vi++) {
                        var candidate = vJobs[vi];
                        if (candidate.linked &&
                            Math.abs(candidate.startTicks - aj.startTicks) <= tol &&
                            Math.abs(candidate.endTicks - aj.endTicks) <= tol) {
                            matchedVideo = candidate;
                            break;
                        }
                    }
                }
                if (matchedVideo) {
                    aj.targetStartTicks = matchedVideo.targetStartTicks;
                } else {
                    var aStep = reverse ? -freeAudioIdx : freeAudioIdx;
                    var aTarget = aj.startTicks + aStep * stepTicks;
                    if (aTarget < -tol) {
                        return response(false, "BEFORE_START", "Cannot step delay before 00:00:00:00.");
                    }
                    aj.targetStartTicks = Math.max(0, aTarget);
                    if (freeAudioIdx > maxStep) maxStep = freeAudioIdx;
                    freeAudioIdx++;
                }
                jobs.push(aj);
            }

            if (maxStep < 1) {
                return response(false, "NEED_TWO_CLIPS", "Select at least 2 clips to step delay.");
            }

            // Ensure destination positions won't collide with unselected clips on the same tracks
            for (i = 0; i < jobs.length; i++) {
                var jb = jobs[i];
                var newS = jb.targetStartTicks;
                var newE = newS + (jb.endTicks - jb.startTicks);
                var tc = 0;
                try { tc = jb.track.clips.numItems; } catch (eTc) { tc = 0; }
                for (var ci = 0; ci < tc; ci++) {
                    var other = jb.track.clips[ci];
                    if (!other) continue;
                    var oid = clipNodeId(other);
                    if (oid && selectedIds[oid]) continue;
                    var os = ticksOf(other.start);
                    var oe = ticksOf(other.end);
                    if (newS < oe - tol && newE > os + tol) {
                        return response(false, "CLIP_COLLISION", "Another clip is in the way on " + (jb.isAudio ? "A" : "V") + (jb.trackIndex + 1) + ".");
                    }
                }
            }

            // Video first (so linked audio follows cleanly), and rightmost-first when moving right / leftmost-first when moving left
            jobs.sort(function (a, b) {
                if (a.isAudio !== b.isAudio) return a.isAudio ? 1 : -1;
                return reverse ? (a.startTicks - b.startTicks) : (b.startTicks - a.startTicks);
            });

            var moved = 0;
            for (i = 0; i < jobs.length; i++) {
                var item = jobs[i];
                var curStart = ticksOf(item.clip.start);
                if (isFinite(curStart) && Math.abs(curStart - item.targetStartTicks) <= tol) {
                    moved++;
                    continue;
                }
                var actualDelta = (item.targetStartTicks - (isFinite(curStart) ? curStart : item.startTicks)) / TICKS_PER_SECOND;
                var moveTime = new Time();
                moveTime.seconds = actualDelta;
                try {
                    item.clip.move(moveTime);
                    moved++;
                } catch (eMv) {}
            }

            if (!moved) return response(false, "MOVE_FAILED", "Could not step delay selected clips.");
            applySelection(sequence, selectedIds);
            return response(true, "OK", "Stepped " + moved + " clip(s) " + (reverse ? "earlier" : "later") + " by " + sec + "s per track.");
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Step Delay failed.");
        }
    }

    function collectFxSelection(sequence, needVideo, needAudio) {
        var out = [];
        var seen = {};
        var sel = null;
        try { sel = sequence.getSelection(); } catch (eSel) { sel = null; }
        var i;
        if (sel && sel.length) {
            for (i = 0; i < sel.length; i++) {
                var cl = sel[i];
                if (!cl) continue;
                var mType = "";
                try { mType = String(cl.mediaType || ""); } catch (eM) { mType = ""; }
                var isA = (mType === "Audio");
                if (isA && !needAudio) continue;
                if (!isA && !needVideo) continue;
                var cid = clipNodeId(cl);
                if (cid && seen[cid]) continue;
                var tidx = findTrackIndexForClip(sequence, cl, isA);
                if (tidx < 0) {
                    isA = !isA;
                    if ((isA && !needAudio) || (!isA && !needVideo)) continue;
                    tidx = findTrackIndexForClip(sequence, cl, isA);
                }
                if (tidx < 0) continue;
                var st = ticksOf(cl.start);
                var en = ticksOf(cl.end);
                if (!isFinite(st) || !isFinite(en)) continue;
                if (cid) seen[cid] = true;
                out.push({ clip: cl, isAudio: isA, trackIndex: tidx, startTicks: st, endTicks: en });
            }
        }
        // Fallback: clip under playhead on highest active/unlocked track if nothing selected
        if (!out.length) {
            var pos = null;
            try { pos = sequence.getPlayerPosition(); } catch (ePos) { pos = null; }
            var pt = pos ? ticksOf(pos) : NaN;
            if (isFinite(pt)) {
                var checkKinds = [];
                if (needVideo) checkKinds.push(false);
                if (needAudio) checkKinds.push(true);
                for (var ki = 0; ki < checkKinds.length; ki++) {
                    var aFlag = checkKinds[ki];
                    var tList = aFlag ? sequence.audioTracks : sequence.videoTracks;
                    var tc = trackCountOf(tList);
                    for (var ti = tc - 1; ti >= 0; ti--) {
                        var tr = tList[ti];
                        if (!tr || trackIsLocked(tr)) continue;
                        var cc = 0;
                        try { cc = tr.clips.numItems; } catch (eCc) { cc = 0; }
                        for (var ci = 0; ci < cc; ci++) {
                            var cItem = tr.clips[ci];
                            if (!cItem) continue;
                            var cs = ticksOf(cItem.start);
                            var ce = ticksOf(cItem.end);
                            if (pt >= cs - 10 && pt < ce) {
                                out.push({ clip: cItem, isAudio: aFlag, trackIndex: ti, startTicks: cs, endTicks: ce });
                                break;
                            }
                        }
                        if (out.length) break;
                    }
                }
            }
        }
        return out;
    }

    function escapeJsonArr(arr) {
        var parts = [];
        var seen = {};
        if (!arr || !arr.length) return "[]";
        for (var i = 0; i < arr.length; i++) {
            var item = arr[i];
            var s = "";
            if (item && typeof item === "object") {
                try { s = String(item.name || item.displayName || ""); } catch (eObj) { s = ""; }
            } else {
                s = String(item || "");
            }
            if (s.length && !seen[s]) {
                seen[s] = true;
                parts.push("\"" + escape(s) + "\"");
            }
        }
        return "[" + parts.join(",") + "]";
    }

    function listPremiereFx() {
        try {
            app.enableQE();
            var vfx = [], afx = [], vtr = [], atr = [];
            try { if (typeof qe.project.getVideoEffectList === "function") vfx = qe.project.getVideoEffectList() || []; } catch (e1) {}
            try { if (typeof qe.project.getAudioEffectList === "function") afx = qe.project.getAudioEffectList() || []; } catch (e2) {}
            try { if (typeof qe.project.getVideoTransitionList === "function") vtr = qe.project.getVideoTransitionList() || []; } catch (e3) {}
            try { if (typeof qe.project.getAudioTransitionList === "function") atr = qe.project.getAudioTransitionList() || []; } catch (e4) {}
            var appVer = "";
            try { appVer = String(app.version || ""); } catch (eVer) {}
            var prefPath = "";
            try {
                if (typeof app.getAppPrefPath === "string") prefPath = app.getAppPrefPath;
                else if (typeof app.getAppPrefPath === "function") prefPath = app.getAppPrefPath();
                if (prefPath) prefPath = new Folder(prefPath).fsName;
            } catch (ePref) {}
            return "{\"ok\":true,\"data\":{\"appVersion\":\"" + escape(appVer) + "\"" +
                ",\"appPrefPath\":\"" + escape(prefPath) + "\"" +
                ",\"videoEffects\":" + escapeJsonArr(vfx) +
                ",\"audioEffects\":" + escapeJsonArr(afx) +
                ",\"videoTransitions\":" + escapeJsonArr(vtr) +
                ",\"audioTransitions\":" + escapeJsonArr(atr) + "}}";
        } catch (e) {
            return response(false, "FX_LIST_FAILED", "Could not query Premiere effects.");
        }
    }

    function applyPremiereFx(kind, fxName, donor, directTargets) {
        if (donor != null) {
            if (kind !== "videoEffect") return response(false, "VIDEO_ONLY", "Adjustment layers support video effects and video presets only.");
            return createAdjustmentLayer(donor, true, null, true, function (layers) {
                return applyPremiereFx(kind, fxName, null, layers);
            });
        }
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");
            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            app.enableQE();
            var qeSeq = null;
            try { qeSeq = qe.project.getActiveSequence(); } catch (eQs) { qeSeq = null; }
            if (!qeSeq) return response(false, "NO_QE_SEQ", "Could not access active sequence.");

            var isAudio = (kind === "audioEffect" || kind === "audioTransition");
            var isTrans = (kind === "videoTransition" || kind === "audioTransition");
            var targets = directTargets || collectFxSelection(sequence, !isAudio, isAudio);
            if (!targets.length) {
                return response(false, "NO_SELECTION", "Select a " + (isAudio ? "audio" : "video") + " clip first.");
            }

            var fxObj = null;
            try {
                if (kind === "videoEffect") fxObj = qe.project.getVideoEffectByName(fxName);
                else if (kind === "audioEffect") fxObj = qe.project.getAudioEffectByName(fxName);
                else if (kind === "videoTransition") fxObj = qe.project.getVideoTransitionByName(fxName);
                else if (kind === "audioTransition") fxObj = qe.project.getAudioTransitionByName(fxName);
            } catch (eLookup) { fxObj = null; }
            if (!fxObj) return response(false, "FX_NOT_FOUND", "Could not find \"" + fxName + "\" in Premiere.");

            var applied = 0;
            for (var i = 0; i < targets.length; i++) {
                var tg = targets[i];
                var qClip = findQeClipItem(tg.trackIndex, tg.startTicks, tg.endTicks, qeSeq, tg.isAudio, 254016);
                if (!qClip) continue;
                try {
                    if (isTrans) {
                        qClip.addTransition(fxObj, true);
                        applied++;
                    } else if (isAudio) {
                        qClip.addAudioEffect(fxObj);
                        applied++;
                    } else {
                        qClip.addVideoEffect(fxObj);
                        applied++;
                    }
                } catch (eAdd) {}
            }
            if (!applied) return response(false, "APPLY_FX_FAILED", "Could not apply \"" + fxName + "\" to selected clip(s).");
            return response(true, "OK", "Applied \"" + fxName + "\" to " + applied + " clip(s).");
        } catch (e) {
            return response(false, "UNEXPECTED_ERROR", "Could not apply effect.");
        }
    }

    function findMatchingComponent(clip, matchName, displayName, startFromIdx, strictFromIdx) {
        if (!clip || !clip.components) return null;
        var len = 0;
        try { len = clip.components.numItems; } catch (eN) { len = 0; }
        var floorIdx = startFromIdx || 0;
        var i;
        for (i = len - 1; i >= floorIdx; i--) {
            var comp = clip.components[i];
            if (!comp) continue;
            var cm = "";
            try { cm = String(comp.matchName || ""); } catch (eM) {}
            if (matchName && cm === matchName) return comp;
        }
        for (i = len - 1; i >= floorIdx; i--) {
            var compD = clip.components[i];
            if (!compD) continue;
            var dn = "";
            try { dn = String(compD.displayName || ""); } catch (eD) {}
            if (displayName && dn === displayName) return compD;
        }
        if (!strictFromIdx && floorIdx > 0) {
            for (i = len - 1; i >= 0; i--) {
                var comp2 = clip.components[i];
                if (!comp2) continue;
                var cm2 = "", dn2 = "";
                try { cm2 = String(comp2.matchName || ""); } catch (eM2) {}
                try { dn2 = String(comp2.displayName || ""); } catch (eD2) {}
                if ((matchName && cm2 === matchName) || (displayName && dn2 === displayName)) return comp2;
            }
        }
        return null;
    }

    function buildPresetEffectNames(matchName, displayName) {
        var names = [];
        var seen = {};
        function pushCand(s) {
            if (!s || seen[s]) return;
            seen[s] = true;
            names.push(s);
        }
        var bare = String(matchName || "").replace(/^(AE|PR)\./, "");
        var dClean = String(displayName || "").replace(/\s*\([^)]+\)\s*$/, "");
        // For Transform (Geometry2 vs legacy Geometry), try matchName first in case QE supports it;
        // otherwise QE's effect list expects DisplayName first, then matchName fallbacks.
        if (/Geometry/.test(String(matchName || ""))) {
            pushCand(matchName);
            pushCand(bare);
            pushCand(displayName);
            pushCand("Transform");
        } else {
            pushCand(displayName);
            if (dClean && dClean !== displayName) pushCand(dClean);
            pushCand(matchName);
            pushCand(bare);
        }
        return names;
    }

    // Fixed components can follow user effects (especially on graphics).
    // Count occurrences by effect identity, independently of the stack index.
    function presetInstances(clip, matchName, displayName) {
        var list = [];
        for (var i = 0; i < clip.components.numItems; i++) {
            var c = clip.components[i];
            if ((matchName && String(c.matchName) === matchName) ||
                (displayName && String(c.displayName) === displayName)) list.push(c);
        }
        return list;
    }

    function addPresetEffectToClip(qClip, clip, matchName, displayName, isAudio, prevLen, sequence, target) {
        var names = buildPresetEffectNames(matchName, displayName);
        for (var i = 0; i < names.length; i++) {
            var fx = null;
            try {
                fx = isAudio ? qe.project.getAudioEffectByName(names[i]) : qe.project.getVideoEffectByName(names[i]);
            } catch (eLookup) { fx = null; }
            if (!fx) continue;
            // Skip invalid QE stub objects whose name is explicitly empty
            try { if (fx.name !== undefined && !String(fx.name || "")) continue; } catch (eNm) {}

            var beforeLen = 0;
            try { beforeLen = clip.components.numItems; } catch (eBl) { beforeLen = prevLen; }
            try {
                if (isAudio) qClip.addAudioEffect(fx);
                else qClip.addVideoEffect(fx);
            } catch (eAdd) { continue; }

            target.insertAccepted = true;
            // QE can finish inserting an effect before the public component list refreshes.
            // Re-read the timeline item without inserting another copy of the effect.
            var node = clipNodeId(clip);
            for (var poll = 0; poll < 6; poll++) {
                if (poll) {
                    $.sleep(20);
                    var entry = findNestClipOnTrack(sequence, node, isAudio ? "audio" : "video", target.trackIndex);
                    if (entry && entry.clip) target.clip = clip = entry.clip;
                }
                try {
                    var afterLen = clip.components.numItems;
                    if (afterLen > beforeLen) {
                        var added = presetInstances(clip, matchName, displayName)[target.ordinal];
                        if (added && (target.deferValues || propertyCount(added))) return added;
                    }
                } catch (eRefresh) {}
            }
            return null;
        }
        return null;
    }

    function resolvePresetProp(props, pCount, pListLen, pRec, matchName) {
        var wantedName = String(pRec.name || "");
        if (!normalizeLabel(wantedName)) {
            var labels = UNNAMED_PARAM_LABELS[matchName];
            if (labels && pRec.parameterId) wantedName = labels[String(pRec.parameterId)] || "";
        }
        var normWanted = normalizeLabel(wantedName);
        var byIndexOk = pRec.index >= 0 && pRec.index < pCount;
        if (byIndexOk) {
            var cand = props[pRec.index];
            var candName = "";
            try { candName = normalizeLabel(cand.displayName); } catch (eCn) {}
            if (candName === normWanted || ((!normWanted || !candName) && pCount === pListLen)) return cand;
        }
        if (normWanted) {
            for (var k = 0; k < pCount; k++) {
                try {
                    if (normalizeLabel(props[k].displayName) === normWanted) return props[k];
                } catch (eDn) {}
            }
        }
        // Labels vary with locale and with switches such as Uniform Scale.
        return byIndexOk && pCount === pListLen ? props[pRec.index] : null;
    }

    function presetValueMatches(actual, wanted) {
        if (typeof wanted === "boolean" && typeof actual === "number") return Number(wanted) === actual;
        if (typeof actual === "boolean" && typeof wanted === "number") return Number(actual) === wanted;
        return valuesEqual(actual, wanted);
    }

    function writeColorOrScalar(domProp, ctrlType, val) {
        if (ctrlType === 5 && (val instanceof Array) && val.length >= 4) {
            try {
                if (typeof domProp.setColorValue === "function") {
                    domProp.setColorValue(val[0], val[1], val[2], val[3], true);
                    return;
                }
            } catch (eSc) {}
        }
        domProp.setValue(val, true);
    }

    function setKeyInterpSafe(domProp, keyTimeObj, modeInt, updateUI) {
        try {
            domProp.setInterpolationTypeAtKey(keyTimeObj, modeInt, !!updateUI);
        } catch (e3) {
            try { domProp.setInterpolationTypeAtKey(keyTimeObj, modeInt); } catch (e2) {}
        }
    }

    function findLiveKeyObj(liveKeys, targetTicks) {
        if (!liveKeys || !liveKeys.length) return null;
        var best = null, bestDiff = 12000000000; // ~47ms tolerance for frame-quantized keys
        for (var i = 0; i < liveKeys.length; i++) {
            var kt = ticksOf(liveKeys[i]);
            if (!isFinite(kt)) continue;
            var d = Math.abs(kt - targetTicks);
            if (d < bestDiff) { bestDiff = d; best = liveKeys[i]; }
        }
        return best;
    }

    function applyParamRecipe(domProp, pRec, clipInTicks, clipOutTicks, clipSpanTicks, presetType, anchorSpanTicks) {
        if (!domProp || !pRec) return;
        try {
            var kfs = pRec.keyframes;
            if (pRec.isTimeVarying && kfs && kfs.length) {
                try {
                    if (typeof domProp.isTimeVarying === "function" && domProp.isTimeVarying()) {
                        domProp.setTimeVarying(false);
                    }
                } catch (eResetTv) {}
                try { domProp.setTimeVarying(true); } catch (eTv) {}

                var resolvedKfs = [];
                for (var ki = 0; ki < kfs.length; ki++) {
                    var kf = kfs[ki];
                    var offTicks = Number(kf.ticksOffset) || 0;
                    var targetTicks;
                    // Premiere Type: 0=Scale, 1=AnchorInPoint, 2=AnchorOutPoint
                    if (presetType === 1) {
                        targetTicks = clipInTicks + offTicks;
                    } else if (presetType === 2) {
                        var outOffTicks = Number(kf.ticksFromOut) || 0;
                        targetTicks = clipOutTicks - outOffTicks;
                    } else if (anchorSpanTicks > 100 && clipSpanTicks > 100) {
                        targetTicks = clipInTicks + (offTicks / anchorSpanTicks) * clipSpanTicks;
                    } else {
                        targetTicks = clipInTicks + offTicks;
                    }
                    if (!isFinite(targetTicks)) continue;
                    var rounded = Math.round(targetTicks);
                    if (rounded < 0) rounded = 0;
                    resolvedKfs.push({ ticks: rounded, kf: kf });
                }

                // Keep only the original preset keyframes (editable Bezier hourglasses, no dense frame baking)
                var intendedTicks = [];
                var intendedInterps = [];
                for (var ri = 0; ri < resolvedKfs.length; ri++) {
                    var item = resolvedKfs[ri];
                    intendedTicks.push(item.ticks);
                    intendedInterps.push(item.kf.interp);

                    var tObj = new Time();
                    tObj.ticks = String(item.ticks);
                    try { domProp.addKey(tObj); } catch (eAddK) {}
                    try { domProp.setValueAtKey(tObj, item.kf.val, true); } catch (eSetK) {}
                }

                // Place tiny temporary helper keys inside Bezier segments so Premiere aims handles
                // along the preset's inSpeed/outSpeed tangents (0 -> 5), then delete helpers cleanly.
                var helperTicks = [];
                for (var hi = 0; hi + 1 < resolvedKfs.length; hi++) {
                    var ka = resolvedKfs[hi], kb = resolvedKfs[hi + 1];
                    if (ka.kf.interp !== 5 && kb.kf.interp !== 5 && ka.kf.interp !== 6 && kb.kf.interp !== 6) continue;
                    var spanTicks = kb.ticks - ka.ticks;
                    if (spanTicks < 20000000000) continue; // < ~78ms too narrow for helpers
                    var hTicks = Math.max(3000000000, Math.min(Math.round(spanTicks * 0.14), 25401600000));
                    var hSec = hTicks / TICKS_PER_SECOND;
                    var tL = ka.ticks + hTicks;
                    var tR = kb.ticks - hTicks;
                    if (tR - tL < 2000000000) continue;

                    var vL = ka.kf.val, vR = kb.kf.val;
                    if (typeof ka.kf.val === "number" && typeof kb.kf.val === "number") {
                        var outSp = (typeof ka.kf.outSpeed === "number" && isFinite(ka.kf.outSpeed)) ? ka.kf.outSpeed : 0;
                        var inSp = (typeof kb.kf.inSpeed === "number" && isFinite(kb.kf.inSpeed)) ? kb.kf.inSpeed : 0;
                        vL = ka.kf.val + outSp * hSec;
                        vR = kb.kf.val - inSp * hSec;
                    }
                    try {
                        var thL = new Time(); thL.ticks = String(tL);
                        domProp.addKey(thL);
                        domProp.setValueAtKey(thL, vL, false);
                        helperTicks.push(tL);
                    } catch (eHL) {}
                    try {
                        var thR = new Time(); thR.ticks = String(tR);
                        domProp.addKey(thR);
                        domProp.setValueAtKey(thR, vR, false);
                        helperTicks.push(tR);
                    } catch (eHR) {}
                }

                // Remove any spurious keyframe Premiere auto-created on setTimeVarying(true)
                try {
                    if (typeof domProp.getKeys === "function" && typeof domProp.removeKey === "function") {
                        var existing = domProp.getKeys();
                        if (existing && existing.length > intendedTicks.length + helperTicks.length) {
                            for (var ei = existing.length - 1; ei >= 0; ei--) {
                                var kt = ticksOf(existing[ei]);
                                if (!isFinite(kt)) continue;
                                var keep = false;
                                for (var ii = 0; ii < intendedTicks.length; ii++) {
                                    if (Math.abs(kt - intendedTicks[ii]) <= 12000000000) { keep = true; break; }
                                }
                                if (!keep) {
                                    for (var hh = 0; hh < helperTicks.length; hh++) {
                                        if (Math.abs(kt - helperTicks[hh]) <= 2000000000) { keep = true; break; }
                                    }
                                }
                                if (!keep) {
                                    try { domProp.removeKey(existing[ei].seconds, false); } catch (eRmS) {
                                        try { domProp.removeKey(existing[ei]); } catch (eRmK) {}
                                    }
                                }
                            }
                        }
                    }
                } catch (eCleanK) {}

                // Apply keyframe interpolation: Linear (0) -> target mode (5/6/4/1) while helpers are active
                try {
                    var liveKeys = typeof domProp.getKeys === "function" ? domProp.getKeys() : null;
                    if (liveKeys && liveKeys.length) {
                        var allInterpTicks = intendedTicks.concat(helperTicks);
                        var hasNonLinear = false;
                        for (var nl = 0; nl < intendedInterps.length; nl++) {
                            if (intendedInterps[nl] === 1 || intendedInterps[nl] === 4 || intendedInterps[nl] === 5 || intendedInterps[nl] === 6) {
                                hasNonLinear = true;
                                break;
                            }
                        }
                        if (hasNonLinear) {
                            for (var p1 = 0; p1 < allInterpTicks.length; p1++) {
                                var lk1 = findLiveKeyObj(liveKeys, allInterpTicks[p1]);
                                if (lk1) setKeyInterpSafe(domProp, lk1, 0, false);
                            }
                            liveKeys = domProp.getKeys() || liveKeys;
                        }
                        for (var p2 = 0; p2 < intendedTicks.length; p2++) {
                            var mode = intendedInterps[p2];
                            if (mode === 0 || mode === 1 || mode === 4 || mode === 5 || mode === 6) {
                                var lk2 = findLiveKeyObj(liveKeys, intendedTicks[p2]);
                                if (lk2) setKeyInterpSafe(domProp, lk2, mode, (p2 === intendedTicks.length - 1) && !helperTicks.length);
                            }
                        }
                        for (var p3 = 0; p3 < helperTicks.length; p3++) {
                            var lk3 = findLiveKeyObj(liveKeys, helperTicks[p3]);
                            if (lk3) setKeyInterpSafe(domProp, lk3, 5, false);
                        }
                    }
                } catch (eInterpPass) {}

                // Delete temporary helper keys, leaving ONLY the original editable keyframes with aimed handles
                if (helperTicks.length && typeof domProp.getKeys === "function" && typeof domProp.removeKey === "function") {
                    try {
                        for (var sw = 0; sw < 2; sw++) {
                            var afterH = domProp.getKeys();
                            var rmList = [];
                            for (var ai = 0; afterH && ai < afterH.length; ai++) {
                                var akt = ticksOf(afterH[ai]);
                                if (!isFinite(akt)) continue;
                                var isReal = false;
                                for (var rj = 0; rj < intendedTicks.length; rj++) {
                                    if (Math.abs(akt - intendedTicks[rj]) <= 1500000000) { isReal = true; break; }
                                }
                                if (isReal) continue;
                                for (var hk = 0; hk < helperTicks.length; hk++) {
                                    if (Math.abs(akt - helperTicks[hk]) <= 2000000000) { rmList.push(afterH[ai]); break; }
                                }
                            }
                            if (!rmList.length) break;
                            for (var dr = rmList.length - 1; dr >= 0; dr--) {
                                try { domProp.removeKey(rmList[dr].seconds, false); } catch (eRmHs) {
                                    try { domProp.removeKey(rmList[dr]); } catch (eRmHk) {}
                                }
                            }
                        }
                    } catch (eCleanH) {}
                    try {
                        var finKeys = domProp.getKeys();
                        if (finKeys && finKeys.length) {
                            var lastReal = findLiveKeyObj(finKeys, intendedTicks[intendedTicks.length - 1]);
                            if (lastReal) setKeyInterpSafe(domProp, lastReal, intendedInterps[intendedInterps.length - 1], true);
                        }
                    } catch (eFinUi) {}
                }
                // Some effects quantize the requested times to sequence frames.
                var actualKeys = domProp.getKeys();
                if (!resolvedKfs.length || !actualKeys || actualKeys.length < resolvedKfs.length) return false;
                var previousTick = null;
                for (var vi = 0; vi < resolvedKfs.length; vi++) {
                    var wanted = resolvedKfs[vi];
                    var actualKey = findLiveKeyObj(actualKeys, wanted.ticks);
                    if (!actualKey || ticksOf(actualKey) === previousTick) return false;
                    previousTick = ticksOf(actualKey);
                    if (!presetValueMatches(domProp.getValueAtKey(actualKey), wanted.kf.val)) {
                        domProp.setValueAtKey(actualKey, wanted.kf.val, true);
                        if (!presetValueMatches(domProp.getValueAtKey(actualKey), wanted.kf.val)) return false;
                    }
                }
                return true;
            }
            var val = pRec.staticVal;
            if (val === null || val === undefined) return false;
            try { if (domProp.isTimeVarying()) domProp.setTimeVarying(false); } catch (eStatic) {}
            var color = pRec.ctrlType === 5 && val instanceof Array;
            for (var attempt = 0; attempt <= 2; attempt++) {
                var current = null;
                try { current = color ? domProp.getColorValue() : domProp.getValue(); } catch (eRead) {}
                if (current === val || (attempt > 0 && presetValueMatches(current, val))) return true;
                if (attempt === 2) break;
                var write = typeof val === "boolean" && typeof current === "number" ? Number(val) : val;
                try { writeColorOrScalar(domProp, pRec.ctrlType, attempt ? val : write); } catch (eWrite) {}
            }
        } catch (eAll) {}
        return false;
    }

    var pendingSearchPresets = {};
    function finishSearchPreset(token) {
        var job = pendingSearchPresets[token];
        delete pendingSearchPresets[token];
        if (!job || !app.project.activeSequence || app.project.activeSequence.sequenceID !== job.sequenceID)
            return response(false, "STALE_PRESET", "Sequence changed. Preset values were not applied.");
        return applyPremierePreset(job.recipe, null, false, job.targets, job);
    }

    function applyPremierePreset(recipe, donor, defer, directTargets, finishing) {
        try {
            if (!recipe || !recipe.components || !recipe.components.length) {
                return response(false, "EMPTY_PRESET", "Preset contains no applicable components.");
            }
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return response(false, "NO_PROJECT", "Open a project first.");
            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return response(false, "NO_ACTIVE_SEQUENCE", "Open a sequence first.");

            app.enableQE();
            var qeSeq = null;
            try { qeSeq = qe.project.getActiveSequence(); } catch (eQs) { qeSeq = null; }
            if (!qeSeq) return response(false, "NO_QE_SEQ", "Could not access active sequence.");

            var needVideo = false, needAudio = false;
            var ci;
            for (ci = 0; ci < recipe.components.length; ci++) {
                var source = recipe.components[ci];
                var saved = source.params || [];
                var readable = false;
                for (var si = 0; si < saved.length; si++) {
                    var param = saved[si];
                    if (param.isTimeVarying ? (param.keyframes && param.keyframes.length) : param.staticVal != null) {
                        readable = true;
                        break;
                    }
                }
                if (!readable) return response(false, "EMPTY_PRESET", "No readable values for " + (source.displayName || source.matchName) + ". Nothing was applied.");
                if (source.isAudio) needAudio = true;
                else needVideo = true;
            }
            if (donor != null) {
                if (needAudio) return response(false, "VIDEO_ONLY", "Presets containing audio cannot go on an adjustment layer.");
                return createAdjustmentLayer(donor, true, null, true, function (layers) {
                    return applyPremierePreset(recipe, null, defer, layers);
                });
            }
            var targets = directTargets || collectFxSelection(sequence, needVideo, needAudio);
            if (!targets.length) return response(false, "NO_SELECTION", "Select clip(s) on the timeline first.");

            var applied = 0, failures = finishing ? finishing.failures : 0, firstFailure = finishing ? finishing.firstFailure : "";
            function failed(label) {
                failures++;
                if (!firstFailure) firstFailure = label || "unknown control";
            }
            for (var ti = 0; ti < targets.length; ti++) {
                var tg = targets[ti];
                var qClip = null;
                if (finishing) {
                    var live = findNestClipOnTrack(sequence, tg.searchNode, tg.isAudio ? "audio" : "video", tg.trackIndex);
                    if (!live || Number(live.clip.components.numItems) !== tg.expectedCount) { failed("changed clip"); continue; }
                    tg.clip = live.clip;
                } else {
                    qClip = findQeClipItem(tg.trackIndex, tg.startTicks, tg.endTicks, qeSeq, tg.isAudio, 254016);
                    if (!qClip) { failed("selected clip"); continue; }
                    tg.searchNode = clipNodeId(tg.clip);
                    tg.effectSlots = [];
                    tg.deferValues = defer;
                    tg.initialCounts = {};
                    tg.expectedCount = Number(tg.clip.components.numItems);
                }

                var clipInTicks = ticksOf(tg.clip.inPoint);
                var clipOutTicks = ticksOf(tg.clip.outPoint);
                if (!isFinite(clipInTicks) || !isFinite(clipOutTicks) || clipOutTicks <= clipInTicks) {
                    clipInTicks = 0;
                    clipOutTicks = Math.max(25401600, tg.endTicks - tg.startTicks);
                }
                var clipSpanTicks = Math.max(1, clipOutTicks - clipInTicks);

                var compApplied = false;
                for (ci = 0; ci < recipe.components.length; ci++) {
                    var cRec = recipe.components[ci];
                    if (!!cRec.isAudio !== tg.isAudio) continue;
                    var mName = String(cRec.matchName || "");
                    var dName = String(cRec.displayName || "");
                    var isBuiltin = (mName === "AE.ADBE Motion" || mName === "AE.ADBE Opacity" ||
                        mName === "AE.ADBE Time Remapping" || mName === "PR.ADBE Volume" ||
                        mName === "PR.ADBE Channel Volume");

                    var prevLen = 0;
                    try { prevLen = tg.clip.components.numItems; } catch (ePl) { prevLen = 0; }

                    var domComp = null;
                    if (isBuiltin) {
                        domComp = findMatchingComponent(tg.clip, mName, dName, 0, false);
                    } else if (finishing) {
                        var slot = tg.effectSlots[ci];
                        if (slot) domComp = presetInstances(tg.clip, mName, dName)[slot.ordinal];
                    } else {
                        var identity = "$" + (mName || dName);
                        if (tg.initialCounts[identity] === undefined)
                            tg.initialCounts[identity] = presetInstances(tg.clip, mName, dName).length;
                        tg.ordinal = tg.initialCounts[identity];
                        tg.insertAccepted = false;
                        domComp = addPresetEffectToClip(qClip, tg.clip, mName, dName, !!cRec.isAudio, prevLen, sequence, tg);
                        if (tg.insertAccepted) {
                            tg.effectSlots[ci] = {ordinal:tg.ordinal};
                            tg.initialCounts[identity]++;
                            tg.expectedCount++;
                            // Premiere may publish the new component only after evalScript returns.
                            if (defer && !domComp) continue;
                        }
                    }
                    if (!domComp) { failed(dName || mName); continue; }

                    if (!defer && !isBuiltin) {
                        var instTag = String(cRec.instanceName || recipe.name || "");
                        if (instTag) {
                            var curCompDn = "";
                            try { curCompDn = String(domComp.displayName || dName || ""); } catch (eDnGet) { curCompDn = dName; }
                            if (curCompDn && curCompDn.indexOf("(" + instTag + ")") < 0) {
                                try { domComp.displayName = curCompDn + " (" + instTag + ")"; } catch (eSetDn) {}
                            }
                        }
                    }

                    var effMatchName = mName;
                    try { if (domComp.matchName) effMatchName = String(domComp.matchName); } catch (eEm) {}

                    var props = domComp.properties;
                    var pCount = 0;
                    try { pCount = props.numItems; } catch (ePc) { pCount = 0; }
                    var anchorSpanTicks = Number(cRec.anchorSpan) || 0;
                    var pList = cRec.params || [];
                    var pType = cRec.presetType || 0;

                    // Apply switches first. Reacquire properties after mode changes.
                    for (var phase = 0; phase < 2; phase++) {
                        props = domComp.properties;
                        pCount = props.numItems;
                        for (var pi = 0; pi < pList.length; pi++) {
                            var pRec = pList[pi];
                            // Write static values immediately and verify again after initialization.
                            // Animated controls must be keyed only once.
                            if (defer && pRec.isTimeVarying) continue;
                            var toggle = !pRec.isTimeVarying && (pRec.ctrlType === 4 || pRec.ctrlType === 7);
                            if (toggle !== (phase === 0)) continue;
                            if (!pRec.isTimeVarying && pRec.staticVal == null) continue;
                            var domProp = resolvePresetProp(props, pCount, cRec.paramCount || pList.length, pRec, effMatchName);
                            if (domProp && applyParamRecipe(domProp, pRec, clipInTicks, clipOutTicks, clipSpanTicks, pType, anchorSpanTicks)) {
                                compApplied = true;
                            } else {
                                if (defer) continue;
                                diagLog("PRESET failed " + mName + " property=" + pRec.name + " wanted=" + pRec.staticVal + " controls=" + pCount);
                                failed((dName || mName) + " / " + (pRec.name || pRec.parameterId || pRec.index));
                            }
                        }
                    }
                }
                if (compApplied) applied++;
            }

            if (defer) {
                var ready = [];
                for (var ri = 0; ri < targets.length; ri++) {
                    if (targets[ri].expectedCount && (targets[ri].effectSlots.length || !failures)) ready.push(targets[ri]);
                }
                if (!ready.length) return response(false, "PRESET_FAILED", "Could not prepare " + firstFailure + ".");

                var token = String(new Date().getTime()) + "-" + String(Math.random());
                pendingSearchPresets[token] = {sequenceID:sequence.sequenceID, recipe:recipe, targets:ready,
                    failures:failures, firstFailure:firstFailure};
                return response(true, "PRESET_PENDING", token);
            }
            if (failures) return response(false, "PRESET_PARTIAL", "Preset incomplete. Could not verify " + firstFailure + (failures > 1 ? " and " + (failures-1) + " more." : "."));
            if (!applied) return response(false, "APPLY_PRESET_FAILED", "Could not apply preset \"" + (recipe.name || "") + "\".");
            return response(true, "OK", "Applied preset \"" + (recipe.name || "") + "\" to " + applied + " clip(s).");
        } catch (e) {
            diagLog("PRESET " + diagError(e));
            return response(false, "UNEXPECTED_ERROR", "Preset application failed. " + diagError(e));
        }
    }

    function hasTimelineSelection() {
        try {
            var project = null;
            try { project = app.project; } catch (eP) { project = null; }
            if (!project) return "{\"ok\":true,\"hasSelection\":false}";
            var sequence = null;
            try { sequence = project.activeSequence; } catch (eS) { sequence = null; }
            if (!activeSequenceReadable(sequence)) return "{\"ok\":true,\"hasSelection\":false}";
            var sel = selectionItems(sequence);
            var hasSel = !!(sel && sel.length > 0);
            return "{\"ok\":true,\"hasSelection\":" + (hasSel ? "true" : "false") + "}";
        } catch (e) {
            return "{\"ok\":true,\"hasSelection\":false}";
        }
    }

    var OpenClick = {
        version: "1.0.60",
        presetRevision: 4,
        prepareLayer: prepareLayer,
        createAdjustmentLayer: createAdjustmentLayer,
        adjustmentLayerOnCuts: adjustmentLayerOnCuts,
        removeAdjustmentLayers: removeAdjustmentLayers,
        colorMatte: colorMatte,
        newSequence: newSequence,
        nestClips: nestClips,
        unnestClips: unnestClips,
        copyAttributes: copyAttributes,
        pasteAttributes: pasteAttributes,
        removeAttributes: removeAttributes,
        clearEffects: clearEffects,
        fitFrame: fitFrame,
        freezeFrame: freezeFrame,
        qcCheck: qcCheck,
        toggleTransparencyGrid: toggleTransparencyGrid,
        reopenSequence: reopenSequence,
        readReverbSource: readReverbSource,
        placeReverbClips: placeReverbClips,
        deleteEmptyTracks: deleteEmptyTracks,
        staircaseClips: staircaseClips,
        trueDuplicate: trueDuplicate,
        getPasteImageTarget: getPasteImageTarget,
        placePastedImage: placePastedImage,
        stepDelay: stepDelay,
        listPremiereFx: listPremiereFx,
        applyPremiereFx: applyPremiereFx,
        finishSearchPreset: finishSearchPreset,
        applyPremierePreset: applyPremierePreset,
        hasTimelineSelection: hasTimelineSelection
    };
    $.global.OpenClick = OpenClick;
})();
