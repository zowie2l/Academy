/* =======================================================================
   analytics.js — performance monitoring add-ons for the DFLC portal
   - At-risk detection (low average / repeated absences) + automated alerts
   - Interactive dashboard charts (Chart.js)
   - Live updates through Supabase Realtime (20-second polling stays as backup)
   - Password hashing (SHA-256 + per-user salt)
   Loaded before app.js; everything here runs only when app.js calls it.
   ======================================================================= */

/* ---------- Settings: change these to match school policy ---------- */
const PASSING_GRADE = 75;   // % — averages below this raise an at-risk alert
const ABSENCE_LIMIT = 3;    // absences in one subject before an alert is raised

const CHART_COLORS = {
  green:'#12804F', greenDark:'#0B5D3B', greenSoft:'rgba(18,128,79,0.12)',
  gold:'#F4B41A', red:'#DC2626', redSoft:'rgba(220,38,38,0.85)', slate:'#94A3A0', grid:'#E2E9E5',
};

/* =======================================================================
   1) PERFORMANCE CALCULATIONS
   ======================================================================= */
function scorePct(g){ const max = Number(g.maxScore)||0; return max ? (100*Number(g.score||0)/max) : 0; }
function averagePct(grades){ return grades.length ? Math.round(grades.reduce((s,g)=>s+scorePct(g),0)/grades.length) : null; }
function findMaterial(id){ return db.materials.find(m=>m.id===id); }
function gradesInSubject(studentId, classSubjectId){
  return db.grades.filter(g=>g.studentId===studentId && (findMaterial(g.materialId)||{}).classSubjectId===classSubjectId);
}
function attendanceRecords(classId, classSubjectId){
  return db.attendance.filter(a=>a.classId===classId && (classSubjectId===undefined || a.classSubjectId===classSubjectId));
}
function attendanceCounts(studentId, records){
  const c = { present:0, late:0, absent:0 };
  records.forEach(a=>{ const s = a.records && a.records[studentId]; if(c[s]!==undefined) c[s]++; });
  c.total = c.present + c.late + c.absent;
  c.rate = c.total ? Math.round(100*(c.present + c.late)/c.total) : null;
  return c;
}
function latestDate(list, key){ return list.map(x=>x[key]).filter(Boolean).sort().pop() || null; }

// Risk for one student — in one subject (classSubjectId given) or across all subjects.
function studentRisk(studentId, classId, classSubjectId){
  const grades = classSubjectId ? gradesInSubject(studentId, classSubjectId) : db.grades.filter(g=>g.studentId===studentId);
  const records = classSubjectId ? attendanceRecords(classId, classSubjectId) : attendanceRecords(classId);
  const att = attendanceCounts(studentId, records);
  const avg = averagePct(grades);
  const reasons = [];
  if(avg!==null && avg < PASSING_GRADE) reasons.push({ kind:'grade', text:`Average ${avg}% (passing is ${PASSING_GRADE}%)` });
  if(att.absent >= ABSENCE_LIMIT) reasons.push({ kind:'absence', text:`${att.absent} absence${att.absent===1?'':'s'}` });
  const gradeDates = grades.map(g=>(findMaterial(g.materialId)||{}).postedAt).filter(Boolean).sort();
  const absentDates = records.filter(a=>a.records && a.records[studentId]==='absent').map(a=>a.date).sort();
  return { avg, att, gradedCount:grades.length, reasons, atRisk:reasons.length>0,
           lastGradeDate:gradeDates.pop()||null, lastAbsentDate:absentDates.pop()||null };
}

// Every (student × subject) pair a teacher handles that is currently at risk.
function atRiskForTeacher(teacherId){
  const out = [];
  subjectAssignmentsOfTeacher(teacherId).forEach(cs=>{
    const cls = getClass(cs.classId); const subject = getSubject(cs.subjectId);
    studentsOfClass(cs.classId).forEach(student=>{
      const risk = studentRisk(student.id, cs.classId, cs.id);
      if(risk.atRisk) out.push({ student, cs, cls, subject, risk });
    });
  });
  return out;
}
// Overall (all subjects) risk for every enrolled student — used by the admin.
function atRiskOverall(){
  return db.users.filter(u=>u.role==='student' && u.classId).map(student=>{
    const risk = studentRisk(student.id, student.classId);
    return { student, cls:getClass(student.classId), risk };
  });
}

