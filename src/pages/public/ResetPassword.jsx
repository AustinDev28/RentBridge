import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { completePasswordReset } from "../../auth/api.js";
import PasswordField from "../../user/PasswordField.jsx";
import "./UserAuth.css";

export default function ResetPassword() {
  const navigate = useNavigate();
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("token") || new URLSearchParams(window.location.search).get("token") || "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    if (token) navigate("/user/reset-password", { replace: true });
  }, [token, navigate]);

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    setBusy(true);
    try {
      const result = await completePasswordReset(token, password);
      if (result.error) {
        setError(result.error === "RESET_TOKEN_INVALID"
          ? "This reset link has expired or was already used. Request a new one."
          : "We couldn't update your password. Please try again.");
      } else {
        setComplete(true);
      }
    } finally {
      setBusy(false);
    }
  };

  return <main className="user-auth-page">
    <meta name="referrer" content="no-referrer" />
    <section className="user-auth-card" aria-labelledby="reset-password-title">
      <p className="user-auth-eyebrow">RENTBRIDGE ACCOUNT</p>
      <h1 id="reset-password-title">{complete ? "Password updated" : "Choose a new password"}</h1>
      {complete ? <div className="user-auth-recovery-success" role="status">
        <p>Your password was changed. You can now sign in with it.</p>
        <Link className="user-auth-submit" to="/user/login">Return to sign in</Link>
      </div> : !token ? <div className="user-auth-recovery-success" role="alert">
        <p>This reset link is missing its token.</p>
        <Link to="/user/login">Return to sign in</Link>
      </div> : <form onSubmit={submit}>
        <PasswordField id="new-password" label="New password" autoComplete="new-password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" />
        <PasswordField id="confirm-new-password" label="Confirm new password" autoComplete="new-password" minLength={8} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Enter the password again" />
        {error && <p className="user-auth-error" role="alert">{error}</p>}
        <button className="user-auth-submit" type="submit" disabled={busy}>{busy ? "Updating…" : "Update password"}</button>
      </form>}
    </section>
  </main>;
}
