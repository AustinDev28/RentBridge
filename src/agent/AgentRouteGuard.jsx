import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { refreshAccountSession } from "../auth/api.js";
import { getCurrentAgent } from "./authService.js";

export default function AgentRouteGuard({ children }) {
  const [email] = useState(() => getCurrentAgent()?.email || "");
  const [access, setAccess] = useState(() => {
    const agent = getCurrentAgent();
    return import.meta.env.DEV && agent && agent.authSource !== "backend" ? "development" : "checking";
  });

  useEffect(() => {
    const agent = getCurrentAgent();
    if (import.meta.env.DEV && agent && agent.authSource !== "backend") {
      setAccess("development");
      return undefined;
    }

    let active = true;
    refreshAccountSession().then((result) => {
      if (!active) return;
      if (result.account?.role === "agent") setAccess("allowed");
      else if (result.error === "EMAIL_NOT_VERIFIED") setAccess("unverified");
      else setAccess("denied");
    });
    return () => { active = false; };
  }, []);

  if (access === "allowed" || access === "development") return children;
  if (access === "unverified") return <Navigate to="/verify-email" replace state={{ email, role: "agent" }} />;
  if (access === "denied") return <Navigate to="/agent/login" replace />;
  return <main aria-live="polite">Checking your account…</main>;
}
