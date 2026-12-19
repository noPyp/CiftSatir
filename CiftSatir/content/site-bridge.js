(function (global) {
  'use strict';
  const DS = global.DualSub;
  if (!DS || DS.siteBridgeInstalled) return;
  DS.siteBridgeInstalled = true;
  const origin = DS.constants.SITE_ORIGIN;
  const allowed = global.location?.origin === origin && (!global.top || global.top === global);
  let timer, busy=false, again=false, retries=0;
  DS.siteBridge = {available:()=>allowed,isAllowed:()=>allowed,targetOrigin:()=>origin,sync:flush};
  if (!allowed) return;

  // Keep the session tag in the isolated content script. Only this first-party
  // tab can issue the same-origin POST accepted by the account API.
  const channel = new BroadcastChannel('cs-account-v1');
  function schedule(delay=160) {
    clearTimeout(timer);
    timer=setTimeout(flush,delay);
  }
  async function message(payload) {
    const result=await chrome.runtime.sendMessage(payload);
    if(!result || result.error) throw Error('Oturum doğrulanamadı.');
    return result;
  }
  async function flush() {
    if (!allowed) return;
    if (busy) { again=true; return; }
    busy=true;
    let changed=false;
    try {
      while(true) {
        const {owner,session,rows}=await message({type:'account-batch'});
        if (!rows?.length) break;
        const first=rows[0];
        const body=first.remove
          ? {action:'remove',word:first.word,time:first.time,extensionOnly:true,session}
          : {action:'sync',items:rows.map(({op,...item})=>item),session};
        const result=await fetch(origin+'/api/account',{
          method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
          headers:{'Content-Type':'application/json','X-CiftSatir':'1'},
          body:JSON.stringify(body),signal:AbortSignal.timeout(22000)
        });
        if (!result.ok || (await result.json()).account?.id!==owner) throw Error('Hesap değişti.');
        await message({type:'account-ack',owner,ops:rows.map(x=>x.op)});
        changed=true;
      }
      retries=0;
    } catch {
      if (retries++<3) schedule(2000*retries);
    } finally {
      if(changed)channel.postMessage('words');
      busy=false;
      if(again){again=false;schedule();}
    }
  }
  channel.onmessage=()=>schedule();
  global.addEventListener('visibilitychange',()=>{
    if (!global.document?.hidden) schedule();
  });
  global.addEventListener('message',event=>{
    if(event.source===global && event.origin===origin && event.data?.source==='ck-site' &&
       event.data.type==='ready')schedule();
  });
  global.addEventListener('online',()=>schedule());
  // A site message alone cannot request guest data. An actual click on the
  // canonical site and a confirmation are both required for a one-time copy.
  global.addEventListener('click',async event=>{
    if(!event.isTrusted || !event.target?.closest?.('#guestCopy'))return;
    const respond=(items,error)=>global.postMessage({source:'dualsub-ext',type:'guest-copy',items,error},origin);
    try{
      const rows=await DS.library.all();
      if(!rows.length)return respond([]);
      if(!global.confirm(rows.length+' misafir kelimesi, anlamı ve örnek cümleleri bu tarayıcıdaki ÇiftSatır sitesine kopyalansın mı? Site hesabına gönderilmez.'))return;
      respond(rows.map(item=>({
        word:item.word,meaning:item.meanings.join(', ').slice(0,1500),
        sentence:(item.source?.sentence||'').slice(0,650),
        translation:(item.source?.trSentence||'').slice(0,650),time:item.savedAt
      })));
    }catch{respond([],true)}
  });
  global.addEventListener('message',e=>{
    if(e.source===global&&e.origin===origin&&e.data?.source==='ck-site'&&e.data.type==='guest-check')
      global.postMessage({source:'dualsub-ext',type:'guest-ready'},origin);
  });
  global.addEventListener('pageshow',()=>schedule());
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==='local' && Object.keys(changes).some(k=>k.startsWith('cs:queue:') && changes[k].newValue?.length))schedule();
  });
  global.postMessage({source:'dualsub-ext',type:'hello'},origin);
  schedule();
})(typeof self!=='undefined'?self:this);
