import React from "react";
import { createRoot } from "react-dom/client";
import { SessionApp } from "./session-app";

createRoot(document.getElementById("root")!).render(<React.StrictMode><SessionApp /></React.StrictMode>);
