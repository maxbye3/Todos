import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth,GoogleAuthProvider,signInWithPopup,onAuthStateChanged,signOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {getFirestore,doc,setDoc,onSnapshot,getDocFromServer,runTransaction} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
const config={apiKey:'AIzaSyAYu4teVOnU2Hzg_ImPRGxMIiCu7gMOwQg',authDomain:'maxbye-b0852.firebaseapp.com',projectId:'maxbye-b0852',storageBucket:'maxbye-b0852.firebasestorage.app',messagingSenderId:'57012876259',appId:'1:57012876259:web:c028eede6f0ddaa015a6d6'};
// Only the standalone GitHub Pages app may offer owner editing.
const writableSite=location.origin==='https://maxbye3.github.io'&&location.pathname.startsWith('/Todos/')&&window.self===window.top;
const app=initializeApp(config),db=getFirestore(app);
const auth=writableSite?getAuth(app):null;
const owner='maxbye@gmail.com';
const sections=window.todoCloudSections;
const refs=Object.fromEntries(Object.keys(sections).map(k=>[k,doc(db,'sharedTodos',k)]));
let allowed=false,ready=false;
const pending=new Set(Object.keys(sections));
const confirmed={};
const snapshotVersions={};
const savingSections=new Map();
let saves=0,syncError='';
let archiveBusy=false,archiveState={},lastArchiveAttempt='';
const archiveRef=month=>doc(db,'sharedTodos','archive-'+month);
const readItems=snapshot=>{
 if(!snapshot.exists())return [];
 const items=snapshot.data().items;
 if(!Array.isArray(items))throw Error('Invalid task data in Firebase.');
 return items;
};
// Firestore can return map fields in a different order from the submitted payload.
const fingerprint=value=>JSON.stringify(value,(_,field)=>
 field&&typeof field==='object'&&!Array.isArray(field)
  ?Object.fromEntries(Object.keys(field).sort().map(key=>[key,field[key]]))
  :field
);

