# Removal Inspector — secure PayFast download portal

## Production components
- Cloudflare Worker: `removal-inspector-delivery`
- D1 database: `removal-inspector-delivery` (ID `beb02757-e335-4594-9bf5-4d88f3bf5a44`)
- Private R2 bucket: `removal-inspector-private-kits`
- Public customer portal: `https://removalinspector.co.za/purchase-complete/`
- PayFast ITN endpoint: `https://removalinspector.co.za/api/payfast-itn`
- Product download endpoint: `https://removalinspector.co.za/api/download`

The six existing text-based ZIP packs are stored privately in R2. The newer interactive HTML product files uploaded on 7 December 2026 have been packaged separately for replacement, but are not yet in R2. Upload the six replacement ZIPs to the exact object keys in the upload map before advertising those HTML pages as the delivered products. The website does not publish paid ZIP files.

## Product mapping
| Price | Product | R2 object key | PayFast link |
|---:|---|---|---|
| R297 | Listing Clarity Starter | `kits/starter.zip` | https://payf.st/nkq21 |
| R347 | Collections & Prescription Path | `kits/prescribed.zip` | https://payf.st/wruhd |
| R397 | Arrears Correction Educational Kit | `kits/adverse.zip` | https://payf.st/obtch |
| R497 | Debt Review Exit Educational Kit | `kits/complete.zip` | https://payf.st/xcztv |
| R547 | Judgement Review Pathway | `kits/judgment.zip` | https://payf.st/sq6ow |
| R597 | Complete DIY Bundle | `kits/ultimate.zip` | https://payf.st/rwxl4 |

The Worker maps the exact verified PayFast gross amount to the matching product. Unknown amounts are rejected; the system must never default an unknown payment to the R597 bundle.

## Customer purchase and download flow
1. Customer selects a product and pays through its existing PayFast link.
2. PayFast sends an ITN to the Worker. The Worker asks PayFast to validate the notification, checks the merchant ID and completed status, maps the exact amount and records the payment in D1.
3. PayFast returns the customer to `/purchase-complete/`.
4. Customer enters the PayFast payment reference (`pf_payment_id`) and the email address used at checkout.
5. The portal checks both against the verified D1 payment record and creates a secure download token.
6. The customer downloads the correct ZIP from private R2. The link expires after 48 hours. After expiry, the customer can return to the portal and verify the same transaction again to generate a fresh link.

No product files or download links are sent by email or WhatsApp. Support channels remain available for problems, but they are not part of normal product delivery.

## Required bindings
- D1 binding: `DB` → `removal-inspector-delivery`
- R2 binding: `KITS_BUCKET` → `removal-inspector-private-kits`
- Secret: `PAYFAST_MERCHANT_ID`
- Vars: `PAYFAST_MODE=live`, `PUBLIC_ORIGIN=https://removalinspector.co.za`

Do not put API keys or merchant secrets in GitHub, website JavaScript or chat messages. Paid ZIPs must remain in private R2.

## PayFast merchant dashboard — required manual configuration
The Cloudflare Worker routes are deployed, but the PayFast merchant settings must point to them:
- Set the ITN/notify URL to `https://removalinspector.co.za/api/payfast-itn`.
- Set the successful-payment return URL to `https://removalinspector.co.za/purchase-complete/` (or to the legacy `/payment-success/` page, which redirects to the portal), wherever PayFast exposes a return URL for the payment links.
- Check all six existing payment links. If a link has its own return or notify URL, update it there; per-payment values can override merchant defaults.

A return URL is only a customer redirect. It never proves payment and must never unlock a product. Only a valid PayFast ITN and matching D1 record can unlock a download.

## Security and recovery
- The portal requires both the PayFast transaction reference and the checkout email.
- Claim attempts are rate-limited by a hashed client IP.
- Download tokens are random, stored as SHA-256 hashes and expire after 48 hours.
- Product ZIPs are served from a private R2 bucket only after token validation.
- Do not ask customers for card numbers, CVVs, PINs, banking passwords, one-time passwords, ID numbers or full credit reports.
- If a payment is not found immediately, ask the customer to wait briefly and retry because the PayFast ITN may still be processing.
- For a missing or damaged product file, verify the transaction and provide a working download or apply the published refund policy.
- Refunds should change the payment status to `refunded` or `revoked` as appropriate so existing download tokens stop working.

## Launch checks
Before advertising this flow as fully operational, run a controlled PayFast test for each exact amount and verify:
1. PayFast ITN validation and D1 payment recording.
2. Successful return to the portal.
3. Correct product unlocked for all six amounts.
4. Wrong email, wrong reference, pending payment, invalid ITN and unknown amount are rejected.
5. Duplicate ITN does not create duplicate payment records.
6. Download links expire, and a new portal claim creates a fresh link.
7. Refunded/revoked transactions cannot download.
8. Each ZIP opens and contains the promised files.

Current production deployment is configured, but a live purchase test still requires PayFast merchant-dashboard settings and a controlled transaction. Do not claim the entire payment-to-download journey is verified until those checks pass.

## Product-content note
These are educational self-help resources, not legal representation or debt counselling. Customers should check that any template or legal ground applies to their circumstances. No removal, correction, rescission, debt-review clearance or credit-score improvement is guaranteed.
