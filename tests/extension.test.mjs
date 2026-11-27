import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
import fs from 'node:fs';
import {instrumentRender} from '../tools/instrument_render.mjs';
import {suppressUntrustedInputReports} from '../tools/suppress_untrusted_input.mjs';
import {webcrypto,createHash} from 'node:crypto';
const script=fs.readFileSync('extension/background.js','utf8');
const sha=b=>createHash('sha256').update(b).digest('hex');
const original=Buffer.from('let a=1;'),replacement=Buffer.from('let readableValue=1;');
const entry={url:'https://airstraf.ing/assets/test.js',bytes:original.length,sha256:sha(original),
 replacementPath:`files/${sha(replacement)}.js`,replacementSha256:sha(replacement)};
async function setup(remoteFailure=false){
 let callback,filter,message,alarm,closed,finish;
 const output=[];const requests=[];
 const remoteCode=Buffer.from('let updatedValue=1;');
 const remoteEntry={...entry,replacementPath:`files/${sha(remoteCode)}.js`,replacementSha256:sha(remoteCode)};
 let remoteEnabled=false;
 const context={TextEncoder,Uint8Array,URL,AbortSignal,crypto:webcrypto,console:{info(){},warn(){}},
 fetch:async url=>{
  requests.push(url);const local=url.startsWith('moz-extension:');
  if(!local&&!remoteEnabled)throw Error('offline');
  if(url.includes('/commits/'))return {ok:true,json:async()=>({sha:'a'.repeat(40)})};
  if(url.endsWith('replacements.json'))return {ok:true,json:async()=>({version:1,files:[local?entry:remoteEntry]})};
  return {ok:true,arrayBuffer:async()=>Uint8Array.from(local?replacement:remoteFailure?original:remoteCode).buffer};
 },browser:{runtime:{id:'test',getURL:p=>'moz-extension://test/'+p,getManifest:()=>({version:'1.1.0'}),onMessage:{addListener:fn=>message=fn}},
 browserAction:{setTitle(){}},tabs:{onRemoved:{addListener(){}}},
 alarms:{create(){},onAlarm:{addListener:fn=>alarm=fn}},
 webRequest:{onBeforeRequest:{addListener:fn=>callback=fn},filterResponseData:()=>filter={
 write:bytes=>output.push(Buffer.from(bytes)),close:()=>finish()}}}};
 await vm.runInNewContext(script,context);await new Promise(setImmediate);
 return {requests,async select(profile){
  remoteEnabled=true;
  return message({type:'select-profile',profile,tabId:7},{id:'test'});
 },async update(){remoteEnabled=true;return message({type:'download-latest',tabId:7},{id:'test'});},
 status:(tabId=7)=>message({type:'status',tabId},{id:'test'}),
 navigate:()=>callback({url:'https://airstraf.ing/',type:'main_frame',tabId:7}),
 external:()=>message({type:'download-latest'},{id:'other'}),
 async intercept(input,url=entry.url){
  output.length=0;filter=null;closed=new Promise(r=>finish=r);callback({url,requestId:'1',tabId:7,type:'script'});
  if(!filter)return null;
  for(const part of [input.subarray(0,3),input.subarray(3)])filter.ondata({data:Uint8Array.from(part).buffer});
  await filter.onstop();await closed;return Buffer.concat(output);
 }};
}
test('matching live response is replaced with readable code',async()=>{
 const env=await setup();assert.deepEqual(await env.intercept(original,entry.url+'?v=1'),replacement);
});
test('changed bytes and larger bodies are returned unmodified',async()=>{
 const env=await setup();for(const str of ['let a=2;','let a=200;']){
 const input=Buffer.from(str);assert.deepEqual(await env.intercept(input),input);}
 assert.equal(await env.intercept(original,'https://airstraf.ing/unknown.js'),null);
});
test('GitHub updates are pinned to a commit and used on subsequent requests',async()=>{
 const env=await setup();await env.update();
 assert.equal((await env.intercept(original)).toString(),'let updatedValue=1;');
 assert.ok(env.requests.some(url=>url.includes('/'+'a'.repeat(40)+'/dist/firefox/files/')));
});
test('invalid GitHub download retains the working replacement set',async()=>{
 const env=await setup(true);await env.update();assert.deepEqual(await env.intercept(original),replacement);
});
test('all packaged replacement checksums match; no map artifacts remain',()=>{
 const manifest=JSON.parse(fs.readFileSync('dist/firefox/replacements.json'));
 assert.equal(manifest.files.length,75);
 for(const e of manifest.files){
 assert.equal(sha(fs.readFileSync('source/'+e.url.slice(8))),e.sha256);
 assert.equal(sha(fs.readFileSync('dist/firefox/'+e.replacementPath)),e.replacementSha256);}
 for(const p of ['dist/maps','dist/instrumented','dist/site-map.json'])assert.equal(fs.existsSync(p),false);
});

