const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const source=fs.readFileSync('firebase-sync.js','utf8').replace(/^import .*;\n/gm,'');
function device(initialItems,fetch,storage=new Map()){
 const nodes=[];const listeners={};const feeds={};const applied={};const writes=[];const documents=new Map();const archiveReads=[];
 const element=()=>{const el={style:{},append(){},after(){},before(){},closest(){return null}};nodes.push(el);return el};
 const main=element();const control=element();
 const owner={email:'maxbye@gmail.com',uid:'owner'};
 const auth={currentUser:owner};
 const footer=element(),googleAction=element(),googleLink=element(),googleStatus=element();
 const logoutAction=element(),logoutLink=element();
 const loginAction=element(),loginLink=element(),firebaseStatus=element();
 loginAction.querySelector=()=>loginLink;
 googleAction.querySelector=()=>googleLink;
 logoutAction.querySelector=()=>logoutLink;
 googleLink.setAttribute=logoutLink.setAttribute=()=>{};
 const errorStatus=element();
 const footerElements={'#sync-errors':errorStatus,'#google-tasks-action':googleAction,'#google-tasks-status':googleStatus,'#todo-sign-out':logoutAction,'#todo-sign-in':loginAction,'#firebase-status':firebaseStatus};
 footer.querySelector=selector=>footerElements[selector];
 let authChanged,fail=false,writeGate;
 const snapshot=key=>({exists:()=>documents.has(key),data:()=>documents.get(key)});
 const write=async(key,value)=>{if(fail)throw Error('permission-denied');writes.push({key,value});if(writeGate)await writeGate;};

 const context={console,fetch,URLSearchParams,localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},location:{origin:'https://maxbye3.github.io',pathname:'/Todos/'},navigator:{onLine:true},
  document:{head:element(),createElement:element,querySelector:selector=>selector==='.page-footer'?footer:main,querySelectorAll:()=>[control],addEventListener(){}},
  MutationObserver:class{observe(){}},initializeApp:()=>({}),getAuth:()=>auth,getFirestore:()=>({}),GoogleAuthProvider:class{
   addScope(){} setCustomParameters(){} static credentialFromResult(){return {accessToken:'test'}}
  },
  reauthenticateWithPopup:async()=>({}),
  signInWithPopup:async()=>{},signOut:async()=>{},onAuthStateChanged:(_,cb)=>{authChanged=cb},doc:(_,collection,key)=>key,
  onSnapshot:(key,options,cb,error)=>{feeds[key]={cb,error}},
  setDoc:write,
  getDocFromServer:async key=>{archiveReads.push(key);return snapshot(key)},
  runTransaction:async(_,work)=>{
   const staged=[];
   const result=await work({get:async key=>snapshot(key),set:(key,value,options)=>staged.push({key,value,options})});
   for(const {key,value} of staged)await write(key,value);
   for(const {key,value,options} of staged){
    const old=documents.get(key);
    documents.set(key,options?.merge?{...old,...value}:value);
   }
   return result;
  },
  addEventListener:(name,cb)=>{listeners[name]=cb},
  todoCloudSections:Object.fromEntries(['tasks','christmas','walmart'].map(key=>[key,{initialItems:key==='tasks'?initialItems:undefined,apply:items=>{applied[key]=items}}]))};
 context.window=context;context.self=context;context.top=context;
 vm.runInNewContext(source,context);
 const emit=(key,items,metadata={fromCache:false,hasPendingWrites:false})=>{
  if(items===undefined)documents.delete(key);
  else documents.set(key,{...documents.get(key),items});
  feeds[key].cb({...snapshot(key),metadata});
 };
 const load=()=>{emit('tasks',[{id:'a',text:'Cloud task'}]);emit('christmas',[]);emit('walmart',[])};
 return {context,nodes,main,control,errorStatus,feeds,applied,writes,listeners,documents,archiveReads,emit,load,googleAction,googleStatus,syncGoogle:()=>googleLink.onclick({preventDefault(){}}),signIn:()=>authChanged(owner),rejectWrites:()=>{fail=true},pauseWrites(){let release;writeGate=new Promise(resolve=>release=resolve);return release;}};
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

