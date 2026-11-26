async function sendEmail({ config, to, subject, html, text }) {
  if (!config.resendApiKey || !config.resendFromEmail) {
    const error = new Error("Email delivery is not configured");
    error.code = "EMAIL_NOT_CONFIGURED";
    throw error;
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.resendApiKey}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ from: config.resendFromEmail, to: [to], subject, html, text }),
  });
  if (!response.ok) {
    const error = new Error("Email provider rejected the message");
    error.code = "EMAIL_PROVIDER_ERROR";
    throw error;
  }
}

export function sendPasswordResetEmail({ config, account, token }) {
  const resetUrl = new URL("/user/reset-password", config.frontendOrigin);
  resetUrl.hash = new URLSearchParams({ token }).toString();
  const url = resetUrl.toString();
  return sendEmail({
    config,
    to: account.email,
    subject: "Reset your RentBridge password",
    text: `Use this link to choose a new RentBridge password. It expires in 20 minutes and can only be used once: ${url}\n\nIf you did not request this, you can ignore this email.`,
    html: `<p>We received a request to reset your RentBridge password.</p><p><a href="${url}">Choose a new password</a></p><p>This link expires in 20 minutes and can only be used once. If you did not request this, you can ignore this email.</p>`,
  });
}

export function sendWelcomeEmail({ config, account, role }) {
  const loginPath = role === "AGENT" ? "/agent/login" : "/user/login";
  const loginUrl = new URL(loginPath, config.frontendOrigin).toString();
  return sendEmail({
    config,
    to: account.email,
    subject: "Welcome to RentBridge",
    text: `Your RentBridge ${role === "AGENT" ? "agent " : ""}account is ready. Sign in here: ${loginUrl}`,
    html: `<p>Welcome to RentBridge. Your ${role === "AGENT" ? "agent " : ""}account is ready.</p><p><a href="${loginUrl}">Sign in to RentBridge</a></p>`,
  });
}

export function sendEmailVerificationEmail({ config, account, token }) {
  const verificationUrl = new URL("/verify-email", config.frontendOrigin);
  verificationUrl.hash = new URLSearchParams({ token }).toString();
  const url = verificationUrl.toString();
  return sendEmail({
    config,
    to: account.email,
    subject: "Verify your RentBridge email",
    text: "Verify your RentBridge email and set your password within 24 hours: " + url + "\n\nIf you did not create this account, you can ignore this message.",
    html: '<p>Verify your RentBridge email and set your password within 24 hours.</p><p><a href="' + url + '">Verify email</a></p><p>If you did not create this account, you can ignore this message.</p>',
  });
}

export function sendPasswordChangedEmail({ config, account }) {
  return sendEmail({
    config,
    to: account.email,
    subject: "Your RentBridge password was changed",
    text: "Your RentBridge password was changed. If you did not make this change, contact RentBridge support immediately.",
    html: "<p>Your RentBridge password was changed.</p><p>If you did not make this change, contact RentBridge support immediately.</p>",
  });
}
