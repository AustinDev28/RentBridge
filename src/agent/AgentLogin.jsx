import { useState } from "react";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { getCurrentAgent, login } from "./authService.js";
import { requestPasswordReset } from "../auth/api.js";
import { USE_AGENT_VERIFICATION } from "./verification/config.js";
import { USE_SOCIAL_SIGNIN } from "../auth/social/config.js";
import GoogleSignInButton, { SocialSignInDivider } from "../auth/social/GoogleSignInButton.jsx";
import "./AgentLogin.css";

export default function AgentLogin() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [recovering, setRecovering] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState("");
  const [recoveryError, setRecoveryError] = useState("");
  const [recoverySuccess, setRecoverySuccess] = useState("");
  const [recoveryLoading, setRecoveryLoading] = useState(false);

  if (getCurrentAgent()) return <Navigate to="/agent/dashboard" replace />;

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const result = await login(email, password);
      if (result.error === "access_denied") setError("Access denied. This account is not an agent account.");
      else if (result.error === "email_not_verified") navigate("/verify-email", { replace: true, state: { email, role: "agent" } });
      else if (result.error) setError("Invalid email or password");
      else navigate("/agent/dashboard", { replace: true });
    } catch {
      setError("Invalid email or password");
    } finally {
      setLoading(false);
    }
  };

  const openRecovery = () => {
    setRecoveryEmail(email);
    setRecovering(true);
    setRecoveryError("");
    setRecoverySuccess("");
  };

  const handleRecovery = async (event) => {
    event.preventDefault();
    setRecoveryError("");
    setRecoverySuccess("");
    setRecoveryLoading(true);
    try {
      const result = await requestPasswordReset(recoveryEmail);
      if (result.error === "EMAIL_NOT_CONFIGURED") setRecoveryError("Password reset email is not configured yet. Please contact support.");
      else if (result.error) setRecoveryError("We couldn't request a reset link right now. Please try again later.");
      else setRecoverySuccess("If an account exists for that email, a reset link has been sent. Check your inbox.");
    } finally {
      setRecoveryLoading(false);
    }
  };

  return <main className="agent-login-page">
    <section className="agent-login-card" aria-labelledby="agent-login-title">
      <div className="agent-login-icon"><ShieldCheck size={26} /></div>
      <p className="agent-login-eyebrow">RENTBRIDGE FOR AGENTS</p>
      <h1 id="agent-login-title">{recovering ? "Reset your password" : "Welcome back"}</h1>
      <p className="agent-login-subtitle">{recovering ? "Enter your email and we'll send a password reset link if an account exists." : "Sign in to your account."}</p>
      {!recovering && USE_SOCIAL_SIGNIN && <><GoogleSignInButton role="agent" onSuccess={() => navigate(USE_AGENT_VERIFICATION ? "/agent/verification" : "/agent/dashboard", { replace: true })} /><SocialSignInDivider /></>}
      {recovering ? <form onSubmit={handleRecovery}>
        <label htmlFor="agent-recovery-email">Email address</label>
        <input id="agent-recovery-email" type="email" autoComplete="email" value={recoveryEmail} onChange={(event) => setRecoveryEmail(event.target.value)} placeholder="you@example.com" required />
        {recoveryError && <p className="agent-login-error" role="alert">{recoveryError}</p>}
        {recoverySuccess && <p className="agent-login-success" role="status">{recoverySuccess}</p>}
        <button className="agent-login-submit" type="submit" disabled={recoveryLoading}>{recoveryLoading ? "Sending…" : "Send reset link"}</button>
        <button className="agent-login-back" type="button" onClick={() => setRecovering(false)}>Back to sign in</button>
      </form> : <form onSubmit={handleSubmit}>
        <label htmlFor="agent-email">Email address</label>
        <input id="agent-email" type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required />
        <label htmlFor="agent-password">Password</label>
        <div className="agent-password-field">
          <input id="agent-password" type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" required />
          <button type="button" className="agent-password-toggle" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} title={showPassword ? "Hide password" : "Show password"}>
            {showPassword ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
          </button>
        </div>
        <button className="agent-login-forgot" type="button" onClick={openRecovery}>Forgot password?</button>
        {error && <p className="agent-login-error" role="alert">{error}</p>}
        {recoverySuccess && <p className="agent-login-success" role="status">{recoverySuccess}</p>}
        <button className="agent-login-submit" type="submit" disabled={loading}>{loading ? "Signing in…" : "Sign in"}</button>
      </form>}
      {!recovering && <>
        <p className="agent-login-signup">Need to verify your email? <Link to="/verify-email" state={{ email, role: "agent" }}>Send a verification link</Link></p>
        <p className="agent-login-signup">New to RentBridge? <Link to="/agent/signup">Create an agent account</Link></p>
      </>}
    </section>
  </main>;
}
