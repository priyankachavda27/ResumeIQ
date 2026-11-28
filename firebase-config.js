// Paste your Firebase web config (Firebase console → Project settings → Your apps → Web).
// Until you do, the demo runs in clearly-labelled SIMULATED mode.
export const firebaseConfig = {
  apiKey: 'AIzaSyBZpbAaJGVZaet4Yb_rHSnUcW6PcBXFIkc',
  authDomain: 'skillaura-f3808.firebaseapp.com',
  projectId: 'skillaura-f3808',
  appId: '1:714627125716:web:403e6ac034cba66b8c0641'
};
// App Check (reCAPTCHA Enterprise provider) is required by Firebase AI Logic. Debug tokens are accepted for hackathon submissions.
export const APP_CHECK_SITE_KEY = '6LdZNTMuAAAAAJWO4eZvmLaGYspf1ntUmeSWZuEK';
export const APP_CHECK_DEBUG_TOKEN = ''; // paste a debug token (or `true`) while testing on localhost
// Defaults; both can be overridden live from Remote Config (keys: long_prompt_words, cloud_model).
export const CLOUD_MODEL = 'gemini-3.5-flash-lite';
export const LONG_PROMPT_WORDS = 40;
