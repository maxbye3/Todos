import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth,GoogleAuthProvider,signInWithPopup,onAuthStateChanged,signOut} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {getFirestore,doc,setDoc,onSnapshot} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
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
let saves=0,syncError='';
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
 document.querySelector('main').inert=!ready;
 document.querySelectorAll('input,form button,.check,.drag-handle,.icon,.christmas-edit').forEach(el=>{if(!el.closest('#cloud-bar'))el.disabled=!allowed||!ready});
}
function updateStatus(){
 if(syncError)setStatus(syncError);
 else if(!navigator.onLine)setStatus('Offline — reconnect to edit shared tasks.');
 else if(!ready)setStatus('Loading shared tasks from Firebase…');
 else if(saves)setStatus('Saving to Firebase…');
 else if(allowed)setStatus('All changes saved to Firebase.');
 else setStatus(writableSite?'Shared tasks — sign in to edit.':'Shared tasks — view only.');
}
window.todoCloudCanEdit=()=>writableSite&&allowed&&ready&&navigator.onLine;
window.todoCloudSave=async(section,value)=>{
 if(!window.todoCloudCanEdit())return;
 saves++;syncError='';updateStatus();
 try{
  await setDoc(refs[section],{items:JSON.parse(JSON.stringify(value)),updatedAt:new Date().toISOString()});
 }catch(e){
  // A rejected write must not leave a device-only version visible.
  const wasReady=ready;ready=false;
  if(confirmed[section])sections[section].apply(JSON.parse(JSON.stringify(confirmed[section])));
  ready=wasReady;
  syncError='Could not save to Firebase: '+e.message;
 }finally{saves--;updateControls();updateStatus()}
};
new MutationObserver(updateControls).observe(document.querySelector('main'),{childList:true,subtree:true});
window.addEventListener('offline',()=>{ready=false;updateControls();updateStatus()});
window.addEventListener('online',()=>{ready=pending.size===0;updateControls();updateStatus()});
document.addEventListener('click',e=>{if(allowed&&ready)return;if(e.target.closest('#cloud-bar'))return;if(e.target.closest('.check,.icon,.christmas-edit,.drag-handle')){e.preventDefault();e.stopImmediatePropagation()}},true);
document.addEventListener('submit',e=>{if(!allowed||!ready){e.preventDefault();e.stopImmediatePropagation()}},true);
for(const type of ['pointerdown','keydown'])document.addEventListener(type,e=>{if(!allowed||!ready){if(e.target.closest('.drag-handle,.check,.icon,.christmas-edit')){e.preventDefault();e.stopImmediatePropagation()}}},true);
if(writableSite){
login.onclick=()=>signInWithPopup(auth,new GoogleAuthProvider()).catch(e=>setStatus('Sign-in failed: '+e.message));
logout.onclick=()=>signOut(auth);
onAuthStateChanged(auth,user=>{
 allowed=!!user&&user.email?.toLowerCase()===owner;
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
   // Rendering a cloud snapshot must never trigger another write.
   ready=false;
   section.apply(items);
   pending.delete(key);
   ready=pending.size===0&&navigator.onLine;
   syncError='';updateControls();updateStatus();
 },e=>{syncError='Firestore unavailable: '+e.message;ready=false;pending.add(key);updateControls();updateStatus()});
}
updateControls();
