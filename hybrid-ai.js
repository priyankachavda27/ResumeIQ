// SkillAura hybrid AI router — Firebase AI Logic (web, SDK 12.5+) + App Check + Remote Config.
// Privacy-aware routing: resume/PII-style prompts are redacted locally and prefer the on-device
// Gemini Nano (Chrome Prompt API); long/complex prompts prefer the cloud; "Strict privacy" never uses cloud.
const cfg = await import('./firebase-config.js').catch(() => null); // missing config → clearly-labelled simulated mode
const LM_OPTS = { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
const V = '12.5.0', CDN = `https://www.gstatic.com/firebasejs/${V}/`;
const configured = !!cfg && !Object.values(cfg.firebaseConfig).some(v => String(v).startsWith('YOUR_')) && !String(cfg.APP_CHECK_SITE_KEY).startsWith('YOUR_');
let sdk = null, ready = null, longWords = cfg?.LONG_PROMPT_WORDS ?? 40, cloudModel = cfg?.CLOUD_MODEL ?? 'gemini-3.5-flash-lite';
const models = {};

const PII = [
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[EMAIL]'],
  [/(?:https?:\/\/)?(?:www\.)?(?:linkedin|github)\.com\/\S+/gi, '[PROFILE_URL]'],
  [/\+?\d[\d\s().-]{8,}\d/g, '[PHONE]']
];
const PRIVATE_WORDS = /\b(my (resume|cv|salary|experience|projects?)|resume|cv)\b/i;
const redact = t => PII.reduce((s, [re, tag]) => s.replace(re, tag), t);

export function plan(text, strict = false, opts = {}) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const sensitive = !!opts.private || PII.some(([re]) => (re.lastIndex = 0, re.test(text))) || PRIVATE_WORDS.test(text);
  let mode = 'PREFER_ON_DEVICE', why = 'Short prompt → on-device first';
  if (strict) { mode = 'ONLY_ON_DEVICE'; why = 'Strict privacy → cloud disabled'; }
  else if (sensitive) why = 'Personal career data → on-device first, PII redacted';
  else if (words > longWords) { mode = 'PREFER_IN_CLOUD'; why = 'Long / complex → cloud first'; }
  return { mode, why, words, sensitive };
}

async function init() {
  if (!configured) return null;
  try {
    const [app, ai, ac, rc, au, fs] = await Promise.all(['app', 'ai', 'app-check', 'remote-config', 'auth', 'firestore'].map(m => import(`${CDN}firebase-${m}.js`)));
    if (cfg.APP_CHECK_DEBUG_TOKEN) self.FIREBASE_APPCHECK_DEBUG_TOKEN = cfg.APP_CHECK_DEBUG_TOKEN;
    const fb = app.initializeApp(cfg.firebaseConfig);
    ac.initializeAppCheck(fb, { provider: new ac.ReCaptchaEnterpriseProvider(cfg.APP_CHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
    try { // Remote Config: tune routing without redeploying
      const r = rc.getRemoteConfig(fb);
      r.defaultConfig = { long_prompt_words: longWords, cloud_model: cloudModel };
      if (navigator.onLine) await Promise.race([rc.fetchAndActivate(r), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 4000))]);
      longWords = rc.getNumber(r, 'long_prompt_words') || longWords;
      cloudModel = rc.getString(r, 'cloud_model') || cloudModel;
    } catch (e) { console.warn('Remote Config unavailable, using defaults', e); }
    return { ai: ai.getAI(fb, { backend: new ai.GoogleAIBackend() }), ...ai, fb, au, fs };
  } catch (e) { console.warn('Firebase init failed → simulated mode', e); return null; }
}
// Structured output (JSON): cloud uses responseMimeType+responseSchema, on-device uses responseConstraint (same plain JSON schema).
const getModel = (mode, schema) => models[mode + (schema ? JSON.stringify(schema) : '')] ??= sdk.getGenerativeModel(sdk.ai, {
  mode: sdk.InferenceMode[mode],
  inCloudParams: { model: cloudModel, ...(schema && { generationConfig: { responseMimeType: 'application/json', responseSchema: schema } }) },
  ...(schema && { onDeviceParams: { promptOptions: { responseConstraint: schema } } })
});

export async function status() {
  let nano = 'unavailable';
  if (typeof LanguageModel !== 'undefined') {
    const timeout = new Promise(r => setTimeout(() => r('timeout'), 4000));
    nano = await Promise.race([LanguageModel.availability(LM_OPTS), timeout]).catch(() => 'timeout');
    if (nano === 'timeout') nano = await Promise.race([LanguageModel.availability(), timeout]).catch(() => 'unavailable');
    if (nano === 'timeout') nano = 'unavailable';
  }
  return { configured, nano };
}

export async function downloadNano(onProgress) { // must be called from a click (user activation)
  if (typeof LanguageModel === 'undefined') throw new Error('Chrome Prompt API not available (need Chrome Desktop 139+ with Gemini Nano enabled).');
  const s = await LanguageModel.create({ ...LM_OPTS, monitor(m) { m.addEventListener('downloadprogress', e => onProgress?.(Math.round(e.loaded * 100))); } });
  s.destroy?.();
}

// ---- Authentication + Firestore: only resume SCORES are saved (never resume text), under users/{uid}/analyses ----
async function backend() {
  ready ??= init(); sdk = await ready; if (!sdk) return null;
  if (!sdk.auth) {
    sdk.auth = sdk.au.getAuth(sdk.fb);
    try { sdk.db = sdk.fs.initializeFirestore(sdk.fb, { localCache: sdk.fs.persistentLocalCache() }); } // offline-capable cache
    catch { sdk.db = sdk.fs.getFirestore(sdk.fb); }
  }
  return sdk;
}
const needCfg = () => new Error('Firebase is not configured (see firebase-config.js)');
export const account = {
  async onChange(cb) { const b = await backend(); if (!b) return cb(null); b.au.onAuthStateChanged(b.auth, cb); },
  async guest() { const b = await backend(); if (!b) throw needCfg(); return b.au.signInAnonymously(b.auth); },
  async google() { const b = await backend(); if (!b) throw needCfg(); return b.au.signInWithPopup(b.auth, new b.au.GoogleAuthProvider()); },
  async signOut() { const b = await backend(); if (b) await b.au.signOut(b.auth); }
};
const col = b => b.fs.collection(b.db, 'users', b.auth.currentUser.uid, 'analyses');
export async function saveAnalysis(entry) {
  const b = await backend(); if (!b?.auth.currentUser) return false;
  b.fs.addDoc(col(b), { ...entry, createdAt: b.fs.serverTimestamp() }).catch(e => console.warn('save failed', e)); // not awaited: works offline, syncs later
  return true;
}
export async function listAnalyses(n = 8) {
  const b = await backend(); if (!b?.auth.currentUser) return [];
  const snap = await b.fs.getDocs(b.fs.query(col(b), b.fs.orderBy('createdAt', 'desc'), b.fs.limit(n)));
  return snap.docs.map(d => { const x = d.data(); return { id: d.id, ...x, createdAt: x.createdAt?.toDate?.() ?? null }; });
}
export async function clearAnalyses() {
  const b = await backend(); if (!b?.auth.currentUser) return 0;
  const snap = await b.fs.getDocs(col(b)); await Promise.all(snap.docs.map(d => b.fs.deleteDoc(d.ref))); return snap.size;
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`No answer after ${ms / 1000}s — the on-device model may be slow or still loading. Please try again.`)), ms))]);

