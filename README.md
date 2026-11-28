# Resumeiq — privacy-first AI career prep (BuildHybridAI 2026)

Students paste resumes and interview answers full of personal data into cloud chatbots.
resumeiq uses **Firebase AI Logic hybrid inference** so that data stays on the device whenever possible.

## How Firebase AI Logic is used (`hybrid-ai.js`)
- `getAI` + `getGenerativeModel` with `InferenceMode` — **PREFER_ON_DEVICE** (Gemini Nano via Chrome Prompt API) with cloud fallback.
- **Privacy-aware router:** resume/PII prompts are redacted locally (email, phone, profile URLs) and go on-device first;
  long/complex prompts use **PREFER_IN_CLOUD**; the *Strict privacy* switch uses **ONLY_ON_DEVICE** (cloud never used).
- The UI reports the real `inferenceSource` (ON_DEVICE / IN_CLOUD) and latency per request.
- **App Check** (reCAPTCHA Enterprise, debug token supported) and **Remote Config** (`long_prompt_words`, `cloud_model`) tune routing without redeploys.

## The app (`app.html`)
Six tools, all routed through the same Firebase AI Logic hybrid router: Quick Assistant, Resume Analyzer, Interview Coach, Career Roadmap, Job Matcher (plus an instant local keyword match) and Resume Builder.
Resume-style inputs are flagged private: on-device first, contact details redacted, and the Builder never sends contact details to any model.
A live panel counts on-device vs cloud requests and average latency. Resumes can be saved to this device only (localStorage).

## Run
0. Copy `firebase-config.example.js` to `firebase-config.js` and fill it in (your own `firebase-config.js` is never overwritten by updates).
1. Create a Firebase project, enable **AI Logic** and **App Check** (reCAPTCHA Enterprise key); edit `firebase-config.js`. Never commit a real `APP_CHECK_DEBUG_TOKEN`.
2. Serve statically (`npx serve .`) and open in **Chrome Desktop 139+** (Gemini Nano downloads on first on-device use).
3. Without config the demo runs in clearly labelled *Simulated* mode.

Status: Web is built (landing page + 6-tool app). Android / iOS are roadmap. Auth/Firestore sync are roadmap.
License: MIT.

## Capabilities
- Hybrid inference modes: PREFER_ON_DEVICE, PREFER_IN_CLOUD, ONLY_ON_DEVICE (Strict privacy).
- Structured JSON output (Resume Analyzer) on both on-device and cloud models.
- Offline-capable via service worker + on-device Gemini Nano.
- Firebase App Check (reCAPTCHA Enterprise) and Remote Config.

- Authentication (guest + Google) and Firestore score history (scores only; `firestore.rules` included).
- Resume Analyzer: ATS-style score with sub-scores, missing keywords, skill gaps, rewritten bullets, optional job-description match.
- Resume Analyzer screen: PDF upload (parsed locally with pdf.js), word count, sample resume, ATS score with sub-scores, detected and missing skills, recommendations, and a local Resume Vault (re-analyze, copy, download, delete).
