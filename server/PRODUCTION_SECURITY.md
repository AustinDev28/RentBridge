# Production security gates

RentBridge has useful backend protections, but the service is not ready to accept real identity documents in production until every launch gate below has an owner and a working configuration.

## Implemented in the backend

- Cookie-backed state changes under auth and agent routes require the configured frontend origin, or a matching Referer when Origin is absent.
- Verification documents and status media are checked against their declared file signatures as well as their encoded size.
- Status and verification uploads have separate request limits before JSON bodies are parsed.
- Verification document encryption now uses a separate key from the duplicate-ID HMAC key. Existing version 1 documents still use the legacy key; new documents use version 2.
- Production configuration requires HTTPS for the frontend origin, TLS mode for PostgreSQL URLs, Resend email delivery, and both verification secrets.
- Structured security events cover registration, login results, password resets, verification document access, review decisions, suspensions, and listing reviews. Sensitive form contents and credentials are excluded.
- Expired status media is cleared by an hourly in-process cleanup job.
- Status view and action counters have a per-IP interaction limit, and email verification status is no longer inferred from phone contact approval.
- Production password signups require a one-time email token, stored as a hash. The email owner sets a fresh password to complete verification, and token completion revokes existing sessions.
- Mock social sign-in is hidden outside development builds.
- Development review routes remain restricted to development mode and loopback requests. They are not a production reviewer system.
- A provider-neutral Docker runtime runs as the unprivileged node user and has a separate migration image target.

## Required before production identity reviews

1. Build authenticated reviewer accounts with least-privilege permissions, mandatory MFA, session revocation, and an auditable reviewer identity. No reviewer account is created or seeded by this code.
2. Add a malware scanning service for identity documents and status uploads. Signature checks only identify common file formats; they do not prove that a document is safe to open.
3. Store public media in managed object storage with private write access, controlled public reads, lifecycle deletion, and a documented retention period. Database cleanup does not erase old database backups, WAL, or downloaded copies.
4. Send security events to a protected central log service with access control, retention, alerting, and incident response. Local stdout logs alone are not a durable audit trail.
5. Use a shared rate-limit store or edge limits before deploying multiple API instances. The current rate-limit counters are process local.
6. Before moving existing accounts into production, identify accounts with no email verification timestamp and require email verification before issuing production sessions.
7. Use a managed PostgreSQL service with TLS, network restrictions, a least-privileged application role, encrypted backups, and a tested restore procedure. Keep production separate from development and staging.
8. Put production secrets in the hosting provider's secret manager. Generate distinct random values for the HMAC and encryption keys. Keep the HMAC key stable for duplicate-ID comparisons and retain the legacy key while any version 1 document can remain pending.
9. Confirm the frontend and API use HTTPS, set TRUST_PROXY_HOPS to the exact trusted proxy count, and set the production frontend origin to its exact HTTPS origin. Restrict direct access to the API so clients cannot bypass that proxy.
10. Confirm that showing agent phone numbers and listing locations publicly matches the consent and privacy policy. Add contact relays or location coarsening if those details should not be broadly exposed.

## Release procedure

Build the runtime image from the server directory with:

    docker build --target runtime -t rentbridge-api .

Build the migration image separately with:

    docker build --target migrate -t rentbridge-migrate .

Run the migration image as a one-off release job with DIRECT_URL configured. Start the runtime image with DATABASE_URL, FRONTEND_ORIGIN, RESEND_API_KEY, RESEND_FROM_EMAIL, VERIFICATION_HMAC_SECRET, VERIFICATION_ENCRYPTION_KEY, and the port and proxy settings for the hosting platform. Build the frontend with VITE_API_BASE_URL set to the API HTTPS origin, or configure a same-origin /api/v1 reverse proxy. Keep the browser and API on the same site so browsers can send the session cookie. Do not pass production secrets as Docker build arguments or bake them into the image.

Apply the checked-in Prisma migrations with the deployment migration command before starting the new API version. The encryption-key-version migration must be present before the new controller reads or writes verification documents. Generate the Prisma client as part of the backend release build.

Do not run development database reset commands against production. The previous API version cannot decrypt version 2 documents. Before rolling back after version 2 uploads exist, re-encrypt pending documents with the legacy key or restore a compatible API version.
