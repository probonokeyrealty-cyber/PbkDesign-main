# Ava FSBO Research

In the unlinked operator Ava Chat, type or say "Find owner-occupied FSBO listings nationwide",
"Find FSBO in CA under $500k", or "Find FSBO in ZIP 90221". A follow-up search should include its
area again. This is research, not prospect creation, outreach, offer analysis, or an appraisal.
Existing provider-write approvals do not change.

## Connect an authorized source

When operational activation is approved, inject PBK_FSBO_FEED_URL (a fixed HTTPS URL without a query
or fragment) and PBK_FSBO_FEED_TOKEN (scoped read-only bearer) from the vault into the bridge.
Do not put them in environment files, browser storage, or frontend builds. No feed is enabled by default.
Use a provider or a PBK-owned normalizer over listings and sold data explicitly licensed for
PBK's internal acquisition research and chat display. Do not point the connector at a listing
website or use a session cookie. The chat Zillow integration is not a runtime feed credential.

The adapter does a single GET, with country=US, state=CA, or zip=90221,
and optional maxAsk in whole USD. No redirects, retries, or alternate endpoints. The response
is an object with source, scope: {type, value}, complete, and listings. Complete means
the requested feed slice is complete, not that it represents the market. Use complete: false
for a sample or truncated batch. The request has a six-second deadline and a two MiB response
limit. An otherwise valid feed larger than 2,000 rows is screened as a sample with the received
and screened counts kept separately. Ava displays up to five matches. No background crawling.

Each listing supplies id, address, state, zip, url, listingType: "fsbo", status: "active",
checkedAt, askingPrice, lat, lon, sqft, beds, baths, homeType ("single_family", "condo",
or "townhouse"), and condition ("fixer", "dated", "maintained", or "renovated").
Supply occupancy as {status: "owner_occupied", basis, checkedAt, url}; the only supported bases
are "seller_confirmed" (shown as seller-reported) and "verified_occupancy_record".
Do not infer occupancy from a listing label, tax-mailing address, surname, or neighborhood.
Use HTTPS links to authorized evidence without private tokens or personal contact details.

Each comps entry supplies id, address, state, url, status: "closed", soldAt, price, lat, lon,
sqft, beds, baths, homeType, and condition. The upstream normalizer must verify the closed
sale and exclude non-market transfers. Never supply asks or an automated valuation as a sale.
Use ISO dates (YYYY-MM-DD or UTC timestamps). Listing status must be checked within seven days;
occupancy evidence within 30 days. At least three distinct closed sales within 180 days and
0.75 miles are required, with matching type and condition, within 20% of floor area, within one
bedroom, and within half a bathroom. The ask must be at least 10% below the lowest qualifying
sale; the screen does not adjust prices for condition, timing, or transaction costs.

The bridge only returns the fields displayed in chat. Do not send owner names or contact
details. Results may appear in the existing operator chat history; the feed license should
allow this use as well as read access. No result is automatically written to a lead, campaign,
or memory knowledge base.

Validate with the local FSBO tests and Ava browser smoke before connecting any real feed.

## Governance and activation

The generated registry records fsbo_search as Tier A and uses the existing read_only
classification for this external read. POST /api/tools/fsbo_search requires direct founder
authority, validates the published schema, and returns 503 while the feed or governance is
unavailable. It is not callable through /invoke. Ava Chat requires direct founder authority or
a signed team session; the two entry points use the same Postgres gate.

Apply the FSBO governance migration to an approved database before activation. Provision the
intended bridge database role with schema usage, table SELECT/INSERT and RLS policies for PBK's
rows only, and sequence usage as required; do not grant UPDATE or DELETE on the audit table.
The migration grants nothing to browser roles. No actual vault backend is configured in this
checkout; the operator's deployment must inject the two approved secrets server-side. Only
after offline verification and a separate operator decision should a deployment set
PBK_FSBO_ENABLED=true. With the switch off (the default), or no working governance storage,
neither entry point contacts the feed.

Postgres enforces a rolling six searches/minute and 200 searches/day for PBK and for each
authenticated credential group. Shared team sign-in cannot distinguish individual operators
and therefore shares one bucket. The workspace cap applies across all entry points. An
admitted request records a reservation before fetching and a hash-linked fsbo.search result
before releasing results. Audit entries contain scope, source, counts, completeness and
status, not listing data or credentials. An interrupted worker can leave an unmatched
reservation; it still counts and is not retried automatically.

GET /api/tools/fsbo_search/health is founder-only and reports the last observed status,
latency, and safe error code as fsbo.feed.healthy without probing the provider. An untested
feed is not healthy. Advisory registry parity does not authorize a search.

## Disposable staging rehearsal

On Windows, run npm run test:fsbo-staging-chat with Docker Desktop running and the fixture's
pgvector image already cached. The harness creates and removes its own Postgres instance,
applies the allowlisted migrations, and briefly injects a generated test credential protected
by Windows DPAPI. It uses the actual authenticated Ava Chat route, but the fixture feed uses a
reserved domain and is handled entirely inside the harness. The bridge can only reach its
disposable Postgres instance. This is not a configuration of the hosted vault or staging app.
