// Run from the repo root with node tests/openSearch-presets.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const parser = require('../extension/js/prfpset');
const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'openClick-'));
const filePath = path.join(dir, 'test.prfpset');
let recipe;
try {
  const xml = fs.readFileSync('extension/presets/Transform(openClick).prfpset', 'utf8')
    .replace(/\t/g, '  ').replace(',100.,', ',135.,')
    .replace('<PointComponentParam ObjectID="9"', ' '.repeat(2300000) + '$&');
  fs.writeFileSync(filePath, xml);
  recipe = parser.extractPresetRecipe({filePath, dataRef:'6', name:'Test'});
} finally {
  fs.unlinkSync(filePath);
  fs.rmdirSync(dir);
}
const effect = recipe.components[0];
assert.strictEqual(effect.params.length, 12);
assert.strictEqual(effect.params[3].staticVal, 135);
assert.strictEqual(effect.params[10].staticVal, 360);
function collection(items) {
  return Object.defineProperty(items, 'numItems', {get() { return this.length; }});
}
const components = collection([]);
const second = 254016000000;
const clip = {components, inPoint:{ticks:String(second)}, outPoint:{ticks:String(3*second)}};
let reject = false;
const qeClip = {
  addVideoEffect() {
    const properties = collection(effect.params.map(p => ({
      displayName: 'localized ' + p.index, value: -1, keys: [],
      getValue() { return this.value; },
      setValue(v) { if (!reject) this.value = v; },
      setTimeVarying() {},
      getKeys() { return this.keys; },
      addKey(t) { this.keys.push(t); },
      setValueAtKey(t,v) { t.value = v; },
      getValueAtKey(t) { return t.value; },
      setInterpolationTypeAtKey(t,i) { t.interp = i; }
    })));
    components.push({properties, matchName:effect.matchName, displayName:'Transform'});
  }
};
const context = {
  Array, Time:function(){}, $:{global:{},sleep(){}}, clip, qeClip,
  app:{project:{activeSequence:{}},enableQE(){}},
  qe:{project:{getActiveSequence(){return {};},getVideoEffectByName(name){return {name};}}}
};
const host = fs.readFileSync('extension/jsx/host.jsx','utf8');
vm.runInNewContext(host.replace('var OpenClick = {', [
  'activeSequenceReadable = function(){return true;};',
  'collectFxSelection = function(){return [{clip:clip,isAudio:false,trackIndex:0}];};',
  'findQeClipItem = function(){return qeClip;};',
  'createAdjustmentLayer = function(donor,combined,preset,skip,action){',
  '  if (!combined || !skip) throw Error("Unexpected layer options");',
  '  return action([{clip:layer,isAudio:false,trackIndex:1}]);',
  '};',
  'var OpenClick = {'
].join('\n')),context);
const apply = () => JSON.parse(context.$.global.OpenClick.applyPremierePreset(recipe));
const animated = JSON.parse(JSON.stringify(effect));
animated.params[3].isTimeVarying = true;
animated.params[3].keyframes = [0,1].map(i=>({ticksOffset:i*effect.anchorSpan,val:120+i,interp:0}));
recipe.components.push(animated);
const result = apply();
assert(result.ok, JSON.stringify(result));
assert.strictEqual(components.length,2);
assert.strictEqual(components[0].properties[3].value,135);
assert.strictEqual(components[0].properties[10].value,360);
assert.strictEqual(components[0].properties[9].value,0);
assert.deepStrictEqual(components[0].properties[1].value,[0.5,0.5]);
assert.deepStrictEqual(components[1].properties[3].keys.map(t=>[Number(t.ticks),t.value,t.interp]),
  [[second,120,0],[3*second,121,0]]);
