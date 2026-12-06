/* =======================================================================
   Dr. Francisco L. Calingasan Memorial Colleges Foundation Inc. — Portal
   Single-file app: client-side UI backed by a Supabase table (app_state)
   holding the whole DB as one JSON blob — see SUPABASE_SETUP.sql
   ======================================================================= */

const SCHOOL_NAME = "Dr. Francisco L. Calingasan Memorial Colleges Foundation Inc.";
const DB_KEY = "DFLC_school_db_v1";
const SCHOOL_LOGO_SRC = "LOGO.jpg";
const EDU_LEVELS = ['Elementary', 'Junior High School', 'Senior High School', 'College'];
const GRADE_OPTIONS = {
  'Elementary': ['Grade 1','Grade 2','Grade 3','Grade 4','Grade 5','Grade 6'],
  'Junior High School': ['Grade 7','Grade 8','Grade 9','Grade 10'],
  'Senior High School': ['Grade 11','Grade 12'],
  'College': ['1st Year','2nd Year','3rd Year','4th Year'],
};
const STUDENT_TYPE_LEVELS = ['Senior High School', 'College']; // levels that track Regular / Irregular
const SCHOOL_DAYS = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

const SUPABASE_URL = "https://wcowyknjsjellpcubsam.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_FYjHNYr3EUAnJeV03Ibu9g_f4BmX7EX";
const APP_STATE_TABLE = "app_state"; // single row/column JSON store, see SQL setup notes

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

let toastTimer = null;
let state = {
  currentUser: null,
  loginRole: 'admin',
  loginError: '',
  view: 'login',
  adminTab: 'overview',
  adminClassLevel: 'All',
  adminScheduleClassId: null,
  teacherTab: 'roster',
  studentTab: 'overview',
  selectedClassId: null,
  selectedClassSubjectId: null,
  selectedStudentSubjectId: null,
  modal: null,
  sidebarOpen: false,
  toast: null,
};

function uid(prefix){ return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2,7); }
function lrnExists(lrn, exceptUserId){
  return db.users.some(user=>user.id!==exceptUserId && String(user.lrn||'')===String(lrn));
}
function generateUniqueLrn(exceptUserId){
  let lrn = '';
  do{
    lrn = String(Math.floor(100000000000 + Math.random() * 900000000000));
  }while(lrnExists(lrn, exceptUserId));
  return lrn;
}
function ensureStudentLrns(){
  db.users.filter(user=>user.role==='student' && !user.lrn).forEach(user=>{
    user.lrn = generateUniqueLrn(user.id);
  });
}

function defaultDB(){
  return {
    users: [
      { id: uid('u'), role:'admin', username:'123', email:'123', password:'123', name:'ADMIN' },
    ],
    classes: [],
    subjects: [],
    classSubjects: [],
    materials: [],
    attendance: [],
    grades: [],
    behavior: [],
    messages: [],
    submissions: [],
    schedules: [],
  };
}

