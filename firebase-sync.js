import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth,GoogleAuthProvider,signInWithPopup,reauthenticateWithPopup,onAuthStateChanged,signOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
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

const footer=document.querySelector('.page-footer');
const status=footer.querySelector('#firebase-status');
const footerLogin=footer.querySelector('#todo-sign-in');
const login=footerLogin.querySelector('a')??footerLogin;
const footerLogout=footer.querySelector('#todo-sign-out');
const logout=footerLogout.querySelector('a')??footerLogout;
const googleAction=footer.querySelector('#google-tasks-action');
const googleStatus=footer.querySelector('#google-tasks-status');
const errorStatus=footer.querySelector('#sync-errors');
const errorStorageKey='todos.sync-errors';
let recentErrors=[];
try{
 const stored=JSON.parse(window.localStorage.getItem(errorStorageKey));
 if(Array.isArray(stored))recentErrors=stored.filter(entry=>typeof entry==='string').slice(0,5);
}catch{/* Storage can be disabled. Keep errors visible for this visit. */}
const renderErrors=()=>{
 errorStatus.textContent=recentErrors.length?'Recent sync errors\n'+recentErrors.join('\n'):'';
};
const reportError=(context,error)=>{
 const code=typeof error?.code==='string'?' ['+error.code+']':'';
 const message=context+code+(error?': '+(error.message??String(error)):'');
 if(!recentErrors[0]?.endsWith(' '+message)){
  recentErrors=[new Date().toISOString()+' '+message,...recentErrors].slice(0,5);
  try{window.localStorage.setItem(errorStorageKey,JSON.stringify(recentErrors))}catch{/* Keep the in-memory copy. */}
 }
 renderErrors();
 return message;
};
window.todoCloudReportError=reportError;
renderErrors();
let googleBusy=false,googleToken;
const setGoogleStatus=message=>{if(googleStatus)googleStatus.textContent=message};
if(!writableSite){
 const style=document.createElement('style');
 style.textContent='form.add,.drag-handle,.icon,.christmas-edit,.clear{display:none!important}.check:disabled{cursor:default;pointer-events:none}';
 document.head.append(style);
 document.querySelectorAll('.empty').forEach(el=>{el.textContent='Nothing here yet.'});
}
const setStatus=message=>{status.textContent=message};
function updateControls(){
 footerLogin.hidden=!writableSite||allowed;
 footerLogout.hidden=!writableSite||!allowed;
 if(googleAction)googleAction.hidden=!writableSite||!allowed;
 logout.setAttribute('aria-disabled',String(googleBusy));
 googleAction?.querySelector('a').setAttribute('aria-disabled',String(googleBusy||!ready||archiveBusy));
 document.querySelector('main').inert=!ready||archiveBusy;
 document.querySelectorAll('input,form select,form button,.check,.drag-handle,.icon,.christmas-edit').forEach(el=>{el.disabled=!allowed||!ready});
}
function updateStatus(){
 if(!navigator.onLine)setStatus('Offline — reconnect to edit shared tasks.');
 else if(!ready)setStatus('Loading shared tasks from Firebase…');
 else if(saves)setStatus('Saving to Firebase…');
 else if(allowed)setStatus('');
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
   syncError=reportError('Could not save to Firebase',e);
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
   syncError=reportError('Could not update archive',error);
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
const googleTaskContent=item=>[item.title.trim(),item.notes??'',item.due?.slice(0,10)??''];

 });
}
const googleTasksUrl='https://tasks.googleapis.com/tasks/v1/lists/@default/tasks';
const googleTasksScope='https://www.googleapis.com/auth/tasks';

const googleTaskContent=item=>[item.title.trim(),item.notes??'',item.due?.slice(0,10)??''];

