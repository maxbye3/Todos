const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync('firebase-sync.js','utf8').replace(/^import .*;\n/gm,'');
function device(initialItems){
 const nodes=[];const listeners={};const feeds={};const applied={};const writes=[];
 const element=()=>{const el={style:{},append(){},after(){},closest(){return null}};nodes.push(el);return el};
 const main=element();const control=element();
 let authChanged,fail=false,writeGate;
 const context={console,location:{origin:'https://maxbye3.github.io',pathname:'/Todos/'},navigator:{onLine:true},
  document:{head:element(),createElement:element,querySelector:()=>main,querySelectorAll:()=>[control],addEventListener(){}},
  MutationObserver:class{observe(){}},initializeApp:()=>({}),getAuth:()=>({}),getFirestore:()=>({}),GoogleAuthProvider:class{},
  signInWithPopup:async()=>{},signOut:async()=>{},onAuthStateChanged:(_,cb)=>{authChanged=cb},doc:(_,collection,key)=>key,
  onSnapshot:(key,options,cb,error)=>{feeds[key]={cb,error}},
  setDoc:async(key,value)=>{if(fail)throw Error('permission-denied');writes.push({key,value});if(writeGate)await writeGate;},
  addEventListener:(name,cb)=>{listeners[name]=cb},
  todoCloudSections:Object.fromEntries(['tasks','christmas','walmart'].map(key=>[key,{initialItems:key==='tasks'?initialItems:undefined,apply:items=>{applied[key]=items}}]))};
 context.window=context;context.self=context;context.top=context;
 vm.runInNewContext(source,context);
 const emit=(key,items,metadata={fromCache:false,hasPendingWrites:false})=>feeds[key].cb({metadata,exists:()=>items!==undefined,data:()=>({items})});
 const load=()=>{emit('tasks',[{id:'a',text:'Cloud task'}]);emit('christmas',[]);emit('walmart',[])};
 return {context,nodes,main,control,feeds,applied,writes,listeners,emit,load,signIn:()=>authChanged({email:'maxbye@gmail.com'}),rejectWrites:()=>{fail=true},pauseWrites(){let release;writeGate=new Promise(resolve=>release=resolve);return release;}};
}
test('requires owner authentication and all server lists before editing',async()=>{
 const d=device();d.signIn();assert.equal(d.context.todoCloudCanEdit(),false);
 d.emit('tasks',[{id:'stale'}],{fromCache:true,hasPendingWrites:false});
 assert.equal(d.applied.tasks,undefined);
 await d.context.todoCloudSave('tasks',[]);assert.equal(d.writes.length,0);
 d.load();assert.equal(d.context.todoCloudCanEdit(),true);assert.equal(d.main.inert,false);
 assert.equal(d.nodes.some(n=>/Import/.test(n.textContent)),false);
});
test('empty or deleted cloud lists remain empty; loading never writes',()=>{
 const d=device();d.signIn();d.load();d.emit('tasks',undefined);
 assert.equal(d.applied.tasks.length,0);assert.equal(d.writes.length,0);
});
test('owner saves additions and deletions directly to shared Firebase documents',async()=>{
 const d=device();d.signIn();d.load();
 await d.context.todoCloudSave('tasks',[{id:'b',text:'New task'}]);
 await d.context.todoCloudSave('tasks',[]);
 assert.equal(d.writes[0].key,'tasks');assert.equal(d.writes[0].value.items[0].id,'b');
 assert.equal(d.writes[1].value.items.length,0);
});
test('remote updates replace the visible list and failed writes restore cloud data',async()=>{
 const d=device();d.signIn();d.load();d.emit('tasks',[{id:'remote',text:'Other device'}]);
 d.rejectWrites();await d.context.todoCloudSave('tasks',[]);
 assert.equal(d.applied.tasks[0].id,'remote');
 assert.ok(d.nodes.some(n=>/Could not save to Firebase/.test(n.textContent)));
});
test('offline devices cannot write and reconnect restores editing',async()=>{
 const d=device();d.signIn();d.load();d.context.navigator.onLine=false;d.listeners.offline();
 assert.equal(d.control.disabled,true);await d.context.todoCloudSave('tasks',[]);assert.equal(d.writes.length,0);
 d.context.navigator.onLine=true;d.listeners.online();assert.equal(d.context.todoCloudCanEdit(),true);
 d.feeds.tasks.error(Error('permission denied'));assert.equal(d.context.todoCloudCanEdit(),false);
});
test('both pages start with empty cloud lists and never read or seed browser storage',()=>{
 for(const path of ['index.html','game/index.html']){
  const html=fs.readFileSync(path,'utf8');assert.doesNotMatch(html,/localStorage|storageKey:|DEFAULTS/);
  assert.match(html,/<main inert>/);
  new vm.Script(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
 }
});

test('new lists show initial items only for missing documents and restore them after failed saves',async()=>{
 const initial=[{id:'shop-1',text:'Cards',done:false}];
 const d=device(initial);d.signIn();d.load();d.emit('tasks',undefined);
 assert.equal(d.applied.tasks[0].text,'Cards');assert.equal(d.writes.length,0);
 d.applied.tasks[0].done=true;
 d.rejectWrites();await d.context.todoCloudSave('tasks',d.applied.tasks);
 assert.equal(d.applied.tasks[0].done,false);assert.equal(initial[0].done,false);
 d.emit('tasks',[]);assert.equal(d.applied.tasks.length,0);
});

test('unchanged lists and repeated saves do not write again',async()=>{
 const d=device();d.signIn();d.load();
 await d.context.todoCloudSave('tasks',[{id:'a',text:'Cloud task'}]);assert.equal(d.writes.length,0);
 const value=[{id:'new',text:'New task'}];await d.context.todoCloudSave('tasks',value);await d.context.todoCloudSave('tasks',value);
 assert.equal(d.writes.length,1);
});
test('rapid edits serialize writes and keep only the latest queued list',async()=>{
 const d=device();d.signIn();d.load();const release=d.pauseWrites();
 const first=d.context.todoCloudSave('tasks',[{id:'first'}]);await new Promise(resolve=>setImmediate(resolve));
 const middle=d.context.todoCloudSave('tasks',[{id:'middle'}]);const latest=d.context.todoCloudSave('tasks',[{id:'latest'}]);
 assert.equal(d.writes.length,1);release();await Promise.all([first,middle,latest]);
 assert.equal(d.writes.length,2);assert.equal(d.writes[1].value.items[0].id,'latest');
});
test('reverting during a pending save is persisted and duplicate in-flight saves are skipped',async()=>{
 const d=device();d.signIn();d.load();let release=d.pauseWrites();
 const original=[{id:'a',text:'Cloud task'}];const first=d.context.todoCloudSave('tasks',[{id:'changed'}]);await new Promise(resolve=>setImmediate(resolve));
 const revert=d.context.todoCloudSave('tasks',original);release();await Promise.all([first,revert]);
 assert.equal(d.writes.length,2);assert.equal(d.writes[1].value.items[0].id,'a');
 release=d.pauseWrites();const next=d.context.todoCloudSave('tasks',[{id:'duplicate'}]);await new Promise(resolve=>setImmediate(resolve));
 const duplicate=d.context.todoCloudSave('tasks',[{id:'duplicate'}]);release();await Promise.all([next,duplicate]);assert.equal(d.writes.length,3);
});

test('a newer server snapshot received during a save remains authoritative',async()=>{
 const d=device();d.signIn();d.load();const release=d.pauseWrites();
 const first=d.context.todoCloudSave('tasks',[{id:'local'}]);await new Promise(resolve=>setImmediate(resolve));
 d.emit('tasks',[{id:'newer-server'}]);release();await first;
 assert.equal(d.applied.tasks[0].id,'newer-server');
 await d.context.todoCloudSave('tasks',[{id:'newer-server'}]);assert.equal(d.writes.length,1);
});