const DEFAULT_SYSTEM = 'You are SkillAura, a concise career coach for students and freshers. Answer in at most 5 short bullet points.';
const REDACT_NOTE = ' Tags like [EMAIL], [PHONE] and [PROFILE_URL] are privacy redactions made on purpose: never ask the user for that information.';
// opts: strict (never cloud), system (task instructions), private (resume-style data → on-device first, any length),
//       redact (strip email/phone/profile URLs before the prompt leaves the page; default true)
export async function ask(userText, { strict = false, system = DEFAULT_SYSTEM, private: isPrivate = false, redact: doRedact = true, schema = null } = {}) {
  ready ??= init(); sdk = await ready;
  if (!sdk && configured) ready = null; // init failed (e.g. offline at first load) → retry on the next request
  const p = plan(userText, strict, { private: isPrivate }), t0 = performance.now();
  const prompt = system + (doRedact ? REDACT_NOTE : '') + '\n\n' + (doRedact ? redact(userText) : userText);
  if (!sdk) { // honest fallback so the page never looks broken without credentials
    await new Promise(r => setTimeout(r, 700));
    return { ...p, source: 'SIMULATED', ms: Math.round(performance.now() - t0),
      text: '- Start bullets with action verbs (Built, Led, Optimised).\n- Quantify results: "cut load time 40%".\n- Mirror keywords from the job description.\n\n(Simulated reply — add your Firebase config in firebase-config.js for live Firebase AI Logic inference.)' };
  }
  const run = async sch => {
    const res = await getModel(p.mode, sch).generateContent(prompt);
    const source = String(res.response.inferenceSource ?? res.inferenceSource ?? 'UNKNOWN').toUpperCase();
    const text = res.response.text(); let json = null;
    if (sch) { try { json = JSON.parse(text); } catch { /* fall back to plain text */ } }
    return { ...p, source, text, json, ms: Math.round(performance.now() - t0) };
  };
  try {
    try { return await withTimeout(run(schema), 180000); }
    catch (e) { if (!schema || strict && /on-device|device/i.test(e.message)) throw e; return await withTimeout(run(null), 180000); } // JSON mode failed → plain text
  } catch (e) {
    return { ...p, source: 'ERROR', ms: Math.round(performance.now() - t0),
      text: strict ? 'Strict privacy is on and no on-device model is available (needs Chrome Desktop 139+ with Gemini Nano). Nothing was sent to the cloud.' : 'Request failed: ' + e.message };
  }
}
// Offline support: a service worker keeps the app shell + Firebase SDK modules so on-device AI can run without internet.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (configured) (ready ??= init()); // pre-load the SDK now so it is cached and the first request is faster
window.SkillAuraAI = { plan, ask, status, downloadNano, account, saveAnalysis, listAnalyses, clearAnalyses };
window.dispatchEvent(new Event('skillaura-ready'));