const bar=document.createElement('div');
bar.id='cloud-bar';bar.style.cssText='max-width:640px;margin:12px auto;padding:12px 18px;background:#e9f5f3;border:1px solid #c4e7df;border-radius:8px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;font:14px Arial,sans-serif;color:#294d4b';
const status=document.createElement('span');status.textContent='Connecting to shared tasks…';
const login=document.createElement('button');login.textContent='Owner sign in';login.type='button';
const logout=document.createElement('button');logout.textContent='Sign out';logout.type='button';logout.hidden=true;
bar.append(status);
if(writableSite)bar.append(login,logout);
else{
 const style=document.createElement('style');
 style.textContent='form.add,.drag-handle,.icon,.christmas-edit,.clear{display:none!important}.check:disabled{cursor:default;pointer-events:none}';
 document.head.append(style);
 document.querySelectorAll('.empty').forEach(el=>{el.textContent='Nothing here yet.'});
}
if(writableSite)document.querySelector('header').after(bar);
const setStatus=t=>status.textContent=t;
function updateControls(){
 login.hidden=!writableSite||allowed;logout.hidden=!writableSite||!allowed;
 document.querySelector('main').inert=!ready||archiveBusy;
 document.querySelectorAll('input,form select,form button,.check,.drag-handle,.icon,.christmas-edit').forEach(el=>{if(!el.closest('#cloud-bar'))el.disabled=!allowed||!ready});
}
function updateStatus(){
 if(syncError)setStatus(syncError);
 else if(!navigator.onLine)setStatus('Offline — reconnect to edit shared tasks.');
 else if(!ready)setStatus('Loading shared tasks from Firebase…');
 else if(saves)setStatus('Saving to Firebase…');
 else if(allowed)setStatus('All changes saved to Firebase.');
 else setStatus(writableSite?'Shared tasks — sign in to edit.':'Shared tasks — view only.');
}
window.todoCloudCanEdit=()=>writableSite&&allowed&&ready&&navigator.onLine&&!archiveBusy;
window.todoCloudSave=async(section,value)=>{
 if(!window.todoCloudCanEdit()||!refs[section])return;
 const items=JSON.parse(JSON.stringify(value)),payload=JSON.stringify(items);
 const active=savingSections.get(section);
 if(active){active.next=items;return active.promise}
 if(payload===JSON.stringify(confirmed[section]))return;
 const job={next:items,expected:fingerprint(confirmed[section])};
 savingSections.set(section,job);
 saves++;syncError='';updateStatus();
 job.promise=Promise.resolve().then(async()=>{
  try{
   while(job.next){
    const next=job.next;job.next=null;
    if(JSON.stringify(next)===JSON.stringify(confirmed[section]))continue;
    const observed=snapshotVersions[section];
    const data={items:next,updatedAt:new Date().toISOString()};
    if(section==='tasks'){
     const expected=job.expected;
     await runTransaction(db,async transaction=>{
      const current=await transaction.get(refs.tasks);
      const items=current.exists()?readItems(current):sections.tasks.initialItems??[];
      if(fingerprint(items)!==expected)throw Error('Tasks changed on another device. Try again.');
      transaction.set(refs.tasks,data,{merge:true});
     });
     job.expected=fingerprint(next);
    }else await setDoc(refs[section],data);
    if(observed===snapshotVersions[section])confirmed[section]=JSON.parse(JSON.stringify(next));
    if(job.next&&!window.todoCloudCanEdit())throw Error('Reconnect before retrying your last change.');
   }
  }catch(e){
   // A rejected write must not leave a device-only version visible. Never retry in a loop.
   const wasReady=ready;ready=false;
   if(confirmed[section])sections[section].apply(JSON.parse(JSON.stringify(confirmed[section])));
   ready=wasReady;
   syncError='Could not save to Firebase: '+e.message;
  }finally{
   savingSections.delete(section);saves--;
   const wasReady=ready;ready=false;
   if(confirmed[section])sections[section].apply(JSON.parse(JSON.stringify(confirmed[section])));
   ready=wasReady;updateControls();updateStatus();
  }
 });
 return job.promise;
};
if(sections.tasks){
 window.todoCloudLoadArchive=async()=>{
  const months=Object.keys(archiveState).filter(month=>/^\d{4}-\d{2}$/.test(month)).sort().reverse();
  const snapshots=await Promise.all(months.map(month=>getDocFromServer(archiveRef(month))));
  return snapshots.flatMap((snapshot,index)=>readItems(snapshot).map(task=>({...task,archiveMonth:months[index]})));
 };

 // Lock active editing while an archive transaction may also change the Today list.
 const archiveTransaction=async work=>{
  if(!window.todoCloudCanEdit()||savingSections.has('tasks'))return false;
  archiveBusy=true;saves++;syncError='';updateControls();updateStatus();
  try{
   await runTransaction(db,work);
   return true;
  }catch(error){
   syncError='Could not update archive: '+error.message;
   return false;
  }finally{
   archiveBusy=false;saves--;updateControls();updateStatus();
  }
 };

 const archiveMonth=task=>{
  for(const stamp of [task.completedAt,task.createdAt]){
   if(typeof stamp==='string'&&Number.isFinite(Date.parse(stamp)))return new Date(stamp).toISOString().slice(0,7);
  }
  return '2026-11';
 };
 const eligible=(task,now)=>task&&typeof task.text==='string'&&(task.section==='archive'||
  (task.done&&task.completedAt&&Date.parse(task.completedAt)<=now-86400000));

 window.todoCloudArchiveDue=async()=>{
  if(!window.todoCloudCanEdit()||savingSections.has('tasks'))return;
  const now=Date.now();
  const due=confirmed.tasks.filter(task=>eligible(task,now));
  const attempt=fingerprint(due);
  if(!due.length||attempt===lastArchiveAttempt)return;
  lastArchiveAttempt=attempt;
  const moved=await archiveTransaction(async transaction=>{
   const current=await transaction.get(refs.tasks);
   const items=readItems(current);
   const groups=new Map();
   for(const task of items.filter(task=>eligible(task,now))){
    const month=archiveMonth(task);
    if(!groups.has(month))groups.set(month,[]);
    groups.get(month).push({...task,section:'archive'});
   }
   if(!groups.size)return;
   const months=[...groups.keys()];
   const snapshots=await Promise.all(months.map(month=>transaction.get(archiveRef(month))));
   const versions={...current.data().archiveMonths};
   for(const [index,month] of months.entries()){
    const merged=new Map(readItems(snapshots[index]).map(task=>[task.id,task]));
    for(const task of groups.get(month))merged.set(task.id,task);
    transaction.set(archiveRef(month),{items:[...merged.values()]});
    versions[month]=(versions[month]??0)+1;
   }
   transaction.set(refs.tasks,{items:items.filter(task=>!eligible(task,now)),archiveMonths:versions},{merge:true});
  });
  if(moved)lastArchiveAttempt='';
 };

 window.todoCloudChangeArchived=(month,id,action,text,difficulty)=>archiveTransaction(async transaction=>{
  const ref=archiveRef(month);
  const [archived,current]=await Promise.all([transaction.get(ref),transaction.get(refs.tasks)]);
  const items=readItems(archived);
  const original=items.find(task=>task.id===id);
  if(!original)throw Error('This task changed on another device. Reload the archive.');
  const versions={...current.data().archiveMonths};
  versions[month]=(versions[month]??0)+1;
  const changes=difficulty===undefined?{text}:{text,difficulty};
  transaction.set(ref,{items:action==='edit'
   ?items.map(task=>task.id===id?{...task,...changes}:task)
   :items.filter(task=>task.id!==id)});
  const update={archiveMonths:versions};
  if(action==='restore'){
   const active=readItems(current);
   if(active.some(task=>task.id===id))throw Error('This task is already active.');
   update.items=[{...original,done:false,completedAt:null,section:'today'},...active];
  }
  transaction.set(refs.tasks,update,{merge:true});
 });
}
window.addEventListener('beforeunload',event=>{if(savingSections.size||archiveBusy){event.preventDefault();event.returnValue=''}});
document.addEventListener('click',async event=>{
 const anchor=event.target.closest('a[href]');
 if(!anchor||(!savingSections.size&&!archiveBusy)||anchor.target==='_blank'||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
 event.preventDefault();
 if(archiveBusy)return;
 await Promise.all([...savingSections.values()].map(job=>job.promise));
 if(!syncError)location.assign(anchor.href);
});
new MutationObserver(updateControls).observe(document.querySelector('main'),{childList:true,subtree:true});
window.addEventListener('offline',()=>{ready=false;updateControls();updateStatus()});
window.addEventListener('online',()=>{ready=pending.size===0;lastArchiveAttempt='';updateControls();updateStatus();window.todoCloudArchiveDue?.()});
document.addEventListener('click',e=>{if(allowed&&ready)return;if(e.target.closest('#cloud-bar'))return;if(e.target.closest('.check,.icon,.christmas-edit,.drag-handle')){e.preventDefault();e.stopImmediatePropagation()}},true);
document.addEventListener('submit',e=>{if(!allowed||!ready){e.preventDefault();e.stopImmediatePropagation()}},true);
for(const type of ['pointerdown','keydown'])document.addEventListener(type,e=>{if(!allowed||!ready){if(e.target.closest('.drag-handle,.check,.icon,.christmas-edit')){e.preventDefault();e.stopImmediatePropagation()}}},true);
if(writableSite){
login.onclick=()=>signInWithPopup(auth,new GoogleAuthProvider()).catch(e=>setStatus('Sign-in failed: '+e.message));
logout.onclick=()=>signOut(auth);
onAuthStateChanged(auth,user=>{
 allowed=!!user&&user.email?.toLowerCase()===owner;
 lastArchiveAttempt='';
 window.todoCloudArchiveDue?.();
 updateStatus();
 updateControls();
});
}else{
 setStatus('Shared tasks — view only.');
}
for(const [key,section] of Object.entries(sections)){
 onSnapshot(refs[key],{includeMetadataChanges:true},snapshot=>{
   // Ignore optimistic writes and cached initial results; Firebase is authoritative.
   if(snapshot.metadata.hasPendingWrites)return;
   if(snapshot.metadata.fromCache){ready=false;pending.add(key);updateControls();updateStatus();return}
   const items=snapshot.exists()?snapshot.data().items:JSON.parse(JSON.stringify(section.initialItems??[]));
   if(!Array.isArray(items)){ready=false;pending.add(key);syncError='Invalid shared task data in Firebase.';updateControls();updateStatus();return}
   confirmed[key]=JSON.parse(JSON.stringify(items));
   snapshotVersions[key]=(snapshotVersions[key]||0)+1;
   // Rendering a cloud snapshot must never trigger another write.
   ready=false;
   if(!savingSections.has(key))section.apply(items);
   pending.delete(key);
   ready=pending.size===0&&navigator.onLine;
   if(key==='tasks'){
    const nextArchiveState=snapshot.data()?.archiveMonths??{};
    if(fingerprint(nextArchiveState)!==fingerprint(archiveState)){
     archiveState=nextArchiveState;
     window.todoCloudArchiveChanged?.();
    }
   }
   syncError='';updateControls();updateStatus();
   window.todoCloudArchiveDue?.();
 },e=>{syncError='Firestore unavailable: '+e.message;ready=false;pending.add(key);updateControls();updateStatus()});
}
updateControls();
