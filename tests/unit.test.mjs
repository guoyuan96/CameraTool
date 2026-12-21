import fs from 'node:fs';
function extract(src,name){const i=src.indexOf('function '+name+'(');if(i<0)throw new Error('missing '+name);let d=0;for(let j=src.indexOf('{',i);j<src.length;j++){if(src[j]==='{')d++;if(src[j]==='}'&&--d===0)return src.slice(i,j+1)}throw new Error('unbalanced '+name)}
function load(file,names){const src=fs.readFileSync(new URL(file,import.meta.url),'utf8');return new Function(names.map(n=>extract(src,n)).join('\n')+';return {'+names.join(',')+'}')()}

import test from 'node:test'; import assert from 'node:assert';
const f=load('../src/App.vue',['formatDuration','formatLogSize','scrubLog','classify','parseUsbIds','cleanLabel']);
test('duration/log size',()=>{assert.equal(f.formatDuration(3661),'01:01:01');assert.equal(f.formatDuration(-5),'00:00:00');assert.equal(f.formatLogSize(0),'0.00MB');assert.equal(f.formatLogSize(1048576),'1.00MB')});
test('scrub credentials',()=>assert.equal(f.scrubLog('http://admin:pw@192.168.1.2/x'),'http://***:***@192.168.1.2/x'));
test('classify',()=>{assert.equal(f.classify('iPhone'),'apple');assert.equal(f.classify('Hikvision'),'monitor');assert.equal(f.classify('DJI Action'),'camera');assert.equal(f.classify('2K USB Camera'),'usb')});
test('usb ids dedupe name',()=>{assert.deepEqual(f.parseUsbIds('2K USB Camera (2BDF:028A)'),{vendorId:'2bdf',productId:'028a'});assert.equal(f.cleanLabel('2K USB Camera (2bdf:028a)'),'2K USB Camera')});

// 检查更新：版本号比对 + GitHub Release 404/新版/最新版判定（假 fetch，不联网）
const _uc = fs.readFileSync(new URL('../src/update-check.js', import.meta.url), 'utf8')
const _extract = (src, name) => { const i = src.indexOf('function ' + name + '('); let d = 0; for (let j = src.indexOf('{', i); j < src.length; j++) { if (src[j] === '{') d++; if (src[j] === '}' && --d === 0) return src.slice(i, j + 1) } }
const _cmp = new Function(_extract(_uc, 'compareVersion') + ';return compareVersion')()
const _check = new Function('compareVersion', 'APP_VERSION', 'return async ' + _extract(_uc, 'checkForUpdate'))(_cmp, '1.0.0')
test('compareVersion', () => { assert.equal(_cmp('1.3.0','1.2.9'),1); assert.equal(_cmp('v2.0.0','2.0.0'),0); assert.equal(_cmp('1.0','1.0.1'),-1) })
test('checkForUpdate no-release 404 honest', async () => { const r = await _check('X','1.0.0', async () => ({ status: 404, ok: false })); assert.equal(r.status,'no-release') })
test('checkForUpdate available picks dmg', async () => { const r = await _check('X','1.0.0', async () => ({ status: 200, ok: true, json: async () => ({ tag_name: 'v1.1.0', html_url: 'h', assets: [{ name: 'a.zip', browser_download_url: 'z' }, { name: 'a.dmg', browser_download_url: 'd' }] }) })); assert.equal(r.status,'available'); assert.equal(r.url,'d') })
test('checkForUpdate latest', async () => { const r = await _check('X','1.0.0', async () => ({ status: 200, ok: true, json: async () => ({ tag_name: 'v1.0.0', assets: [] }) })); assert.equal(r.status,'latest') })