/* =======================================================================
   2) AUTOMATED ALERTS (merged into the bell notifications)
   An alert's id includes the number of graded items / absences, so a student
   who stays below passing gets alerted again when a new low score or another
   absence is recorded — but the same situation never alerts twice.
   ======================================================================= */
function riskAlertsFor(user, role){
  if(!user) return [];
  const items = [];
  if(role==='student'){
    const cls = getClass(user.classId);
    if(!cls) return [];
    subjectAssignmentsOfClass(cls.id).forEach(cs=>{
      const subject = getSubject(cs.subjectId); const name = subject ? subject.name : 'a subject';
      const r = studentRisk(user.id, cls.id, cs.id);
      if(r.avg!==null && r.avg < PASSING_GRADE)
        items.push({ id:`risk-g-${user.id}-${cs.id}-${r.gradedCount}`, risk:true, title:`⚠ Low grade in ${name}`,
          body:`Your average is ${r.avg}%. The passing mark is ${PASSING_GRADE}% — talk to your teacher about catching up.`, date:r.lastGradeDate });
      if(r.att.absent >= ABSENCE_LIMIT)
        items.push({ id:`risk-a-${user.id}-${cs.id}-${r.att.absent}`, risk:true, title:`⚠ Attendance warning: ${name}`,
          body:`You have ${r.att.absent} absences in ${name}.`, date:r.lastAbsentDate ? r.lastAbsentDate+'T08:00:00' : null });
    });
  }else if(role==='teacher'){
    atRiskForTeacher(user.id).forEach(({student, cs, cls, subject, risk})=>{
      const where = `${subject?subject.name:'Subject'} · ${cls?classLabel(cls):''}`;
      if(risk.avg!==null && risk.avg < PASSING_GRADE)
        items.push({ id:`risk-g-${student.id}-${cs.id}-${risk.gradedCount}`, risk:true, title:`⚠ At risk: ${student.name}`,
          body:`${where} — average ${risk.avg}% (below ${PASSING_GRADE}%).`, date:risk.lastGradeDate });
      if(risk.att.absent >= ABSENCE_LIMIT)
        items.push({ id:`risk-a-${student.id}-${cs.id}-${risk.att.absent}`, risk:true, title:`⚠ Frequent absences: ${student.name}`,
          body:`${where} — ${risk.att.absent} absences.`, date:risk.lastAbsentDate ? risk.lastAbsentDate+'T08:00:00' : null });
    });
  }else if(role==='admin'){
    atRiskOverall().filter(x=>x.risk.atRisk).forEach(({student, cls, risk})=>{
      items.push({ id:`risk-o-${student.id}-${risk.gradedCount}-${risk.att.absent}`, risk:true, title:`⚠ At-risk student: ${student.name}`,
        body:`${cls?classLabel(cls):''} — ${risk.reasons.map(r=>r.text).join(', ')}.`, date:risk.lastGradeDate || (risk.lastAbsentDate ? risk.lastAbsentDate+'T08:00:00' : null) });
    });
  }
  return items;
}
// app.js renamed its own builder to baseNotificationsForUser; this adds the risk alerts on top.
function notificationsForUser(user, role){
  const risk = riskAlertsFor(user, role);
  const base = baseNotificationsForUser(user, role);
  return risk.concat(base).sort((a,b)=>(b.date||'').localeCompare(a.date||''));
}

/* =======================================================================
   3) CHARTS
   Render functions call chartBox(config) to drop in a <canvas>; render()
   calls mountCharts() after the HTML is on the page.
   ======================================================================= */
