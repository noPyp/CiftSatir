// Account snapshots are separate from the original guest library. Only the
// service worker changes the queue, and each operation keeps its original owner.
(function (DS) {
  'use strict';
  const ACTIVE = 'cs:active';
  const QUEUE = 'cs:queue:';
  const local = chrome.storage.local;
  let tail = Promise.resolve();
  function serialize(job) {
    const result = tail.then(job, job);
    tail = result.catch(() => {});
    return result;
  }
  async function active() {
    return (await local.get(ACTIVE))[ACTIVE] || null;
  }
  const key = s => DS.library.keyOf(s);
  function entry(row) {
    return DS.library.normalizeEntry({
      word: row.word, lemma: row.lemma, meanings: [row.meaning],
      pos: row.pos, ipa: row.ipa, savedAt: row.time,
      source: { sentence: row.sentence || '' }
    });
  }
  function toRow(item) {
    return {
      word: item.word, meaning: item.meanings.join(', ').slice(0,1500),
      sentence: (item.source?.sentence || '').slice(0,650),
      lemma: item.lemma, pos: item.partOfSpeech, ipa: item.ipa,
      time: item.savedAt, source: 'extension'
    };
  }
  async function readQueue(id) {
    const k = QUEUE + id;
    return (await local.get(k))[k] || [];
  }
  async function publish(data, pending) {
    const account = data.account;
    if (!account) {
      if (await active()) await local.remove(ACTIVE);
      return null;
    }
    const rows = new Map(data.items.filter(x => x.source === 'extension')
      .map(x => [key(x.word),entry(x)]));
    for (const op of pending) {
      if (op.remove) rows.delete(key(op.word));
      else rows.set(key(op.word),entry(op));
    }
    const view = { id: account.id, name: account.username, pending: pending.length,
      items: Array.from(rows.values()).sort((a,b) => b.savedAt-a.savedAt) };
    if (JSON.stringify(await active()) !== JSON.stringify(view)) await local.set({[ACTIVE]:view});
    return view;
  }
  async function session() {
    const response = await fetch(DS.constants.SITE_ORIGIN + '/api/account', {
      credentials:'include', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(9000)
    });
    if (!response.ok) throw Error('Hesap bağlantısı kurulamadı.');
    const data = await response.json();
    if (data.account !== null && (!data.account?.id || !data.account.session || !Array.isArray(data.items)))
      throw Error('Hesap yanıtı geçersiz.');
    const pending = data.account ? await readQueue(data.account.id) : [];
    const view = await publish(data,pending);
    return {data,pending,view};
  }
  // The site is unreachable (down, slow, no connection). A word must still be
  // savable: guests write to the local library, and a signed-in user's change
  // waits in the same queue that is delivered once the site answers again.
  async function offline(expected, error) {
    const view = await active();
    if (expected !== undefined && expected !== (view?.id || null)) throw error;
    return {
      view,
      pending: view ? await readQueue(view.id) : [],
      data: view
        ? {account:{id:view.id,username:view.name}, items:view.items.map(toRow)}
        : {account:null, items:[]}
    };
  }
  async function change(word, item, expected) {
    const {data,pending,view} = await session().catch(error => offline(expected,error));
    if (expected !== undefined && expected !== (view?.id || null))
      throw Error('Hesap değişti. Kelimeyi yeniden aç.');
    if (!view) {
      if (item) await DS.library.save(item);
      else await DS.library.remove(word);
      return;
    }
    const old = view.items.find(x => DS.library.matches(x,word));
    const target = old?.word || word;
    if (!target || target.length>96) throw Error('Geçersiz kelime.');
    const next = pending.filter(x => key(x.word)!==key(target));
    const remote = data.items.find(x=>x.source==='extension' && key(x.word)===key(target));
    if (item) next.push({...toRow(item),word:target,op:crypto.randomUUID()});
    else if (remote || old) next.push({word:target,remove:true,time:remote?.time || old.savedAt,op:crypto.randomUUID()});
    await local.set({[QUEUE+view.id]:next});
    await publish(data,next);
  }
  function siteOnly(sender) {
    if (sender.frameId!==0 || new URL(sender.url).origin!==DS.constants.SITE_ORIGIN)
      throw Error('Site doğrulanamadı.');
  }
  DS.accounts = {
    active,
    change:(...args)=>serialize(()=>change(...args)),
    status:()=>serialize(async()=>{
      const {view,data,pending}=await session();
      const known=new Set([...(data.items || []),...pending].map(x=>key(x.word)));
      return {name:view?.name, pending:view?.pending || 0, id:view?.id || null,
        guestCount:(await DS.library.all()).filter(x=>x.word.length<=96 && !known.has(key(x.word))).length};
    }),
    importGuest:(id)=>serialize(async()=>{
      const {data,pending,view}=await session();
      if (!view || id!==view.id) throw Error('Hesap değişti.');
      const existing=new Set([...data.items,...pending].map(x=>key(x.word)));
      for(const item of await DS.library.all()){
        if (!item.word || item.word.length>96 || existing.has(key(item.word))) continue;
        pending.push({...toRow(item),op:crypto.randomUUID()});
      }
      await local.set({[QUEUE+id]:pending});
      await publish(data,pending);
      return {ok:true};
    }),
    batch:(sender)=>serialize(async()=>{
      siteOnly(sender);
      const {data,pending,view}=await session();
      if(!view || !pending.length)return {};
      const rows=pending[0].remove?[pending[0]]:pending.filter(x=>!x.remove).slice(0,50);
      return {owner:view.id,session:data.account.session,rows};
    }),
    ack:(sender,message)=>serialize(async()=>{
      siteOnly(sender);
      const k=QUEUE+message.owner;
      const next=(await readQueue(message.owner)).filter(x=>!message.ops.includes(x.op));
      await local.set({[k]:next});
      return {ok:true};
    })
  };
})(self.DualSub);