async function syncGoogleTasks(){
 googleBusy=true;updateControls();
 setGoogleStatus('Connecting to Google Tasks…');
 let added=0;
 try{
  const user=auth.currentUser;
  if(!googleToken||Date.now()>=googleToken.expiresAt){
   const provider=new GoogleAuthProvider();
   provider.addScope(googleTasksScope);
   provider.setCustomParameters({login_hint:owner});
   const result=await reauthenticateWithPopup(user,provider);
   const token=GoogleAuthProvider.credentialFromResult(result)?.accessToken;
   if(!token)throw Error('Google did not grant access to Tasks.');
   googleToken={token,expiresAt:Date.now()+45*60*1000};
  }
  const headers={Authorization:'Bearer '+googleToken.token};
  const items=[];
  let pageToken;
  do{
   const query=new URLSearchParams({maxResults:'100',showCompleted:'true',showHidden:'true'});
   if(pageToken)query.set('pageToken',pageToken);
   const response=await fetch(googleTasksUrl+'?'+query,{headers});
   if(!response.ok)throw await googleTasksError(response);
   const page=await response.json();
   items.push(...(page.items??[]));
   pageToken=page.nextPageToken;
  }while(pageToken);

  // Leave task hierarchies and linked items in Google, where their structure is preserved.
  const parents=new Set(items.map(item=>item.parent));
  const open=items.filter(item=>item.status==='needsAction'&&!item.hidden&&!item.deleted);
  const candidates=open.filter(item=>item.id&&item.etag&&item.title?.trim()&&
   !item.parent&&!parents.has(item.id)&&!item.links?.length&&!item.assignmentInfo);
  const skipped=open.length-candidates.length;
  if(!candidates.length){
   setGoogleStatus(skipped?'No eligible Google Tasks. '+skipped+' stayed in Google.':'No open tasks in your default Google Tasks list.');
   return;
  }

  setGoogleStatus('Saving Google Tasks to Today…');
  // Wait for this device's pending edits before merging into the latest server list.
  while(savingSections.has('tasks'))await savingSections.get('tasks').promise;
  if(!window.todoCloudCanEdit()||auth.currentUser?.uid!==user.uid)throw Error('Reconnect to Todo and try again.');
  archiveBusy=true;updateControls();
  let saved;
  try{
   const createdAt=new Date().toISOString();
   saved=await runTransaction(db,async transaction=>{
    const current=await transaction.get(refs.tasks);
    const active=readItems(current);
    const activeById=new Map(active.map(task=>[task.id,task]));
    const imports={...current.data()?.googleTaskImports};
    const newTasks=[];
    const removable=[];
    for(const item of candidates){
     const id='google-'+encodeURIComponent(item.id);
     const [text,googleTaskNotes,googleTaskDue]=googleTaskContent(item);
     const existing=activeById.get(id);
     if(!Object.hasOwn(imports,id)){
      newTasks.push({
       id,text,difficulty:1,section:'today',done:false,createdAt,completedAt:null,googleTaskNotes,googleTaskDue
      });
      imports[id]=item.etag;
     }
     const contentSaved=existing&&existing.text===text&&
      (existing.googleTaskNotes??'')===googleTaskNotes&&(existing.googleTaskDue??'')===googleTaskDue;
     if(imports[id]===item.etag||contentSaved)removable.push(item);
    }
    if(newTasks.length)transaction.set(refs.tasks,{
     items:[...newTasks,...active],googleTaskImports:imports,updatedAt:createdAt
    },{merge:true});
    return {added:newTasks.length,removable};
   });
  }finally{
   archiveBusy=false;updateControls();
  }

  added=saved.added;
  let changed=candidates.length-saved.removable.length;
  let remaining=0,firstFailure='';
  setGoogleStatus('Removing saved tasks from Google…');
  for(const item of saved.removable){
   if(auth.currentUser?.uid!==user.uid)throw Error('Sign in again before finishing the import.');
   try{
    const url=googleTasksUrl+'/'+encodeURIComponent(item.id);
    const current=await fetch(url,{headers});
    if(current.status===404||current.status===410)continue;
    if(!current.ok)throw await googleTasksError(current);
    const latest=await current.json();
    if(latest.deleted)continue;
    if(latest.status!=='needsAction'||latest.hidden||latest.parent||latest.links?.length||
      latest.assignmentInfo||latest.updated!==item.updated||
      fingerprint(googleTaskContent(latest))!==fingerprint(googleTaskContent(item))){
     changed++;
     continue;
    }
    // The single-task response supplies the ETag for the delete precondition.
    const deleted=await fetch(url,{method:'DELETE',headers:{...headers,'If-Match':latest.etag}});
    if(!deleted.ok&&deleted.status!==404&&deleted.status!==410)throw await googleTasksError(deleted);
   }catch(error){
    if(error.status===401)throw error;
    remaining++;
    firstFailure||=error.message;
   }
  }
  if(remaining)reportError(remaining+' tasks could not be removed from Google',firstFailure);
  const summary=added?added+' added to Today.':'No new tasks added.';
  setGoogleStatus([summary,remaining&&remaining+' could not be removed from Google. '+firstFailure,changed&&changed+' changed in Google and were kept there.',skipped&&skipped+' were skipped.'].filter(Boolean).join(' '));
 }catch(error){
  setGoogleStatus((added?added+' added to Today. ':'')+reportError('Google Tasks sync failed',error));
 }finally{
  googleBusy=false;updateControls();
 }
}

