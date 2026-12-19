// Isolated storage and account API. No live data is read or written.
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm')
const assert=require('node:assert/strict')
const root=path.resolve(__dirname,'..')
const origin='https://ciftsatir.vercel.app'
const records={alice:[],bob:[]}, storage={}, listeners=[],events=[]
let id='alice', rejectPost=false, writes=0
const state=()=>({account:id?{id,username:id,session:id+'-session'}:null,items:records[id]||[]})
const sender={url:origin+'/#anasayfa',frameId:0}
const context={
  chrome:{storage:{local:{
    async get(key){return {[key]:storage[key]}},
    async set(values){Object.assign(storage,values);for(const fn of listeners)fn(Object.fromEntries(Object.keys(values).map(k=>[k,{newValue:values[k]}])),'local')},
    async remove(key){delete storage[key]}
  },onChanged:{addListener(fn){listeners.push(fn)}}},
  runtime:{sendMessage(m){return m.type==='account-batch'?DS.accounts.batch(sender):DS.accounts.ack(sender,m)}}},
  location:{origin},setTimeout,clearTimeout,URL,AbortSignal,crypto:require('node:crypto').webcrypto,
  addEventListener(name,fn){if(name==='click')this.guestClick=fn},postMessage(m,target){assert.equal(target,origin);events.push(m)},
  BroadcastChannel:class{postMessage(){}},
  fetch:async(url,opts)=>{
    assert.equal(url,origin+'/api/account')
    if(opts.method==='POST'){
      const body=JSON.parse(opts.body)
      if(rejectPost||body.session!==id+'-session')return {ok:false}
      writes++
      if(body.action==='sync')for(const item of body.items){
        assert.equal(item.url,undefined)
        records[id].push({...item,source:'extension'})
      }
      else records[id]=records[id].filter(x=>x.word!==body.word)
    }
    return {ok:true,json:async()=>structuredClone(state())}
  }
}
context.self=context
vm.createContext(context)
for(const file of ['shared/constants.js','shared/stemmer.js','shared/cache.js','shared/library.js','shared/starred.js','background/accounts.js','content/site-bridge.js'])
 vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file})
const DS=context.DualSub
const add=word=>DS.accounts.change(word,DS.starred.makeEntry(word,{meanings:['örnek']},{url:'private',sentence:'Example.'},[]),id)
async function test(){
 assert.equal(DS.siteBridge.isAllowed(),true)
 await assert.rejects(DS.accounts.batch({url:'https://other.vercel.app',frameId:0}))
 await assert.rejects(DS.accounts.batch({...sender,frameId:1}))
 await DS.library.save({word:'guest'})
 await add('garden')
 rejectPost=true
 await DS.siteBridge.sync()
 assert.equal((await DS.accounts.status()).pending,1)
 rejectPost=false
 id='bob'
 await DS.siteBridge.sync()
 assert.equal(writes,0)
 await assert.rejects(DS.accounts.change('garden',null,'alice'))
 await assert.rejects(DS.accounts.importGuest('alice'))
 await add('ocean')
 await DS.siteBridge.sync()
 assert.equal(records.bob.length,1)
 assert.equal(records.bob[0].word,'ocean')
 id='alice'
 await DS.siteBridge.sync()
 assert.equal(records.alice.length,1)
 assert.equal(records.alice[0].word,'garden')
 assert.equal((await DS.library.visible())[0].word,'garden')
 await DS.accounts.change('garden',null,id)
 await DS.siteBridge.sync()
 assert.equal(records.alice.length,0)
 await DS.accounts.importGuest(id)
 await DS.siteBridge.sync()
 assert.equal(records.alice[0].word,'guest')
 id=null
 await DS.siteBridge.sync()
 assert.equal((await DS.library.visible())[0].word,'guest')
 assert.equal(await DS.accounts.active(),null)
 assert.equal(events.some(x=>x.library),false)
 const click={isTrusted:false,target:{closest:()=>true}}
 context.confirm=()=>true
 await context.guestClick(click)
 assert.equal(events.some(x=>x.type==='guest-copy'),false)
 click.isTrusted=true
 context.confirm=()=>false
 await context.guestClick(click)
 assert.equal(events.some(x=>x.type==='guest-copy'),false)
 context.confirm=()=>true
 await context.guestClick(click)
 const copy=events.find(x=>x.type==='guest-copy')
 assert.equal(copy.items[0].word,'guest')
 assert.deepEqual(Object.keys(copy.items[0]).sort(),['meaning','sentence','time','translation','word'])
 console.log('Account bridge passed: origin, identity, retry, isolation, guest import, removal, logout')
}
test().catch(e=>{console.error(e);process.exitCode=1})