let pendingCharts = [];
let liveCharts = [];
function chartBox(config, height){
  const id = 'chart-' + Math.random().toString(36).slice(2,9);
  pendingCharts.push({ id, config });
  return `<div class="chart-box" style="height:${height||240}px"><canvas id="${id}" role="img"></canvas></div>`;
}
function chartEmpty(text){ return `<div class="chart-empty"><div class="glyph">📊</div>${text}</div>`; }
function mountCharts(){
  liveCharts.forEach(c=>{ try{ c.destroy(); }catch(e){} });
  liveCharts = [];
  const queue = pendingCharts; pendingCharts = [];
  if(typeof Chart==='undefined'){
    queue.forEach(({id})=>{ const el=document.getElementById(id); if(el) el.parentNode.outerHTML = chartEmpty('Charts need an internet connection to load.'); });
    return;
  }
  Chart.defaults.font.family = "'Plus Jakarta Sans', system-ui, sans-serif";
  Chart.defaults.color = '#5D6D66';
  Chart.defaults.plugins.tooltip.backgroundColor = '#13221B';
  Chart.defaults.plugins.tooltip.padding = 10;
  Chart.defaults.plugins.tooltip.cornerRadius = 8;
  queue.forEach(({id, config})=>{
    const el = document.getElementById(id);
    if(el) liveCharts.push(new Chart(el, config));
  });
}
const pctAxis = { min:0, max:100, ticks:{ callback:v=>v+'%', stepSize:25 }, grid:{ color:CHART_COLORS.grid } };
const plainAxis = { grid:{ display:false }, ticks:{ autoSkip:true, maxRotation:0 } };
// Dashed gold line at the passing mark, drawn across the whole chart.
function passingLinePlugin(horizontal){
  return { id:'passingLine', afterDatasetsDraw(chart){
    const { ctx, chartArea:a, scales } = chart; if(!a) return;
    const axis = horizontal ? scales.x : scales.y; const pos = axis.getPixelForValue(PASSING_GRADE);
    ctx.save(); ctx.strokeStyle = CHART_COLORS.gold; ctx.lineWidth = 2; ctx.setLineDash([6,5]);
    ctx.beginPath();
    if(horizontal){ ctx.moveTo(pos, a.top); ctx.lineTo(pos, a.bottom); } else { ctx.moveTo(a.left, pos); ctx.lineTo(a.right, pos); }
    ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#A16D00'; ctx.font = "700 10px 'Plus Jakarta Sans', sans-serif";
    if(horizontal){ ctx.textAlign='center'; ctx.fillText(`Passing ${PASSING_GRADE}%`, pos, a.top - 4); }
    else { ctx.textAlign='right'; ctx.fillText(`Passing ${PASSING_GRADE}%`, a.right, pos - 5); }
    ctx.restore();
  }};
}
function shortLabel(s, n){ s = String(s||''); return s.length>(n||16) ? s.slice(0,(n||16)-1)+'…' : s; }