// Simulate Premiere resetting newly added effects before the next CEP call.
const api = context.$.global.OpenClick;
clip.nodeId = 'original';
const sequence = context.app.project.activeSequence;
sequence.sequenceID = 'seq';
sequence.videoTracks = [{clips:collection([clip])}];
const pending = JSON.parse(api.applyPremierePreset(recipe, null, true));
assert.strictEqual(pending.code, 'PRESET_PENDING');
components[2].properties[3].value = 100;
context.clip = {nodeId:'different-selection'};
const done = JSON.parse(api.finishSearchPreset(pending.message));
assert(done.ok, JSON.stringify(done));
assert.strictEqual(components.length,4);
assert.strictEqual(components[2].properties[3].value,135);
assert.strictEqual(components[3].properties[3].keys.length,2);
assert.strictEqual(JSON.parse(api.finishSearchPreset(pending.message)).code,'STALE_PRESET');
assert.strictEqual(JSON.parse(api.applyPremiereFx('audioEffect','Gain','donor')).code,'VIDEO_ONLY');
context.clip = clip;
context.layer = {...clip,nodeId:'layer',components:collection([])};
sequence.videoTracks.push({clips:collection([context.layer])});
context.qeClip = {addVideoEffect(){
  qeClip.addVideoEffect();
  context.layer.components.push(components.pop());
}};
assert(JSON.parse(api.applyPremiereFx('videoEffect','Transform','donor')).ok);
const layered = JSON.parse(api.applyPremierePreset(recipe,'donor',true));
assert.strictEqual(layered.code,'PRESET_PENDING');
assert(JSON.parse(api.finishSearchPreset(layered.message)).ok);
assert.strictEqual(context.layer.components.length,3);
assert.strictEqual(context.layer.components[1].properties[3].value,135);
assert.strictEqual(components.length,4);
context.qeClip = qeClip;
// A graphics clip may retain fixed components after the inserted effect.
function checkGlow(glow, brightness, delayed) {
  const tail = {matchName:'Fixed', displayName:'Fixed', properties:collection([])};
  components.push(tail);
  const defaults = [true,0,360,180,0.9,100,1,1,false,[255,255,255,255]];
  const properties = collection(glow.components[0].params.map((param,i)=>({
    displayName:param.name, value:defaults[i],
    getValue(){return this.value;}, setValue(v){this.value=v;},
    getColorValue(){return this.value;}, setColorValue(...v){this.value=v.slice(0,4);}
  })));
  const insert = ()=>components.splice(components.length-1,0,{
    displayName:'VR Glow', matchName:'AE.Mettle SkyBox Glow',properties
  });
  context.qeClip = {addVideoEffect(){if (!delayed) insert();}};
  const job = JSON.parse(api.applyPremierePreset(glow,null,true));
  assert.strictEqual(job.code,'PRESET_PENDING');
  if (delayed) insert();
  else assert.strictEqual(properties[5].value,75);
  properties[5].value = 100;
  const verified = JSON.parse(api.finishSearchPreset(job.message));
  assert(verified.ok,JSON.stringify(verified));
  assert.deepStrictEqual(properties.slice(4,8).map(p=>p.value),[0,75,brightness,10]);
  assert.strictEqual(components[components.length-1],tail);
}
const vr = {name:'VR Glow 1', components:[{matchName:'AE.Mettle SkyBox Glow',displayName:'VR Glow',
  params:['Auto VR Properties','Frame Layout','Horizontal Field of View','Vertical Field of View',
    'Luma Threshold','Glow Radius','Glow Brightness','Glow Saturation','Use Tint Color','Tint Color']
    .map((name,index)=>({name,index,ctrlType:[4,7,8,8,8,8,8,8,4,5][index],
      staticVal:[true,0,360,180,0,75,1,10,false,[255,255,255,255]][index]}))}]};
checkGlow(vr,1,false);
checkGlow(vr,1,true);
if (process.env.OPENCLICK_CATALOG) {
  const catalog = require(process.env.OPENCLICK_CATALOG);
  for (const n of [1,2]) {
    const saved = parser.extractPresetRecipe(catalog.find(x=>x.name==='VR Glow '+n));
    checkGlow(saved,n===1?1:Math.fround(0.1),n===2);
  }
}
context.qeClip = qeClip;
reject = true;
assert.strictEqual(apply().code,'PRESET_PARTIAL');

recipe.components.push({displayName:'Unreadable',params:[]});
const before = components.length;
assert.strictEqual(apply().code,'EMPTY_PRESET');
assert.strictEqual(components.length,before);
console.log('openSearch preset checks passed');
