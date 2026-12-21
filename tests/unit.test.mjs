import fs from 'node:fs';
function extract(src,name){const i=src.indexOf('function '+name+'(');if(i<0)throw new Error('missing '+name);let d=0;for(let j=src.indexOf('{',i);j<src.length;j++){if(src[j]==='{')d++;if(src[j]==='}'&&--d===0)return src.slice(i,j+1)}throw new Error('unbalanced '+name)}
function load(file,names){const src=fs.readFileSync(new URL(file,import.meta.url),'utf8');return new Function(names.map(n=>extract(src,n)).join('\n')+';return {'+names.join(',')+'}')()}

import test from 'node:test'; import assert from 'node:assert';
const f=load('../src/App.vue',['formatDuration','formatLogSize','scrubLog','classify','parseUsbIds','cleanLabel']);
test('duration/log size',()=>{assert.equal(f.formatDuration(3661),'01:01:01');assert.equal(f.formatDuration(-5),'00:00:00');assert.equal(f.formatLogSize(0),'0.00MB');assert.equal(f.formatLogSize(1048576),'1.00MB')});
test('scrub credentials',()=>assert.equal(f.scrubLog('http://admin:pw@192.168.1.2/x'),'http://***:***@192.168.1.2/x'));
test('classify',()=>{assert.equal(f.classify('iPhone'),'apple');assert.equal(f.classify('Hikvision'),'monitor');assert.equal(f.classify('DJI Action'),'camera');assert.equal(f.classify('2K USB Camera'),'usb')});
test('usb ids dedupe name',()=>{assert.deepEqual(f.parseUsbIds('2K USB Camera (2BDF:028A)'),{vendorId:'2bdf',productId:'028a'});assert.equal(f.cleanLabel('2K USB Camera (2bdf:028a)'),'2K USB Camera')});