// Bars that turn red when below passing, with a dashed passing line.
function chartPctBars(labels, values, opts){
  opts = opts || {};
  return chartBox({
    type:'bar',
    data:{ labels:labels.map(l=>shortLabel(l, opts.labelLen)), datasets:[
      { type:'bar', label:opts.label||'Average', data:values,
        backgroundColor:values.map(v=>v!==null && v<PASSING_GRADE ? CHART_COLORS.redSoft : CHART_COLORS.green),
        borderRadius:8, maxBarThickness:42, order:1 },
    ]},
    options:{ maintainAspectRatio:false, indexAxis:opts.horizontal?'y':'x',
      scales: opts.horizontal ? { x:pctAxis, y:plainAxis } : { y:pctAxis, x:plainAxis },
      layout:{ padding:{ top:14 } },
      plugins:{ legend:{ display:false }, tooltip:{ callbacks:{ title:(items)=>labels[items[0].dataIndex], label:(c)=>`${c.dataset.label}: ${c.parsed[opts.horizontal?'x':'y']}%` } } } },
    plugins:[ passingLinePlugin(!!opts.horizontal) ],
  }, opts.height);
}
function chartTrend(labels, values, fullLabels){
  return chartBox({
    type:'line',
    data:{ labels:labels.map(l=>shortLabel(l, 12)), datasets:[
      { label:'Score', data:values, borderColor:CHART_COLORS.green, backgroundColor:CHART_COLORS.greenSoft, fill:true, cubicInterpolationMode:'monotone', borderWidth:3,
        pointRadius:5, pointHoverRadius:7, pointBackgroundColor:values.map(v=>v<PASSING_GRADE?CHART_COLORS.red:CHART_COLORS.green), pointBorderColor:'#fff', pointBorderWidth:2 },
    ]},
    options:{ maintainAspectRatio:false, scales:{ y:pctAxis, x:plainAxis }, interaction:{ mode:'index', intersect:false }, layout:{ padding:{ top:14 } },
      plugins:{ legend:{ display:false }, tooltip:{ callbacks:{ title:(items)=>(fullLabels||labels)[items[0].dataIndex], label:(c)=>`${c.dataset.label}: ${Math.round(c.parsed.y)}%` } } } },
    plugins:[ passingLinePlugin(false) ],
  });
}
function chartAttendance(counts){
  if(!counts.total) return chartEmpty('No attendance recorded yet.');
  return chartBox({
    type:'doughnut',
    data:{ labels:['Present','Late','Absent'], datasets:[{ data:[counts.present, counts.late, counts.absent],
      backgroundColor:[CHART_COLORS.green, CHART_COLORS.gold, CHART_COLORS.red], borderColor:'#fff', borderWidth:3, hoverOffset:8 }] },
    options:{ maintainAspectRatio:false, cutout:'68%', plugins:{ legend:{ position:'bottom', labels:{ usePointStyle:true, padding:16 } },
      tooltip:{ callbacks:{ label:(c)=>`${c.label}: ${c.parsed} (${Math.round(100*c.parsed/counts.total)}%)` } } } },
    plugins:[ centerTextPlugin(`${counts.rate}%`, 'attendance') ],
  });
}
function chartRiskSplit(onTrack, atRisk, noData){
  const total = onTrack + atRisk + noData;
  if(!total) return chartEmpty('No enrolled students yet.');
  return chartBox({
    type:'doughnut',
    data:{ labels:['On track','At risk','No records yet'], datasets:[{ data:[onTrack, atRisk, noData],
      backgroundColor:[CHART_COLORS.green, CHART_COLORS.red, '#D5DED9'], borderColor:'#fff', borderWidth:3, hoverOffset:8 }] },
    options:{ maintainAspectRatio:false, cutout:'68%', plugins:{ legend:{ position:'bottom', labels:{ usePointStyle:true, padding:16 } } } },
    plugins:[ centerTextPlugin(String(atRisk), 'at risk') ],
  });
}
function centerTextPlugin(big, small){
  return { id:'centerText', afterDraw(chart){
    const { ctx, chartArea } = chart; if(!chartArea) return;
    const x = (chartArea.left+chartArea.right)/2, y = (chartArea.top+chartArea.bottom)/2;
    ctx.save(); ctx.textAlign='center'; ctx.textBaseline='middle';
    ctx.fillStyle='#13221B'; ctx.font="800 22px 'Plus Jakarta Sans', sans-serif"; ctx.fillText(big, x, y-8);
    ctx.fillStyle='#5D6D66'; ctx.font="600 11px 'Plus Jakarta Sans', sans-serif"; ctx.fillText(small, x, y+12);
    ctx.restore();
  }};
}

/* =======================================================================
   4) DASHBOARD SECTIONS (inserted into the overview pages by app.js)
   ======================================================================= */
function riskBadge(risk){
  if(risk.atRisk) return `<span class="pill pill-danger">At risk</span>`;
  if(risk.avg===null && !risk.att.total) return `<span class="pill pill-slate">No records</span>`;
  return `<span class="pill pill-success">On track</span>`;
}

function renderStudentPerformance(cls){
  const sid = state.currentUser.id;
  const overall = studentRisk(sid, cls.id);
  const graded = gradesOf(sid).map(g=>({ g, m:findMaterial(g.materialId) })).filter(x=>x.m)
    .sort((a,b)=>(a.m.postedAt||'').localeCompare(b.m.postedAt||''));
  const subjects = subjectAssignmentsOfClass(cls.id).map(cs=>({ cs, subject:getSubject(cs.subjectId), risk:studentRisk(sid, cls.id, cs.id) }));
  const subjectsWithGrades = subjects.filter(s=>s.risk.avg!==null);
  const banner = overall.atRisk
    ? `<div class="risk-banner danger"><div class="risk-icon">⚠</div><div><b>You need some attention in your studies</b><div>${subjects.filter(s=>s.risk.atRisk).map(s=>`${esc(s.subject?s.subject.name:'Subject')}: ${s.risk.reasons.map(r=>esc(r.text)).join(', ')}`).join(' · ') || overall.reasons.map(r=>esc(r.text)).join(', ')}</div></div></div>`
    : (overall.avg!==null
      ? `<div class="risk-banner ok"><div class="risk-icon">✓</div><div><b>You're on track — keep it up!</b><div>Overall average ${overall.avg}%${overall.att.rate!==null?` · ${overall.att.rate}% attendance`:''}</div></div></div>`
      : '');
  return `${banner}
  <div class="grid chart-grid" style="margin-bottom:18px;">
    <div class="card chart-card span-2"><div class="section-title">Grade trend <span class="chart-sub">Score on each graded item, oldest → newest</span></div>
      ${graded.length ? chartTrend(graded.map(x=>x.m.title), graded.map(x=>Math.round(scorePct(x.g))), graded.map(x=>x.m.title)) : chartEmpty('Your scores will appear here once work is graded.')}</div>
    <div class="card chart-card"><div class="section-title">Attendance</div>${chartAttendance(overall.att)}</div>
  </div>
  <div class="card chart-card" style="margin-bottom:18px;"><div class="section-title">Average per subject <span class="chart-sub">Red bars are below ${PASSING_GRADE}%</span></div>
    ${subjectsWithGrades.length ? chartPctBars(subjectsWithGrades.map(s=>s.subject?s.subject.name:'Subject'), subjectsWithGrades.map(s=>s.risk.avg), { height:220 }) : chartEmpty('No graded work yet.')}</div>`;
}