async function googleTasksError(response){
 if(response.status===401)googleToken=undefined;
 const body=await response.json().catch(()=>({}));
 const error=Error(response.status===401?'Google access expired. Click sync google tasks again.':body.error?.message??'Google Tasks returned HTTP '+response.status+'.');
 error.status=response.status;
 return error;
}

window.addEventListener('beforeunload',event=>{if(savingSections.size||archiveBusy||googleBusy){event.preventDefault();event.returnValue=''}});
document.addEventListener('click',async event=>{
 const anchor=event.target.closest('a[href]');
 if(event.defaultPrevented||!anchor||(!savingSections.size&&!archiveBusy)||anchor.target==='_blank'||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
 event.preventDefault();
 if(archiveBusy)return;
 await Promise.all([...savingSections.values()].map(job=>job.promise));
 if(!syncError)location.assign(anchor.href);
});
new MutationObserver(updateControls).observe(document.querySelector('main'),{childList:true,subtree:true});
window.addEventListener('offline',()=>{ready=false;updateControls();updateStatus()});
window.addEventListener('online',()=>{ready=pending.size===0;lastArchiveAttempt='';updateControls();updateStatus();window.todoCloudArchiveDue?.()});
document.addEventListener('click',e=>{if(allowed&&ready)return;if(e.target.closest('.check,.icon,.christmas-edit,.drag-handle')){e.preventDefault();e.stopImmediatePropagation()}},true);
document.addEventListener('submit',e=>{if(!allowed||!ready){e.preventDefault();e.stopImmediatePropagation()}},true);
for(const type of ['pointerdown','keydown'])document.addEventListener(type,e=>{if(!allowed||!ready){if(e.target.closest('.drag-handle,.check,.icon,.christmas-edit')){e.preventDefault();e.stopImmediatePropagation()}}},true);
if(writableSite){
login.onclick=async event=>{
 event.preventDefault();
 try{await signInWithPopup(auth,new GoogleAuthProvider())}catch(error){reportError('Sign-in failed',error)}
};
logout.onclick=async event=>{
 event.preventDefault();
 if(googleBusy)return;
 await Promise.all([...savingSections.values()].map(job=>job.promise));
 if(archiveBusy)return;
 try{await signOut(auth)}catch(error){reportError('Sign-out failed',error)}
};
if(googleAction)googleAction.querySelector('a').onclick=event=>{
 event.preventDefault();
 if(googleBusy)return;
 if(window.todoCloudCanEdit())return syncGoogleTasks();
 setGoogleStatus('Wait for Todo to connect before syncing.');
};
onAuthStateChanged(auth,user=>{
 allowed=!!user&&user.email?.toLowerCase()===owner;
 if(!allowed){googleToken=undefined;setGoogleStatus('')}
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
   if(!Array.isArray(items)){ready=false;pending.add(key);syncError=reportError('Invalid shared task data in Firebase.');updateControls();updateStatus();return}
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
 },e=>{syncError=reportError('Firestore unavailable',e);ready=false;pending.add(key);updateControls();updateStatus()});
}
updateControls();