async function loadDB(){
  try{
    const { data, error } = await supabaseClient
      .from(APP_STATE_TABLE)
      .select('value')
      .eq('key', DB_KEY)
      .maybeSingle();
    if(error) throw error;
    if(data && data.value){ db = normalizeDB(data.value); ensureStudentLrns(); await saveDB(); return; }
  }catch(e){
    console.error('loadDB (supabase) failed, falling back to local copy', e);
    try{
      const cached = localStorage.getItem(DB_KEY);
      if(cached){ db = normalizeDB(JSON.parse(cached)); ensureStudentLrns(); return; }
    }catch(e2){ /* ignore */ }
  }
  db = defaultDB();
  await saveDB();
}
function normalizeDB(data){
  data.users = Array.isArray(data.users) ? data.users : [];
  data.classes = Array.isArray(data.classes) ? data.classes : [];
  data.materials = Array.isArray(data.materials) ? data.materials : [];
  data.attendance = Array.isArray(data.attendance) ? data.attendance : [];
  data.grades = Array.isArray(data.grades) ? data.grades : [];
  data.behavior = Array.isArray(data.behavior) ? data.behavior : [];
  data.messages = Array.isArray(data.messages) ? data.messages : [];
  data.subjects = Array.isArray(data.subjects) ? data.subjects : [];
  data.classSubjects = Array.isArray(data.classSubjects) ? data.classSubjects : [];
  data.submissions = Array.isArray(data.submissions) ? data.submissions : [];
  data.schedules = Array.isArray(data.schedules) ? data.schedules : [];
  data.classes.forEach(cls=>{ if(!EDU_LEVELS.includes(cls.level)) cls.level = inferLevelFromGrade(cls.grade); });
  const exampleUsernames = new Set(['teacher1','teacher2','student1','student2','student3','student4']);
  const removedUserIds = new Set(data.users.filter(user=>exampleUsernames.has(user.username)).map(user=>user.id));
  data.users = data.users.filter(user=>!exampleUsernames.has(user.username));
  const removedClassIds = new Set(data.classes.filter(cls=>(cls.grade==='Grade 1' && ['Section 1 - Faith','Section 2 - Hope'].includes(cls.section)) || (cls.grade==='College' && cls.section==='BE1101') || removedUserIds.has(cls.teacherId)).map(cls=>cls.id));
  data.classes = data.classes.filter(cls=>!removedClassIds.has(cls.id));
  data.users.forEach(user=>{ if(removedClassIds.has(user.classId)) user.classId = ''; });
  const removedClassSubjectIds = new Set(data.classSubjects.filter(cs=>removedClassIds.has(cs.classId) || removedUserIds.has(cs.teacherId)).map(cs=>cs.id));
  data.classSubjects = data.classSubjects.filter(cs=>!removedClassSubjectIds.has(cs.id));
  const removedMaterialIds = new Set(data.materials.filter(material=>removedClassIds.has(material.classId) || removedClassSubjectIds.has(material.classSubjectId)).map(material=>material.id));
  data.materials = data.materials.filter(material=>!removedMaterialIds.has(material.id));
  data.attendance = data.attendance.filter(record=>!removedClassIds.has(record.classId));
  data.grades = data.grades.filter(grade=>!removedClassIds.has(grade.classId) && !removedUserIds.has(grade.studentId) && !removedMaterialIds.has(grade.materialId));
  data.behavior = data.behavior.filter(entry=>!removedClassIds.has(entry.classId) && !removedUserIds.has(entry.studentId));
  data.submissions = data.submissions.filter(sub=>!removedUserIds.has(sub.studentId) && !removedMaterialIds.has(sub.materialId));
  data.schedules = data.schedules.filter(sch=>!removedClassSubjectIds.has(sch.classSubjectId));
  data.users.forEach(user=>{
    if(!user.email) user.email = user.username || '';
  });

  // --- Safeguard: guarantee the default admin login (123 / 123) always works,
  // even if a previously saved database has different/missing admin credentials.
  let admin = data.users.find(user=>user.role==='admin');
  if(!admin){
    data.users.push({ id: uid('u'), role:'admin', username:'123', email:'123', password:'123', name:'ADMIN' });
  }else{
    admin.username = '123';
    admin.email = '123';
    // Only restore the default password if the admin has none — so a changed admin password sticks.
    if(!admin.password) admin.password = '123';
    if(!admin.name) admin.name = 'ADMIN';
  }
  upgradePasswords(data); // store passwords as salted SHA-256 hashes, never plain text

  return data;
}
async function saveDB(){
  try{
    localStorage.setItem(DB_KEY, JSON.stringify(db)); // quick local fallback/cache
  }catch(e){ /* ignore quota errors */ }
  try{
    const { error } = await supabaseClient
      .from(APP_STATE_TABLE)
      .upsert({ key: DB_KEY, value: db, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if(error) throw error;
  }catch(e){
    console.error('saveDB (supabase) failed — changes only saved locally for now', e);
  }
}
function showToast(msg){
  if(toastTimer) clearTimeout(toastTimer);
  state.toast = msg;
  render();
  toastTimer = setTimeout(()=>{ state.toast = null; toastTimer = null; render(); }, 2400);
}

/* ---------------------- alert sounds (notifications / messages) ---------------------- */
let audioCtx = null;
function unlockAudio(){
  if(!audioCtx){
    try{ audioCtx = new (window.AudioContext || window.webkitAudioContext)(); }catch(e){ /* Web Audio unavailable */ }
  }
  if(audioCtx && audioCtx.state==='suspended') audioCtx.resume().catch(()=>{});
}
// Browsers block audio until the user has interacted with the page at least once;
// this primes the AudioContext on the first click/keypress so later alert sounds can play.
document.addEventListener('click', unlockAudio, { once:true });
document.addEventListener('keydown', unlockAudio, { once:true });

function playTone(freq, duration, delay, type){
  if(!audioCtx) return;
  setTimeout(()=>{
    try{
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type || 'sine';
      osc.frequency.value = freq;
      const now = audioCtx.currentTime;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.22, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.03);
    }catch(e){ /* ignore playback errors */ }
  }, delay || 0);
}
// Bell = a bright two-note chime (higher pitch)
function playNotificationSound(){ unlockAudio(); playTone(880, 0.14, 0); playTone(1318.5, 0.16, 130); }
// Message = a softer double "ping" (lower pitch, same note twice)
function playMessageSound(){ unlockAudio(); playTone(587.33, 0.12, 0); playTone(587.33, 0.12, 160); }
// A toast that doesn't go through the normal render() cycle — a background poll
// firing this mid-typing shouldn't blow away whatever else is on screen. Also
// covers browsers that block the chime (autoplay policy) until a real click
// happens, so an update is never silent *and* invisible at the same time.
function showLiveToast(msg){
  const existing = document.querySelector('.toast.toast-live');
  if(existing) existing.remove();
  const t = document.createElement('div');
  t.className = 'toast toast-live';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(()=>{ if(t.parentNode) t.remove(); }, 3400);
}

let alertPollTimer = null;
let knownNotificationIds = new Set();
let knownMessageIds = new Set();
// Establish which items are already unread *before* we start listening, so we
// only ever play a sound for things that appear after the user is logged in —
// not for the backlog that was already sitting there.
function primeAlertBaseline(){
  const user = state.currentUser;
  if(!user){ knownNotificationIds = new Set(); knownMessageIds = new Set(); return; }
  knownNotificationIds = new Set(unreadNotificationsForUser(user, state.view).map(item=>item.id));
  knownMessageIds = new Set(unreadMessagesForUser(user).map(item=>item.id));
}
// Update just the bell/message badges in place, without a full render(), so a
// background poll never wipes out something the user is in the middle of typing.
function updateAlertBadgesInPlace(){
  const user = state.currentUser;
  if(!user) return;
  const bellBtn = document.querySelector('[data-open-account-modal="notifications"]');
  const msgBtn = document.querySelector('[data-open-account-modal="messages"]');
  const notifCount = unreadNotificationsForUser(user, state.view).length;
  const msgCount = unreadMessagesForUser(user).length;
  if(bellBtn) bellBtn.innerHTML = `&#128276;${notifCount ? `<span class="notification-count">${notifCount}</span>` : ''}`;
  if(msgBtn) msgBtn.innerHTML = `&#128172;${msgCount ? `<span class="notification-count">${msgCount}</span>` : ''}`;
}
async function pollForUpdates(){
  if(!state.currentUser || state.view==='login') return;
  try{
    const { data, error } = await supabaseClient
      .from(APP_STATE_TABLE)
      .select('value')
      .eq('key', DB_KEY)
      .maybeSingle();
    if(error || !data || !data.value) return;
    db = normalizeDB(data.value);
    try{ localStorage.setItem(DB_KEY, JSON.stringify(db)); }catch(e){ /* ignore quota errors */ }
    const freshUser = getUser(state.currentUser.id);
    if(!freshUser) return; // account may have been removed
    state.currentUser = freshUser;
    const notifs = unreadNotificationsForUser(freshUser, state.view);
    const msgs = unreadMessagesForUser(freshUser);
    const newNotifs = notifs.filter(item=>!knownNotificationIds.has(item.id));
    const newMsgs = msgs.filter(item=>!knownMessageIds.has(item.id));
    if(newNotifs.length){
      playNotificationSound();
      showLiveToast(newNotifs.length===1 ? newNotifs[0].title : `${newNotifs.length} new notifications`);
    }
    if(newMsgs.length){
      playMessageSound();
      const sender = getUser(newMsgs[0].fromId);
      showLiveToast(newMsgs.length===1 ? `New message from ${sender ? sender.name : 'someone'}` : `${newMsgs.length} new messages`);
    }
    knownNotificationIds = new Set(notifs.map(item=>item.id));
    knownMessageIds = new Set(msgs.map(item=>item.id));
    updateAlertBadgesInPlace();
    refreshOpenThreadInPlace();
    refreshDashboardIfIdle();
  }catch(e){ console.error('pollForUpdates failed', e); }
}
// If a chat thread is open when a poll pulls in fresh data, append any new
// messages that arrived so the conversation updates live — without touching
// whatever the user currently has typed in the reply box.
async function refreshOpenThreadInPlace(){
  if(!state.modal || state.modal.type!=='messages') return;
  const payload = state.modal.payload || {};
  if(payload.mode!=='thread' || !payload.otherId) return;
  const threadEl = document.getElementById('message-thread');
  if(!threadEl) return;
  const user = state.currentUser;
  const wasNearBottom = threadEl.scrollHeight - threadEl.scrollTop - threadEl.clientHeight < 80;
  const thread = conversationMessages(user.id, payload.otherId);
  threadEl.innerHTML = thread.length ? thread.map(msg=>{
    const mine = msg.fromId===user.id;
    return `<div class="bubble-row ${mine?'bubble-row-mine':''}">
      <div class="bubble ${mine?'bubble-mine':'bubble-theirs'}">
        ${msg.body ? `<div class="bubble-text">${esc(msg.body).replace(/\n/g,'<br>')}</div>` : ''}
        ${messageAttachmentHtml(msg)}
        <div class="bubble-time">${fmtMessageTime(msg.sentAt)}</div>
      </div>
    </div>`;
  }).join('') : '<div class="empty"><div class="glyph">&#128172;</div>Say hello — no messages yet.</div>';
  if(wasNearBottom) threadEl.scrollTop = threadEl.scrollHeight;
  await markConversationRead(payload.otherId);
}
function startAlertPolling(){
  if(alertPollTimer) clearInterval(alertPollTimer);
  primeAlertBaseline();
  alertPollTimer = setInterval(pollForUpdates, 20000);
  startRealtime();
}
function stopAlertPolling(){
  if(alertPollTimer) clearInterval(alertPollTimer);
  alertPollTimer = null;
  stopRealtime();
}

/* ---------------------- helpers ---------------------- */
function esc(str){ return (str===undefined||str===null) ? '' : String(str).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function classLabel(cls){ if(!cls) return '—'; const type = cls.studentType ? ` (${cls.studentType})` : ''; return `${cls.grade} — ${cls.section}${type}`; }
function inferLevelFromGrade(grade){
  const g = String(grade||'').toLowerCase();
  if(g.includes('college') || g.includes('bs') || g.includes('ba')) return 'College';
  if(g.includes('senior high') || /grade\s*1[12]/.test(g)) return 'Senior High School';
  if(g.includes('junior high') || /grade\s*(7|8|9|10)\b/.test(g)) return 'Junior High School';
  return 'Elementary';
}
function classesOfLevel(level){ return db.classes.filter(c=>c.level===level); }
function gradesForLevel(level){ return GRADE_OPTIONS[level] || []; }
function needsStudentType(level){ return STUDENT_TYPE_LEVELS.includes(level); }
function existingSectionsFor(level, grade){
  return Array.from(new Set(
    db.classes
      .filter(c=>c.level===level && (!grade || c.grade===grade))
      .map(c=>c.section)
      .filter(Boolean)
  )).sort();
}
function populateGradeOptionsForLevel(selectEl, level, selectedGrade){
  const grades = gradesForLevel(level);
  if(!level || !grades.length){ selectEl.innerHTML = '<option value="">— Choose a level first —</option>'; return; }
  selectEl.innerHTML = '<option value="">— Choose grade/year —</option>' +
    grades.map(g=>`<option value="${esc(g)}" ${g===selectedGrade?'selected':''}>${esc(g)}</option>`).join('');
}
function populateSectionDatalist(datalistEl, level, grade){
  if(!datalistEl) return;
  datalistEl.innerHTML = existingSectionsFor(level, grade).map(s=>`<option value="${esc(s)}"></option>`).join('');
}
function populateClassOptionsForLevel(selectEl, level, selectedClassId){
  if(!level){ selectEl.innerHTML = '<option value="">— Choose a level first —</option>'; return; }
  const classes = classesOfLevel(level);
  selectEl.innerHTML = '<option value="">— Not yet enrolled —</option>' +
    classes.map(c=>`<option value="${c.id}" ${c.id===selectedClassId?'selected':''}>${esc(classLabel(c))}</option>`).join('');
}
function getClass(id){ return db.classes.find(c=>c.id===id); }
function getUser(id){ return db.users.find(u=>u.id===id); }
function getSubject(id){ return db.subjects.find(s=>s.id===id); }
function getClassSubject(id){ return db.classSubjects.find(cs=>cs.id===id); }
function subjectAssignmentsOfClass(classId){ return db.classSubjects.filter(cs=>cs.classId===classId && getSubject(cs.subjectId)); }
function subjectAssignmentsOfTeacher(teacherId){ return db.classSubjects.filter(cs=>cs.teacherId===teacherId && getSubject(cs.subjectId)); }
function schedulesOfClass(classId){
  const csIds = subjectAssignmentsOfClass(classId).map(cs=>cs.id);
  return db.schedules.filter(s=>csIds.includes(s.classSubjectId));
}
function schedulesOfTeacher(teacherId){
  const csIds = subjectAssignmentsOfTeacher(teacherId).map(cs=>cs.id);
  return db.schedules.filter(s=>csIds.includes(s.classSubjectId));
}
function todayDayName(){ const idx = new Date().getDay()-1; return idx>=0 && idx<SCHOOL_DAYS.length ? SCHOOL_DAYS[idx] : null; }
function fmtTime(t){
  if(!t) return '—';
  const [h,m] = t.split(':').map(Number);
  const period = h>=12 ? 'PM' : 'AM';
  const h12 = ((h+11)%12)+1;
  return `${h12}:${String(m).padStart(2,'0')} ${period}`;
}
function renderWeekGrid(schedules, opts){
  const options = opts || {};
  return `<div class="week-grid">
    ${SCHOOL_DAYS.map(day=>{
      const items = schedules.filter(s=>s.day===day).sort((a,b)=>(a.startTime||'').localeCompare(b.startTime||''));
      return `<div class="week-day-col ${day===todayDayName()?'today':''}">
        <div class="week-day-head">${day}${day===todayDayName()?' <span class="pill pill-gold">Today</span>':''}</div>
        ${items.length ? items.map(s=>{
          const cs = getClassSubject(s.classSubjectId);
          const subject = cs ? getSubject(cs.subjectId) : null;
          const teacher = cs ? getUser(cs.teacherId) : null;
          const cls = cs ? getClass(cs.classId) : null;
          const metaParts = [];
          if(options.showTeacher && teacher) metaParts.push(esc(teacher.name));
          if(options.showClass && cls) metaParts.push(esc(classLabel(cls)));
          if(s.room) metaParts.push('Room '+esc(s.room));
          return `<div class="week-slot">
            <div class="week-slot-time mono">${fmtTime(s.startTime)}–${fmtTime(s.endTime)}</div>
            <div class="week-slot-subject">${esc(subject ? subject.name : 'Unknown subject')}</div>
            ${metaParts.length ? `<div class="week-slot-meta">${metaParts.join(' · ')}</div>` : ''}
            ${options.removable ? `<button type="button" class="week-slot-remove" data-remove-schedule="${s.id}" title="Remove">&times;</button>` : ''}
          </div>`;
        }).join('') : '<div class="week-day-empty">No classes.</div>'}
      </div>`;
    }).join('')}
  </div>`;
}
function classesOfTeacher(teacherId){
  const ids = new Set(subjectAssignmentsOfTeacher(teacherId).map(cs=>cs.classId));
  return db.classes.filter(c=>c.teacherId===teacherId || ids.has(c.id));
}
function studentsOfClass(classId){ return db.users.filter(u=>u.role==='student' && u.classId===classId); }
function materialsOfClass(classId){ return db.materials.filter(m=>m.classId===classId).sort((a,b)=> (b.postedAt||'').localeCompare(a.postedAt||'')); }
function materialsOfClassSubject(classSubjectId){ return db.materials.filter(m=>m.classSubjectId===classSubjectId).sort((a,b)=> (b.postedAt||'').localeCompare(a.postedAt||'')); }
function gradesOf(studentId){ return db.grades.filter(g=>g.studentId===studentId); }
function submissionFor(materialId, studentId){ return db.submissions.find(s=>s.materialId===materialId && s.studentId===studentId); }
function submissionsOfMaterial(materialId){ return db.submissions.filter(s=>s.materialId===materialId); }
 function attendanceOf(studentId, classId, classSubjectId){
   const subjectRecords = db.attendance.filter(a=>a.classId===classId && a.classSubjectId===classSubjectId);
   const records = subjectRecords.length ? subjectRecords : db.attendance.filter(a=>a.classId===classId && !a.classSubjectId);
   return records.map(a=>({date:a.date, status:a.records[studentId]||'—'}));
 }
function behaviorOf(studentId){ return db.behavior.filter(b=>b.studentId===studentId).sort((a,b)=>b.date.localeCompare(a.date)); }
function behaviorPill(type){
  if(type==='Positive') return '<span class="pill pill-success">Positive</span>';
  if(type==='Warning') return '<span class="pill pill-gold">Warning</span>';
  if(type==='Incident') return '<span class="pill pill-danger">Incident</span>';
  return '<span class="pill pill-slate">Note</span>';
}
function fmtDate(d){ if(!d) return '—'; const dt = new Date(d+'T00:00:00'); if(isNaN(dt)) return d; return dt.toLocaleDateString('en-US',{month:'short', day:'numeric', year:'numeric'}); }
function typePill(type){
  const map = {Assignment:'pill-gold', Quiz:'pill-maroon', Project:'pill-slate', Handout:'pill-success'};
  return `<span class="pill ${map[type]||'pill-slate'}">${esc(type)}</span>`;
}
function fileIcon(name, mime){
  const e = (/\.([a-z0-9]+)$/i.exec(name||'')||[])[1]||''; const m = String(mime||'');
  if(m.startsWith('image/') || /^(png|jpe?g|gif|webp|bmp|svg)$/i.test(e)) return '🖼️';
  if(m==='application/pdf' || /^pdf$/i.test(e)) return '📕';
  if(/^docx?$/i.test(e)) return '📘';
  if(/^(xlsx?|csv)$/i.test(e)) return '📗';
  if(/^pptx?$/i.test(e)) return '📙';
  if(m.startsWith('video/')) return '🎬';
  if(m.startsWith('audio/')) return '🎵';
  return '📄';
}
function fmtFileSize(bytes){
  if(bytes===undefined || bytes===null) return '';
  if(bytes < 1024) return bytes + ' B';
  if(bytes < 1024*1024) return (bytes/1024).toFixed(1) + ' KB';
  return (bytes/1024/1024).toFixed(1) + ' MB';
}
function submitWorkBlock(m){
  if(!m.allowOnlineSubmission) return '';
  const sub = submissionFor(m.id, state.currentUser.id);
  return `<div style="margin-top:10px; display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
    ${sub ? `<span class="pill pill-success">Submitted ${fmtDate((sub.submittedAt||'').slice(0,10))}</span>` : ''}
    <button type="button" class="btn ${sub?'btn-ghost':'btn-gold'} btn-sm" data-submit-work="${m.id}">${sub ? 'Update submission' : 'Submit file'}</button>
  </div>`;
}
function attachmentsHtml(material){
  const files = Array.isArray(material.attachments) ? material.attachments : [];
  if(!files.length) return '';
  return `<div class="attachment-list">${files.map(f=>`<a class="attachment-chip" href="${esc(f.dataUrl)}" data-preview data-name="${esc(f.name)}" data-mime="${esc(f.mimeType||'')}" data-size="${f.size||''}" title="View ${esc(f.name)}">${fileIcon(f.name, f.mimeType)} ${esc(f.name)}${f.size!==undefined?` <span>(${fmtFileSize(f.size)})</span>`:''}</a>`).join('')}</div>`;
}

/* ---------------------- school logo ---------------------- */
function schoolLogo(size, className){
  size = size || 110;
  const classes = ['school-logo', className].filter(Boolean).join(' ');
  return `<img class="${classes}" src="${SCHOOL_LOGO_SRC}" style="--logo-size:${size}px;" width="${size}" height="${size}" alt="${esc(SCHOOL_NAME)} seal">`;
}

/* ---------------------- auth ---------------------- */
function attemptLogin(identifier, password){
  const normalized = identifier.toLowerCase();
  const u = db.users.find(x=>(x.username.toLowerCase()===normalized || (x.email||'').toLowerCase()===normalized) && verifyPassword(x.password, password));
  if(!u){ state.loginError = 'Incorrect username or password for this account type.'; render(); return; }
  state.usingDefaultPassword = (u.role==='admin' && password==='123');
  state.currentUser = u;
  state.loginError = '';
  state.view = u.role;
  if(u.role==='teacher'){
    const cls = classesOfTeacher(u.id);
    state.selectedClassId = cls.length ? cls[0].id : null;
    const assignments = state.selectedClassId ? subjectAssignmentsOfClass(state.selectedClassId).filter(cs=>cs.teacherId===u.id) : [];
    state.selectedClassSubjectId = assignments.length ? assignments[0].id : null;
    state.teacherTab = 'overview';
  }
  if(u.role==='admin') state.adminTab = 'overview';
  if(u.role==='student') state.studentTab = 'overview';
  if(u.role==='student') state.selectedStudentSubjectId = null;
  render();
  startAlertPolling();
}
function logout(){
  stopAlertPolling();
  state.currentUser = null; state.view='login'; state.loginError=''; state.sidebarOpen=false;
  render();
}

/* ---------------------- render dispatch ---------------------- */
function render(){
  const existingModal = document.getElementById('modal-bg');
  if(existingModal) existingModal.remove();
  const app = document.getElementById('app');
  const existingToast = document.querySelector('.toast');
  if(existingToast) existingToast.remove();
  if(state.view==='login'){ app.innerHTML = renderLogin(); attachLoginHandlers(); }
  else if(state.view==='admin'){ app.innerHTML = renderShell(renderAdminMain(), 'admin'); attachShellHandlers(); attachAdminHandlers(); }
  else if(state.view==='teacher'){ app.innerHTML = renderShell(renderTeacherMain(), 'teacher'); attachShellHandlers(); attachTeacherHandlers(); }
  else if(state.view==='student'){ app.innerHTML = renderShell(renderStudentMain(), 'student'); attachShellHandlers(); attachStudentHandlers(); }
  if(state.modal){ renderModal(); }
  mountCharts();
  if(state.toast){
    const t = document.createElement('div'); t.className='toast'; t.textContent = state.toast;
    document.body.appendChild(t);
  }
}

/* ======================= LOGIN VIEW ======================= */
function renderLogin(){
  return `
  <div class="login-wrap">
    <div class="login-visual">
      ${schoolLogo(150, 'school-logo-lg')}
      <div class="eyebrow">School Portal</div>
      <h1>${esc(SCHOOL_NAME)}</h1>
      <p>One portal for the registrar's office, the faculty, and every learner — enrollment, class records, attendance, and evaluation, kept in one place.</p>
      <div class="login-features">
        <span>📚 Class work</span><span>📝 Grades</span><span>✅ Attendance</span><span>🗓️ Schedules</span><span>💬 Messages</span>
      </div>
    </div>
    <div class="login-panel">
      <div class="login-card">
        <div class="login-card-logo">${schoolLogo(82)}</div>
        <div class="eyebrow">Sign in</div>
        <h2>Welcome back</h2>
        <div class="sub">Sign in with your username or school email. Your account type will open automatically.</div>
        ${state.loginError ? `<div class="login-error">${esc(state.loginError)}</div>` : ''}
        <form id="login-form">
          <div class="field">
            <label>Username or school email</label>
            <input type="text" id="login-identifier" autocomplete="username" required>
          </div>
          <div class="field">
            <label>Password</label>
            <input type="password" id="login-password" autocomplete="current-password" required>
          </div>
          <button type="submit" class="btn btn-primary">Sign in</button>
        </form>
        </div>
      </div>
    </div>
  </div>`;
}
function attachLoginHandlers(){
  const form = document.getElementById('login-form');
  if(form){
    form.onsubmit = (e)=>{
      e.preventDefault();
      const u = document.getElementById('login-identifier').value.trim();
      const p = document.getElementById('login-password').value;
      attemptLogin(u,p);
    };
  }
}

/* ======================= SHELL (sidebar + main) ======================= */
const NAV_ICON_PATHS = {
  overview:'<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  teachers:'<circle cx="12" cy="7" r="4"/><path d="M4 21v-1a7 7 0 0 1 16 0v1"/><path d="M9 14l3 3 3-3"/>',
  students:'<path d="M22 9L12 4 2 9l10 5 10-5z"/><path d="M6 11v5c3 2.5 9 2.5 12 0v-5"/>',
  classes:'<path d="M3 21V8l9-5 9 5v13"/><path d="M9 21v-6h6v6"/><path d="M3 21h18"/>',
  subjects:'<path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 19.5V21.5"/><path d="M8 7h8M8 11h6"/>',
  schedule:'<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M8 14h2M14 14h2M8 17h2"/>',
  evaluations:'<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>',
  roster:'<circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0"/><circle cx="17.5" cy="9" r="2.5"/><path d="M18 14a5 5 0 0 1 4 5"/>',
  post:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  attendance:'<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M9 15.5l2 2 4-4"/>',
  gradebook:'<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  behavior:'<path d="M12 21s-7-4.4-9.3-9A5.4 5.4 0 0 1 12 6a5.4 5.4 0 0 1 9.3 6C19 16.6 12 21 12 21z"/>',
  grades:'<circle cx="12" cy="9" r="6"/><path d="M8.5 13.5L7 22l5-3 5 3-1.5-8.5"/>',
  work:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
};
function navIcon(key){
  const d = NAV_ICON_PATHS[key] || '<circle cx="12" cy="12" r="8"/>';
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}
function renderShell(mainHTML, role){
  const u = state.currentUser;
  const navItems = {
    admin: [
      ['overview','Overview'],['teachers','Teachers'],['students','Students'],
      ['classes','Classes & Sections'],['subjects','Subjects / Courses'],['schedule','Schedule'],['evaluations','Evaluations'],
    ],
    teacher: [
      ['overview','Overview'],['roster','My Classes'],['post','Post Work'],['attendance','Attendance'],['gradebook','Gradebook'],['behavior','Behavior'],['schedule','Schedule'],
    ],
    student: [
      ['overview','Overview'],['grades','My Grades'],['behavior','Behavior'],['subjects','Subjects / Courses'],['work','Class Work'],['schedule','Schedule'],
    ],
  };
  const activeTab = role==='admin'?state.adminTab: role==='teacher'?state.teacherTab: state.studentTab;
  return `
  <div class="shell">
    <button class="menu-toggle" id="menu-toggle">☰&nbsp; Menu</button>
    <div class="sidebar-backdrop ${state.sidebarOpen?'open':''}" id="sidebar-backdrop"></div>
    <div class="sidebar ${state.sidebarOpen?'open':''}" id="sidebar">
      <div class="sidebar-brand">
        ${schoolLogo(42)}
        <div>
          <div class="name">DFLC Memorial<br>Colleges</div>
          <div class="tag">${role} portal</div>
        </div>
        <button class="sidebar-close" id="sidebar-close" aria-label="Close menu">&times;</button>
      </div>
      <nav>
        <div class="nav-label">Menu</div>
        ${navItems[role].map(([key,label])=>`<button class="nav-item ${activeTab===key?'active':''}" data-nav="${key}"><span class="nav-icon">${navIcon(key)}</span><span>${label}</span></button>`).join('')}
      </nav>
      <div class="sidebar-foot">
        <div class="who">${esc(u.name)}</div>
        <div class="who-role">${role}</div>
        <button class="btn btn-ghost btn-sm" id="logout-btn" style="margin-top:12px; width:100%; color:#F6F1E4; border-color:rgba(246,241,228,0.3);">Sign out</button>
      </div>
    </div>
    <div class="main">
      ${renderAccountTools(role)}
      ${mainHTML}
    </div>
  </div>`;
}
function renderAccountTools(role){
  const u = state.currentUser;
  const notifications = unreadNotificationsForUser(u, role);
  const unreadMsgs = unreadMessagesForUser(u);
  return `<div class="account-tools">
    ${liveIndicatorHtml()}
    <button class="tool-btn" data-open-account-modal="notifications" aria-label="Notifications" title="Notifications">&#128276;${notifications.length ? `<span class="notification-count">${notifications.length}</span>` : ''}</button>
    <button class="tool-btn" data-open-account-modal="messages" aria-label="Messages" title="Messages">&#128172;${unreadMsgs.length ? `<span class="notification-count">${unreadMsgs.length}</span>` : ''}</button>
    <button class="profile-btn" data-open-account-modal="profile" title="Profile">${userAvatar(u)}<span class="profile-name">${esc(u.name)}</span></button>
    <button class="tool-btn settings-btn" data-open-account-modal="settings" aria-label="Account settings" title="Account settings">&#9881;</button>
  </div>`;
}
function initials(name){ return String(name||'?').split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join('').toUpperCase(); }
function userAvatar(user, className){
  const classes = ['avatar', className].filter(Boolean).join(' ');
  if(user && user.photoDataUrl) return `<img class="${classes}" src="${esc(user.photoDataUrl)}" alt="${esc(user.name)} profile picture">`;
  return `<span class="${classes}">${esc(initials(user && user.name))}</span>`;
}
function baseNotificationsForUser(user, role){ // risk alerts are added on top in analytics.js
  if(!user) return [];
  if(role==='admin'){
    const unassigned = db.classes.filter(c=>!c.teacherId);
    const unenrolled = db.users.filter(u=>u.role==='student' && !u.classId);
    const items = [];
    items.push(...unassigned.map(cls=>({
      id:`admin-unassigned-${cls.id}`, title:'Section needs a teacher', body:classLabel(cls), date:cls.createdAt||null,
    })));
    items.push(...unenrolled.map(student=>({
      id:`admin-unenrolled-${student.id}`, title:'Student needs a section', body:student.name, date:student.createdAt||null,
    })));
    return items.sort((a,b)=>(b.date||'').localeCompare(a.date||''));
  }
  if(role==='student'){
    const cls = getClass(user.classId);
    if(!cls) return [];
    return db.materials.filter(m=>m.classId===cls.id && m.dueDate)
      .sort((a,b)=>a.dueDate.localeCompare(b.dueDate))
      .slice(0,8)
      .map(m=>({ id:`student-due-${m.id}`, title:`Due ${fmtDate(m.dueDate)}`, body:m.title, date:m.postedAt||null }));
  }
  // teacher: one dated item per subject assignment, not a single "assigned to N subjects" blob —
  // that way each new assignment is its own notification instead of being swallowed by a stale count.
  const assignments = subjectAssignmentsOfTeacher(user.id);
  return assignments.map(cs=>{
    const subject = db.subjects.find(s=>s.id===cs.subjectId);
    const cls = getClass(cs.classId);
    return { id:`teacher-assignment-${cs.id}`, title:'Teaching assignment', body:`${subject?subject.name:'A subject'} — ${cls?classLabel(cls):'a section'}`, date:cs.createdAt||null };
  }).sort((a,b)=>(b.date||'').localeCompare(a.date||''));
}
function unreadNotificationsForUser(user, role){
  const seen = new Set(user && Array.isArray(user.seenNotificationIds) ? user.seenNotificationIds : []);
  return notificationsForUser(user, role).filter(item=>!seen.has(item.id));
}
async function markNotificationsRead(){
  const user = state.currentUser;
  if(!user) return;
  const ids = notificationsForUser(user, state.view).map(item=>item.id);
  user.seenNotificationIds = Array.from(new Set([...(user.seenNotificationIds||[]), ...ids]));
  await saveDB();
}
function unreadMessagesForUser(user){
  if(!user) return [];
  const read = new Set(Array.isArray(user.readMessageIds) ? user.readMessageIds : []);
  return db.messages.filter(msg=>msg.toId===user.id && !read.has(msg.id));
}
async function markMessagesRead(){
  const user = state.currentUser;
  if(!user) return;
  const ids = db.messages.filter(msg=>msg.toId===user.id).map(msg=>msg.id);
  user.readMessageIds = Array.from(new Set([...(user.readMessageIds||[]), ...ids]));
  await saveDB();
}
// Mark only the messages in one conversation (i.e. from this one other person)
// as read, so opening one thread doesn't clear the unread badge on the rest.
async function markConversationRead(otherId){
  const user = state.currentUser;
  if(!user) return;
  const ids = db.messages.filter(msg=>msg.toId===user.id && msg.fromId===otherId).map(msg=>msg.id);
  if(!ids.length) return;
  user.readMessageIds = Array.from(new Set([...(user.readMessageIds||[]), ...ids]));
  await saveDB();
}
// Every message the user has sent or received, in one conversation thread with
// a given other person, oldest first — this is what makes it read like chat.
function conversationMessages(userId, otherId){
  return db.messages
    .filter(msg=>(msg.fromId===userId && msg.toId===otherId) || (msg.fromId===otherId && msg.toId===userId))
    .sort((a,b)=>(a.sentAt||'').localeCompare(b.sentAt||''));
}
// One row per person the user has ever exchanged messages with, newest activity
// first, each carrying its own unread count — this is the conversation list.
function conversationsForUser(user){
  if(!user) return [];
  const read = new Set(Array.isArray(user.readMessageIds) ? user.readMessageIds : []);
  const byOther = new Map();
  db.messages.forEach(msg=>{
    if(msg.fromId!==user.id && msg.toId!==user.id) return;
    const otherId = msg.fromId===user.id ? msg.toId : msg.fromId;
    if(!byOther.has(otherId)) byOther.set(otherId, []);
    byOther.get(otherId).push(msg);
  });
  const rows = [];
  byOther.forEach((msgs, otherId)=>{
    msgs.sort((a,b)=>(a.sentAt||'').localeCompare(b.sentAt||''));
    const last = msgs[msgs.length-1];
    const unread = msgs.filter(msg=>msg.toId===user.id && !read.has(msg.id)).length;
    rows.push({ otherId, other: getUser(otherId), last, unread });
  });
  rows.sort((a,b)=>(b.last.sentAt||'').localeCompare(a.last.sentAt||''));
  return rows;
}
// The whole app persists as one JSON blob, so sending a message while our local
// copy is stale would overwrite (and silently drop) anything another user saved
// in the meantime — including messages sent *to* us. Pull the latest message
// list from the server and merge it in right before we send, so nothing is lost.
async function mergeLatestMessages(){
  try{
    const { data, error } = await supabaseClient
      .from(APP_STATE_TABLE)
      .select('value')
      .eq('key', DB_KEY)
      .maybeSingle();
    if(error || !data || !data.value || !Array.isArray(data.value.messages)) return;
    const known = new Set(db.messages.map(msg=>msg.id));
    data.value.messages.forEach(msg=>{ if(!known.has(msg.id)){ db.messages.push(msg); known.add(msg.id); } });
  }catch(e){ console.error('mergeLatestMessages failed', e); }
}
function attachShellHandlers(){
  const mt = document.getElementById('menu-toggle');
  if(mt) mt.onclick = ()=>{ state.sidebarOpen = !state.sidebarOpen; render(); };
  const sc = document.getElementById('sidebar-close');
  if(sc) sc.onclick = ()=>{ state.sidebarOpen = false; render(); };
  const bd = document.getElementById('sidebar-backdrop');
  if(bd) bd.onclick = ()=>{ state.sidebarOpen = false; render(); };
  const lo = document.getElementById('logout-btn');
  if(lo) lo.onclick = logout;
  document.querySelectorAll('[data-nav]').forEach(btn=>{
    btn.onclick = ()=>{
      const key = btn.dataset.nav;
      if(state.view==='admin') state.adminTab = key;
      if(state.view==='teacher') state.teacherTab = key;
      if(state.view==='student') state.studentTab = key;
      state.sidebarOpen = false;
      render();
    };
  });
  document.querySelectorAll('[data-open-account-modal]').forEach(btn=>btn.onclick=()=>openModal(btn.dataset.openAccountModal));
}

/* ======================= ADMIN ======================= */
function renderAdminMain(){
  const tab = state.adminTab;
  let body = '';
  if(tab==='overview') body = renderAdminOverview();
  else if(tab==='teachers') body = renderAdminTeachers();
  else if(tab==='students') body = renderAdminStudents();
  else if(tab==='classes') body = renderAdminClasses();
  else if(tab==='subjects') body = renderAdminSubjects();
  else if(tab==='schedule') body = renderAdminSchedule();
  else if(tab==='evaluations') body = renderAdminEvaluations();
  return `
  <div class="topbar">
    <div><h2>${titleFor(tab)}</h2><div class="desc">${descFor(tab)}</div></div>
  </div>
  ${body}`;
}
function titleFor(tab){
  return {overview:'Overview', teachers:'Teachers', students:'Students', classes:'Classes & Sections', subjects:'Subjects / Courses', schedule:'Schedule', evaluations:'Evaluations'}[tab];
}
function descFor(tab){
  return {
    overview:'Registrar snapshot of the school system.',
    teachers:'Create teacher accounts and assign the grade & section each one handles.',
    students:'Create student accounts and enroll them into a section.',
    classes:'Open grade levels and sections, and see who is assigned to each.',
    subjects:'Create the subjects or courses that teachers will teach and students will see.',
    schedule:'Set the Monday–Saturday class schedule for each section.',
    evaluations:'Review grades and attendance across every class — useful for resolving disputes or errors.',
  }[tab];
}
function renderAdminOverview(){
  const teacherCount = db.users.filter(u=>u.role==='teacher').length;
  const studentCount = db.users.filter(u=>u.role==='student').length;
  const classCount = db.classes.length;
  const materialCount = db.materials.length;
  const unassigned = db.classes.filter(c=>!c.teacherId).length;
  return `
  <div class="grid grid-3" style="margin-bottom:24px;">
    <div class="stat-card"><div class="num mono">${teacherCount}</div><div class="label">Teachers</div></div>
    <div class="stat-card"><div class="num mono">${studentCount}</div><div class="label">Students</div></div>
    <div class="stat-card"><div class="num mono">${classCount}</div><div class="label">Class Sections</div></div>
  </div>
  ${state.usingDefaultPassword ? `<div class="risk-banner warn"><div class="risk-icon">🔒</div><div><b>You're signed in with the default password</b><div>Change it in Account settings (⚙ at the top right) so nobody else can open the admin account.</div></div></div>` : ''}
  ${renderAdminPerformance()}
  <div class="card" style="margin-bottom:20px;">
    <div class="section-title">Class sections at a glance</div>
    <table>
      <thead><tr><th>Grade &amp; Section</th><th>Adviser</th><th>Enrolled</th><th>Work posted</th></tr></thead>
      <tbody>
        ${db.classes.map(c=>{
          const t = getUser(c.teacherId);
          return `<tr>
            <td><b>${classLabel(c)}</b></td>
            <td>${t ? esc(t.name) : '<span class="pill pill-danger">Unassigned</span>'}</td>
            <td>${studentsOfClass(c.id).length}</td>
            <td>${materialsOfClass(c.id).length}</td>
          </tr>`;
        }).join('') || `<tr><td colspan="4" class="empty">No class sections yet.</td></tr>`}
      </tbody>
    </table>
  </div>
  ${unassigned>0 ? `<div class="card" style="border-left:4px solid var(--danger);"><b style="color:var(--danger);">${unassigned} section(s)</b> have no adviser assigned yet — assign one under <i>Classes &amp; Sections</i>.</div>` : ''}
  `;
}
function renderAdminTeachers(){
  const teachers = db.users.filter(u=>u.role==='teacher');
  return `
  <div class="card">
    <div class="section-title">All teacher accounts <button class="btn btn-gold btn-sm" id="add-teacher-btn">+ New teacher account</button></div>
    <table>
      <thead><tr><th>Name</th><th>Username</th><th>Assigned sections</th><th></th></tr></thead>
      <tbody>
        ${teachers.map(t=>{
          const cls = classesOfTeacher(t.id);
          return `<tr>
            <td><b>${esc(t.name)}</b></td>
            <td class="mono">${esc(t.username)}</td>
            <td>${cls.length ? cls.map(c=>`<span class="pill pill-gold" style="margin-right:4px;">${classLabel(c)}</span>`).join('') : '<span class="pill pill-slate">None yet</span>'}</td>
            <td><button class="btn btn-ghost btn-sm" data-edit-user="${t.id}">Edit</button> <button class="btn btn-ghost btn-sm" data-remove-teacher="${t.id}">Remove</button></td>
          </tr>`;
        }).join('') || `<tr><td colspan="4" class="empty">No teacher accounts yet.</td></tr>`}
      </tbody>
    </table>
  </div>`;
}
function renderAdminStudents(){
  const students = db.users.filter(u=>u.role==='student');
  return `
  <div class="card">
    <div class="section-title">All student accounts <button class="btn btn-gold btn-sm" id="add-student-btn">+ New student account</button></div>
    <table>
      <thead><tr><th>Name</th><th>Username</th><th>LRN</th><th>Section</th><th></th></tr></thead>
      <tbody>
        ${students.map(s=>{
          const cls = getClass(s.classId);
          return `<tr>
            <td><b>${esc(s.name)}</b></td>
            <td class="mono">${esc(s.username)}</td>
            <td class="mono">${esc(s.lrn||'—')}</td>
            <td>${cls ? classLabel(cls) : '<span class="pill pill-danger">Not enrolled</span>'}${s.studentType ? ` <span class="pill pill-slate">${esc(s.studentType)}</span>` : ''}</td>
            <td><button class="btn btn-ghost btn-sm" data-edit-user="${s.id}">Edit</button> <button class="btn btn-ghost btn-sm" data-remove-student="${s.id}">Remove</button></td>
          </tr>`;
        }).join('') || `<tr><td colspan="5" class="empty">No student accounts yet.</td></tr>`}
      </tbody>
    </table>
  </div>`;
}
function renderAdminClasses(){
  const activeLevel = state.adminClassLevel || 'All';
  const shownClasses = activeLevel==='All' ? db.classes : classesOfLevel(activeLevel);
  return `
  <div class="card">
    <div class="section-title">Grade levels &amp; sections <button class="btn btn-gold btn-sm" id="add-class-btn">+ New section</button></div>
    <div class="subject-tabs" style="margin-top:0;">
      ${['All', ...EDU_LEVELS].map(lvl=>`<button class="tab-btn ${lvl===activeLevel?'active':''}" data-select-level="${esc(lvl)}">${esc(lvl)}${lvl!=='All' ? ` (${classesOfLevel(lvl).length})` : ''}</button>`).join('')}
    </div>
    <table>
      <thead><tr><th>Level</th><th>Grade &amp; Section</th><th>Adviser</th><th>Subjects and teachers</th><th>Students</th><th></th></tr></thead>
      <tbody>
        ${shownClasses.map(c=>{
          const t = getUser(c.teacherId);
          return `<tr>
            <td><span class="pill pill-gold">${esc(c.level||'—')}</span></td>
            <td><b>${classLabel(c)}</b></td>
            <td>
              <select data-assign-class="${c.id}" style="width:auto; padding:6px 8px; font-size:0.82rem;">
                <option value="">— Unassigned —</option>
                ${db.users.filter(u=>u.role==='teacher').map(t2=>`<option value="${t2.id}" ${t2.id===c.teacherId?'selected':''}>${esc(t2.name)}</option>`).join('')}
              </select>
            </td>
            <td><div class="assignment-list">${subjectAssignmentsOfClass(c.id).map(cs=>{
              const subject = getSubject(cs.subjectId); const teacher = getUser(cs.teacherId);
              return `<div class="assignment-row"><span>${esc(subject.name)}</span><select data-assign-subject-teacher="${cs.id}"><option value="">— Teacher —</option>${db.users.filter(u=>u.role==='teacher').map(t2=>`<option value="${t2.id}" ${t2.id===cs.teacherId?'selected':''}>${esc(t2.name)}</option>`).join('')}</select></div>`;
            }).join('') || '<span class="helper">No subjects assigned</span>'}</div>
              <button class="btn btn-ghost btn-sm" data-assign-subject="${c.id}">+ Add subject</button></td>
            <td>${studentsOfClass(c.id).length}</td>
            <td><button class="btn btn-ghost btn-sm" data-remove-class="${c.id}">Remove</button></td>
          </tr>`;
        }).join('') || `<tr><td colspan="6" class="empty">${activeLevel==='All' ? 'No sections yet — add one to get started.' : `No ${esc(activeLevel)} sections yet.`}</td></tr>`}
      </tbody>
    </table>
  </div>`;
}
function renderAdminSubjects(){
  return `<div class="card">
    <div class="section-title">Portal subjects and courses <button class="btn btn-gold btn-sm" id="add-subject-btn">+ New subject / course</button></div>
    <div class="helper" style="margin-bottom:14px;">Create the names teachers can teach and students can use to organize their work.</div>
    <table><thead><tr><th>Code</th><th>Subject / course name</th><th>Classes assigned</th><th></th></tr></thead>
    <tbody>${db.subjects.map(subject=>`<tr><td class="mono">${esc(subject.code||'—')}</td><td><b>${esc(subject.name)}</b></td><td>${db.classSubjects.filter(cs=>cs.subjectId===subject.id).length}</td><td><button class="btn btn-ghost btn-sm" data-remove-subject="${subject.id}">Remove</button></td></tr>`).join('') || '<tr><td colspan="4" class="empty">No subjects yet.</td></tr>'}</tbody></table>
  </div>`;
}
function renderAdminSchedule(){
  const classes = db.classes;
  if(!classes.length) return `<div class="card empty"><div class="glyph">🗓️</div>Create a class section first, then set its weekly schedule here.</div>`;
  if(!state.adminScheduleClassId || !classes.find(c=>c.id===state.adminScheduleClassId)) state.adminScheduleClassId = classes[0].id;
  const cls = getClass(state.adminScheduleClassId);
  const assignments = subjectAssignmentsOfClass(cls.id);
  return `
  <div class="card" style="margin-bottom:18px;">
    <div class="section-title">Choose a section</div>
    <select id="schedule-class-select" style="max-width:340px;">
      ${classes.map(c=>`<option value="${c.id}" ${c.id===cls.id?'selected':''}>${esc(classLabel(c))}</option>`).join('')}
    </select>
  </div>
  <div class="card">
    <div class="section-title">Weekly schedule — ${classLabel(cls)}${assignments.length ? ` <button class="btn btn-gold btn-sm" id="add-schedule-btn">+ Add schedule slot</button>` : ''}</div>
    ${!assignments.length ? '<div class="empty">Assign subjects to this section first, under Classes &amp; Sections.</div>' : renderWeekGrid(schedulesOfClass(cls.id), {showTeacher:true, removable:true})}
  </div>`;
}
function renderAdminEvaluations(){
  const students = db.users.filter(u=>u.role==='student');
  return `
  <div class="card">
    <div class="section-title">Student evaluation records</div>
    <table>
      <thead><tr><th>Student</th><th>Section</th><th>Work graded</th><th>Average</th><th>Attendance (present)</th><th>Behavior</th></tr></thead>
      <tbody>
        ${students.map(s=>{
          const cls = getClass(s.classId);
          const g = gradesOf(s.id);
          const avg = g.length ? Math.round(100*g.reduce((sum,x)=>sum+(x.score/x.maxScore),0)/g.length) : null;
          const att = attendanceOf(s.id, s.classId);
          const presentCt = att.filter(a=>a.status==='present').length;
          const beh = behaviorOf(s.id);
          const positiveCt = beh.filter(b=>b.type==='Positive').length;
          const flagCt = beh.filter(b=>b.type==='Warning' || b.type==='Incident').length;
          return `<tr>
            <td><b>${esc(s.name)}</b></td>
            <td>${cls?classLabel(cls):'—'}</td>
            <td>${g.length}</td>
            <td>${avg!==null ? `<span class="pill ${avg>=75?'pill-success':'pill-danger'}">${avg}%</span>` : '<span class="pill pill-slate">No data</span>'}</td>
            <td>${att.length ? `${presentCt}/${att.length}` : '—'}</td>
            <td>${beh.length ? `${positiveCt ? `<span class="pill pill-success">${positiveCt} positive</span> ` : ''}${flagCt ? `<span class="pill pill-danger">${flagCt} flagged</span>` : ''}` : '<span class="pill pill-slate">No notes</span>'}</td>
          </tr>`;
        }).join('') || `<tr><td colspan="6" class="empty">No students enrolled yet.</td></tr>`}
      </tbody>
    </table>
  </div>
  <div class="card" style="margin-top:18px;">
    <div class="section-title">Teacher activity</div>
    <table>
      <thead><tr><th>Teacher</th><th>Sections handled</th><th>Work posted</th><th>Scores recorded</th></tr></thead>
      <tbody>
        ${db.users.filter(u=>u.role==='teacher').map(t=>{
          const cls = classesOfTeacher(t.id);
          const clsIds = cls.map(c=>c.id);
          const posted = db.materials.filter(m=>clsIds.includes(m.classId)).length;
          const scored = db.grades.filter(g=>clsIds.includes(g.classId)).length;
          return `<tr><td><b>${esc(t.name)}</b></td><td>${cls.length}</td><td>${posted}</td><td>${scored}</td></tr>`;
        }).join('') || `<tr><td colspan="4" class="empty">No teachers yet.</td></tr>`}
      </tbody>
    </table>
  </div>`;
}
function attachAdminHandlers(){
  const at = document.getElementById('add-teacher-btn'); if(at) at.onclick = ()=>openModal('addTeacher');
  const as = document.getElementById('add-student-btn'); if(as) as.onclick = ()=>openModal('addStudent');
  const ac = document.getElementById('add-class-btn'); if(ac) ac.onclick = ()=>openModal('addClass');
  document.querySelectorAll('[data-select-level]').forEach(b=>b.onclick=()=>{ state.adminClassLevel = b.dataset.selectLevel; render(); });
  const scheduleSel = document.getElementById('schedule-class-select');
  if(scheduleSel) scheduleSel.onchange = ()=>{ state.adminScheduleClassId = scheduleSel.value; render(); };
  const addSchedule = document.getElementById('add-schedule-btn');
  if(addSchedule) addSchedule.onclick = ()=>openModal('addSchedule', {classId: state.adminScheduleClassId});
  document.querySelectorAll('[data-remove-schedule]').forEach(b=>b.onclick=async ()=>{
    if(!confirm('Remove this schedule slot?')) return;
    db.schedules = db.schedules.filter(s=>s.id!==b.dataset.removeSchedule);
    await saveDB(); render();
  });
  const addSubject = document.getElementById('add-subject-btn'); if(addSubject) addSubject.onclick = ()=>openModal('addSubject');
  document.querySelectorAll('[data-edit-user]').forEach(btn=>btn.onclick=()=>openModal('editUser', {userId:btn.dataset.editUser}));
  document.querySelectorAll('[data-remove-teacher]').forEach(b=>b.onclick=async ()=>{
    if(!confirm('Remove this teacher account? Their sections will become unassigned.')) return;
    const id = b.dataset.removeTeacher;
    db.classes.forEach(c=>{ if(c.teacherId===id) c.teacherId=''; });
    db.classSubjects.forEach(cs=>{ if(cs.teacherId===id) cs.teacherId=''; });
    db.users = db.users.filter(u=>u.id!==id);
    await saveDB(); showToast('Teacher account removed.'); render();
  });
  document.querySelectorAll('[data-remove-student]').forEach(b=>b.onclick=async ()=>{
    if(!confirm('Remove this student account? Their records will be deleted.')) return;
    const id = b.dataset.removeStudent;
    db.users = db.users.filter(u=>u.id!==id);
    db.grades = db.grades.filter(g=>g.studentId!==id);
    db.attendance.forEach(a=>{ delete a.records[id]; });
    db.behavior = db.behavior.filter(b=>b.studentId!==id);
    await saveDB(); showToast('Student account removed.'); render();
  });
  document.querySelectorAll('[data-remove-class]').forEach(b=>b.onclick=async ()=>{
    if(!confirm('Remove this section? Enrolled students will need reassignment.')) return;
    const id = b.dataset.removeClass;
    db.classes = db.classes.filter(c=>c.id!==id);
    db.users.forEach(u=>{ if(u.classId===id) u.classId=''; });
    await saveDB(); showToast('Section removed.'); render();
  });
  document.querySelectorAll('[data-assign-class]').forEach(sel=>sel.onchange=async ()=>{
    const cid = sel.dataset.assignClass;
    const c = getClass(cid); c.teacherId = sel.value;
    await saveDB(); showToast('Teacher assignment updated.'); render();
  });
  document.querySelectorAll('[data-assign-subject-teacher]').forEach(sel=>sel.onchange=async ()=>{
    const cs = getClassSubject(sel.dataset.assignSubjectTeacher);
    if(cs){ cs.teacherId = sel.value; await saveDB(); showToast('Subject teacher updated.'); render(); }
  });
  document.querySelectorAll('[data-assign-subject]').forEach(btn=>btn.onclick=()=>openModal('assignSubject', {classId:btn.dataset.assignSubject}));
  document.querySelectorAll('[data-remove-subject]').forEach(btn=>btn.onclick=async ()=>{
    if(!confirm('Remove this subject? Existing posted work will remain under Unassigned subject.')) return;
    const id = btn.dataset.removeSubject;
    db.subjects = db.subjects.filter(s=>s.id!==id);
    db.classSubjects = db.classSubjects.filter(cs=>cs.subjectId!==id);
    await saveDB(); showToast('Subject removed.'); render();
  });
}

/* ======================= TEACHER ======================= */
function renderTeacherMain(){
  const u = state.currentUser;
  const cls = classesOfTeacher(u.id);
  if(!cls.length && state.teacherTab!=='overview'){
    return `<div class="topbar"><div><h2>My Classes</h2><div class="desc">You have not been assigned a section yet.</div></div></div>
    <div class="card empty"><div class="glyph">📋</div>Once the admin assigns you a grade &amp; section, it will appear here.</div>`;
  }
  if(!cls.length){
    return `<div class="topbar"><div><h2>Overview</h2><div class="desc">Your teaching snapshot</div></div></div>${renderTeacherOverview([])}`;
  }
  if(state.teacherTab==='schedule'){
    return `<div class="topbar"><div><h2>My Schedule</h2><div class="desc">Your weekly teaching schedule across all sections.</div></div></div>
    ${renderWeekGrid(schedulesOfTeacher(u.id), {showClass:true})}`;
  }
  if(!state.selectedClassId || !cls.find(c=>c.id===state.selectedClassId)) state.selectedClassId = cls[0].id;
  const activeCls = getClass(state.selectedClassId);
  const teacherSubjects = subjectAssignmentsOfClass(activeCls.id).filter(cs=>cs.teacherId===u.id);
  if(!state.selectedClassSubjectId || !teacherSubjects.find(cs=>cs.id===state.selectedClassSubjectId)) state.selectedClassSubjectId = teacherSubjects.length ? teacherSubjects[0].id : null;
  const tab = state.teacherTab;
  let body = '';
  if(tab==='overview') body = renderTeacherOverview(cls);
  else if(tab==='roster') body = renderTeacherRoster(activeCls);
  else if(tab==='post') body = renderTeacherPost(activeCls);
  else if(tab==='attendance') body = renderTeacherAttendance(activeCls);
  else if(tab==='gradebook') body = renderTeacherGradebook(activeCls);
  else if(tab==='behavior') body = renderTeacherBehavior(activeCls);

  return `
  <div class="topbar">
    <div><h2>${tabTitleTeacher(tab)}</h2><div class="desc">Handling ${classLabel(activeCls)}</div></div>
  </div>
  <div class="grid" style="grid-template-columns:repeat(${Math.min(cls.length,4)},1fr); margin-bottom:24px;">
    ${cls.map(c=>`<button class="class-chip ${c.id===state.selectedClassId?'active':''}" data-select-class="${c.id}">
      <div class="g">${esc(c.grade)}</div><div class="s">${esc(c.section)} · ${studentsOfClass(c.id).length} students</div>
    </button>`).join('')}
  </div>
  ${teacherSubjects.length ? `<div class="subject-tabs">${teacherSubjects.map(cs=>{ const subject=getSubject(cs.subjectId); return `<button class="tab-btn ${cs.id===state.selectedClassSubjectId?'active':''}" data-select-subject="${cs.id}">${esc(subject.name)}</button>`; }).join('')}</div>` : ''}
  ${body}`;
}
function tabTitleTeacher(tab){
  return {overview:'Overview', roster:'Class Roster', post:'Post Work', attendance:'Attendance', gradebook:'Gradebook', behavior:'Behavior', schedule:'My Schedule'}[tab];
}
function renderTeacherOverview(classes){
  const teacherId = state.currentUser.id;
  const assignments = subjectAssignmentsOfTeacher(teacherId);
  const work = db.materials.filter(m=>assignments.some(cs=>cs.id===m.classSubjectId));
  const graded = db.grades.filter(g=>work.some(m=>m.id===g.materialId));
  return `<div class="grid grid-3" style="margin-bottom:24px;">
    <div class="stat-card"><div class="num mono">${classes.length}</div><div class="label">Classes</div></div>
    <div class="stat-card"><div class="num mono">${assignments.length}</div><div class="label">Subjects taught</div></div>
    <div class="stat-card"><div class="num mono">${work.length}</div><div class="label">Work posted</div></div>
  </div>
  ${renderTeacherPerformance()}
  <div class="grid grid-2">
    <div class="card"><div class="section-title">My classes</div>${classes.length ? classes.map(cls=>`<button class="class-chip" data-select-class="${cls.id}"><div class="g">${esc(cls.grade)}</div><div class="s">${esc(cls.section)} · ${studentsOfClass(cls.id).length} students</div></button>`).join('') : '<div class="empty">No classes assigned yet.</div>'}</div>
    <div class="card"><div class="section-title">Subjects taught</div>${assignments.length ? assignments.map(cs=>{ const cls=getClass(cs.classId); const subject=getSubject(cs.subjectId); return `<div class="mat-item"><b>${esc(subject.name)}</b><div class="meta">${cls ? esc(classLabel(cls)) : 'Unknown class'} · ${materialsOfClassSubject(cs.id).length} work items</div></div>`; }).join('') : '<div class="empty">No subjects assigned yet.</div>'}</div>
  </div>
  <div class="card" style="margin-top:18px;"><div class="section-title">Grading snapshot</div><div class="desc">${graded.length} score${graded.length===1?'':'s'} recorded across your posted work.</div></div>`;
}
function renderTeacherRoster(cls){
  const students = studentsOfClass(cls.id);
  return `<div class="card">
    <div class="section-title">Roster — ${classLabel(cls)}</div>
    <table><thead><tr><th>Name</th><th>LRN</th><th>Username</th></tr></thead>
    <tbody>${students.map(s=>`<tr><td><b>${esc(s.name)}</b></td><td class="mono">${esc(s.lrn||'—')}</td><td class="mono">${esc(s.username)}</td></tr>`).join('') || `<tr><td colspan="3" class="empty">No students enrolled in this section yet.</td></tr>`}</tbody></table>
  </div>`;
}
function renderTeacherPost(cls){
  const assignment = getClassSubject(state.selectedClassSubjectId);
  const subject = assignment ? getSubject(assignment.subjectId) : null;
  const mats = assignment ? materialsOfClassSubject(assignment.id) : [];
  return `
  <div class="card" style="margin-bottom:20px;">
    <div class="section-title">Post new work${subject ? ` for ${esc(subject.name)}` : ''} <button class="btn btn-gold btn-sm" id="post-work-btn" ${assignment?'':'disabled'}>+ New assignment / quiz / project</button></div>
    <div class="helper">${assignment ? "This will immediately appear in the class's Class Work list for students." : 'No subject is assigned to you for this class yet.'}</div>
  </div>
  <div class="section-title" style="margin-bottom:14px;">Posted to ${classLabel(cls)}${subject ? ` · ${esc(subject.name)}` : ''}</div>
  ${mats.length ? mats.map(m=>`
    <div class="mat-item">
      <div class="row1"><h4>${esc(m.title)}</h4>${typePill(m.type)}</div>
      <div class="meta">Posted ${fmtDate(m.postedAt)} ${m.dueDate?`· Due ${fmtDate(m.dueDate)}`:''}</div>
      <div class="desc">${esc(m.description)}</div>
      ${attachmentsHtml(m)}
      <div style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap;">
        ${m.allowOnlineSubmission ? `<button type="button" class="btn btn-gold btn-sm" data-view-submissions="${m.id}">View submissions (${submissionsOfMaterial(m.id).length}/${studentsOfClass(cls.id).length})</button>` : ''}
        <button class="btn btn-ghost btn-sm" data-remove-mat="${m.id}">Remove</button>
      </div>
    </div>
  `).join('') : `<div class="card empty"><div class="glyph">🗂️</div>Nothing posted to this section yet.</div>`}
  `;
}
/* ---------------------- real-time schedule helpers (attendance gating) ---------------------- */
function currentDayName(){
  const days = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  return days[new Date().getDay()]; // may be 'Sunday', which isn't a SCHOOL_DAYS entry
}
function nowTimeStr(){
  const d = new Date();
  return String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0');
}
function fmtTimeLabel(hm){
  if(!hm) return '';
  const [h,m] = hm.split(':').map(Number);
  const d = new Date(); d.setHours(h,m,0,0);
  return d.toLocaleTimeString('en-US', {hour:'numeric', minute:'2-digit'});
}
// Where a class-subject's attendance stands right now against its weekly schedule:
// 'no-schedule'       — this subject has no schedule slots configured at all
// 'no-schedule-today'  — it meets some days, just not today
// 'not-now'            — it meets today, but we're outside the start–end window
// 'active'             — a scheduled slot for today is happening right now
function scheduleStatusForClassSubject(csId){
  const entries = db.schedules.filter(s=>s.classSubjectId===csId);
  if(!entries.length) return {state:'no-schedule'};
  const todayName = currentDayName();
  const nowHM = nowTimeStr();
  const dayIndex = (d)=> SCHOOL_DAYS.indexOf(d);
  const todayIdx = dayIndex(todayName);
  const todaysSlots = entries.filter(s=>s.day===todayName).sort((a,b)=>a.startTime.localeCompare(b.startTime));
  const currentSlot = todaysSlots.find(s=>s.startTime<=nowHM && nowHM<=s.endTime);
  if(currentSlot) return {state:'active', slot:currentSlot};
  const ordered = entries.slice().sort((a,b)=>{
    const ai = dayIndex(a.day), bi = dayIndex(b.day);
    if(ai!==bi) return ai-bi;
    return a.startTime.localeCompare(b.startTime);
  });
  let next = null;
  if(todayIdx>=0){
    next = ordered.find(s=>dayIndex(s.day)===todayIdx && s.startTime>nowHM);
    if(!next) next = ordered.find(s=>dayIndex(s.day)>todayIdx);
  }
  if(!next) next = ordered[0]; // nothing left this week — wrap to next week's first slot
  return { state: todaysSlots.length ? 'not-now' : 'no-schedule-today', next };
}

function renderTeacherAttendance(cls){
  const students = studentsOfClass(cls.id);
  const today = new Date().toISOString().slice(0,10);
  const assignment = getClassSubject(state.selectedClassSubjectId);
  const subject = assignment ? getSubject(assignment.subjectId) : null;
  const status = assignment ? scheduleStatusForClassSubject(assignment.id) : {state:'no-schedule'};
  const nextLabel = (next)=> next ? `${esc(next.day)} · ${fmtTimeLabel(next.startTime)}–${fmtTimeLabel(next.endTime)}${next.room?` · ${esc(next.room)}`:''}` : '';

  let takeAttendanceBlock;
  if(status.state==='no-schedule'){
    takeAttendanceBlock = `<div class="empty schedule-status"><div class="glyph">🗓️</div>No schedule has been set up for ${subject?esc(subject.name):'this subject'} yet.<div class="helper">Add a schedule slot from the Schedule tab so attendance knows when this class meets.</div></div>`;
  } else if(status.state==='no-schedule-today'){
    takeAttendanceBlock = `<div class="empty schedule-status"><div class="glyph">🗓️</div>No attendance schedule for today.<div class="helper">Next scheduled class: ${nextLabel(status.next)}</div></div>`;
  } else if(status.state==='not-now'){
    takeAttendanceBlock = `<div class="empty schedule-status"><div class="glyph">⏱️</div>No class at the moment.<div class="helper">Next class: ${nextLabel(status.next)}</div></div>`;
  } else {
    const existing = db.attendance.find(a=>a.classId===cls.id && a.classSubjectId===state.selectedClassSubjectId && a.date===today);
    const records = existing ? existing.records : {};
    takeAttendanceBlock = students.length===0 ? `<div class="empty">No students enrolled in this section yet.</div>` : `
    <div class="helper" style="margin-bottom:10px;">Class is in session now — ${fmtTimeLabel(status.slot.startTime)}–${fmtTimeLabel(status.slot.endTime)}${status.slot.room?` · ${esc(status.slot.room)}`:''}.</div>
    <div class="att-grid" style="margin-bottom:6px;">
      <div class="att-head">Student</div><div class="att-head" style="text-align:center;">Present</div><div class="att-head" style="text-align:center;">Late</div><div class="att-head" style="text-align:center;">Absent</div>
    </div>
    ${students.map(s=>{
      const cur = records[s.id] || '';
      return `<div class="att-grid" style="margin-bottom:8px;" data-student-row="${s.id}">
        <div style="font-weight:600;">${esc(s.name)}</div>
        <button class="att-btn p ${cur==='present'?'sel':''}" data-att="${s.id}" data-status="present">✓</button>
        <button class="att-btn l ${cur==='late'?'sel':''}" data-att="${s.id}" data-status="late">L</button>
        <button class="att-btn a ${cur==='absent'?'sel':''}" data-att="${s.id}" data-status="absent">✕</button>
      </div>`;
    }).join('')}
    <div style="margin-top:16px;"><button class="btn btn-gold" id="save-attendance-btn">Save today's attendance</button></div>
    `;
  }

  return `
  <div class="card">
    <div class="section-title">Record attendance — <span class="mono" style="font-weight:600;">${fmtDate(today)}</span></div>
    ${takeAttendanceBlock}
  </div>
  <div class="card" style="margin-top:18px;">
    <div class="section-title">Recent attendance history</div>
    <table><thead><tr><th>Date</th><th>Present</th><th>Late</th><th>Absent</th></tr></thead>
    <tbody>${db.attendance.filter(a=>a.classId===cls.id && (!state.selectedClassSubjectId || a.classSubjectId===state.selectedClassSubjectId || !a.classSubjectId)).sort((a,b)=>b.date.localeCompare(a.date)).map(a=>{
      const vals = Object.values(a.records);
      return `<tr><td>${fmtDate(a.date)}</td><td>${vals.filter(v=>v==='present').length}</td><td>${vals.filter(v=>v==='late').length}</td><td>${vals.filter(v=>v==='absent').length}</td></tr>`;
    }).join('') || `<tr><td colspan="4" class="empty">No attendance recorded yet.</td></tr>`}</tbody></table>
  </div>`;
}
function renderTeacherGradebook(cls){
  const students = studentsOfClass(cls.id);
  const assignment = getClassSubject(state.selectedClassSubjectId);
  const subject = assignment ? getSubject(assignment.subjectId) : null;
  const mats = assignment ? materialsOfClassSubject(assignment.id).filter(m=>m.type!=='Handout') : [];
  return `
  <div class="card" style="overflow-x:auto;">
    <div class="section-title">Gradebook — ${classLabel(cls)}${subject ? ` · ${esc(subject.name)}` : ''}</div>
    ${students.length===0 || mats.length===0 ? `<div class="empty">${students.length===0?'No students enrolled yet.':'Post an assignment, quiz, or project first — grades appear once there is work to score.'}</div>` : `
    <table>
      <thead><tr><th>Student</th>${mats.map(m=>`<th>${esc(m.title)}<br><span style="font-weight:400; text-transform:none;">${esc(m.type)}</span></th>`).join('')}</tr></thead>
      <tbody>
        ${students.map(s=>`<tr><td><b>${esc(s.name)}</b></td>
          ${mats.map(m=>{
            const g = db.grades.find(x=>x.studentId===s.id && x.materialId===m.id);
            return `<td><input class="score-input" type="number" min="0" max="100" placeholder="—" value="${g?g.score:''}" data-grade-student="${s.id}" data-grade-mat="${m.id}"> / 10</td>`;
          }).join('')}
        </tr>`).join('')}
      </tbody>
    </table>
    <div style="margin-top:16px;"><button class="btn btn-gold" id="save-grades-btn">Save scores</button></div>
    `}
  </div>`;
}
function renderTeacherBehavior(cls){
  const students = studentsOfClass(cls.id);
  const entries = db.behavior.filter(b=>b.classId===cls.id).sort((a,b)=>b.date.localeCompare(a.date));
  return `
  <div class="card" style="margin-bottom:18px;">
    <div class="section-title">Behavior log — ${classLabel(cls)} <button class="btn btn-gold btn-sm" id="add-behavior-btn" ${students.length?'':'disabled'}>+ Log behavior note</button></div>
    <div class="helper">${students.length ? 'Record positive notes, warnings, or incidents for students in this section.' : 'No students enrolled in this section yet.'}</div>
  </div>
  ${entries.length ? entries.map(b=>{
    const s = getUser(b.studentId);
    return `<div class="mat-item">
      <div class="row1"><h4>${esc(s ? s.name : 'Unknown student')}</h4>${behaviorPill(b.type)}</div>
      <div class="meta">${fmtDate(b.date)}</div>
      <div class="desc">${esc(b.note)}</div>
      <div style="margin-top:10px;"><button class="btn btn-ghost btn-sm" data-remove-behavior="${b.id}">Remove</button></div>
    </div>`;
  }).join('') : `<div class="card empty"><div class="glyph">📝</div>No behavior notes recorded for this section yet.</div>`}`;
}
function attachTeacherHandlers(){
  document.querySelectorAll('[data-select-class]').forEach(b=>b.onclick=()=>{
    state.selectedClassId = b.dataset.selectClass;
    state.selectedClassSubjectId = null;
    // From the Overview tab, jump into that class's roster (there's nothing class-specific to
    // stay on). From any other tab (attendance, gradebook, behavior, post work...), stay put.
    if(state.teacherTab==='overview') state.teacherTab = 'roster';
    render();
  });
  document.querySelectorAll('[data-select-subject]').forEach(b=>b.onclick=()=>{ state.selectedClassSubjectId = b.dataset.selectSubject; render(); });
  const pw = document.getElementById('post-work-btn'); if(pw) pw.onclick=()=>openModal('postWork');
  document.querySelectorAll('[data-view-submissions]').forEach(b=>b.onclick=()=>openModal('viewSubmissions', {materialId: b.dataset.viewSubmissions}));
  document.querySelectorAll('[data-remove-mat]').forEach(b=>b.onclick=async ()=>{
    if(!confirm('Remove this posted work? This also removes any student submissions and recorded scores for it.')) return;
    const matId = b.dataset.removeMat;
    db.materials = db.materials.filter(m=>m.id!==matId);
    db.submissions = db.submissions.filter(s=>s.materialId!==matId);
    db.grades = db.grades.filter(g=>g.materialId!==matId);
    await saveDB(); showToast('Removed.'); render();
  });
  document.querySelectorAll('[data-att]').forEach(b=>b.onclick=()=>{
    const sid = b.dataset.att, status = b.dataset.status;
    const row = document.querySelector(`[data-student-row="${sid}"]`);
    row.querySelectorAll('.att-btn').forEach(x=>x.classList.remove('sel'));
    b.classList.add('sel');
    row.dataset.pending = status;
  });
  const sab = document.getElementById('save-attendance-btn');
  if(sab) sab.onclick = async ()=>{
    const cls = getClass(state.selectedClassId);
    const today = new Date().toISOString().slice(0,10);
    let rec = db.attendance.find(a=>a.classId===cls.id && a.classSubjectId===state.selectedClassSubjectId && a.date===today);
    if(!rec){ rec = { id: uid('a'), classId: cls.id, classSubjectId: state.selectedClassSubjectId, date: today, records:{} }; db.attendance.push(rec); }
    document.querySelectorAll('[data-student-row]').forEach(row=>{
      const sel = row.querySelector('.att-btn.sel');
      if(sel) rec.records[row.dataset.studentRow] = sel.dataset.status;
    });
    await saveDB(); showToast("Attendance saved."); render();
  };
  const abb = document.getElementById('add-behavior-btn'); if(abb) abb.onclick = ()=>openModal('addBehavior');
  document.querySelectorAll('[data-remove-behavior]').forEach(b=>b.onclick=async ()=>{
    if(!confirm('Remove this behavior note?')) return;
    db.behavior = db.behavior.filter(x=>x.id!==b.dataset.removeBehavior);
    await saveDB(); showToast('Behavior note removed.'); render();
  });
  const sgb = document.getElementById('save-grades-btn');
  if(sgb) sgb.onclick = async ()=>{
    document.querySelectorAll('[data-grade-student]').forEach(inp=>{
      const sid = inp.dataset.gradeStudent, mid = inp.dataset.gradeMat;
      const val = inp.value;
      let g = db.grades.find(x=>x.studentId===sid && x.materialId===mid);
      if(val===''){ if(g) db.grades = db.grades.filter(x=>x!==g); return; }
      const score = Math.max(0, Math.min(10, Number(val)));
      if(!g){ g = { id: uid('g'), classId: state.selectedClassId, studentId: sid, materialId: mid, score, maxScore:10 }; db.grades.push(g); }
      else g.score = score;
    });
    await saveDB(); showToast("Scores saved."); render();
  };
}

/* ======================= STUDENT ======================= */
function renderStudentMain(){
  const u = state.currentUser;
  const cls = getClass(u.classId);
  if(!cls){
    return `<div class="topbar"><div><h2>Welcome, ${esc(u.name)}</h2><div class="desc">You are not yet enrolled in a section.</div></div></div>
    <div class="card empty"><div class="glyph">🎒</div>Ask the registrar's office to enroll you into a grade &amp; section.</div>`;
  }
  const tab = state.studentTab;
  let body='';
  if(tab==='overview') body = renderStudentOverview(cls);
  else if(tab==='grades') body = renderStudentGrades(cls);
  else if(tab==='behavior') body = renderStudentBehavior(cls);
  else if(tab==='subjects') body = renderStudentSubjects(cls);
  else if(tab==='work') body = renderStudentWork(cls);
  else if(tab==='schedule') body = renderStudentSchedule(cls);
  return `<div class="topbar"><div><h2>${tabTitleStudent(tab)}</h2><div class="desc">${classLabel(cls)}</div></div></div>${body}`;
}
function tabTitleStudent(tab){
  return {overview:'Overview', grades:'My Grades', behavior:'Behavior', subjects:'Subjects / Courses', work:'Class Work', schedule:'My Schedule'}[tab];
}
function renderStudentSchedule(cls){
  return renderWeekGrid(schedulesOfClass(cls.id), {showTeacher:true});
}
function renderStudentOverview(cls){
  const studentId = state.currentUser.id;
  const assignments = subjectAssignmentsOfClass(cls.id);
  const work = db.materials.filter(m=>m.classId===cls.id && m.type!=='Handout');
  const graded = gradesOf(studentId);
  const attCounts = attendanceCounts(studentId, attendanceRecords(cls.id)); // all subjects
  const pending = work.filter(m=>!graded.some(g=>g.materialId===m.id));
  const present = attCounts.present + attCounts.late;
  const absent = attCounts.absent;
  return `<div class="grid grid-3" style="margin-bottom:24px;">
    <div class="stat-card"><div class="num mono">${assignments.length}</div><div class="label">Subjects</div></div>
    <div class="stat-card"><div class="num mono">${pending.length}</div><div class="label">Work to do</div></div>
    <div class="stat-card"><div class="num mono">${present}</div><div class="label">Days present</div></div>
  </div>
  ${renderStudentPerformance(cls)}
  <div class="grid grid-2">
    <div class="card"><div class="section-title">My subjects</div>${assignments.length ? assignments.map(cs=>{ const subject=getSubject(cs.subjectId); const subjectWork=materialsOfClassSubject(cs.id).filter(m=>m.type!=='Handout'); return `<button class="class-chip" data-select-student-subject="${cs.id}"><div class="g">${esc(subject.name)}</div><div class="s">${subjectWork.length} work item${subjectWork.length===1?'':'s'}</div></button>`; }).join('') : '<div class="empty">No subjects assigned yet.</div>'}</div>
    <div class="card"><div class="section-title">Attendance snapshot</div><div class="grid grid-2"><div class="stat-card"><div class="num mono">${present}</div><div class="label">Present</div></div><div class="stat-card"><div class="num mono">${absent}</div><div class="label">Absent</div></div></div><button class="btn btn-gold" data-nav="subjects" style="margin-top:16px; width:100%;">View subjects &amp; attendance</button></div>
  </div>
  <div class="card" style="margin-top:18px;"><div class="section-title">Next work to do</div>${pending.length ? pending.slice().sort((a,b)=>(a.dueDate||'9999').localeCompare(b.dueDate||'9999')).slice(0,5).map(m=>`<div class="mat-item"><div class="row1"><h4>${esc(m.title)}</h4>${typePill(m.type)}</div><div class="meta">${m.dueDate ? `Due ${fmtDate(m.dueDate)}` : 'No due date'}</div></div>`).join('') : '<div class="empty">You are caught up on graded work.</div>'}</div>`;
}
function renderStudentGrades(cls){
  const u = state.currentUser;
  const g = gradesOf(u.id);
  const avg = g.length ? Math.round(100*g.reduce((s,x)=>s+(x.score/x.maxScore),0)/g.length) : null;
  return `
  <div class="grid grid-3" style="margin-bottom:22px;">
    <div class="stat-card"><div class="num mono">${avg!==null?avg+'%':'—'}</div><div class="label">Overall average</div></div>
    <div class="stat-card"><div class="num mono">${g.length}</div><div class="label">Items graded</div></div>
    <div class="stat-card"><div class="num mono">${materialsOfClass(cls.id).filter(m=>m.type!=='Handout').length - g.length}</div><div class="label">Pending</div></div>
  </div>
  <div class="card">
    <div class="section-title">Grade record</div>
    <table><thead><tr><th>Title</th><th>Type</th><th>Score</th></tr></thead>
    <tbody>${g.length ? g.map(x=>{
      const m = db.materials.find(mm=>mm.id===x.materialId);
      return `<tr><td><b>${esc(m?m.title:'—')}</b></td><td>${typePill(m?m.type:'')}</td><td class="mono">${x.score} / ${x.maxScore}</td></tr>`;
    }).join('') : `<tr><td colspan="3" class="empty">No grades recorded yet.</td></tr>`}</tbody></table>
  </div>`;
}
function renderStudentBehavior(cls){
  const u = state.currentUser;
  const entries = behaviorOf(u.id);
  const positiveCt = entries.filter(b=>b.type==='Positive').length;
  const warningCt = entries.filter(b=>b.type==='Warning').length;
  const incidentCt = entries.filter(b=>b.type==='Incident').length;
  return `
  <div class="grid grid-3" style="margin-bottom:22px;">
    <div class="stat-card"><div class="num mono">${positiveCt}</div><div class="label">Positive notes</div></div>
    <div class="stat-card"><div class="num mono">${warningCt}</div><div class="label">Warnings</div></div>
    <div class="stat-card"><div class="num mono">${incidentCt}</div><div class="label">Incidents</div></div>
  </div>
  <div class="card">
    <div class="section-title">Behavior record</div>
    <table><thead><tr><th>Date</th><th>Type</th><th>Note</th></tr></thead>
    <tbody>${entries.length ? entries.map(b=>`<tr><td>${fmtDate(b.date)}</td><td>${behaviorPill(b.type)}</td><td>${esc(b.note)}</td></tr>`).join('') : `<tr><td colspan="3" class="empty">No behavior notes recorded yet.</td></tr>`}</tbody></table>
  </div>`;
}
function renderStudentSubjects(cls){
  const assignments = subjectAssignmentsOfClass(cls.id);
  if(!assignments.length) return `<div class="card empty"><div class="glyph">📚</div>No subjects have been assigned to your section yet.</div>`;
  if(state.selectedStudentSubjectId && !assignments.some(cs=>cs.id===state.selectedStudentSubjectId)) state.selectedStudentSubjectId = null;
  const selected = assignments.find(cs=>cs.id===state.selectedStudentSubjectId) || assignments[0];
  state.selectedStudentSubjectId = selected.id;
  const subject = getSubject(selected.subjectId);
  const materials = materialsOfClassSubject(selected.id).sort((a,b)=>{
    if(!a.dueDate && b.dueDate) return 1;
    if(a.dueDate && !b.dueDate) return -1;
    return (a.dueDate||'').localeCompare(b.dueDate||'') || (b.postedAt||'').localeCompare(a.postedAt||'');
  });
  const attendance = attendanceOf(state.currentUser.id, cls.id, selected.id).sort((a,b)=>b.date.localeCompare(a.date));
  const present = attendance.filter(a=>a.status==='present').length;
  const absent = attendance.filter(a=>a.status==='absent').length;
  const late = attendance.filter(a=>a.status==='late').length;
  return `<div class="subject-tabs" style="margin-top:0;">${assignments.map(cs=>{ const item=getSubject(cs.subjectId); return `<button class="tab-btn ${cs.id===selected.id?'active':''}" data-select-student-subject="${cs.id}">${esc(item.name)}</button>`; }).join('')}</div>
  <div class="topbar" style="padding-top:0;"><div><h3>${esc(subject.name)}</h3><div class="desc">Assignments, quizzes, projects, handouts, and attendance</div></div></div>
  <div class="grid grid-3" style="margin-bottom:22px;">
    <div class="stat-card"><div class="num mono">${present}</div><div class="label">Present</div></div>
    <div class="stat-card"><div class="num mono">${late}</div><div class="label">Late</div></div>
    <div class="stat-card"><div class="num mono">${absent}</div><div class="label">Absent</div></div>
  </div>
  <div class="card" style="margin-bottom:18px;">
    <div class="section-title">Work to do</div>
    ${materials.length ? materials.map(m=>`<div class="mat-item"><div class="row1"><h4>${esc(m.title)}</h4>${typePill(m.type)}</div><div class="meta">Posted ${fmtDate(m.postedAt)} ${m.dueDate?`· Due ${fmtDate(m.dueDate)}`:'· No due date'}</div><div class="desc">${esc(m.description)}</div>${attachmentsHtml(m)}${submitWorkBlock(m)}</div>`).join('') : '<div class="empty">No assignments, quizzes, projects, or handouts yet.</div>'}
  </div>
  <div class="card">
    <div class="section-title">Attendance for ${esc(subject.name)}</div>
    <table><thead><tr><th>Date</th><th>Status</th></tr></thead><tbody>${attendance.length ? attendance.map(a=>`<tr><td>${fmtDate(a.date)}</td><td>${a.status==='present'?'<span class="pill pill-success">Present</span>':a.status==='late'?'<span class="pill pill-gold">Late</span>':a.status==='absent'?'<span class="pill pill-danger">Absent</span>':'<span class="pill pill-slate">—</span>'}</td></tr>`).join('') : '<tr><td colspan="2" class="empty">No attendance has been recorded yet.</td></tr>'}</tbody></table>
  </div>`;
}
function renderStudentAttendance(cls){
  const u = state.currentUser;
  const att = attendanceOf(u.id, cls.id).sort((a,b)=>b.date.localeCompare(a.date));
  const present = att.filter(a=>a.status==='present').length;
  const late = att.filter(a=>a.status==='late').length;
  const absent = att.filter(a=>a.status==='absent').length;
  return `
  <div class="grid grid-3" style="margin-bottom:22px;">
    <div class="stat-card"><div class="num mono">${present}</div><div class="label">Present</div></div>
    <div class="stat-card"><div class="num mono">${late}</div><div class="label">Late</div></div>
    <div class="stat-card"><div class="num mono">${absent}</div><div class="label">Absent</div></div>
  </div>
  <div class="card">
    <div class="section-title">Attendance log</div>
    <table><thead><tr><th>Date</th><th>Status</th></tr></thead>
    <tbody>${att.length ? att.map(a=>`<tr><td>${fmtDate(a.date)}</td><td>${
      a.status==='present'?'<span class="pill pill-success">Present</span>':
      a.status==='late'?'<span class="pill pill-gold">Late</span>':
      a.status==='absent'?'<span class="pill pill-danger">Absent</span>':'<span class="pill pill-slate">—</span>'
    }</td></tr>`).join('') : `<tr><td colspan="2" class="empty">No attendance recorded yet.</td></tr>`}</tbody></table>
  </div>`;
}
function renderStudentWork(cls){
  const assignments = subjectAssignmentsOfClass(cls.id);
  if(state.selectedStudentSubjectId && !assignments.some(cs=>cs.id===state.selectedStudentSubjectId)) state.selectedStudentSubjectId = null;
  const groups = assignments.map(cs=>({ assignment:cs, subject:getSubject(cs.subjectId), materials:materialsOfClassSubject(cs.id) }))
    .concat([{assignment:null, subject:null, materials:materialsOfClass(cls.id).filter(m=>!m.classSubjectId)}])
    .filter(group=>!state.selectedStudentSubjectId || group.assignment && group.assignment.id===state.selectedStudentSubjectId);
  const work = groups.filter(group=>group.materials.length).map(group=>`
    <div class="card" style="margin-bottom:18px;">
      <div class="section-title">${group.subject ? esc(group.subject.name) : 'Unassigned subject'}</div>
      ${group.materials.sort((a,b)=>{
        if(!a.dueDate && b.dueDate) return 1;
        if(a.dueDate && !b.dueDate) return -1;
        return (a.dueDate||'').localeCompare(b.dueDate||'') || (b.postedAt||'').localeCompare(a.postedAt||'');
      }).map(m=>`<div class="mat-item">
        <div class="row1"><h4>${esc(m.title)}</h4>${typePill(m.type)}</div>
        <div class="meta">Posted ${fmtDate(m.postedAt)} ${m.dueDate?`· Due ${fmtDate(m.dueDate)}`:'· No due date'}</div>
        <div class="desc">${esc(m.description)}</div>
        ${attachmentsHtml(m)}
        ${submitWorkBlock(m)}
      </div>`).join('')}
    </div>`).join('');
  const subjectTabs = assignments.length ? `<div class="subject-tabs"><button class="tab-btn ${!state.selectedStudentSubjectId?'active':''}" data-select-work-subject="">All subjects</button>${assignments.map(cs=>{ const subject=getSubject(cs.subjectId); return `<button class="tab-btn ${cs.id===state.selectedStudentSubjectId?'active':''}" data-select-work-subject="${cs.id}">${esc(subject.name)}</button>`; }).join('')}</div>` : '';
  return subjectTabs + (work || `<div class="card empty"><div class="glyph">📚</div>Your teachers haven't posted any work yet.</div>`);
}
function attachStudentHandlers(){
  document.querySelectorAll('[data-select-student-subject]').forEach(btn=>btn.onclick=()=>{ state.selectedStudentSubjectId = btn.dataset.selectStudentSubject || null; state.studentTab = 'subjects'; render(); });
  document.querySelectorAll('[data-select-work-subject]').forEach(btn=>btn.onclick=()=>{ state.selectedStudentSubjectId = btn.dataset.selectWorkSubject || null; state.studentTab = 'work'; render(); });
  document.querySelectorAll('[data-submit-work]').forEach(btn=>btn.onclick=()=>openModal('submitWork', {materialId: btn.dataset.submitWork}));
}

/* ======================= MODALS ======================= */
async function openModal(type, payload){
  if(type==='notifications') await markNotificationsRead();
  // Messages are marked read per-conversation (see markConversationRead), once
  // a thread is actually opened, not just for opening the conversation list.
  state.modal = {type, payload};
  render();
}
function closeModal(){
  state.modal = null;
  const existingModal = document.getElementById('modal-bg');
  if(existingModal) existingModal.remove();
  render();
}
function renderModal(){
  const existingModal = document.getElementById('modal-bg');
  if(existingModal) existingModal.remove();
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.id = 'modal-bg';
  const t = state.modal.type;
  let inner = '';
  if(t==='addTeacher') inner = modalAddTeacher();
  else if(t==='addStudent') inner = modalAddStudent();
  else if(t==='addClass') inner = modalAddClass();
  else if(t==='addSchedule') inner = modalAddSchedule(state.modal.payload.classId);
  else if(t==='addSubject') inner = modalAddSubject();
  else if(t==='assignSubject') inner = modalAssignSubject(state.modal.payload.classId);
  else if(t==='postWork') inner = modalPostWork();
  else if(t==='addBehavior') inner = modalAddBehavior();
  else if(t==='submitWork') inner = modalSubmitWork(state.modal.payload.materialId);
  else if(t==='viewSubmissions') inner = modalViewSubmissions(state.modal.payload.materialId);
  else if(t==='editUser') inner = modalEditUser(state.modal.payload.userId);
  else if(t==='notifications') inner = modalNotifications();
  else if(t==='messages') inner = modalMessagesEnhanced();
  else if(t==='profile') inner = modalProfileEnhanced();
  else if(t==='settings') inner = modalSettings();
  bg.innerHTML = `<div class="modal">${inner}</div>`;
  document.body.appendChild(bg);
  if(t==='editUser'){
    const lrnInput = document.getElementById('f-lrn');
    if(lrnInput){
      lrnInput.readOnly = true;
      if(!lrnInput.value) lrnInput.value = 'Generated automatically';
      const label = lrnInput.closest('.field')?.querySelector('label');
      if(label) label.textContent = 'LRN';
      if(!lrnInput.nextElementSibling || !lrnInput.nextElementSibling.classList.contains('helper')){
        lrnInput.insertAdjacentHTML('afterend', '<div class="helper">The system assigns this number automatically.</div>');
      }
    }
  }
  if(t==='addStudent' || t==='editUser'){
    const levelSel = document.getElementById('f-level');
    const classSel = document.getElementById('f-class');
    const typeField = document.getElementById('f-student-type-field');
    if(levelSel && classSel){
      levelSel.onchange = ()=>{
        populateClassOptionsForLevel(classSel, levelSel.value, '');
        if(typeField) typeField.style.display = needsStudentType(levelSel.value) ? '' : 'none';
      };
    }
  }
  if(t==='addClass'){
    const levelSel = document.getElementById('f-level');
    const gradeSel = document.getElementById('f-grade');
    const typeField = document.getElementById('f-student-type-field');
    const sectionList = document.getElementById('f-section-list');
    const syncSection = ()=> populateSectionDatalist(sectionList, levelSel.value, gradeSel.value);
    const syncType = ()=>{ if(typeField) typeField.style.display = needsStudentType(levelSel.value) ? '' : 'none'; };
    if(levelSel && gradeSel){
      levelSel.onchange = ()=>{
        populateGradeOptionsForLevel(gradeSel, levelSel.value, '');
        syncType();
        syncSection();
      };
      gradeSel.onchange = syncSection;
    }
  }
  if(t==='messages'){
    const mode = (state.modal.payload && state.modal.payload.mode) || 'list';
    const newBtn = document.getElementById('msg-new-btn');
    if(newBtn) newBtn.onclick = ()=>{ state.modal.payload = { mode:'compose' }; renderModal(); };
    const backBtn = document.getElementById('msg-back-btn');
    if(backBtn) backBtn.onclick = ()=>{ state.modal.payload = { mode:'list' }; renderModal(); };
    // Opening an existing conversation: click a row in the list, land in the thread.
    document.querySelectorAll('[data-open-thread]').forEach(btn=>{
      btn.onclick = async ()=>{
        const otherId = btn.dataset.openThread;
        await markConversationRead(otherId);
        state.modal.payload = { mode:'thread', otherId };
        renderModal();
      };
    });
    if(mode==='compose'){
      const searchInput = document.getElementById('f-message-to-search');
      const suggestionsBox = document.getElementById('f-message-to-suggestions');
      const candidates = db.users.filter(u=>u.id!==state.currentUser.id);
      const renderSuggestions = (query)=>{
        const q = query.trim().toLowerCase();
        const matches = (q ? candidates.filter(u=>u.name.toLowerCase().includes(q)) : candidates).slice(0,6);
        if(!matches.length){
          suggestionsBox.innerHTML = '<div class="recipient-suggestion-empty">No matching people.</div>';
        }else{
          suggestionsBox.innerHTML = matches.map(u=>`<button type="button" class="recipient-suggestion" data-recipient-id="${esc(u.id)}">${userAvatar(u)}<span class="recipient-suggestion-info"><b>${esc(u.name)}</b><span class="meta">${esc(u.role)}${u.email?' · '+esc(u.email):''}</span></span></button>`).join('');
          suggestionsBox.querySelectorAll('[data-recipient-id]').forEach(btn=>{
            btn.onmousedown = async (e)=>{
              e.preventDefault();
              const otherId = btn.dataset.recipientId;
              await markConversationRead(otherId);
              // Picking a recipient drops straight into that conversation's thread —
              // this is how you both start a new one and reach an existing one.
              state.modal.payload = { mode:'thread', otherId };
              renderModal();
            };
          });
        }
        suggestionsBox.style.display = '';
      };
      if(searchInput){
        searchInput.addEventListener('input', ()=> renderSuggestions(searchInput.value));
        searchInput.addEventListener('focus', ()=> renderSuggestions(searchInput.value));
        searchInput.addEventListener('blur', ()=> setTimeout(()=>{ if(suggestionsBox) suggestionsBox.style.display = 'none'; }, 150));
        searchInput.focus();
      }
    }
    if(mode==='thread'){
      const threadEl = document.getElementById('message-thread');
      if(threadEl) threadEl.scrollTop = threadEl.scrollHeight;
      const textarea = document.getElementById('f-message-body');
      if(textarea){
        textarea.focus();
        textarea.addEventListener('input', ()=>{
          textarea.style.height = 'auto';
          textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
        });
        textarea.addEventListener('keydown', (e)=>{
          if(e.key==='Enter' && !e.shiftKey){ e.preventDefault(); document.getElementById('modal-form').requestSubmit(); }
        });
      }
      const fileInput = document.getElementById('f-message-file');
      const filePreview = document.getElementById('f-message-file-preview');
      if(fileInput && filePreview){
        fileInput.onchange = ()=>{
          const file = fileInput.files && fileInput.files[0];
          if(!file){ filePreview.style.display = 'none'; filePreview.innerHTML = ''; return; }
          filePreview.style.display = '';
          filePreview.innerHTML = `<span class="file-preview-chip">📎 ${esc(file.name)} <span>(${fmtFileSize(file.size)})</span> <button type="button" id="f-message-file-clear" title="Remove">&times;</button></span>`;
          const clearBtn = document.getElementById('f-message-file-clear');
          if(clearBtn) clearBtn.onclick = ()=>{ fileInput.value = ''; filePreview.style.display = 'none'; filePreview.innerHTML = ''; };
        };
      }
    }
  }
  bg.addEventListener('click', (e)=>{ if(e.target===bg) closeModal(); });
  attachModalHandlers(t);
}
function modalAddTeacher(){
  return `<h3>New teacher account</h3>
  <form id="modal-form">
    <div class="field"><label>Full name</label><input type="text" id="f-name" required></div>
    <div class="field"><label>School email</label><input type="email" id="f-email" placeholder="teacher@flc.edu" required></div>
    <div class="field"><label>Username</label><input type="text" id="f-username" required></div>
    <div class="field"><label>Temporary password</label><input type="text" id="f-password" required></div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button><button type="submit" class="btn btn-gold">Create account</button></div>
  </form>`;
}
function modalEditUser(userId){
  const user = getUser(userId);
  if(!user) return '<h3>Account unavailable</h3><button type="button" class="btn btn-ghost" id="modal-cancel">Close</button>';
  return `<h3>Edit ${user.role} account</h3>
  <form id="modal-form">
    <input type="hidden" id="f-user-id" value="${esc(user.id)}">
    <div class="field"><label>Full name</label><input type="text" id="f-name" value="${esc(user.name)}" required></div>
    <div class="field"><label>School email</label><input type="email" id="f-email" value="${esc(user.email||'')}" required></div>
    <div class="field"><label>Username</label><input type="text" id="f-username" value="${esc(user.username)}" required></div>
    ${user.role==='student' ? (()=>{
      const currentClass = getClass(user.classId);
      const currentLevel = currentClass ? currentClass.level : '';
      return `<div class="field"><label>LRN</label><input type="text" id="f-lrn" value="${esc(user.lrn||'Generated automatically')}" readonly><div class="helper">The system assigns this number automatically.</div></div>
      <div class="field"><label>Education level</label><select id="f-level"><option value="">— Choose level —</option>${EDU_LEVELS.map(lvl=>`<option value="${esc(lvl)}" ${lvl===currentLevel?'selected':''}>${esc(lvl)}</option>`).join('')}</select></div>
      <div class="field" id="f-student-type-field" style="${needsStudentType(currentLevel)?'':'display:none;'}"><label>Enrollment type</label><select id="f-student-type"><option value="Regular" ${(user.studentType||'Regular')==='Regular'?'selected':''}>Regular</option><option value="Irregular" ${user.studentType==='Irregular'?'selected':''}>Irregular</option></select></div>
      <div class="field"><label>Enroll in section</label><select id="f-class">${currentLevel ? '<option value="">— Not yet enrolled —</option>'+classesOfLevel(currentLevel).map(c=>`<option value="${c.id}" ${c.id===user.classId?'selected':''}>${esc(classLabel(c))}</option>`).join('') : '<option value="">— Choose a level first —</option>'}</select></div>`;
    })() : ''}
    <div class="field"><label>New password (optional)</label><input type="text" id="f-password" placeholder="Leave blank to keep current password"></div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button><button type="submit" class="btn btn-gold">Save changes</button></div>
  </form>`;
}
function modalNotifications(){
  const items = notificationsForUser(state.currentUser, state.view);
  const seen = new Set(Array.isArray(state.currentUser.seenNotificationIds) ? state.currentUser.seenNotificationIds : []);
  return `<h3>Notifications</h3>${items.length ? items.map(item=>`<div class="notification-item${seen.has(item.id)?'':' notification-item-unread'}"><div class="row1"><b>${esc(item.title)}</b>${item.date ? `<span>${fmtMessageTime(item.date)}</span>` : ''}</div><div>${esc(item.body)}</div></div>`).join('') : '<div class="empty">You have no notifications.</div>'}<div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Close</button></div>`;
}
function modalProfile(){
  const user = state.currentUser;
  return `<h3>Profile</h3><div class="profile-modal"><span class="avatar avatar-large">${esc(initials(user.name))}</span><b>${esc(user.name)}</b><span class="meta">${esc(user.email||user.username)} · ${esc(user.role)}</span></div><div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Close</button></div>`;
}
function modalSettings(){
  const user = state.currentUser;
  return `<h3>Account settings</h3><form id="modal-form"><div class="field"><label>Display name</label><input type="text" id="f-settings-name" value="${esc(user.name)}" required></div><div class="field"><label>School email</label><input type="email" id="f-settings-email" value="${esc(user.email||'')}" required></div><div class="field"><label>New password (optional)</label><input type="text" id="f-settings-password" placeholder="Leave blank to keep current password"></div><div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button><button type="submit" class="btn btn-gold">Save settings</button></div></form>`;
}
function fmtMessageTime(iso){
  if(!iso) return '';
  const dt = new Date(iso);
  if(isNaN(dt)) return '';
  const now = new Date();
  const sameDay = dt.toDateString()===now.toDateString();
  const time = dt.toLocaleTimeString('en-US', {hour:'numeric', minute:'2-digit'});
  return sameDay ? time : dt.toLocaleDateString('en-US', {month:'short', day:'numeric'}) + ' · ' + time;
}
function messageAttachmentHtml(msg){
  if(!msg.fileDataUrl) return '';
  const isImage = (msg.fileMimeType||'').startsWith('image/');
  if(isImage) return `<a href="${esc(msg.fileDataUrl)}" data-preview data-name="${esc(msg.fileName||'image')}" data-mime="${esc(msg.fileMimeType||'')}" data-size="${msg.fileSize||''}" class="bubble-image-link" title="View image"><img src="${esc(msg.fileDataUrl)}" alt="${esc(msg.fileName||'attachment')}" class="bubble-image"></a>`;
  return `<a class="attachment-chip" href="${esc(msg.fileDataUrl)}" data-preview data-name="${esc(msg.fileName||'File')}" data-mime="${esc(msg.fileMimeType||'')}" data-size="${msg.fileSize||''}" title="View ${esc(msg.fileName||'')}">${fileIcon(msg.fileName, msg.fileMimeType)} ${esc(msg.fileName||'File')}${msg.fileSize!==undefined?` <span>(${fmtFileSize(msg.fileSize)})</span>`:''}</a>`;
}
function modalMessagesEnhanced(){
  const user = state.currentUser;
  const payload = state.modal.payload || {};
  const mode = payload.mode || 'list';
  if(mode==='compose'){
    return `<div class="modal-header-row"><h3>New message</h3><button type="button" class="btn btn-ghost btn-sm" id="msg-back-btn">&larr; Back</button></div>
    <div class="field">
      <label>Send to</label>
      <div class="recipient-picker">
        <input type="text" id="f-message-to-search" placeholder="Type a name…" autocomplete="off">
        <div id="f-message-to-suggestions" class="recipient-suggestions" style="display:none;"></div>
      </div>
    </div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button></div>`;
  }
  if(mode==='thread'){
    const other = getUser(payload.otherId);
    const thread = other ? conversationMessages(user.id, other.id) : [];
    return `<div class="modal-header-row"><h3>${other ? esc(other.name) : 'Conversation'}</h3><button type="button" class="btn btn-ghost btn-sm" id="msg-back-btn">&larr; Back</button></div>
    ${!other ? '<div class="empty">This person is no longer available.</div>' : `
    <div class="message-thread" id="message-thread">
      ${thread.length ? thread.map(msg=>{
        const mine = msg.fromId===user.id;
        return `<div class="bubble-row ${mine?'bubble-row-mine':''}">
          <div class="bubble ${mine?'bubble-mine':'bubble-theirs'}">
            ${msg.body ? `<div class="bubble-text">${esc(msg.body).replace(/\n/g,'<br>')}</div>` : ''}
            ${messageAttachmentHtml(msg)}
            <div class="bubble-time">${fmtMessageTime(msg.sentAt)}</div>
          </div>
        </div>`;
      }).join('') : '<div class="empty"><div class="glyph">&#128172;</div>Say hello — no messages yet.</div>'}
    </div>
    <form id="modal-form" class="thread-composer">
      <input type="hidden" id="f-message-to" value="${esc(other.id)}">
      <div id="f-message-file-preview" class="file-preview" style="display:none;"></div>
      <div class="thread-input-row">
        <label class="thread-attach-btn" title="Attach a file">📎<input type="file" id="f-message-file" style="display:none;"></label>
        <textarea id="f-message-body" placeholder="Type a message…" rows="1"></textarea>
        <button type="submit" class="btn btn-gold thread-send-btn">Send</button>
      </div>
    </form>`}`;
  }
  const rows = conversationsForUser(user);
  return `<div class="modal-header-row"><h3>Messages</h3><button type="button" class="btn btn-gold btn-sm" id="msg-new-btn">+ New message</button></div>
  <div class="message-list">
    ${rows.length ? rows.map(row=>{
      if(!row.other) return '';
      const preview = row.last.body ? row.last.body : (row.last.fileName ? '📎 ' + row.last.fileName : '');
      const you = row.last.fromId===user.id ? 'You: ' : '';
      return `<button type="button" class="message-item conversation-item" data-open-thread="${esc(row.otherId)}">
        ${userAvatar(row.other)}
        <div class="conversation-info">
          <div class="row1"><b>${esc(row.other.name)}</b><span>${fmtMessageTime(row.last.sentAt)}</span></div>
          <div class="conversation-preview">${esc((you + preview).slice(0,90))}</div>
        </div>
        ${row.unread ? `<span class="notification-count">${row.unread}</span>` : ''}
      </button>`;
    }).join('') : '<div class="empty"><div class="glyph">&#128172;</div>No conversations yet.</div>'}
  </div>
  <div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Close</button></div>`;
}
function modalProfileEnhanced(){
  const user = state.currentUser;
  return `<h3>Profile</h3>
  <form id="modal-form">
    <div class="profile-modal">${userAvatar(user, 'avatar-large')}<b>${esc(user.name)}</b><span class="meta">${esc(user.email||user.username)} - ${esc(user.role)}</span></div>
    <div class="field"><label>Display name</label><input type="text" id="f-profile-name" value="${esc(user.name)}" required></div>
    <div class="field"><label>School email</label><input type="email" id="f-profile-email" value="${esc(user.email||'')}" required></div>
    <div class="field"><label>Profile picture</label><input type="file" id="f-profile-photo" accept="image/*"><div class="helper">Choose a photo from your computer, then save profile.</div></div>
    ${user.photoDataUrl ? '<label class="check-row"><input type="checkbox" id="f-profile-remove-photo"> Remove current picture</label>' : ''}
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button><button type="submit" class="btn btn-gold">Save profile</button></div>
  </form>`;
}
function modalAddStudent(){
  return `<h3>New student account</h3>
  <form id="modal-form">
    <div class="field"><label>Full name</label><input type="text" id="f-name" required></div>
    <div class="field"><label>School email</label><input type="email" id="f-email" placeholder="student@flc.edu" required></div>
    <div class="field"><label>LRN</label><input type="text" value="Generated automatically" readonly><div class="helper">A unique 12-digit LRN will be assigned when the account is created.</div></div>
    <div class="field"><label>Username</label><input type="text" id="f-username" required></div>
    <div class="field"><label>Temporary password</label><input type="text" id="f-password" required></div>
    <div class="field"><label>Education level</label>
      <select id="f-level"><option value="">— Choose level —</option>${EDU_LEVELS.map(lvl=>`<option value="${esc(lvl)}">${esc(lvl)}</option>`).join('')}</select>
    </div>
    <div class="field" id="f-student-type-field" style="display:none;"><label>Enrollment type</label><select id="f-student-type"><option value="Regular">Regular</option><option value="Irregular">Irregular</option></select></div>
    <div class="field"><label>Enroll in section</label>
      <select id="f-class"><option value="">— Choose a level first —</option></select>
    </div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button><button type="submit" class="btn btn-gold">Create account</button></div>
  </form>`;
}
function modalAddClass(){
  return `<h3>New grade &amp; section</h3>
  <form id="modal-form">
    <div class="field"><label>Education level</label><select id="f-level" required><option value="">— Choose level —</option>${EDU_LEVELS.map(lvl=>`<option value="${esc(lvl)}">${esc(lvl)}</option>`).join('')}</select></div>
    <div class="field"><label>Grade level</label><select id="f-grade" required><option value="">— Choose a level first —</option></select></div>
    <div class="field" id="f-student-type-field" style="display:none;"><label>Student type</label><select id="f-student-type"><option value="Regular">Regular</option><option value="Irregular">Irregular</option></select></div>
    <div class="field"><label>Section name</label><input type="text" id="f-section" list="f-section-list" placeholder="e.g. Section 1 - Faith" autocomplete="off" required><datalist id="f-section-list"></datalist><div class="helper">Type a new section, or pick a matching one already on record.</div></div>
    <div class="field"><label>Homeroom adviser (optional)</label>
      <select id="f-teacher"><option value="">— Unassigned —</option>${db.users.filter(u=>u.role==='teacher').map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>
    </div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button><button type="submit" class="btn btn-gold">Create section</button></div>
  </form>`;
}
function modalAddSchedule(classId){
  const cls = getClass(classId);
  const assignments = subjectAssignmentsOfClass(classId);
  return `<h3>Add schedule slot</h3>
  <form id="modal-form">
    <div class="field"><label>Section</label><input type="text" value="${esc(cls ? classLabel(cls) : '')}" disabled></div>
    <div class="field"><label>Subject</label><select id="f-schedule-cs" required><option value="">— Choose subject —</option>${assignments.map(cs=>{ const subject=getSubject(cs.subjectId); const teacher=getUser(cs.teacherId); return `<option value="${cs.id}">${esc(subject.name)}${teacher?' — '+esc(teacher.name):''}</option>`; }).join('')}</select></div>
    <div class="field"><label>Day</label><select id="f-schedule-day" required>${SCHOOL_DAYS.map(d=>`<option value="${esc(d)}">${esc(d)}</option>`).join('')}</select></div>
    <div class="field"><label>Start time</label><input type="time" id="f-schedule-start" required></div>
    <div class="field"><label>End time</label><input type="time" id="f-schedule-end" required></div>
    <div class="field"><label>Room (optional)</label><input type="text" id="f-schedule-room" placeholder="e.g. Room 204"></div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button><button type="submit" class="btn btn-gold">Add slot</button></div>
  </form>`;
}
function modalAddSubject(){
  return `<h3>New subject / course</h3>
  <form id="modal-form">
    <div class="field"><label>Subject or course name</label><input type="text" id="f-subject-name" placeholder="e.g. English" required></div>
    <div class="field"><label>Short code (optional)</label><input type="text" id="f-subject-code" placeholder="e.g. ENG" maxlength="12"></div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button><button type="submit" class="btn btn-gold">Create subject</button></div>
  </form>`;
}
function modalAssignSubject(classId){
  const assigned = new Set(subjectAssignmentsOfClass(classId).map(cs=>cs.subjectId));
  return `<h3>Assign subject to class</h3>
  <form id="modal-form">
    <div class="field"><label>Subject / course</label><select id="f-subject" required><option value="">— Choose subject —</option>${db.subjects.filter(s=>!assigned.has(s.id)).map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div>
    <div class="field"><label>Teacher</label><select id="f-subject-teacher"><option value="">— Unassigned —</option>${db.users.filter(u=>u.role==='teacher').map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button><button type="submit" class="btn btn-gold">Assign subject</button></div>
  </form>`;
}
function modalPostWork(){
  return `<h3>Post new work</h3>
  <form id="modal-form">
    <div class="field"><label>Subject / course</label><select id="f-class-subject" required>${subjectAssignmentsOfClass(state.selectedClassId).filter(cs=>cs.teacherId===state.currentUser.id).map(cs=>{ const subject=getSubject(cs.subjectId); return `<option value="${cs.id}" ${cs.id===state.selectedClassSubjectId?'selected':''}>${esc(subject.name)}</option>`; }).join('')}</select></div>
    <div class="field"><label>Type</label>
      <select id="f-type"><option>Assignment</option><option>Quiz</option><option>Project</option><option>Handout</option></select>
    </div>
    <div class="field"><label>Title</label><input type="text" id="f-title" required></div>
    <div class="field"><label>Instructions / description</label><textarea id="f-desc"></textarea></div>
    <div class="field"><label>Due date (optional)</label><input type="date" id="f-due"></div>
    <div class="field"><label>Attach files (optional)</label><input type="file" id="f-files" multiple><div class="helper">Attach handouts, worksheets, or references (roughly 4MB total).</div></div>
    <div class="field"><label class="check-row"><input type="checkbox" id="f-allow-submit"> Allow students to submit their work online</label></div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button><button type="submit" class="btn btn-gold" id="post-work-submit">Post to class</button></div>
  </form>`;
}
function modalAddBehavior(){
  const cls = getClass(state.selectedClassId);
  const students = cls ? studentsOfClass(cls.id) : [];
  const today = new Date().toISOString().slice(0,10);
  return `<h3>Log behavior note</h3>
  <form id="modal-form">
    <div class="field"><label>Student</label><select id="f-behavior-student" required><option value="">— Choose student —</option>${students.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div>
    <div class="field"><label>Type</label><select id="f-behavior-type"><option value="Positive">Positive</option><option value="Warning">Warning</option><option value="Incident">Incident</option></select></div>
    <div class="field"><label>Date</label><input type="date" id="f-behavior-date" value="${today}" required></div>
    <div class="field"><label>Note</label><textarea id="f-behavior-note" placeholder="Describe what happened…" required></textarea></div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button><button type="submit" class="btn btn-gold">Save note</button></div>
  </form>`;
}
function modalSubmitWork(materialId){
  const material = db.materials.find(m=>m.id===materialId);
  if(!material) return '<h3>Work unavailable</h3><button type="button" class="btn btn-ghost" id="modal-cancel">Close</button>';
  const existing = submissionFor(materialId, state.currentUser.id);
  return `<h3>Submit — ${esc(material.title)}</h3>
  <div class="helper" style="margin-bottom:14px;">${material.dueDate ? `Due ${fmtDate(material.dueDate)}` : 'No due date set.'}</div>
  <form id="modal-form">
    <div class="field"><label>Notes / answer (optional)</label><textarea id="f-submit-text">${esc(existing ? (existing.textAnswer||'') : '')}</textarea></div>
    <div class="field"><label>Attach your file${existing && existing.fileName ? ' (optional — replaces current file)' : ' (optional)'}</label><input type="file" id="f-submit-file"><div class="helper">${existing && existing.fileName ? `Currently attached: ${esc(existing.fileName)}.` : 'Roughly 4MB max.'}</div></div>
    <div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Cancel</button><button type="submit" class="btn btn-gold" id="submit-work-submit">${existing ? 'Update submission' : 'Submit'}</button></div>
  </form>`;
}
function modalViewSubmissions(materialId){
  const material = db.materials.find(m=>m.id===materialId);
  if(!material) return '<h3>Work unavailable</h3><button type="button" class="btn btn-ghost" id="modal-cancel">Close</button>';
  const cls = getClass(material.classId);
  const students = cls ? studentsOfClass(cls.id) : [];
  const rows = students.map(s=>{
    const sub = submissionFor(materialId, s.id);
    const grade = db.grades.find(g=>g.studentId===s.id && g.materialId===materialId);
    return `<div class="mat-item" data-sub-row="${s.id}">
      <div class="row1"><h4>${esc(s.name)}</h4>${sub ? '<span class="pill pill-success">Submitted</span>' : '<span class="pill pill-slate">Not submitted</span>'}</div>
      ${sub ? `
        <div class="meta">Submitted ${fmtDate((sub.submittedAt||'').slice(0,10))}</div>
        <div class="desc submission-answer" id="answer-${s.id}">
          ${sub.textAnswer ? `<div style="margin-bottom:8px; white-space:pre-wrap;">${esc(sub.textAnswer)}</div>` : ''}
          ${sub.fileName ? `<a class="attachment-chip attachment-view" href="${esc(sub.fileDataUrl)}" data-preview data-owner="${esc(s.name)}" data-name="${esc(sub.fileName)}" data-mime="${esc(sub.fileMimeType||'')}" data-size="${sub.fileSize||''}" title="View ${esc(sub.fileName)}">${fileIcon(sub.fileName, sub.fileMimeType)} ${esc(sub.fileName)}${sub.fileSize!==undefined?` <span>(${fmtFileSize(sub.fileSize)})</span>`:''}</a>` : ''}
          ${!sub.textAnswer && !sub.fileName ? '<div class="empty">No answer content.</div>' : ''}
        </div>
        <div style="display:flex; gap:8px; align-items:center; margin-top:10px; flex-wrap:wrap;">
          <input class="score-input" type="number" min="0" max="10" placeholder="—" value="${grade?grade.score:''}" data-submission-score="${s.id}"> / 10
          <button type="button" class="btn btn-gold btn-sm" data-record-score="${s.id}">Record</button>
          ${grade ? '<span class="pill pill-success">Recorded to gradebook</span>' : ''}
        </div>
      ` : `<div class="meta">Waiting for the student to submit.</div>`}
    </div>`;
  }).join('');
  return `<h3>Submissions — ${esc(material.title)}</h3>${rows || '<div class="empty">No students enrolled in this section yet.</div>'}<div class="modal-actions"><button type="button" class="btn btn-ghost" id="modal-cancel">Close</button></div>`;
}
function readFileAsDataUrl(file){
  return new Promise((resolve, reject)=>{
    const reader = new FileReader();
    reader.onload = ()=>resolve(reader.result);
    reader.onerror = ()=>reject(reader.error);
    reader.readAsDataURL(file);
  });
}
function attachModalHandlers(type){
  const cancel = document.getElementById('modal-cancel'); if(cancel) cancel.onclick = closeModal;
  if(type==='viewSubmissions'){
    document.querySelectorAll('[data-toggle-answer]').forEach(btn=>{
      btn.onclick = ()=>{
        const el = document.getElementById('answer-'+btn.dataset.toggleAnswer);
        if(el) el.style.display = (el.style.display==='none' || !el.style.display) ? 'block' : 'none';
      };
    });
    document.querySelectorAll('[data-record-score]').forEach(btn=>{
      btn.onclick = async ()=>{
        const sid = btn.dataset.recordScore;
        const materialId = state.modal.payload.materialId;
        const input = document.querySelector(`[data-submission-score="${sid}"]`);
        const val = input ? input.value : '';
        if(val===''){ alert('Enter a score first.'); return; }
        const score = Math.max(0, Math.min(10, Number(val)));
        const material = db.materials.find(m=>m.id===materialId);
        if(!material) return;
        let g = db.grades.find(x=>x.studentId===sid && x.materialId===materialId);
        if(!g){ g = { id: uid('g'), classId: material.classId, studentId: sid, materialId, score, maxScore:10 }; db.grades.push(g); }
        else g.score = score;
        await saveDB();
        showToast('Score recorded to gradebook.');
        renderModal();
      };
    });
    return;
  }
  const form = document.getElementById('modal-form');
  if(!form) return;
  form.onsubmit = async (e)=>{
    e.preventDefault();
    if(type==='editUser'){
      const user = getUser(document.getElementById('f-user-id').value);
      if(!user) return;
      const name = document.getElementById('f-name').value.trim();
      const email = document.getElementById('f-email').value.trim().toLowerCase();
      const username = document.getElementById('f-username').value.trim();
      const duplicate = db.users.some(other=>other.id!==user.id && (other.username.toLowerCase()===username.toLowerCase() || (other.email||'').toLowerCase()===email));
      if(duplicate){ alert('That username or email is already taken.'); return; }
      user.name = name; user.email = email; user.username = username;
      if(user.role==='student'){
        user.lrn = user.lrn || generateUniqueLrn(user.id);
        user.classId = document.getElementById('f-class').value;
        const cls = getClass(user.classId);
        const level = document.getElementById('f-level') ? document.getElementById('f-level').value : (cls ? cls.level : '');
        const typeSel = document.getElementById('f-student-type');
        user.studentType = needsStudentType(level) && typeSel ? typeSel.value : '';
      }
      const password = document.getElementById('f-password').value;
      if(password) user.password = hashPassword(password);
      await saveDB(); closeModal(); showToast('Account updated.');
    } else if(type==='settings'){
      const user = state.currentUser;
      const email = document.getElementById('f-settings-email').value.trim().toLowerCase();
      const duplicate = db.users.some(other=>other.id!==user.id && (other.email||'').toLowerCase()===email);
      if(duplicate){ alert('That email is already taken.'); return; }
      user.name = document.getElementById('f-settings-name').value.trim();
      user.email = email;
      const password = document.getElementById('f-settings-password').value;
      if(password){ user.password = hashPassword(password); state.usingDefaultPassword = false; }
      await saveDB(); closeModal(); showToast('Settings updated.');
    } else if(type==='messages'){
      const toId = document.getElementById('f-message-to').value;
      const bodyField = document.getElementById('f-message-body');
      const body = bodyField ? bodyField.value.trim() : '';
      const fileInput = document.getElementById('f-message-file');
      const file = fileInput && fileInput.files ? fileInput.files[0] : null;
      if(!toId){ alert('Choose someone to message first.'); return; }
      if(!body && !file){ return; } // nothing to send, quietly ignore (e.g. stray Enter)
      if(file && file.size > 4 * 1024 * 1024){
        alert('That file is too large (about ' + fmtFileSize(file.size) + '). Please keep it under ~4MB.');
        return;
      }
      const sendBtn = document.querySelector('.thread-send-btn');
      if(sendBtn){ sendBtn.disabled = true; }
      let fileData = {};
      if(file){
        try{
          fileData = { fileName: file.name, fileSize: file.size, fileMimeType: file.type, fileDataUrl: await readFileAsDataUrl(file) };
        }catch(err){
          console.error('message attachment read failed', err);
          alert('That file could not be read. Please try again.');
          if(sendBtn){ sendBtn.disabled = false; }
          return;
        }
      }
      await mergeLatestMessages();
      db.messages.push({ id:uid('msg'), fromId:state.currentUser.id, toId, body, ...fileData, sentAt:new Date().toISOString() });
      await saveDB();
      state.modal.payload = { mode:'thread', otherId: toId };
      renderModal();
    } else if(type==='profile'){
      const user = state.currentUser;
      const email = document.getElementById('f-profile-email').value.trim().toLowerCase();
      const duplicate = db.users.some(other=>other.id!==user.id && (other.email||'').toLowerCase()===email);
      if(duplicate){ alert('That email is already taken.'); return; }
      user.name = document.getElementById('f-profile-name').value.trim();
      user.email = email;
      const removePhoto = document.getElementById('f-profile-remove-photo');
      const photoInput = document.getElementById('f-profile-photo');
      if(removePhoto && removePhoto.checked) user.photoDataUrl = '';
      if(photoInput && photoInput.files && photoInput.files[0]) user.photoDataUrl = await readFileAsDataUrl(photoInput.files[0]);
      await saveDB(); closeModal(); showToast('Profile updated.');
    } else if(type==='addTeacher'){
      const name = document.getElementById('f-name').value.trim();
      const email = document.getElementById('f-email').value.trim().toLowerCase();
      const username = document.getElementById('f-username').value.trim();
      const password = document.getElementById('f-password').value;
      if(db.users.some(u=>u.username===username || (u.email||'').toLowerCase()===email)){ alert('That username or email is already taken.'); return; }
      db.users.push({ id: uid('u'), role:'teacher', username, email, password:hashPassword(password), name, createdAt:new Date().toISOString() });
      await saveDB(); closeModal(); showToast('Teacher account created.');
    } else if(type==='addStudent'){
      const name = document.getElementById('f-name').value.trim();
      const email = document.getElementById('f-email').value.trim().toLowerCase();
      const lrn = generateUniqueLrn();
      const username = document.getElementById('f-username').value.trim();
      const password = document.getElementById('f-password').value;
      const classId = document.getElementById('f-class').value;
      const level = document.getElementById('f-level').value;
      const studentType = needsStudentType(level) ? document.getElementById('f-student-type').value : '';
      if(db.users.some(u=>u.username===username || (u.email||'').toLowerCase()===email)){ alert('That username or email is already taken.'); return; }
      db.users.push({ id: uid('u'), role:'student', username, email, password:hashPassword(password), name, lrn, classId, studentType, createdAt:new Date().toISOString() });
      await saveDB(); closeModal(); showToast('Student account created.');
    } else if(type==='addClass'){
      const level = document.getElementById('f-level').value;
      const grade = document.getElementById('f-grade').value.trim();
      const section = document.getElementById('f-section').value.trim();
      const teacherId = document.getElementById('f-teacher').value;
      const studentType = needsStudentType(level) ? document.getElementById('f-student-type').value : '';
      if(!level){ alert('Choose an education level first.'); return; }
      if(!grade){ alert('Choose a grade/year level.'); return; }
      db.classes.push({ id: uid('c'), level, grade, section, teacherId, studentType, createdAt:new Date().toISOString() });
      await saveDB(); closeModal(); showToast('Section created.');
    } else if(type==='addSchedule'){
      const classSubjectId = document.getElementById('f-schedule-cs').value;
      const day = document.getElementById('f-schedule-day').value;
      const startTime = document.getElementById('f-schedule-start').value;
      const endTime = document.getElementById('f-schedule-end').value;
      const room = document.getElementById('f-schedule-room').value.trim();
      if(!classSubjectId){ alert('Choose a subject first.'); return; }
      if(!startTime || !endTime){ alert('Set a start and end time.'); return; }
      if(endTime <= startTime){ alert('End time must be after the start time.'); return; }
      db.schedules.push({ id: uid('sch'), classSubjectId, day, startTime, endTime, room });
      await saveDB(); closeModal(); showToast('Schedule slot added.');
    } else if(type==='postWork'){
      const classSubjectId = document.getElementById('f-class-subject').value;
      const mtype = document.getElementById('f-type').value;
      const title = document.getElementById('f-title').value.trim();
      const description = document.getElementById('f-desc').value.trim();
      const dueDate = document.getElementById('f-due').value;
      const fileInput = document.getElementById('f-files');
      const chosenFiles = fileInput && fileInput.files ? Array.from(fileInput.files) : [];
      const totalBytes = chosenFiles.reduce((sum,f)=>sum+f.size, 0);
      if(totalBytes > 4 * 1024 * 1024){
        alert('Attached files are too large (about ' + fmtFileSize(totalBytes) + '). Please keep total attachments under ~4MB.');
        return;
      }
      const submitBtn = document.getElementById('post-work-submit');
      if(submitBtn){ submitBtn.disabled = true; submitBtn.textContent = 'Posting…'; }
      let attachments = [];
      try{
        attachments = await Promise.all(chosenFiles.map(async f=>({
          id: uid('file'),
          name: f.name,
          size: f.size,
          mimeType: f.type,
          dataUrl: await readFileAsDataUrl(f),
        })));
      }catch(err){
        console.error('attachment read failed', err);
        alert('One of the attached files could not be read. Please try again.');
        if(submitBtn){ submitBtn.disabled = false; submitBtn.textContent = 'Post to class'; }
        return;
      }
      const allowOnlineSubmission = document.getElementById('f-allow-submit').checked;
      db.materials.push({ id: uid('m'), classId: state.selectedClassId, classSubjectId, type:mtype, title, description, dueDate, allowOnlineSubmission, postedAt: new Date().toISOString().slice(0,10), attachments });
      await saveDB(); closeModal(); showToast('Posted to class.');
    } else if(type==='submitWork'){
      const materialId = state.modal.payload.materialId;
      const material = db.materials.find(m=>m.id===materialId);
      if(!material){ closeModal(); return; }
      const textAnswer = document.getElementById('f-submit-text').value.trim();
      const fileInput = document.getElementById('f-submit-file');
      const file = fileInput && fileInput.files ? fileInput.files[0] : null;
      const existing = submissionFor(materialId, state.currentUser.id);
      if(!textAnswer && !file && !(existing && existing.fileName)){
        alert('Add a note or attach a file before submitting.');
        return;
      }
      if(file && file.size > 4 * 1024 * 1024){
        alert('That file is too large (about ' + fmtFileSize(file.size) + '). Please keep it under ~4MB.');
        return;
      }
      const submitBtn = document.getElementById('submit-work-submit');
      if(submitBtn){ submitBtn.disabled = true; submitBtn.textContent = 'Submitting…'; }
      let fileData = existing ? { fileName: existing.fileName||'', fileSize: existing.fileSize, fileMimeType: existing.fileMimeType||'', fileDataUrl: existing.fileDataUrl||'' } : { fileName:'', fileSize:undefined, fileMimeType:'', fileDataUrl:'' };
      if(file){
        try{
          fileData = { fileName: file.name, fileSize: file.size, fileMimeType: file.type, fileDataUrl: await readFileAsDataUrl(file) };
        }catch(err){
          console.error('submission file read failed', err);
          alert('That file could not be read. Please try again.');
          if(submitBtn){ submitBtn.disabled = false; submitBtn.textContent = existing?'Update submission':'Submit'; }
          return;
        }
      }
      if(existing){
        existing.textAnswer = textAnswer;
        Object.assign(existing, fileData);
        existing.submittedAt = new Date().toISOString();
      }else{
        db.submissions.push({ id: uid('sub'), materialId, studentId: state.currentUser.id, textAnswer, ...fileData, submittedAt: new Date().toISOString() });
      }
      await saveDB(); closeModal(); showToast('Work submitted.');
    } else if(type==='addSubject'){
      const name = document.getElementById('f-subject-name').value.trim();
      const code = document.getElementById('f-subject-code').value.trim().toUpperCase();
      if(db.subjects.some(subject=>subject.name.toLowerCase()===name.toLowerCase())){ alert('That subject already exists.'); return; }
      db.subjects.push({ id:uid('sub'), code, name, active:true });
      await saveDB(); closeModal(); showToast('Subject created.');
    } else if(type==='addBehavior'){
      const studentId = document.getElementById('f-behavior-student').value;
      const behaviorType = document.getElementById('f-behavior-type').value;
      const date = document.getElementById('f-behavior-date').value;
      const note = document.getElementById('f-behavior-note').value.trim();
      if(!studentId || !note){ alert('Choose a student and add a note before saving.'); return; }
      db.behavior.push({ id: uid('bh'), studentId, classId: state.selectedClassId, classSubjectId: state.selectedClassSubjectId||null, type: behaviorType, date, note, teacherId: state.currentUser.id, createdAt: new Date().toISOString() });
      await saveDB(); closeModal(); showToast('Behavior note saved.');
    } else if(type==='assignSubject'){
      const subjectId = document.getElementById('f-subject').value;
      const teacherId = document.getElementById('f-subject-teacher').value;
      if(!subjectId){ alert('Choose a subject first.'); return; }
      const classId = state.modal.payload.classId;
      if(db.classSubjects.some(cs=>cs.classId===classId && cs.subjectId===subjectId)){ alert('That subject is already assigned to this class.'); return; }
      db.classSubjects.push({ id:uid('cs'), classId, subjectId, teacherId, createdAt:new Date().toISOString() });
      await saveDB(); closeModal(); showToast('Subject assigned to class.');
    }
  };
}

/* ---------------------- boot ---------------------- */
(async function boot(){
  const splash = document.getElementById('splash');
  const status = document.getElementById('splash-status');
  const setStatus = (t)=>{ if(status) status.textContent = t; };
  const started = Date.now();
  const steps = ['Connecting to school records…', 'Loading classes and students…', 'Preparing your portal…'];
  let i = 0; setStatus(steps[0]);
  const ticker = setInterval(()=>{ i = Math.min(i+1, steps.length-1); setStatus(steps[i]); }, 900);
  try{
    await loadDB();
  }finally{
    clearInterval(ticker);
  }
  render();
  setStatus('Ready');
  // keep the splash up briefly so it doesn't flash on fast connections
  const wait = Math.max(0, 1100 - (Date.now() - started));
  setTimeout(()=>{
    if(!splash) return;
    splash.classList.add('hide');
    setTimeout(()=>splash.remove(), 600);
  }, wait);
})();