function renderTeacherPerformance(){
  const teacherId = state.currentUser.id;
  const atRisk = atRiskForTeacher(teacherId);
  const cs = state.selectedClassSubjectId ? getClassSubject(state.selectedClassSubjectId) : null;
  let charts = '';
  if(cs && cs.teacherId===teacherId){
    const cls = getClass(cs.classId); const subject = getSubject(cs.subjectId);
    const students = studentsOfClass(cs.classId);
    const work = materialsOfClassSubject(cs.id).filter(m=>m.type!=='Handout').slice().reverse();
    const workAvg = work.map(m=>({ m, avg:averagePct(db.grades.filter(g=>g.materialId===m.id)) })).filter(x=>x.avg!==null);
    const studentAvg = students.map(s=>({ s, avg:averagePct(gradesInSubject(s.id, cs.id)) })).filter(x=>x.avg!==null).sort((a,b)=>a.avg-b.avg);
    const classAtt = { present:0, late:0, absent:0 };
    attendanceRecords(cs.classId, cs.id).forEach(a=>Object.values(a.records||{}).forEach(s=>{ if(classAtt[s]!==undefined) classAtt[s]++; }));
    classAtt.total = classAtt.present+classAtt.late+classAtt.absent;
    classAtt.rate = classAtt.total ? Math.round(100*(classAtt.present+classAtt.late)/classAtt.total) : null;
    charts = `
    <div class="chart-heading">${esc(subject?subject.name:'Subject')} · ${esc(classLabel(cls))}</div>
    <div class="grid chart-grid" style="margin-bottom:18px;">
      <div class="card chart-card span-2"><div class="section-title">Class average per activity</div>
        ${workAvg.length ? chartPctBars(workAvg.map(x=>x.m.title), workAvg.map(x=>x.avg), { label:'Class average' }) : chartEmpty('Record scores in the Gradebook to see class results.')}</div>
      <div class="card chart-card"><div class="section-title">Attendance</div>${chartAttendance(classAtt)}</div>
    </div>
    <div class="card chart-card" style="margin-bottom:18px;"><div class="section-title">Student averages <span class="chart-sub">Lowest first · red is below ${PASSING_GRADE}%</span></div>
      ${studentAvg.length ? chartPctBars(studentAvg.map(x=>x.s.name), studentAvg.map(x=>x.avg), { horizontal:true, label:'Average', labelLen:22, height:Math.max(180, studentAvg.length*34+40) }) : chartEmpty('No scores recorded for this subject yet.')}</div>`;
  }
  return `${charts}${renderRiskTable(atRisk.map(x=>({ student:x.student, where:`${x.subject?x.subject.name:'Subject'} · ${x.cls?classLabel(x.cls):''}`, risk:x.risk })), 'Students needing attention', 'All your students are on track. 🎉')}`;
}

