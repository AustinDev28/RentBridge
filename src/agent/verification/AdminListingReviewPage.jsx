import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check, RefreshCw, X } from "lucide-react";
import { getPendingListingReviews, reviewListing } from "../../auth/api.js";
import "./listing-review.css";

const money = (value) => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(value);

export default function AdminListingReviewPage() {
  const [listings, setListings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const result = await getPendingListingReviews();
    if (result.error) setError(result.error === "NETWORK_ERROR" ? "Could not reach the local API. Start the backend and try again." : "The local review queue is unavailable.");
    else { setListings(result.listings || []); setError(""); }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const review = async (listing, decision) => {
    setBusyId(listing.id); setError(""); setNotice("");
    const result = await reviewListing(listing.id, decision);
    if (result.error) setError(result.error === "LISTING_REVIEW_CONFLICT" ? "This listing was already reviewed. Refresh the queue." : "The listing could not be reviewed. Check that the API is running locally in development mode.");
    else {
      setListings((current) => current.filter((item) => item.id !== listing.id));
      setNotice(`"${listing.title}" ${decision === "approve" ? "approved and activated" : "rejected"}.`);
    }
    setBusyId("");
  };

  return <main className="lr-page">
    <header className="lr-header">
      <div><p className="lr-eyebrow">LOCAL DEVELOPMENT</p><h1>Listing review queue</h1><p>Approve submitted listings before they appear in the public properties feed.</p></div>
      <div className="lr-header-actions"><button type="button" className="lr-refresh" onClick={load} disabled={loading}><RefreshCw size={16} />Refresh</button><Link to="/admin/verification">Agent verification</Link></div>
    </header>
    <p className="lr-note">This page and its review API are available only in local development. Approving a listing activates it for the public listing API.</p>
    <p className="lr-message" role="status" aria-live="polite">{error || notice}</p>
    {loading ? <p className="lr-empty">Loading pending listings...</p> : listings.length ? <section className="lr-list" aria-label="Pending listings">
      {listings.map((listing) => <article className="lr-card" key={listing.id}>
        <div className="lr-card-head"><div><span className="lr-tag">{listing.listingType} - {listing.category}</span><h2>{listing.title}</h2><p>{listing.location}</p></div><strong>{money(listing.price)}{listing.listingType === "rent" ? " / year" : ""}</strong></div>
        <p className="lr-description">{listing.description || "No description provided."}</p>
        <dl><div><dt>Bedrooms</dt><dd>{listing.beds}</dd></div><div><dt>Bathrooms</dt><dd>{listing.baths}</dd></div><div><dt>Agent</dt><dd>{listing.agent?.name || "Unknown agent"}{listing.agent?.agency ? ` - ${listing.agent.agency}` : ""}</dd></div><div><dt>Submitted</dt><dd>{new Date(listing.createdAt).toLocaleString()}</dd></div></dl>
        <div className="lr-actions"><button type="button" className="lr-approve" disabled={busyId === listing.id} onClick={() => review(listing, "approve")}><Check size={16} />Approve and activate</button><button type="button" className="lr-reject" disabled={busyId === listing.id} onClick={() => review(listing, "reject")}><X size={16} />Reject</button></div>
      </article>)}
    </section> : <p className="lr-empty">No listings are waiting for review.</p>}
  </main>;
}
