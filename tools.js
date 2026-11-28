// SkillAura tools — every tool sends its prompt through the Firebase AI Logic hybrid router (hybrid-ai.js).
// Resume-style data is flagged `private` → on-device (Gemini Nano) first, PII redacted; Strict privacy → cloud never used.

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const store = {
  get: (k, d = '') => { try { return localStorage.getItem('skillaura.' + k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('skillaura.' + k, v); } catch { /* storage blocked */ } }
};

// ── tiny, safe markdown renderer (escape first, then format) ──
function md(text) {
  const out = []; let list = null;
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of text.split('\n')) {
    const l = raw.trim();
    if (!l) { close(); continue; }
    let m;
    if ((m = l.match(/^#{1,4}\s+(.*)/))) { close(); out.push(`<h4>${inline(m[1])}</h4>`); }
    else if ((m = l.match(/^[-*•]\s+(.*)/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = l.match(/^\d+[.)]\s+(.*)/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); }
    else { close(); out.push(`<p>${inline(l)}</p>`); }
  }
  close(); return out.join('');
}

// ── tool definitions ──
const SYS = {
  resume: 'You are an expert resume reviewer and ATS specialist for students and freshers. Score the resume for the target role (and the job description if given). Return JSON only: score (overall 0-100), ats, content, skills, tone (each 0-100), verdict (one short sentence), strengths (3 short strings), gaps (3 short improvement recommendations), detected_skills (up to 8 technical skills found in the resume), missing_keywords (up to 6 role or job-description keywords the resume lacks), rewrites (rewrite the 3 weakest bullets with strong action verbs and measurable impact). Be concise.',
  interview: 'You are a friendly interview coach for freshers. Evaluate the candidate\'s answer. Reply in markdown with exactly these sections: ## Score (X/10 and one line why), ## What worked (2 bullets), ## What to improve (3 bullets), ## Stronger answer (rewrite using the STAR structure, under 120 words).',
  roadmap: 'You are a career mentor. Create a realistic week-by-week learning roadmap for the target role, starting from the learner\'s current skills. Reply in markdown: ## Goal (one line), then one "## Week N — focus" heading per week with 2 bullets (what to learn, one small project or practice task), then ## Final project (one idea). Be concise.',
  match: 'You are an ATS and recruiter assistant. Compare the resume with the job description. Reply in markdown with exactly these sections: ## Match score (X% and one line why), ## Matched keywords (comma list), ## Missing keywords (comma list), ## Tailoring tips (3 bullets).',
  builder: 'You are a resume writer for freshers. From the notes, write: ## Professional summary (2 sentences), ## Skills (grouped, one line per group), ## Experience & projects (3-5 bullets each starting with a strong action verb; add realistic measurable impact only if the notes support it). Do not invent employers, degrees or numbers that are not in the notes. Never output contact details.',
  question: 'You are an interview coach. Output exactly ONE realistic interview question for the role below. No preamble, no answer.'
};

const N = { type: 'number', nullable: false }, STR = { type: 'string', nullable: false }, STRS = { type: 'array', nullable: false, items: STR };
const RESUME_SCHEMA = { type: 'object', nullable: false,
  required: ['score', 'ats', 'content', 'skills', 'tone', 'verdict', 'strengths', 'gaps', 'detected_skills', 'missing_keywords', 'rewrites'],
  properties: { score: N, ats: N, content: N, skills: N, tone: N, verdict: STR, strengths: STRS, gaps: STRS, detected_skills: STRS, missing_keywords: STRS, rewrites: STRS } };
const clamp = x => Math.max(0, Math.min(100, Math.round(Number(x) || 0)));
const list = (h, a) => `<h4>${h}</h4><ul>${(a || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
const sub = (l, v) => `<div class="sub"><span>${l}</span><div class="bar"><i style="width:${v}%"></i></div><b>${v}</b></div>`;


const TOOLS = [
  { id: 'assistant', icon: 'chat', title: 'Quick Assistant', lead: 'Ask any career question. Short questions run on-device; long or complex ones go to the cloud.',
    fields: [{ k: 'q', label: 'Your question', type: 'textarea', ph: 'e.g. How do I explain a career gap in an interview?', min: 3 }],
    build: v => ({ text: v.q }) },
  { id: 'resume', icon: 'file', title: 'Resume Analyzer', lead: 'Get an ATS-style score, skill gaps, missing keywords and rewritten bullets. Your resume is private: on-device first, contact details redacted, and only the scores can be saved to your account.',
    fields: [{ k: 'role', label: 'Target role', type: 'text', ph: 'Frontend Developer (fresher)' },
             { k: 'jd', label: 'Job description (optional — improves the keyword match)', type: 'textarea', rows: 3, ph: 'Paste the job posting here…' },
             { k: 'resume', label: 'Resume text', type: 'textarea', vault: true, ph: 'Paste your resume here…', min: 30 }],
    build: v => ({ text: `Target role: ${v.role || 'not specified'}\n${v.jd ? `\nJob description:\n${v.jd}\n` : ''}\nResume:\n${v.resume}`, system: SYS.resume, private: true, schema: RESUME_SCHEMA, render: renderResume, copyText: copyResume }) },
  { id: 'interview', icon: 'mic', title: 'Interview Coach', lead: 'Practice an answer and get STAR-style feedback. Your answer stays private.',
    fields: [{ k: 'role', label: 'Role you are interviewing for', type: 'text', ph: 'Junior Web Developer' },
             { k: 'question', label: 'Interview question', type: 'textarea', min: 5, rows: 2, suggest: true, ph: 'Tell me about a project you are proud of.' },
             { k: 'answer', label: 'Your answer', type: 'textarea', ph: 'Type your answer as you would say it…', min: 20 }],
    build: v => ({ text: `Role: ${v.role || 'not specified'}\nQuestion: ${v.question}\nCandidate answer: ${v.answer}`, system: SYS.interview, private: true }) },
  { id: 'roadmap', icon: 'map', title: 'Career Roadmap', lead: 'Get a week-by-week learning plan for your target role.',
    fields: [{ k: 'role', label: 'Target role', type: 'text', ph: 'Full-stack developer', min: 3 },
             { k: 'skills', label: 'Skills you already have', type: 'textarea', rows: 3, ph: 'HTML, CSS, basic JavaScript' },
             { k: 'weeks', label: 'Time available', type: 'select', opts: ['4 weeks', '8 weeks', '12 weeks'] }],
    build: v => ({ text: `Target role: ${v.role}\nCurrent skills: ${v.skills || 'beginner'}\nTime available: ${v.weeks}`, system: SYS.roadmap }) },
  { id: 'match', icon: 'target', title: 'Job Matcher', lead: 'See how well your resume fits a job description and what keywords to add.',
    fields: [{ k: 'resume', label: 'Your resume', type: 'textarea', vault: true, ph: 'Paste your resume…', min: 30 },
             { k: 'jd', label: 'Job description', type: 'textarea', ph: 'Paste the job description…', min: 30 }],
    build: v => ({ text: `Resume:\n${v.resume}\n\nJob description:\n${v.jd}`, system: SYS.match, private: true }),
    pre: v => localMatch(v.resume, v.jd) },
  { id: 'builder', icon: 'layout', title: 'Resume Builder', lead: 'Turn rough notes into a polished resume. Contact details never go to any model — they are added locally.',
    fields: [{ k: 'name', label: 'Full name', type: 'text', local: true, ph: 'Asha Verma' },
             { k: 'contact', label: 'Email · phone · links (kept local)', type: 'text', local: true, ph: 'asha@example.com · +91 90000 00000 · github.com/asha' },
             { k: 'role', label: 'Target role', type: 'text', ph: 'Frontend Developer' },
             { k: 'edu', label: 'Education', type: 'text', ph: 'B.Tech CSE, 2026' },
             { k: 'notes', label: 'Skills, projects, internships (rough notes are fine)', type: 'textarea', min: 20, ph: 'Built a weather app in React with an API, made a portfolio site, know HTML CSS JS Git…' }],
    build: v => ({ text: `Target role: ${v.role}\nEducation: ${v.edu}\nNotes:\n${v.notes}`, system: SYS.builder, private: true }),
    after: (v, r, box) => renderPreview(v, r, box) }
];

// ── local (no-AI) keyword overlap: instant and fully offline ──
const STOP = new Set('the a an and or of to in for with on at by is are be as from that this you your we our will can have has it its not but into using use used etc'.split(' '));
const words = t => new Set((t.toLowerCase().match(/[a-z][a-z+#.]{2,}/g) || []).filter(w => !STOP.has(w)));
function localMatch(resume, jd) {
  const r = words(resume), j = [...words(jd)];
  if (!j.length) return '';
  const hit = j.filter(w => r.has(w)).length, pct = Math.round(hit / j.length * 100);
  return `<div class="quick"><span>${ico('bolt')} Instant local keyword match (no AI)</span><div class="bar"><i style="width:${pct}%"></i></div><b>${pct}%</b></div>`;
}

// ── state + UI ──
TOOLS.push({ id: 'vault', icon: 'folder', title: 'Resume Vault', lead: 'Manage, re-analyze, copy or download the resumes you chose to save. They stay in this browser only — never uploaded.', fields: [], custom: renderVault });
TOOLS.find(t => t.id === 'resume').custom = renderResumeApp;
const ORDER = ['resume', 'vault', 'builder', 'interview', 'roadmap', 'match', 'assistant']; // Resume Analyzer is the main tool
const GROUP = { resume: 'Resume suite', vault: 'Resume suite', builder: 'Resume suite', interview: 'Career preparation', roadmap: 'Career preparation', match: 'Career preparation', assistant: 'AI assistant' };
TOOLS.sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
const stats = { device: 0, cloud: 0, ms: [] };
// ════════ Icon set (inline SVG, Lucide-style strokes) ════════
const P = {
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>',
  folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z"/>',
  layout: '<rect x="3" y="3" width="18" height="7" rx="1"/><rect x="3" y="14" width="9" height="7" rx="1"/><rect x="16" y="14" width="5" height="7" rx="1"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3"/>',
  map: '<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="M9 12l2 2 4-4"/>',
  trend: '<path d="M22 7l-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
  layers: '<path d="M12 2l10 5-10 5L2 7z"/><path d="M2 17l10 5 10-5M2 12l10 5 10-5"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  copy: '<rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  trash: '<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  redo: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  spark: '<path d="M12 3l-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3z"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  cpu: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9z"/>',
  warn: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  bolt: '<path d="M13 2L3 14h9l-1 8 10-12h-9z"/>'
};
const ico = (n, c = '') => `<svg class="i ${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ''}</svg>`;
const hb = (n, k, text) => `<h4><span class="hb ${k}">${ico(n)}</span>${text}</h4>`;
const copyText = s => Promise.resolve(navigator.clipboard?.writeText(s)).catch(() => {});
const dotS = (c, txt) => `<span class="dot ${c}"></span>${txt}`;

// ════════ Resume Lab (Resume Analyzer screen) + Resume Vault — SkillAura design ════════
// NOTE: kept above the first render so every helper exists before it is used.
const wordsOf = s => (s.trim().match(/\S+/g) || []).length;
const PII_RE = [/[\w.+-]+@[\w-]+\.[\w.-]+/g, /(?:https?:\/\/)?(?:www\.)?(?:linkedin|github)\.com\/\S+/gi, /\+?\d[\d\s().-]{8,}\d/g];
const countPII = s => PII_RE.reduce((n, re) => n + (s.match(re) || []).length, 0);
const maskPII = s => s.replace(PII_RE[0], '[email]').replace(PII_RE[1], '[link]').replace(PII_RE[2], '[phone]');
const gradeOf = n => n >= 80 ? 'Strong' : n >= 60 ? 'Good' : n >= 40 ? 'Fair' : 'Needs work';
const ul = a => `<ul>${(a || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
const meter = (l, v) => `<div class="meter"><span>${l}</span><div class="bar"><i style="width:${v}%"></i></div><b>${v}</b></div>`;
const GRAD = '<defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b8c0f5"/><stop offset="1" stop-color="#f5b69e"/></linearGradient></defs>';
const ring = n => { const C = 2 * Math.PI * 52; return `<svg class="ring" viewBox="0 0 120 120" role="img" aria-label="Score ${n} out of 100">${GRAD}<circle cx="60" cy="60" r="52" class="trk"/><circle cx="60" cy="60" r="52" class="val" style="--len:${(n / 100 * C).toFixed(1)};--C:${C.toFixed(1)}" transform="rotate(-90 60 60)"/><text x="60" y="60" text-anchor="middle" class="num">${n}</text><text x="60" y="78" text-anchor="middle" class="of">/ 100</text></svg>`; };
const EMPTY = `<div class="ghost-state"><svg class="ring" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" class="trk"/><text x="60" y="68" text-anchor="middle" class="num">?</text></svg><b>Your score appears here</b><ul><li>${ico('target')} ATS match and four sub-scores</li><li>${ico('layers')} Skills found vs. skills missing</li><li>${ico('pen')} Ready-to-use rewrite suggestions</li></ul></div>`;
const SAMPLE = `Priya Sample — priya.sample@example.com | +91 98765 43210 | github.com/priya-sample
B.Tech Computer Engineering, 3rd year, Sample University (CGPA 8.2)
Skills: HTML, CSS, JavaScript, React basics, Git, Python
Projects: Weather app using a public API; Portfolio website; Student attendance tracker (Python + SQLite)
Certificates: Machine Learning with Python (online course)
Activities: Team lead of college coding club, organised 2 hackathons`;
const vaultGet = () => { try { return JSON.parse(store.get('vault.list', '[]')); } catch { return []; } };
const vaultSet = l => store.set('vault.list', JSON.stringify(l.slice(0, 20)));
const goTo = id => { current = TOOLS.find(x => x.id === id); location.hash = id; renderSide(); renderTool(); };
let lastAnalysis = null; // { text, score } of the latest result, so "Save to Vault" can attach the score

function renderResume(j, r = {}, v = {}) {
  const sc = clamp(j.score), n = countPII(v.resume || ''), lvl = sc >= 80 ? 3 : sc >= 60 ? 2 : sc >= 40 ? 1 : 0;
  lastAnalysis = { text: (v.resume || '').trim(), score: sc };
  const where = r.source === 'ON_DEVICE' ? 'Analyzed on your device' : r.source === 'IN_CLOUD' ? 'Analyzed in the cloud' : 'Simulated reply';
  const sent = r.source === 'ON_DEVICE' ? 'nothing was sent to the cloud' : r.source === 'IN_CLOUD' ? 'contact details removed before sending' : 'no model was called';
  const chip = (k, c) => `<span class="chip ${c}">${esc(k)}</span>`;
  const dn = (j.detected_skills || []).length, ms = (j.missing_keywords || []).length, cov = dn + ms ? Math.round(dn / (dn + ms) * 100) : 0;
  return `<div class="receipt">${ico('shield')}<div><b>${where}</b> · ${n ? `${n} contact detail${n > 1 ? 's' : ''} redacted · ` : ''}${sent}</div></div>
  <div class="hero"><div class="gauge">${ring(sc)}<span class="grade g${Math.min(4, Math.floor(sc / 20))}">${gradeOf(sc)}</span><div class="scale" title="Needs work · Fair · Good · Strong">${[0, 1, 2, 3].map(i => `<i class="${i <= lvl ? 'on' : ''}"></i>`).join('')}</div></div>
    <div class="hero-txt"><h3>${esc(j.verdict)}</h3><div class="meters">${meter('ATS match', clamp(j.ats))}${meter('Content', clamp(j.content))}${meter('Skills', clamp(j.skills))}${meter('Tone', clamp(j.tone))}</div></div></div>
  <div class="cols"><div class="blk">${hb('check', 'ok', 'Strengths')}${ul(j.strengths)}</div><div class="blk">${hb('trend', 'warn', 'Improve next')}${ul(j.gaps)}</div></div>
  <div class="blk">${hb('layers', 'info', 'Skill coverage')}<div class="cov"><b>${cov}%</b><span>keyword coverage</span><div class="bar"><i style="width:${cov}%"></i></div></div>
    <div class="chips">${(j.detected_skills || []).map(k => chip(k, 'ok')).join('')}${(j.missing_keywords || []).map(k => chip('+ ' + k, 'warn')).join('')}</div>
    <p class="note">Green = found in your resume · amber = worth adding if it is true</p></div>
  <div class="blk">${hb('pen', 'pen', 'Rewrite suggestions')}${(j.rewrites || []).map((x, i) => `<div class="rw"><small>Suggestion ${i + 1}</small>${esc(x)}<button type="button" data-copy="${esc(x)}" aria-label="Copy suggestion ${i + 1}">${ico('copy')}</button></div>`).join('') || '<p class="note">No rewrites returned — try again or add more detail.</p>'}</div>`;
}
const copyResume = j => `Resume score: ${clamp(j.score)}/100 (${gradeOf(clamp(j.score))})\n${j.verdict}\n\nStrengths:\n${(j.strengths || []).map(x => '- ' + x).join('\n')}\n\nImprove next:\n${(j.gaps || []).map(x => '- ' + x).join('\n')}\n\nSkills found: ${(j.detected_skills || []).join(', ')}\nMissing keywords: ${(j.missing_keywords || []).join(', ')}\n\nRewrites:\n${(j.rewrites || []).map(x => '- ' + x).join('\n')}`;

async function pdfToText(file) { // parsed in the browser with pdf.js — the PDF never leaves the device
  const base = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/';
  const pdfjs = await import(base + 'pdf.min.mjs');
  const code = await (await fetch(base + 'pdf.worker.min.mjs')).text();
  pdfjs.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  let out = '';
  for (let i = 1; i <= Math.min(doc.numPages, 6); i++) out += (await (await doc.getPage(i)).getTextContent()).items.map(x => x.str).join(' ') + '\n';
  return out.trim();
}

function renderResumeApp() {
  const g = k => esc(store.get('resume.' + k));
  $('#tool').innerHTML = `<h1>${ico(current.icon)} ${current.title}</h1><p class="lead">${current.lead}</p>
  <div class="rs-grid">
    <section class="rs-card">
      <div class="step"><span class="n">1</span><div><h2>Add your resume</h2><p>Drop a PDF or paste the text. It is read on your device.</p></div></div>
      <div class="drop" id="drop" tabindex="0" role="button" aria-label="Upload a PDF resume"><span class="ico">${ico('upload')}</span><b>Drop a PDF here, or click to browse</b><small>Text is extracted locally — the file is never uploaded</small></div>
      <input type="file" id="pdfIn" accept="application/pdf,text/plain" hidden>
      <p class="note" id="pdfMsg" aria-live="polite"></p>
      <form id="form" novalidate>
        <div class="field"><label for="f_resume">Resume text <span id="wc" class="wc">0 words</span></label><textarea id="f_resume" rows="8" placeholder="…or paste your resume here">${g('resume')}</textarea></div>
        <div class="step"><span class="n">2</span><div><h2>Aim at a role</h2><p>A job description makes the keyword match sharper.</p></div></div>
        <div class="field"><label for="f_role">Target role</label><input id="f_role" type="text" placeholder="Frontend Developer (fresher)" value="${g('role')}"></div>
        <div class="field"><label for="f_jd">Job description <span class="wc">optional</span></label><textarea id="f_jd" rows="3" placeholder="Paste the job posting…">${g('jd')}</textarea></div>
        <div class="actions"><button class="btn" id="run" type="submit">${ico('spark')} Analyze Resume</button><button type="button" class="btn ghost" id="sample">${ico('redo')} Try a sample</button><button type="button" class="btn ghost" id="clear">Clear</button></div>
        <span class="note" id="plan"></span>
      </form>
      <div class="vaultbar"><input id="vname" type="text" placeholder="Name this version (e.g. Frontend Internship v1)" aria-label="Resume name"><button type="button" class="btn ghost" id="vsave">${ico('save')} Save to Vault</button></div>
    </section>
    <section class="rs-card rs-out"><div class="out-head"><h2>Your analysis</h2></div><div class="result print-area" id="result">${EMPTY}</div></section>
  </div>`;
  const upd = () => { const n = wordsOf($('#f_resume').value), w = $('#wc'); w.textContent = n + ' words' + (n >= 30 ? ' · ready' : ' · 30+ needed'); w.classList.toggle('ok', n >= 30); };
  const setVal = (k, v) => { $('#f_' + k).value = v; store.set('resume.' + k, v); };
  async function readFile(f) {
    if (!f) return; const m = $('#pdfMsg'); m.textContent = 'Reading on this device…';
    try {
      const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
      const text = isPdf ? await pdfToText(f) : await f.text();
      if (wordsOf(text) < 10) throw new Error('no text');
      setVal('resume', text); upd(); showPlan(); m.textContent = `Read ${wordsOf(text)} words from ${f.name}. Nothing left your device.`;
    } catch { m.textContent = 'Could not read that file (scanned images are not supported, and the PDF reader needs a connection the first time). Please paste the text instead.'; }
  }
  const drop = $('#drop');
  drop.onclick = () => $('#pdfIn').click();
  drop.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#pdfIn').click(); } };
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => readFile(e.dataTransfer.files[0]));
  $('#pdfIn').onchange = e => { readFile(e.target.files[0]); e.target.value = ''; };
  $('#form').oninput = e => { if (e.target.id) store.set('resume.' + e.target.id.slice(2), e.target.value); upd(); showPlan(); };
  $('#form').onsubmit = e => { e.preventDefault(); run(); };
  $('#sample').onclick = () => { setVal('resume', SAMPLE); setVal('role', 'Frontend Developer (fresher)'); upd(); showPlan(); };
  $('#clear').onclick = () => { ['role', 'resume', 'jd'].forEach(k => setVal(k, '')); lastAnalysis = null; $('#pdfMsg').textContent = ''; upd(); showPlan(); $('#result').innerHTML = EMPTY; };
  $('#vsave').onclick = e => {
    const text = $('#f_resume').value.trim(); if (wordsOf(text) < 10) return toast(e.target, 'Add your resume first');
    const role = $('#f_role').value.trim().slice(0, 80), name = $('#vname').value.trim() || `${role || 'Resume'} · ${new Date().toLocaleDateString()}`;
    vaultSet([{ id: Date.now(), name: name.slice(0, 60), role, text, saved: Date.now(), score: lastAnalysis && lastAnalysis.text === text ? lastAnalysis.score : null }, ...vaultGet()]);
    $('#vname').value = ''; toast(e.target, 'Saved on this device');
  };
  $('#result').addEventListener('click', e => { const b = e.target.closest('[data-copy]'); if (!b) return; copyText(b.dataset.copy); b.classList.add('done'); setTimeout(() => b.classList.remove('done'), 1200); });
  upd(); showPlan();
}

function renderVault() {
  const list = vaultGet(), head = `<h1>${ico(current.icon)} ${current.title}</h1><p class="lead">${current.lead}</p>`;
  $('#tool').innerHTML = head + (list.length
    ? `<p class="note vnote">${list.length} saved · stored only in this browser (max 20)</p><div class="vgrid">${list.map(v => `<article class="vcard" data-id="${v.id}"><div class="vtop"><span class="vic">${ico('file')}</span><div class="vtt"><h3>${esc(v.name)}</h3><span class="note">${esc(v.role || 'No target role')}</span></div>${v.score != null ? `<span class="vscore g${Math.min(4, Math.floor(v.score / 20))}" title="Latest score">${v.score}</span>` : ''}</div><p class="vsnip">${esc(maskPII(v.text).slice(0, 170))}…</p><span class="note">${wordsOf(v.text)} words · ${new Date(v.saved).toLocaleDateString()}</span><div class="vact"><button class="btn" data-a="re" type="button">${ico('redo')} Re-analyze</button><button class="btn ghost" data-a="copy" type="button" aria-label="Copy">${ico('copy')}</button><button class="btn ghost" data-a="dl" type="button" aria-label="Download">${ico('download')}</button><button class="btn ghost" data-a="del" type="button" aria-label="Delete">${ico('trash')}</button></div></article>`).join('')}</div>`
    : `<div class="rs-card ghost-state"><div class="big">${ico('folder')}</div><b>Your vault is empty</b><span>Analyze a resume, then press “Save to Vault”. Versions stay in this browser and are never uploaded.</span><button class="btn" type="button" data-go="resume">Open Resume Analyzer</button></div>`);
  $('#tool').onclick = e => {
    if (e.target.closest('[data-go]')) return goTo('resume');
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const id = Number(b.closest('.vcard').dataset.id), v = vaultGet().find(x => x.id === id); if (!v) return;
    if (b.dataset.a === 'del') { vaultSet(vaultGet().filter(x => x.id !== id)); renderVault(); }
    if (b.dataset.a === 'copy') { copyText(v.text); b.classList.add('done'); setTimeout(() => b.classList.remove('done'), 1200); }
    if (b.dataset.a === 'dl') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([v.text], { type: 'text/plain' })); a.download = v.name.replace(/[^\w-]+/g, '_') + '.txt'; a.click(); URL.revokeObjectURL(a.href); }
    if (b.dataset.a === 're') { store.set('resume.resume', v.text); store.set('resume.role', v.role || ''); goTo('resume'); }
  };
}

let current = TOOLS.find(t => t.id === location.hash.slice(1)) || TOOLS[0];
let busy = false;

function renderSide() {
  const side = $('#side');
  if (side) {
    let last = '';
    side.innerHTML = TOOLS.map(t => {
      const g = GROUP[t.id] !== last ? '<div class="grp">' + (last = GROUP[t.id]) + '</div>' : '';
      return g + '<button data-id="' + t.id + '" ' + (t.id === current.id ? 'aria-current="true"' : '') + '><span class="ic">' + ico(t.icon) + '</span>' + t.title + '</button>';
    }).join('');
    side.onclick = e => {
      const b = e.target.closest('button');
      if (b && !busy) { current = TOOLS.find(t => t.id === b.dataset.id); location.hash = current.id; renderSide(); renderTool(); }
    };
  }
  // Sync new shell sidebar active state
  document.querySelectorAll('.nav-item[data-tool]').forEach(b => {
    b.classList.toggle('active', b.dataset.tool === current.id);
  });
  const bc = document.getElementById('bcPage');
  if (bc) bc.textContent = current.title;
}

function fieldHTML(f) {
  const saved = store.get(`${current.id}.${f.k}`);
  const id = 'f_' + f.k;
  let ctl;
  if (f.type === 'textarea') ctl = `<textarea id="${id}" placeholder="${esc(f.ph || '')}" ${f.rows ? `style="min-height:${f.rows * 28 + 30}px"` : ''}>${esc(saved)}</textarea>`;
  else if (f.type === 'select') ctl = `<select id="${id}">${f.opts.map(o => `<option ${o === saved ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
  else ctl = `<input type="text" id="${id}" placeholder="${esc(f.ph || '')}" value="${esc(saved)}" />`;
  const mini = [f.vault && '<button type="button" data-act="load">Load saved resume</button><button type="button" data-act="save">Save to this device</button>',
                f.suggest && '<button type="button" data-act="suggest">Suggest a question</button>'].filter(Boolean).join('');
  return `<div class="field"><label for="${id}"><span>${esc(f.label)}</span><span class="mini" data-k="${f.k}">${mini}</span></label>${ctl}</div>`;
}

function renderTool() {
  const t = current;
  $('#tool').onclick = null; $('#tool').classList.toggle('custom', !!t.custom);
  if (t.custom) { t.custom(); return; }
  $('#tool').innerHTML = `<h1>${ico(t.icon)} ${t.title}</h1><p class="lead">${t.lead}</p>
    <form id="form" novalidate>${t.fields.map(fieldHTML).join('')}
      <div class="actions"><button class="btn" id="run" type="submit">${ico('spark')} ${t.id === 'builder' ? 'Build my resume' : 'Run with SkillAura'}</button><span class="note" id="plan"></span></div>
    </form><div class="result print-area" id="result" hidden></div>`;
  $('#form').onsubmit = e => { e.preventDefault(); run(); };
  $('#form').oninput = e => { if (e.target.id) store.set(`${t.id}.${e.target.id.slice(2)}`, e.target.value); showPlan(); };
  $('#form').onclick = onMini;
  showPlan();
}

const values = () => Object.fromEntries(current.fields.map(f => [f.k, ($('#f_' + f.k)?.value || '').trim()]));
const strict = () => $('#strictToggle').checked;

function showPlan() {
  if (!current.build || !$('#plan')) return;
  const ai = window.SkillAuraAI; if (!ai || !$('#plan')) return;
  const b = current.build(values());
  const p = ai.plan(b.text, strict(), { private: b.private });
  $('#plan').textContent = `Routing: ${p.mode} — ${p.why}`;
}

async function onMini(e) {
  const act = e.target.dataset.act; if (!act) return;
  const k = e.target.closest('.mini').dataset.k;
  if (act === 'save') { store.set('vault.resume', $('#f_' + k).value); toast(e.target, 'Saved on this device only'); }
  if (act === 'load') { const v = store.get('vault.resume'); if (v) { $('#f_' + k).value = v; store.set(`${current.id}.${k}`, v); showPlan(); } else toast(e.target, 'Nothing saved yet'); }
  if (act === 'suggest') {
    const role = values().role; if (!role) return toast(e.target, 'Enter a role first');
    e.target.textContent = 'Thinking…';
    const r = await window.SkillAuraAI.ask(`Role: ${role}`, { strict: strict(), system: SYS.question });
    record(r); if (r.source !== 'ERROR') { $('#f_' + k).value = r.text.replace(/^["'\s-]+|["'\s]+$/g, ''); store.set(`interview.${k}`, $('#f_' + k).value); }
    e.target.textContent = 'Suggest a question';
  }
}
function toast(el, msg) { const old = el.innerHTML; el.textContent = msg; setTimeout(() => el.innerHTML = old, 1500); }

// function record(r) {
//   if (r.source === 'ON_DEVICE') stats.device++; else if (r.source === 'IN_CLOUD') stats.cloud++; else return;
//   stats.ms.push(r.ms);
//   $('#stDevice').textContent = stats.device; $('#stCloud').textContent = stats.cloud;
//   $('#stAvg').textContent = Math.round(stats.ms.reduce((a, b) => a + b, 0) / stats.ms.length);
// }




function record(r) {
  if (r.source === 'ON_DEVICE') {
    stats.device++;
  } else if (r.source === 'IN_CLOUD') {
    stats.cloud++;
  } else {
    return;
  }

  stats.ms.push(r.ms);

  const avg = Math.round(
    stats.ms.reduce((a, b) => a + b, 0) / stats.ms.length
  );

  // Update dashboard counters
  $('#stDevice').textContent = stats.device;
  $('#stCloud').textContent = stats.cloud;
  $('#stAvg').textContent = avg;

  // Notify dashboard AFTER updating counters
  window.dispatchEvent(new CustomEvent('statsupdate', {
    detail: {
      device: stats.device,
      cloud: stats.cloud,
      avg: avg
    }
  }));
}


function chips(r) {
  const src = { ON_DEVICE: ['device', `${ico('cpu')} Gemini Nano · On-device`], IN_CLOUD: ['cloud', `${ico('cloud')} Gemini · Cloud`], SIMULATED: ['', `${ico('warn')} Simulated`], ERROR: ['err', `${ico('warn')} Error`] }[r.source] || ['', r.source];
  const privacy = r.source === 'ON_DEVICE' ? 'Stayed on your device' : r.source === 'IN_CLOUD' ? (r.sensitive ? 'Cloud · contact details redacted' : 'Cloud') : '';
  return `<div class="chips"><span class="chip ${src[0]}">${src[1]}</span><span class="chip">${esc(r.mode)}</span><span class="chip">${r.ms} ms</span>${privacy ? `<span class="chip">${privacy}</span>` : ''}</div>`;
}

async function run() {
  if (busy) return;
  const t = current, v = values();
  const missing = t.fields.find(f => f.min && v[f.k].length < f.min);
  const box = $('#result'); box.hidden = false;
  if (missing) { box.innerHTML = `<div class="chips"><span class="chip err">Please fill in “${esc(missing.label)}”</span></div>`; return; }
  busy = true;
  const btn = $('#run'), label = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '<span class="spin"></span>Routing…';
  box.innerHTML = '<div class="scan"><div class="doc"><i></i><i></i><i></i><i></i><i></i><u></u></div><div><b>Scanning your resume…</b><span class="note">Firebase AI Logic is choosing a model. The first on-device run can take a while as Gemini Nano loads.</span></div></div>';
  const b = t.build(v);
  const r = await window.SkillAuraAI.ask(b.text, { strict: strict(), system: b.system, private: b.private, schema: b.schema });
  record(r);
  if (t.id === 'resume' && r.json) { const j = r.json; window.SkillAuraAI.saveAnalysis({ tool: 'resume', role: (v.role || 'unspecified').slice(0, 80), score: clamp(j.score), ats: clamp(j.ats), content: clamp(j.content), skills: clamp(j.skills), tone: clamp(j.tone), source: r.source, ms: r.ms, mode: r.mode }).then(ok => ok && setTimeout(loadHist, 800)).catch(() => {}); }
  if (t.after && r.source !== 'ERROR') t.after(v, r, box);
  else box.innerHTML = chips(r) + (t.pre ? t.pre(v) : '') + `<div class="out">${r.json && b.render ? b.render(r.json, r, v) : md(r.text)}</div>` +
    (r.source === 'ERROR' ? '' : '<div class="tools-row"><button class="btn ghost" id="copy" type="button">Copy</button></div>');
  $('#copy')?.addEventListener('click', e => { copyText(r.json && b.copyText ? b.copyText(r.json) : r.text); toast(e.target, 'Copied'); });
  btn.disabled = false; btn.innerHTML = label; busy = false;
}

function renderPreview(v, r, box) {
  const body = md(r.text);
  box.innerHTML = chips(r) + `<div class="preview"><h2>${esc(v.name || 'Your Name')}</h2><div class="contact">${esc(v.contact || '')}</div>
    ${v.edu ? `<h4>Education</h4><p>${esc(v.edu)}</p>` : ''}${body}</div>
    <div class="tools-row"><button class="btn ghost" id="dl" type="button">Download .txt</button><button class="btn ghost" id="pr" type="button">Print / Save PDF</button></div>
    <p class="note">Contact details were added in your browser and were never sent to any model.</p>`;
  $('#pr').onclick = () => print();
  $('#dl').onclick = () => {
    const txt = `${v.name}\n${v.contact}\n\nEDUCATION\n${v.edu}\n\n${r.text}`;
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([txt], { type: 'text/plain' })), download: 'resume.txt' });
    a.click(); URL.revokeObjectURL(a.href);
  };
}

// ── boot ──
$('#strictToggle').checked = store.get('strict') === '1';
$('#strictToggle').onchange = e => { store.set('strict', e.target.checked ? '1' : '0'); showPlan(); };
window.addEventListener('hashchange', () => { const t = TOOLS.find(t => t.id === location.hash.slice(1)); if (t && !busy) { current = t; renderSide(); renderTool(); } });
renderSide(); renderTool();

function renderAcct(u) {
  const el = $('#acct'); if (!el) return; const ai = window.SkillAuraAI;
  if (!u) {
    el.innerHTML = '<p><b>Track your progress</b> — sign in to keep your resume score history. Only scores are stored, never your resume text.</p><div class="tools-row"><button class="btn ghost" id="gGuest" type="button">Continue as guest</button><button class="btn" id="gGoogle" type="button">Sign in with Google</button></div><p class="note" id="acctMsg"></p>';
    const go = (id, fn) => $('#' + id).onclick = async () => { try { await fn(); } catch (e) { $('#acctMsg').textContent = /operation-not-allowed/.test(e.code || e.message) ? 'This sign-in method is not enabled in the Firebase console yet.' : 'Sign-in failed: ' + (e.message || e); } };
    go('gGuest', () => ai.account.guest()); go('gGoogle', () => ai.account.google());
  } else {
    el.innerHTML = `<p>Signed in as <b>${esc(u.isAnonymous ? 'Guest' : u.displayName || u.email || 'you')}</b></p><div class="tools-row"><button class="btn ghost" id="gOut" type="button">Sign out</button><button class="btn ghost" id="gClear" type="button">Clear my history</button></div>`;
    $('#gOut').onclick = () => ai.account.signOut();
    $('#gClear').onclick = async e => { await ai.clearAnalyses(); loadHist(); toast(e.target, 'Cleared'); };
  }
}
async function loadHist() {
  const box = $('#hist'), ai = window.SkillAuraAI; if (!box || !ai) return;
  let rows = []; try { rows = await ai.listAnalyses(8); } catch { /* offline / rules */ }
  if (!rows.length) { box.innerHTML = '<p class="note">No saved analyses yet. Run the Resume Analyzer while signed in to start tracking your score.</p>'; return; }
  const pts = rows.slice().reverse().map(r => clamp(r.score)), W = 240, H = 48;
  const xy = pts.map((p, i) => `${(6 + i * (W - 12) / Math.max(1, pts.length - 1)).toFixed(1)},${(H - 4 - p / 100 * (H - 8)).toFixed(1)}`).join(' ');
  box.innerHTML = `<h4>Resume score history</h4><svg class="spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="Score trend"><polyline points="${xy}" fill="none" stroke="currentColor" stroke-width="2"/>${xy.split(' ').map(p => `<circle cx="${p.split(',')[0]}" cy="${p.split(',')[1]}" r="3.5" fill="currentColor"/>`).join('')}</svg>` +
    `<ul class="hist">${rows.map(r => `<li><span>${r.createdAt ? r.createdAt.toLocaleDateString() : 'just now'}</span><span>${esc(r.role)}</span><b>${clamp(r.score)}</b><span class="chip ${r.source === 'ON_DEVICE' ? 'device' : 'cloud'}">${r.source === 'ON_DEVICE' ? 'on-device' : 'cloud'}</span></li>`).join('')}</ul>`;
}

async function boot() {
  window.SkillAuraAI.account?.onChange(u => { renderAcct(u); loadHist(); });
  showPlan();
  try {
    const st = await window.SkillAuraAI.status(), btn = $('#nanoBtn');
    if (btn) btn.style.display = st.nano === 'downloadable' || st.nano === 'downloading' ? 'inline-block' : 'none';
    $('#aiStatus').innerHTML = !st.configured ? dotS('', 'Simulated mode — add Firebase config to enable live inference')
      : st.nano === 'available' ? dotS('ok', 'Gemini Nano ready on this device')
      : st.nano === 'downloading' ? dotS('busy', 'Gemini Nano downloading…')
      : st.nano === 'downloadable' ? dotS('busy', 'Gemini Nano not downloaded yet — use the button')
      : dotS('cloud', 'No on-device model here → cloud fallback (Strict privacy will refuse)');
  } catch (e) { $('#aiStatus').innerHTML = dotS('cloud', 'On-device status unknown → cloud fallback'); }
}
$('#nanoBtn')?.addEventListener('click', async e => {
  const b = e.currentTarget; b.disabled = true;
  try { await window.SkillAuraAI.downloadNano(p => b.textContent = `Downloading ${p}%`); b.textContent = 'Model ready'; $('#aiStatus').innerHTML = dotS('ok', 'Gemini Nano ready on this device'); }
  catch (err) { b.textContent = 'Error: ' + err.message.slice(0, 60); b.disabled = false; }
});
if (window.SkillAuraAI) boot(); else window.addEventListener('skillaura-ready', boot, { once: true });

// ══════════════════════════════════════════════
// NEW: Dashboard app-shell integration
// Listens for the custom 'showtool' event fired by the
// new app.html shell when user clicks a sidebar nav item.
// ══════════════════════════════════════════════
window.addEventListener('showtool', e => {
  const id = e.detail;
  const t = TOOLS.find(x => x.id === id);
  if (!t) return;
  current = t;
  // Keep sidebar highlight in sync (legacy side panel may not exist in new shell)
  renderSide && renderSide();
  renderTool && renderTool();
  // Update topbar AI status dots in new shell
  updateNewShellStatus();
});

// Mirror AI status to the new shell's topbar dot + sidebar dot
function updateNewShellStatus() {
  if (!window.SkillAuraAI) return;
  window.SkillAuraAI.status().then(st => {
    // topbar dot
    const aiDot = document.getElementById('aiDot');
    const aiMini = document.getElementById('aiStatus');
    // sidebar dot
    const spDot = document.getElementById('spDot');
    const spTitle = document.getElementById('spTitle');
    // settings nano dot
    const nanoDot = document.getElementById('nanoStatusDot');
    const nanoTxt = document.getElementById('nanoStatusTxt');
    // Store runtime for settings panel
    window.__aiRuntime = st;

    if (st.nano === 'available') {
      if (aiDot) { aiDot.className = 'ai-dot ok'; }
      if (spDot) { spDot.className = 'sp-dot ok'; }
      if (spTitle) spTitle.textContent = 'Nano Ready';
      if (aiMini) aiMini.textContent = 'Gemini Nano · On-Device';
      if (nanoDot) { nanoDot.className = 'fs-dot fs-ok'; }
      if (nanoTxt) nanoTxt.textContent = 'Available · Chrome Prompt API';
    } else if (st.nano === 'downloading') {
      if (aiDot) { aiDot.className = 'ai-dot busy'; }
      if (spDot) { spDot.className = 'sp-dot busy'; }
      if (spTitle) spTitle.textContent = 'Downloading…';
      if (aiMini) aiMini.textContent = 'Downloading Nano…';
      if (nanoDot) { nanoDot.className = 'fs-dot fs-warn'; }
      if (nanoTxt) nanoTxt.textContent = 'Downloading…';
    } else if (!st.configured) {
      if (aiDot) { aiDot.className = 'ai-dot'; }
      if (spDot) { spDot.className = 'sp-dot'; }
      if (spTitle) spTitle.textContent = 'Simulated';
      if (aiMini) aiMini.textContent = 'Simulated mode';
    } else {
      if (aiDot) { aiDot.className = 'ai-dot cloud'; }
      if (spDot) { spDot.className = 'sp-dot'; }
      if (spTitle) spTitle.textContent = 'Cloud Fallback';
      if (aiMini) aiMini.textContent = 'Cloud AI · Firebase';
      if (nanoDot) { nanoDot.className = 'fs-dot fs-warn'; }
      if (nanoTxt) nanoTxt.textContent = 'Not available in this browser';
    }

    // Auth status dot in settings
    const authDot = document.getElementById('authStatusDot');
    const authTxt = document.getElementById('authStatusTxt');
    if (authDot && authTxt) {
      authDot.className = 'fs-dot fs-ok';
      authTxt.textContent = 'Connected · Guest or Google';
    }
  }).catch(() => {});
}

// Also update the new shell AI status dots on page load
window.addEventListener('skillaura-ready', updateNewShellStatus, { once: false });
setTimeout(updateNewShellStatus, 1200);

// Emit stats events so dashboard can update routing bars
const _origRecord = typeof record === 'function' ? record : null;
// Patch stats tracking to also fire DOM events
(function patchStats() {
  const origUpdate = window.SkillAuraAI;
  if (!origUpdate) { setTimeout(patchStats, 500); return; }
  // After each AI call, dispatch statsupdate + scoreupdate
  const originalAsk = origUpdate.ask?.bind(origUpdate);
  if (!originalAsk) return;
  origUpdate.ask = async function(...args) {
    const result = await originalAsk(...args);
    // // Fire stats event
    // window.dispatchEvent(new CustomEvent('statsupdate', { detail: {
    //   device: stats.device,
    //   cloud: stats.cloud,
    //   avg: stats.ms.length ? Math.round(stats.ms.reduce((a,b)=>a+b,0)/stats.ms.length) : null
    // }}));
    // Fire score event if resume result
    if (result.json && result.json.score !== undefined) {
      window.dispatchEvent(new CustomEvent('scoreupdate', { detail: { score: result.json.score }}));
    }
    return result;
  };
})();


