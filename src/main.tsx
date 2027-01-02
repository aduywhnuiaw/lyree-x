import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles/app.css";

// Bundled font faces are declared once in src/styles/fonts.css (imported via
// src/features/text/fontAssets.ts) — woff2-only, Cyrillic + Latin subsets with
// explicit unicode-range.

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
