const $ = id => document.getElementById(id);
let tabId, gameTab = false, pending = false;
const time = value => value ? new Date(value).toLocaleString() : 'Never';
function render(s) {
  $('ready').textContent=s.ready;$('replaced').textContent=s.replaced;$('skipped').textContent=s.skipped;
  $('state').textContent=s.profile === 'original' ? 'Original game files' : s.ready ? 'Ready to replace matching game scripts' : 'Loading replacement files…';
  $('version').textContent=s.version;$('revision').textContent=s.revision ? s.revision.slice(0,12) : 'Bundled files';
  $('checked').textContent=time(s.lastChecked);$('updated').textContent=time(s.lastUpdated);
  $('update-status').textContent=s.updating ? (s.downloadProgress ? `Verifying files: ${s.downloadProgress.done} / ${s.downloadProgress.total}` : 'Checking GitHub…') : s.updateMessage;
  $('error').hidden=!s.lastError;$('error').textContent=s.lastError;
  for (const button of document.querySelectorAll('[data-profile]')) {
    button.disabled = pending || s.initializing || s.updating;
    button.setAttribute('aria-pressed', String(button.dataset.profile === s.profile));
  }
  $('profile').textContent = {original:'Original', renamed:'Renamed', custom:'Custom patch'}[s.profile];
  $('reload').disabled=!gameTab || (s.profile !== 'original' && !s.ready) || s.updating || s.initializing;
  $('file-count').textContent=`(${s.files.length})`;
  $('files').replaceChildren(...s.files.map(file=>{
    const li=document.createElement('li');li.className=file.result==='replaced'?'ok':'skip';
    const name=document.createElement('span');name.textContent=`${file.result==='replaced'?'✓':'–'} ${new URL(file.url).pathname}`;
    const reason=document.createElement('small');reason.textContent=file.reason || 'Readable response delivered';
    li.append(name,reason);return li;
  }));
}
async function refresh(){render(await browser.runtime.sendMessage({type:'status',tabId}));}
function showError(error){$('error').hidden=false;$('error').textContent=error.message;}
for (const button of document.querySelectorAll('[data-profile]')) {
 button.addEventListener('click', async () => {
   if (pending) return;
   pending = true;
   try { render(await browser.runtime.sendMessage({type:'select-profile', profile:button.dataset.profile, tabId})); }
   catch (error) { showError(error); }
   finally { pending=false; await refresh().catch(showError); }
 });
}
$('reload').addEventListener('click',async()=>{
 try{await browser.tabs.reload(tabId,{bypassCache:true});window.close();}catch(error){showError(error);}
});
(async()=>{
 const [tab]=await browser.tabs.query({active:true,currentWindow:true});tabId=tab?.id;
 gameTab=!!tab?.url?.startsWith('https://airstraf.ing/');
 if(!gameTab)$('tab-note').textContent='Open airstraf.ing in this tab to see replacement activity.';
 await refresh();setInterval(()=>refresh().catch(showError),1000);
})().catch(showError);
