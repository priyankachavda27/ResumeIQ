# Devpost text (paste into the submission form)

## Inspiration
Students paste resumes, emails and phone numbers into cloud chatbots to get career help. That is personal data most of them would never post publicly. resumeiq keeps that data on the device whenever it can.

## What it does
resumeiq is a privacy-first AI career coach for students and freshers (resume bullets, interview answers, skill-gap advice). A privacy-aware router decides where each prompt runs and shows the user exactly what happened:
- Short or personal prompts: on-device first (Gemini Nano in Chrome), with email, phone and profile URLs redacted locally before any model sees them.
- Long or complex prompts: cloud first for quality.
- "Strict privacy" switch: ONLY_ON_DEVICE. The cloud is never used, and the app says so if no local model exists.
- The UI shows the real inference source (ON_DEVICE / IN_CLOUD), the routing reason and the latency for every request.

## How we use Firebase AI Logic
- `getAI` + `getGenerativeModel` with hybrid `InferenceMode` (PREFER_ON_DEVICE, PREFER_IN_CLOUD, ONLY_ON_DEVICE), called at runtime in `hybrid-ai.js`.
- Reads `inferenceSource` from each response to prove where the prompt ran.
- Structured output: the Resume Analyzer asks for a JSON schema (`responseSchema` in the cloud, `responseConstraint` on-device) and renders a score bar and lists from the parsed result.
- Offline: a service worker caches the app and Firebase SDK, so on-device requests keep working with no connection (Strict privacy keeps the cloud off).
- Authentication (guest + Google) and Firestore: the Resume Analyzer saves each user's score history (scores only, never resume text) under users/{uid}/analyses, protected by security rules (`firestore.rules`), with an offline cache and a "Clear my history" button.
- Firebase App Check (reCAPTCHA Enterprise) protects the AI Logic calls.
- Firebase Remote Config tunes routing (`long_prompt_words`, `cloud_model`) without redeploying.

## Built during the submission period
(Edit: list what you actually added since the app existed, e.g. hybrid router, PII redaction, Strict privacy mode, App Check, Remote Config, live source/latency display.)

## Platform
Web (Chrome Desktop 139+ with Gemini Nano). Android and iOS are on the roadmap using the same router design.

## Value
Real career help without handing personal data to a third party, and it still works when a device has no local model.

Try it: https://resumeiq-rosy-tau.vercel.app  (Code: https://github.com/priyankachavda27/ResumeIQ, MIT license)

---
