import { Link } from "react-router-dom";
import { ArrowLeft, CircleDot } from "lucide-react";
import { getCurrentAgent } from "../../agent/authService.js";
import { useVerification } from "../../agent/verification/useVerification.js";
import VerificationBanner from "../../agent/verification/VerificationBanner.jsx";
import "../../agent/verification/verification.css";
import { USE_THEME_SYSTEM } from "../../theme/config.js";
import { useTheme } from "../../theme/useTheme.js";
import StatusPostForm from "./StatusPostForm.jsx";
import MyStatus from "./MyStatus.jsx";
import "../status.css";

export default function StatusAgentPage() {
  const agent = getCurrentAgent();
  const verification = useVerification(agent?.id);
  const { resolvedTheme } = useTheme();
  return <main className="status-agent-page" data-theme={USE_THEME_SYSTEM ? resolvedTheme : "light"}>
    <header className="status-agent-page-header"><Link to="/agent/dashboard" aria-label="Back to agent dashboard"><ArrowLeft size={18} /> Dashboard</Link><span><CircleDot size={18} /> Agent status</span></header>
    <div className="status-agent-content"><VerificationBanner level={verification.level} status={verification.status} postsRemaining={verification.postsRemaining} dailyLimit={verification.dailyLimit} /><div className="status-agent-title"><div><p>AGENT WORKSPACE</p><h1>Status updates</h1><span>Post a property photo or video. Each status stays visible for 24 hours.</span></div><span className="status-agent-name">{agent?.name}</span></div>
      <StatusPostForm />
      <MyStatus />
    </div>
  </main>;
}
