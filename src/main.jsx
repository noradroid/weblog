import React, { Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { AuthProvider } from "./auth.jsx";

const TestPage = import.meta.env.DEV ? lazy(() => import("./TestPage.jsx")) : null;
const isTest = import.meta.env.DEV && /^\/test\/?$/.test(window.location.pathname);

createRoot(document.getElementById("root")).render(
  isTest ? (
    <Suspense fallback={null}>
      <TestPage />
    </Suspense>
  ) : (
    <AuthProvider>
      <App />
    </AuthProvider>
  ),
);
