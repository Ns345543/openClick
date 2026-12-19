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
reject = true;
assert.strictEqual(apply().code,'PRESET_PARTIAL');

recipe.components.push({displayName:'Unreadable',params:[]});
const before = components.length;
assert.strictEqual(apply().code,'EMPTY_PRESET');
assert.strictEqual(components.length,before);
console.log('openSearch preset checks passed');
