import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, MailCheck } from "lucide-react";
import { completeEmailVerification, requestEmailVerification } from "../../auth/api.js";
import { useUserPreferences } from "../../user/UserPreferences.jsx";
import PasswordField from "../../user/PasswordField.jsx";
import "./UserAuth.css";

export default function VerifyEmail() {
  const navigate = useNavigate();
  const location = useLocation();
  const { setUser } = useUserPreferences();
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token") || new URLSearchParams(window.location.search).get("token") || "");
  const [email, setEmail] = useState(location.state?.email || "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [verificationFailed, setVerificationFailed] = useState(false);

  useEffect(() => {
    if (token) navigate("/verify-email", { replace: true, state: location.state });
  }, [token, navigate, location.state]);

  const verify = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (password.length < 8) {
        setError("Choose a password with at least 8 characters.");
        return;
      }
      if (password !== confirmPassword) {
        setError("The passwords do not match.");
        return;
      }
      const result = await completeEmailVerification(token, password);
      if (result.error) {
        if (result.error === "EMAIL_VERIFICATION_INVALID") {
          setVerificationFailed(true);
          setError("This verification link is invalid or has expired. Request a new link below.");
        } else {
          setError("We couldn't verify your email right now. Please try again.");
        }
        return;
      }
      setUser(result.account.role === "user" ? result.account : null);
      navigate(result.account.role === "agent" ? "/agent/verification" : "/account", { replace: true });
    } finally {
      setBusy(false);
    }
  };

  const resend = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await requestEmailVerification(email);
      if (result.error) {
        setError(result.error === "EMAIL_NOT_CONFIGURED"
          ? "Email verification is temporarily unavailable. Please try again later."
          : "We couldn't send a new link. Please try again later.");
        return;
      }
      setMessage("If the account exists and still needs verification, a new link will be sent.");
    } finally {
      setBusy(false);
    }
  };

  return <main className="user-auth-page">
    <section className="user-auth-card" aria-labelledby="verify-email-title">
      <Link className="user-auth-back" to="/" aria-label="Back to RentBridge feed"><ArrowLeft size={18} /></Link>
      <div className="user-auth-icon"><MailCheck size={24} /></div>
      <p className="user-auth-eyebrow">RENTBRIDGE ACCOUNT</p>
      <h1 id="verify-email-title">{token && !verificationFailed ? "Confirm your email" : "Verify your email"}</h1>
      <p className="user-auth-subtitle">{token && !verificationFailed
        ? "Confirm that this email address belongs to you, then choose a new password to secure the account."
        : "Enter the email address you used to create your account. We'll send a new verification link if it needs one."}</p>
      {token && !verificationFailed ? <form onSubmit={verify}>
        <PasswordField id="verify-email-password" label="Choose a password" autoComplete="new-password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" />
        <PasswordField id="verify-email-password-confirm" label="Confirm password" autoComplete="new-password" minLength={8} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Enter the password again" />
        {error && <p className="user-auth-error" role="alert">{error}</p>}
        <button className="user-auth-submit" type="submit" disabled={busy}>
          {busy ? "Verifying…" : "Verify email and finish signup"}
        </button>
      </form> : <form onSubmit={resend}>
        <label htmlFor="verify-email-address">Email address</label>
        <input id="verify-email-address" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
        {error && <p className="user-auth-error" role="alert">{error}</p>}
        {message && <p className="user-auth-recovery-success" role="status">{message}</p>}
        <button className="user-auth-submit" type="submit" disabled={busy}>{busy ? "Sending…" : "Send verification link"}</button>
      </form>}
      <p className="user-auth-switch">Already verified? <Link to="/user/login">Home seeker sign in</Link> or <Link to="/agent/login">Agent sign in</Link></p>
    </section>
  </main>;
}
