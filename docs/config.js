// Конфигурация веб-приложения Firebase для журнала анализа уроков.
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyA1Fqwm6M2DuusgH9duPxXKAy8RT2Vc7Sk",
  authDomain: "lesson-analysis-450ac.firebaseapp.com",
  projectId: "lesson-analysis-450ac",
  storageBucket: "lesson-analysis-450ac.firebasestorage.app",
  messagingSenderId: "836811304087",
  appId: "1:836811304087:web:a6e3393f197a7dc72f8dd2"
};
// Qwen: API-ключ хранится только в Cloudflare Worker. Методический банк всегда доступен.
window.AI_CONFIG = { enabled: true, workerUrl: "https://lesson-analysis-ai.lukshaolga1982.workers.dev" };
