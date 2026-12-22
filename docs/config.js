// Вставьте конфигурацию веб-приложения Firebase (публичные параметры SDK, НЕ секретный ключ).
// После заполнения режим демонстрации автоматически отключается.
// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyA1Fqwm6M2DuusgH9duPxXKAy8RT2Vc7Sk",
  authDomain: "lesson-analysis-450ac.firebaseapp.com",
  projectId: "lesson-analysis-450ac",
  storageBucket: "lesson-analysis-450ac.firebasestorage.app",
  messagingSenderId: "836811304087",
  appId: "1:836811304087:web:a6e3393f197a7dc72f8dd2",
  measurementId: "G-DPG990EB2Z"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const analytics = getAnalytics(app);
