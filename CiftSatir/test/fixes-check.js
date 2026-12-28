// Word matching, joined words, and starring while the site is unreachable.
//   node test/fixes-check.js [extension-folder]
const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm')
const assert=require('node:assert/strict')
const root=path.resolve(process.argv[2]||path.join(__dirname,'..'))
const storage={}
let online=true,items=[],id='alice'
const context={
  chrome:{storage:{local:{
    async get(key){return {[key]:structuredClone(storage[key])}},
    async set(values){Object.assign(storage,structuredClone(values))},
    async remove(key){delete storage[key]}
  }}},
  URL,AbortSignal,structuredClone,crypto:require('node:crypto').webcrypto,setTimeout,clearTimeout,
  fetch:async()=>{
    if(!online)throw TypeError('Failed to fetch')
    return {ok:true,json:async()=>({account:id?{id,username:id,session:id+'-s'}:null,items:structuredClone(items)})}
  }
}
context.self=context
vm.createContext(context)
for(const file of ['shared/constants.js','shared/stemmer.js','shared/cache.js','shared/library.js','shared/starred.js','background/accounts.js','content/words.js'])
  vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file})
const DS=context.DualSub
const entry=word=>DS.starred.makeEntry(word,{meanings:[word+' anlamı']},{sentence:'Example.'},[])
const words=async()=>(await DS.library.visible()).map(x=>x.word).sort().join()
const tests=[]
const test=(name,fn)=>tests.push([name,fn])

test('plurals reach their own base word',()=>{
  const stems=word=>DS.stemmer.stemsFor(word)
  for(const [word,base] of [['cars','car'],['plans','plan'],['planes','plane'],['cakes','cake'],['watches','watch'],
    ['boxes','box'],['dishes','dish'],['studies','study'],['movies','movie'],['horses','horse'],['buses','bus'],
    ['classes','class'],['heroes','hero'],['shoes','shoe'],['making','make'],['running','run'],['loved','love']])
    assert.ok(stems(word).includes(base),word+' -> '+base+': '+stems(word))
  assert.ok(!stems('cars').includes('care'))
  assert.ok(!stems('plans').includes('plane'))
  assert.ok(!stems('stars').includes('stare'))
})
test('starring "cars" leaves a saved "care" alone',async()=>{
  await DS.library.save(entry('care'))
  await DS.library.save(entry('cars'))
  assert.equal(await words(),'care,cars')
  await DS.library.remove('cars')
  assert.equal(await words(),'care')
  await DS.library.save(entry('car'))
  assert.equal(await DS.library.isStarred('cars'),true)
  await DS.library.remove('car');await DS.library.remove('care')
  assert.equal(await words(),'')
})
test('the same meaning is not listed twice',()=>{
  assert.equal(DS.library.normalizeEntry({word:'reluctant',meanings:['isteksiz','İsteksiz',' ','gönülsüz']}).meanings.join(),'isteksiz,gönülsüz')
})
test('joined words are clickable one by one',()=>{
  const split=text=>DS.words.tokenize(text).filter(p=>p.isWord).map(p=>p.text).join('|')
  assert.equal(split('Wait...what?'),'Wait|what')
  assert.equal(split('well—you know'),'well|you|know')
  assert.equal(split('and/or'),'and|or')
  assert.equal(split("don't well-known"),"don't|well-known")
  assert.equal(split('"Hello," she said.'),'Hello|she|said')
  for(const text of ['Wait...what?','a—b  c','U.S. is 3.5','[door]slams','♪ la ♪',''])
    assert.equal(DS.words.tokenize(text).map(p=>p.text).join(''),text)
})
test('a guest can star while the site is down',async()=>{
  online=false;id=null
  await DS.accounts.change('rain',entry('rain'),null)
  assert.equal(await words(),'rain')
  await DS.accounts.change('rain',null,null)
  assert.equal(await words(),'')
})
test('a signed-in change waits in the queue and is not lost',async()=>{
  online=true;id='alice';items=[{word:'storm',meaning:'fırtına',time:5,source:'extension'}]
  await DS.accounts.status()
  online=false
  await DS.accounts.change('candle',entry('candle'),'alice')
  await DS.accounts.change('storm',null,'alice')
  assert.equal(await words(),'candle')
  await assert.rejects(DS.accounts.change('x',entry('x'),'bob'))
  const queue=storage['cs:queue:alice']
  assert.equal(queue.length,2)
  assert.equal(queue.find(x=>x.word==='storm').remove,true)
  assert.equal(queue.find(x=>x.word==='storm').time,5)
  online=true
  const status=await DS.accounts.status()
  assert.equal(status.pending,2)
  assert.equal(await words(),'candle')
})
;(async()=>{
  let failed=0
  for(const [name,fn] of tests)try{await fn();console.log('ok    '+name)}
    catch(error){failed++;console.log('FAIL  '+name+'\n      '+error.message)}
  process.exitCode=failed?1:0
})()