test('popup status counts per-tab outcomes and resets on navigation',async()=>{
 const env=await setup();await env.intercept(original);await env.intercept(original,'https://airstraf.ing/unknown.js');
 let s=await env.status();assert.equal(s.replaced,1);assert.equal(s.skipped,1);assert.equal(s.ready,1);
 assert.equal((await env.status(8)).replaced,0);assert.match(s.lastError,/offline/);
 await env.update();s=await env.status();assert.equal(s.lastError,'');assert.equal(s.revision,'a'.repeat(40));assert.ok(s.lastUpdated);
 assert.equal(env.external(),undefined);
 env.navigate();assert.equal((await env.status()).files.length,0);
});
test('packaged code preserves readable bytes and exposes execution proof only when evaluated',()=>{
 const manifest=JSON.parse(fs.readFileSync('dist/firefox/replacements.json'));
 for(const e of manifest.files){
  const readable=fs.readFileSync('dist/readable/'+e.url.slice(8),'utf8');
  const replacement=fs.readFileSync('dist/firefox/'+e.replacementPath,'utf8');
  const instrumented=instrumentRender(e.url.slice(8),readable);
  assert.ok(replacement.startsWith(instrumented));
  const context=vm.createContext({});assert.equal(context.__AIRSTRAF_REPLACEMENTS__,undefined);
  const marker=replacement.slice(instrumented.length);vm.runInContext(marker,context);vm.runInContext(marker,context);
  assert.equal(context.__AIRSTRAF_REPLACEMENTS__.length,1);
  assert.equal(context.__AIRSTRAF_REPLACEMENTS__[0].readableSha256,sha(Buffer.from(readable)));
 }
 const addon=JSON.parse(fs.readFileSync('dist/firefox/manifest.json'));
 assert.equal(addon.browser_action.default_popup,'popup.html');
 for(const name of ['popup.html','popup.css','popup.js'])assert.ok(fs.existsSync('dist/firefox/'+name));
});

test('switches profiles at the same commit and passes original scripts through', async () => {
 const env = await setup();
 assert.equal((await env.update()).profile, 'renamed');
 assert.equal((await env.select('custom')).profile, 'custom');
 assert.ok(env.requests.some(url => url.endsWith('/custom-replacements.json')));
 assert.equal((await env.select('original')).profile, 'original');
 assert.equal(await env.intercept(original), null);
 assert.equal((await env.select('renamed')).profile, 'renamed');
 assert.equal((await env.intercept(original)).toString(), 'let updatedValue=1;');
});
test('custom package changes only the input counter and selected report loop', () => {
 const index = name => JSON.parse(fs.readFileSync('dist/firefox/' + name)).files;
 const renamed = index('replacements.json');
 const custom = index('custom-replacements.json');
 assert.equal(custom.length, renamed.length);
 const patch = fs.readFileSync('extension/patches/input-counts.js');
 let differences = 0;
 custom.forEach((entry, i) => {
  if (entry.replacementPath === renamed[i].replacementPath) return;
  differences++;
  const bytes = fs.readFileSync('dist/firefox/' + entry.replacementPath);
  assert.equal(sha(bytes), entry.replacementSha256);
  const standard = fs.readFileSync('dist/firefox/' + renamed[i].replacementPath);
  if (entry.url === 'https://airstraf.ing/assets/c-DRieNrHJ.js') {
   assert.deepEqual(bytes, Buffer.concat([standard, patch]));
  } else {
   assert.equal(entry.url, 'https://airstraf.ing/assets/c-Cw4QBOSY.js');
   assert.match(standard.toString(), /untrusted-input/);
   assert.doesNotMatch(bytes.toString(), /untrusted-input/);
   assert.deepEqual(bytes, Buffer.from(suppressUntrustedInputReports(standard.toString())));
  }
 });
 assert.equal(differences, 2);
});

test('custom report patch preserves counter consumption and unrelated reports', () => {
 const fixture = `class Reporter {
  constructor() { this.reads = 0; this.reports = []; }
  counts() { this.reads++; return [['keydown', 3]]; }
  add(report) { this.reports.push(report.detail.reasons); }
  async collect() {
   for (const [type, count] of this.counts()) {
    const fingerprint = await Promise.resolve(type);
    this.add({kind: 'client_hook', fingerprint, detail: {reasons: 'untrusted-input'}});
   }
   this.add({kind: 'client_hook', detail: {reasons: 'other'}});
  }
 }`;
 const patched = suppressUntrustedInputReports(fixture);
 const reporter = vm.runInNewContext(patched + ';new Reporter()');
 return reporter.collect().then(() => {
  assert.equal(reporter.reads, 1);
  assert.deepEqual(Array.from(reporter.reports), ['other']);
  assert.throws(() => suppressUntrustedInputReports('const unrelated = true;'), /exactly one/);
 });
});
