import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/ui-base.css";
import App from "./App.jsx";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// AGREGADO: registra el Service Worker solo en producción para no interferir con HMR en local
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}