test('moves legacy and due tasks to monthly documents and reads the archive on demand',async()=>{
 const d=device();d.load();
 const active={id:'active',text:'Still open'};
 const legacy={id:'old',text:'Old',done:true,section:'archive',completedAt:'2026-10-30T12:00:00.000Z'};
 const due={id:'due',text:'Done',done:true,section:'later',completedAt:'2026-11-01T12:00:00.000Z'};
 const before={id:'prior',text:'Prior',done:true,completedAt:'2026-10-01T12:00:00.000Z'};
 d.documents.set('archive-2026-10',{items:[before]});
 d.emit('tasks',[active,legacy,due]);
 assert.equal(d.writes.length,0);
 d.signIn();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(d.documents.get('tasks').items.map(t=>t.id).join(','),'active');
 assert.equal(d.documents.get('archive-2026-10').items.length,2);
 assert.equal(d.archiveReads.length,0);
 d.emit('tasks',[active]);
 const archive=await d.context.todoCloudLoadArchive();
 assert.equal(archive.find(t=>t.id==='due').completedAt,due.completedAt);
 assert.equal(archive.find(t=>t.id==='old').archiveMonth,'2026-10');
 await d.context.todoCloudChangeArchived('2026-10','old','edit','Updated',4);
 assert.equal(d.documents.get('archive-2026-10').items.find(t=>t.id==='old').difficulty,4);
 await d.context.todoCloudChangeArchived('2026-10','old','restore');
 assert.equal(d.documents.get('tasks').items[0].difficulty,4);
 assert.equal(d.documents.get('archive-2026-10').items.length,1);
 assert.equal(d.documents.get('tasks').items[0].section,'today');
});

test('an archive transaction rejected by Firestore keeps legacy tasks in place',async()=>{
 const d=device();d.load();
 d.emit('tasks',[{id:'old',text:'Old',done:true,section:'archive'}]);
 d.rejectWrites();d.signIn();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(d.documents.get('tasks').items[0].id,'old');
 assert.equal(d.documents.has('archive-2026-11'),false);
 assert.ok(d.nodes.some(node=>/Could not update archive/.test(node.textContent)));
});

test('sync prepends Google Tasks only once and can retry a failed deletion',async()=>{
 const item={id:'voice-1',etag:'"v1"',title:'Buy draftboard',status:'needsAction',notes:'For Showdown'};
 let deletes=0;
 const d=device(undefined,async(url,{method,headers})=>{
  if(method==='DELETE'){
   assert.equal(headers['If-Match'],'single-task-etag');
   assert.equal(d.documents.get('tasks').items[0].text,'Buy draftboard');
   assert.equal(d.documents.get('tasks').items[0].googleTaskNotes,'For Showdown');
   assert.equal(headers['If-Match'],'single-task-etag');
   return ++deletes===1?{ok:false,status:503,json:async()=>({})}:{ok:true};
  }
  return {ok:true,json:async()=>url.includes('?')?{items:[item]}:{...item,etag:'single-task-etag'}};
 });
 assert.equal(d.googleAction.hidden,true);
 d.signIn();d.load();
 assert.equal(d.googleAction.hidden,false);
 await d.syncGoogle();
 assert.match(d.googleStatus.textContent,/1 added to Today.*1 could not be removed/);
 item.etag='different-list-etag';
 await d.syncGoogle();
 assert.equal(deletes,2);
 item.etag='different-list-etag';
 assert.equal(d.documents.get('tasks').items.map(task=>task.id).join(','),'google-voice-1,a');
});

test('sync leaves Google alone when Firebase rejects the import',async()=>{
 const requests=[];
 const d=device(undefined,async(url,{method})=>{
  requests.push(method??'GET');
  return {ok:true,json:async()=>({items:[{id:'one',etag:'v1',title:'New task',status:'needsAction'}]})};
 });
 d.signIn();d.load();d.rejectWrites();
 await d.syncGoogle();
 assert.deepEqual(requests,['GET']);
 assert.match(d.googleStatus.textContent,/permission-denied/);
 assert.equal(d.documents.get('tasks').items.length,1);
});

test('sync keeps tasks edited in Google after the list was read',async()=>{
 const item={id:'voice-1',etag:'v1',title:'Buy draftboard',status:'needsAction'};
 const requests=[];
 const d=device(undefined,async(url,{method})=>{
  requests.push(method??'GET');
  return {ok:true,json:async()=>url.includes('?')?{items:[item]}:{...item,title:'Buy acrylic'}};
 });
 d.signIn();d.load();
 await d.syncGoogle();
 assert.deepEqual(requests,['GET','GET']);
 assert.match(d.googleStatus.textContent,/1 changed in Google and were kept there/);
});

test('sync errors survive successful updates and reloads as plain footer text',async()=>{
 const storage=new Map();
 const original=device(undefined,undefined,storage);
 original.signIn();
 original.load();
 original.feeds.tasks.error(Object.assign(Error('Read denied'),{code:'permission-denied'}));
 original.load();
 assert.match(original.errorStatus.textContent,/Firestore unavailable \[permission-denied\]: Read denied/);
 const reloaded=device(undefined,undefined,storage);
 assert.equal(reloaded.errorStatus.textContent,original.errorStatus.textContent);
});
