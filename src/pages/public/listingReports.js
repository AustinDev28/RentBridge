import { getPublicListings } from "../../auth/api.js";

const REPORTS_KEY = "rentbridge-listing-reports";

function readJson(key, fallback) {
  try {
    return JSON.parse(window.localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}

export async function getReportableListings() {
  const result = await getPublicListings();
  if (result.error) return [];
  return (result.listings || []).map((listing) => ({
    id: listing.id,
    agentId: listing.agent?.id,
    agentName: listing.agent?.name || "Property agent",
    title: listing.title || "Untitled property",
    location: listing.location || "Location not provided",
  }));
}

export function saveListingReport(report) {
  const reports = readJson(REPORTS_KEY, []);
  const savedReports = Array.isArray(reports) ? reports : [];
  const entry = {
    ...report,
    id: `report-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    submittedAt: new Date().toISOString(),
    status: "Received on this device",
  };

  window.localStorage.setItem(REPORTS_KEY, JSON.stringify([entry, ...savedReports]));
  return entry;
}