function renderAdminPerformance(){
  const overall = atRiskOverall();
  const atRisk = overall.filter(x=>x.risk.atRisk);
  const noData = overall.filter(x=>!x.risk.atRisk && x.risk.avg===null && !x.risk.att.total).length;
  const onTrack = overall.length - atRisk.length - noData;
  const sections = db.classes.map(cls=>{
    const studs = studentsOfClass(cls.id);
    const grades = db.grades.filter(g=>studs.some(s=>s.id===g.studentId));
    const att = { present:0, late:0, absent:0 };
    attendanceRecords(cls.id).forEach(a=>studs.forEach(s=>{ const st=a.records&&a.records[s.id]; if(att[st]!==undefined) att[st]++; }));
    const total = att.present+att.late+att.absent;
    return { cls, avg:averagePct(grades), rate: total ? Math.round(100*(att.present+att.late)/total) : null };
  });
  const withAvg = sections.filter(s=>s.avg!==null);
  const withRate = sections.filter(s=>s.rate!==null);
  return `
  <div class="grid chart-grid" style="margin-bottom:18px;">
    <div class="card chart-card span-2"><div class="section-title">Average grade per section</div>
      ${withAvg.length ? chartPctBars(withAvg.map(s=>classLabel(s.cls)), withAvg.map(s=>s.avg), { label:'Section average', labelLen:18 }) : chartEmpty('Section averages appear once teachers record scores.')}</div>
    <div class="card chart-card"><div class="section-title">Student status</div>${chartRiskSplit(onTrack, atRisk.length, noData)}</div>
  </div>
  <div class="card chart-card" style="margin-bottom:18px;"><div class="section-title">Attendance rate per section</div>
    ${withRate.length ? chartPctBars(withRate.map(s=>classLabel(s.cls)), withRate.map(s=>s.rate), { label:'Attendance rate', labelLen:18, height:220 }) : chartEmpty('No attendance recorded yet.')}</div>
  ${renderRiskTable(atRisk.map(x=>({ student:x.student, where:x.cls?classLabel(x.cls):'—', risk:x.risk })), 'At-risk students', 'No students are currently at risk. 🎉')}`;
}

function renderRiskTable(rows, title, emptyText){
  return `<div class="card" style="margin-bottom:20px;">
    <div class="section-title">${title} ${rows.length?`<span class="pill pill-danger">${rows.length}</span>`:''}</div>
    ${rows.length ? `<div style="overflow-x:auto;"><table>
      <thead><tr><th>Student</th><th>Class / Subject</th><th>Average</th><th>Absences</th><th>Reason</th></tr></thead>
      <tbody>${rows.map(r=>`<tr>
        <td><b>${esc(r.student.name)}</b></td>
        <td>${esc(r.where)}</td>
        <td class="mono" style="color:${r.risk.avg!==null && r.risk.avg<PASSING_GRADE?'var(--danger)':'inherit'}; font-weight:700;">${r.risk.avg!==null?r.risk.avg+'%':'—'}</td>
        <td class="mono" style="color:${r.risk.att.absent>=ABSENCE_LIMIT?'var(--danger)':'inherit'}; font-weight:700;">${r.risk.att.absent}</td>
        <td>${r.risk.reasons.map(x=>`<span class="pill ${x.kind==='grade'?'pill-danger':'pill-gold'}" style="margin:2px 4px 2px 0;">${x.kind==='grade'?'Low grade':'Absences'}</span>`).join('')}</td>
      </tr>`).join('')}</tbody></table></div>` : `<div class="empty">${emptyText}</div>`}
    <div class="helper" style="margin-top:12px;">A student is flagged when their average falls below ${PASSING_GRADE}% or they reach ${ABSENCE_LIMIT} absences in a subject.</div>
  </div>`;
}

/* =======================================================================
   5) LIVE UPDATES — Supabase Realtime
   Needs Realtime turned on for the app_state table (see realtime_setup.sql).
   If it isn't, the 20-second polling in app.js keeps working as before.
   ======================================================================= */
let realtimeChannel = null;
let realtimeDebounce = null;
let liveStatus = 'polling';
function startRealtime(){
  if(realtimeChannel || typeof supabaseClient==='undefined' || !supabaseClient.channel) return;
  try{
    realtimeChannel = supabaseClient
      .channel('app-state-live')
      .on('postgres_changes', { event:'*', schema:'public', table:APP_STATE_TABLE, filter:`key=eq.${DB_KEY}` }, ()=>{
        clearTimeout(realtimeDebounce);
        realtimeDebounce = setTimeout(()=>{ pollForUpdates(); }, 400);
      })
      .subscribe(status=>{ liveStatus = status==='SUBSCRIBED' ? 'live' : 'polling'; updateLiveIndicator(); });
  }catch(e){ console.warn('Realtime unavailable, using polling only', e); realtimeChannel = null; }
}
function stopRealtime(){
  if(realtimeChannel){ try{ supabaseClient.removeChannel(realtimeChannel); }catch(e){} }
  realtimeChannel = null; liveStatus = 'polling'; updateLiveIndicator();
}
function liveIndicatorHtml(){
  return `<span class="live-dot ${liveStatus==='live'?'on':''}" id="live-indicator" title="${liveStatus==='live'?'Receiving updates in real time':'Checking for updates every 20 seconds'}"><i></i>${liveStatus==='live'?'Live':'Auto-sync'}</span>`;
}
function updateLiveIndicator(){ const el = document.getElementById('live-indicator'); if(el) el.outerHTML = liveIndicatorHtml(); }

