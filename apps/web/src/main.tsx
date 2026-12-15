import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { enablePush } from "./lib/push";
import "./styles.css";

if ("serviceWorker" in navigator) { navigator.serviceWorker.register("/sw.js").catch(()=>{}); }
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
void enablePush();
