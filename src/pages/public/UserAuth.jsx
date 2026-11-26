import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ArrowLeft, UserRound } from "lucide-react";
import { loginUser, registerUser } from "../../user/userAuthService.js";
import { requestPasswordReset } from "../../auth/api.js";
import PasswordField from "../../user/PasswordField.jsx";
import { useUserPreferences } from "../../user/UserPreferences.jsx";
import { USE_SOCIAL_SIGNIN } from "../../auth/social/config.js";
import GoogleSignInButton, { SocialSignInDivider } from "../../auth/social/GoogleSignInButton.jsx";
import "./UserAuth.css";

export default function UserAuth({ signup = false }) {
  const navigate = useNavigate();
  const { user, setUser } = useUserPreferences();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState("");
  const [recoveryError, setRecoveryError] = useState("");
  const [recoveryComplete, setRecoveryComplete] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      if (signup) {
        if (password.length < 8) return setError("Password must be at least 8 characters.");
        const result = await registerUser({ name, email, password });
        if (result.error === "email_in_use") return setError("An account with this email already exists.");
        if (result.error) return setError("We couldn't create your account. Please try again.");
        if (result.emailVerificationRequired) {
          navigate("/verify-email", { replace: true, state: { email, role: "user" } });
          return;
        }
        setUser(result.user);
        navigate("/account", { replace: true });
        return;
      }

      const result = await loginUser(email, password);
      if (result.error === "email_not_verified") {
        navigate("/verify-email", { replace: true, state: { email, role: "user" } });
        return;
      }
      if (result.error) return setError("We couldn't find a user account with those details.");
      setUser(result.user);
      navigate("/account", { replace: true });
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSuccess = (googleUser) => {
    setUser(googleUser);
    navigate("/account", { replace: true });
  };

  const openRecovery = () => {
    setRecoveryEmail(email);
    setRecovering(true);
    setRecoveryComplete(false);
    setRecoveryError("");
  };

  const handleRecovery = async (event) => {
    event.preventDefault();
    setRecoveryError("");
    setBusy(true);
    try {
      const result = await requestPasswordReset(recoveryEmail);
      if (result.error) {
        setRecoveryError(result.error === "EMAIL_NOT_CONFIGURED"
          ? "Password reset email is not configured yet. Please contact support."
          : "We couldn't request a reset link right now. Please try again later.");
        return;
      }
      setRecoveryComplete(true);
    } finally {
      setBusy(false);
    }
  };

  if (user) return <Navigate to="/account" replace />;

  return (
    <main className="user-auth-page">
      <section className="user-auth-card" aria-labelledby="user-auth-title">
        <Link className="user-auth-back" to="/" aria-label="Back to RentBridge feed"><ArrowLeft size={18} /></Link>
        <div className="user-auth-icon"><UserRound size={24} /></div>
        <p className="user-auth-eyebrow">RENTBRIDGE FOR HOME SEEKERS</p>
        <h1 id="user-auth-title">{recovering ? recoveryComplete ? "Check your email" : "Reset your password" : signup ? "Create your account" : "Welcome back"}</h1>
        <p className="user-auth-subtitle">{recovering ? recoveryComplete ? "If an account exists, we'll send a password reset link." : "Enter your email to request a password reset link." : signup ? "Save homes and connect with trusted agents." : "Sign in to save homes and manage your profile."}</p>

        {!recovering && USE_SOCIAL_SIGNIN && <><GoogleSignInButton role="user" onSuccess={handleGoogleSuccess} /><SocialSignInDivider /></>}
        {recovering ? recoveryComplete ? <div className="user-auth-recovery-success" role="status"><p>If an account exists for that email, a reset link has been sent. Check your inbox.</p><button type="button" className="user-auth-submit" onClick={() => { setEmail(recoveryEmail); setPassword(""); setRecovering(false); setRecoveryComplete(false); }}>Return to sign in</button></div> : <form onSubmit={handleRecovery}>
          <label htmlFor="recovery-email">Email address</label>
          <input id="recovery-email" type="email" autoComplete="email" value={recoveryEmail} onChange={(event) => setRecoveryEmail(event.target.value)} placeholder="you@example.com" required />
          {recoveryError && <p className="user-auth-error" role="alert">{recoveryError}</p>}
          <button className="user-auth-submit" type="submit" disabled={busy}>{busy ? "Sending…" : "Send reset link"}</button>
          <button className="user-auth-text-button" type="button" onClick={() => setRecovering(false)}>Back to sign in</button>
        </form> : <form onSubmit={handleSubmit}>
          {signup && <><label htmlFor="user-name">Full name</label><input id="user-name" autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Your full name" required /></>}
          <label htmlFor="user-email">Email address</label>
          <input id="user-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" required />
          <PasswordField id="user-password" label="Password" autoComplete={signup ? "new-password" : "current-password"} minLength={signup ? 8 : undefined} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={signup ? "At least 8 characters" : "Enter your password"} />
          {!signup && <button className="user-auth-forgot" type="button" onClick={openRecovery}>Forgot password?</button>}
          {error && <p className="user-auth-error" role="alert">{error}</p>}
          <button className="user-auth-submit" type="submit" disabled={busy}>{busy ? "Please wait…" : signup ? "Create account" : "Sign in"}</button>
        </form>}

        {!recovering && <>
          <p className="user-auth-switch">Need to verify your email? <Link to="/verify-email" state={{ email, role: "user" }}>Send a verification link</Link></p>
          <p className="user-auth-switch">{signup ? "Already have an account?" : "New to RentBridge?"} <Link to={signup ? "/user/login" : "/user/signup"}>{signup ? "Sign in" : "Create a user account"}</Link></p>
          <p className="user-auth-agent">Are you an agent? <Link to="/agent/login">Agent sign in</Link></p>
        </>}
      </section>
    </main>
  );
}