// After fresh data arrives, redraw the dashboard if the user is just looking at
// an overview page — never while they are typing or have a window open.
function refreshDashboardIfIdle(){
  if(state.modal || state.view==='login') return;
  const tab = state.view==='admin' ? state.adminTab : state.view==='teacher' ? state.teacherTab : state.studentTab;
  if(tab!=='overview') return;
  const a = document.activeElement;
  if(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  const y = window.scrollY;
  render();
  window.scrollTo(0, y);
}

/* =======================================================================
   6) PASSWORD HASHING — SHA-256 with a random salt per user.
   Stored as "sha256$<salt>$<hash>". Pure JS so it works on file://, http and https.
   ======================================================================= */
function sha256Hex(message){
  const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  const bytes = Array.from(new TextEncoder().encode(String(message)));
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while(bytes.length % 64 !== 56) bytes.push(0);
  const hi = Math.floor(bitLen / 0x100000000), lo = bitLen >>> 0;
  bytes.push((hi>>>24)&255,(hi>>>16)&255,(hi>>>8)&255,hi&255,(lo>>>24)&255,(lo>>>16)&255,(lo>>>8)&255,lo&255);
  const H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const W = new Array(64);
  const rotr = (x,n)=>(x>>>n)|(x<<(32-n));
  for(let i=0;i<bytes.length;i+=64){
    for(let t=0;t<16;t++) W[t] = (bytes[i+4*t]<<24)|(bytes[i+4*t+1]<<16)|(bytes[i+4*t+2]<<8)|bytes[i+4*t+3];
    for(let t=16;t<64;t++){
      const s0 = rotr(W[t-15],7)^rotr(W[t-15],18)^(W[t-15]>>>3);
      const s1 = rotr(W[t-2],17)^rotr(W[t-2],19)^(W[t-2]>>>10);
      W[t] = (W[t-16]+s0+W[t-7]+s1)|0;
    }
    let [a,b,c,d,e,f,g,h] = H;
    for(let t=0;t<64;t++){
      const S1 = rotr(e,6)^rotr(e,11)^rotr(e,25);
      const ch = (e&f)^(~e&g);
      const t1 = (h+S1+ch+K[t]+W[t])|0;
      const S0 = rotr(a,2)^rotr(a,13)^rotr(a,22);
      const maj = (a&b)^(a&c)^(b&c);
      const t2 = (S0+maj)|0;
      h=g; g=f; f=e; e=(d+t1)|0; d=c; c=b; b=a; a=(t1+t2)|0;
    }
    H[0]=(H[0]+a)|0; H[1]=(H[1]+b)|0; H[2]=(H[2]+c)|0; H[3]=(H[3]+d)|0;
    H[4]=(H[4]+e)|0; H[5]=(H[5]+f)|0; H[6]=(H[6]+g)|0; H[7]=(H[7]+h)|0;
  }
  return H.map(x=>(x>>>0).toString(16).padStart(8,'0')).join('');
}
function isHashedPassword(p){ return typeof p==='string' && p.startsWith('sha256$'); }
function hashPassword(plain){
  const salt = Array.from({length:16}, ()=>Math.floor(Math.random()*16).toString(16)).join('');
  return `sha256$${salt}$${sha256Hex(salt + ':' + plain)}`;
}
function verifyPassword(stored, plain){
  if(!stored) return false;
  if(!isHashedPassword(stored)) return stored === plain; // old plain-text record (upgraded on next save)
  const [, salt, hash] = stored.split('$');
  return sha256Hex(salt + ':' + plain) === hash;
}
function upgradePasswords(data){
  (data.users||[]).forEach(u=>{ if(u.password && !isHashedPassword(u.password)) u.password = hashPassword(u.password); });
}
