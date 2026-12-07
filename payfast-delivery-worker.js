/**
 * Removal Inspector — secure PayFast digital delivery.
 *
 * Required bindings:
 *   D1 database: DB (run schema.sql)
 *   R2 bucket:   KITS_BUCKET (upload private ZIPs under the keys in PRODUCT_MAP)
 * Required secrets/vars:
 *   PAYFAST_MERCHANT_ID
 *   PUBLIC_ORIGIN (https://removalinspector.co.za)
 *   PAYFAST_MODE ("live" or "sandbox")
 *
 * Do not put ZIP files in the public website repository. R2 must remain private.
 */

const PRODUCT_MAP = {
  "297.00": { id: "starter", name: "Listing Clarity Starter", key: "kits/starter.zip", amount: 297 },
  "347.00": { id: "prescribed", name: "Collections & Prescription Path", key: "kits/prescribed.zip", amount: 347 },
  "397.00": { id: "adverse", name: "Arrears Correction Educational Kit", key: "kits/adverse.zip", amount: 397 },
  "497.00": { id: "debt-review", name: "Debt Review Exit Educational Kit", key: "kits/complete.zip", amount: 497 },
  "547.00": { id: "judgement", name: "Judgement Review Pathway", key: "kits/judgment.zip", amount: 547 },
  "597.00": { id: "ultimate", name: "Complete DIY Bundle", key: "kits/ultimate.zip", amount: 597 },
};
const TOKEN_TTL_SECONDS = 48 * 60 * 60;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}
function normalAmount(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : "";
}
async function sha256Hex(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
}
function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
}
function baseOrigin(env) {
  return (env.PUBLIC_ORIGIN || "https://removalinspector.co.za").replace(/\/$/, "");
}
function payfastValidateUrl(env) {
  return env.PAYFAST_MODE === "sandbox"
    ? "https://sandbox.payfast.co.za/eng/query/validate"
    : "https://www.payfast.co.za/eng/query/validate";
}
async function handleITN(request, env) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const rawBody = await request.text();
  if (rawBody.length > 32_000) return new Response("Payload too large", { status: 413 });

  // Ask PayFast to validate the exact notification body. Do not unlock from return_url,
  // a query-string flag, browser storage, or an unverified payment reference.
  const validation = await fetch(payfastValidateUrl(env), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: rawBody,
  });
  const validationText = (await validation.text()).trim();
  if (!validation.ok || validationText !== "VALID") {
    console.warn("PayFast ITN validation failed", validation.status, validationText.slice(0, 80));
    return new Response("Invalid notification", { status: 400 });
  }

  const form = new URLSearchParams(rawBody);
  const data = Object.fromEntries(form.entries());
  if (!safeEqual(String(data.merchant_id || ""), String(env.PAYFAST_MERCHANT_ID || ""))) {
    return new Response("Merchant mismatch", { status: 400 });
  }
  if (data.payment_status !== "COMPLETE") return new Response("Ignored non-complete payment", { status: 200 });
  if (!data.pf_payment_id || !data.email_address) return new Response("Missing payment fields", { status: 400 });

  const amount = normalAmount(data.amount_gross);
  const product = PRODUCT_MAP[amount];
  if (!product) return new Response("Unrecognised product amount", { status: 400 });

  // Idempotency: PayFast may retry ITNs. Never mint another token for the same payment.
  const existing = await env.DB.prepare(
    "SELECT pf_payment_id FROM payments WHERE pf_payment_id = ?1"
  ).bind(String(data.pf_payment_id)).first();
  if (existing) return new Response("OK", { status: 200 });

  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + TOKEN_TTL_SECONDS;

  // Unique payment ID protects against duplicate notifications/race conditions.
  try {
    await env.DB.prepare(
      `INSERT INTO payments
       (pf_payment_id, merchant_id, product_id, buyer_email, amount_cents, token_hash, created_at, expires_at, status)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'complete')`
    ).bind(
      String(data.pf_payment_id), String(data.merchant_id), product.id,
      String(data.email_address).slice(0, 254), Math.round(product.amount * 100),
      tokenHash, now, expiresAt
    ).run();
  } catch (error) {
    // A concurrent retry may have inserted the unique payment ID first.
    const raced = await env.DB.prepare(
      "SELECT pf_payment_id FROM payments WHERE pf_payment_id = ?1"
    ).bind(String(data.pf_payment_id)).first();
    if (raced) return new Response("OK", { status: 200 });
    console.error("Payment persistence failed", String(error));
    return new Response("Temporary storage failure", { status: 500 });
  }

  // Email and WhatsApp delivery are disabled. Buyers claim their download on the secure return page.
  return new Response("OK", { status: 200 });
}
async function handleClaim(request, env) {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  let body;
  try { body = await request.json(); } catch { return json({ error: "Enter your PayFast payment reference and checkout email." }, 400); }
  const paymentId = String(body.pf_payment_id || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  if (!paymentId || paymentId.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Enter a valid PayFast payment reference and checkout email." }, 400);
  const now = Math.floor(Date.now() / 1000);
  const ipHash = await sha256Hex(request.headers.get("CF-Connecting-IP") || "unknown");
  const windowStart = now - (now % 600);
  const attempts = await env.DB.prepare("INSERT INTO download_claim_attempts (ip_hash, window_start, attempts) VALUES (?1, ?2, 1) ON CONFLICT(ip_hash) DO UPDATE SET attempts = CASE WHEN window_start < ?2 THEN 1 ELSE attempts + 1 END, window_start = CASE WHEN window_start < ?2 THEN ?2 ELSE window_start END RETURNING attempts").bind(ipHash, windowStart).first();
  if (Number(attempts?.attempts || 0) > 10) return json({ error: "Too many attempts. Please wait 10 minutes and try again." }, 429);
  const payment = await env.DB.prepare("SELECT pf_payment_id, product_id, buyer_email, status FROM payments WHERE pf_payment_id = ?1").bind(paymentId).first();
  if (!payment || payment.status !== "complete" || !safeEqual(String(payment.buyer_email || "").trim().toLowerCase(), email)) return json({ error: "We could not verify that payment. Check the reference and the email used at PayFast checkout." }, 403);
  const product = Object.values(PRODUCT_MAP).find(p => p.id === payment.product_id);
  if (!product) return json({ error: "Product configuration error. Contact support." }, 500);
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const expiresAt = now + TOKEN_TTL_SECONDS;
  const updated = await env.DB.prepare("UPDATE payments SET token_hash = ?1, expires_at = ?2 WHERE pf_payment_id = ?3 AND status = 'complete'").bind(tokenHash, expiresAt, paymentId).run();
  if (!updated.meta || updated.meta.changes !== 1) return json({ error: "We could not issue the download link. Please try again." }, 503);
  return json({ ok: true, product: product.name, download_url: baseOrigin(env) + "/api/download?token=" + token, expires_at: expiresAt });
}
const PURCHASE_PAGE = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Your download | Removal Inspector</title><style>*{box-sizing:border-box}body{margin:0;background:#f3f7fb;color:#14233b;font:16px/1.55 Arial,sans-serif}.wrap{max-width:620px;margin:8vh auto;padding:24px}.card{background:#fff;border:1px solid #dce5ef;border-radius:18px;padding:30px;box-shadow:0 12px 36px #10233b12}h1{margin:0 0 8px;font-size:28px}p{color:#526174}.tag{color:#087b60;font-weight:700;font-size:13px;letter-spacing:.08em}label{display:block;margin:18px 0 6px;font-weight:700}input{width:100%;padding:14px;border:1px solid #c7d3e0;border-radius:9px;font-size:16px}button,.download{display:inline-block;margin-top:20px;padding:14px 20px;border:0;border-radius:9px;background:#087b60;color:#fff;font-weight:700;text-decoration:none;cursor:pointer;font-size:16px}button{width:100%}.note{font-size:13px;color:#66758a}.error{color:#b42318}.success{color:#087b60;font-weight:700}#result{margin-top:18px}footer{margin-top:20px;font-size:12px;color:#718096}a{color:#087b60}</style></head><body><main class="wrap"><section class="card"><div class="tag">REMOVAL INSPECTOR · SECURE DOWNLOAD</div><h1>Your product download</h1><p>After PayFast confirms your payment, enter the payment reference and the email address you used at checkout. We verify both before releasing the correct product.</p><form id="claim"><label for="ref">PayFast payment reference</label><input id="ref" autocomplete="off" required maxlength="100" placeholder="Enter your PayFast payment ID"><label for="email">Email used at PayFast checkout</label><input id="email" type="email" autocomplete="email" required maxlength="254" placeholder="you@example.com"><button id="submit" type="submit">Verify payment and get download</button></form><div id="result" role="status" aria-live="polite"></div><p class="note">Your secure download link is valid for 48 hours. If it expires, return to this page and verify the same payment again to generate a fresh link. Do not share your download link.</p><p class="note">A payment screenshot or a return-page message is not proof of payment. Downloads are released only after PayFast server confirmation.</p><footer>Educational guidance only. No guaranteed credit-record changes. Need help? <a href="mailto:support@removalinspector.co.za">Contact support</a>.</footer></section></main><script>const form=document.getElementById("claim"),button=document.getElementById("submit"),result=document.getElementById("result");form.addEventListener("submit",async function(event){event.preventDefault();button.disabled=true;button.textContent="Checking payment...";result.className="";result.textContent="";try{const response=await fetch("/api/claim",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({pf_payment_id:document.getElementById("ref").value.trim(),email:document.getElementById("email").value.trim()})});const data=await response.json();if(!response.ok)throw new Error(data.error||"Could not verify payment.");const link=document.createElement("a");link.className="download";link.href=data.download_url;link.textContent="Download "+data.product;result.className="success";const message=document.createElement("p");message.textContent="Payment verified. Your product is ready.";result.append(message,link);}catch(error){result.className="error";result.textContent=error.message;}finally{button.disabled=false;button.textContent="Verify payment and get download";}});</script></body></html>';
async function handleDownload(request, env) {
  if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
  const token = new URL(request.url).searchParams.get("token") || "";
  if (!/^[a-f0-9]{64}$/.test(token)) return json({ error: "Invalid or expired download link." }, 400);

  const tokenHash = await sha256Hex(token);
  const payment = await env.DB.prepare(
    "SELECT pf_payment_id, product_id, expires_at, status FROM payments WHERE token_hash = ?1"
  ).bind(tokenHash).first();

  const now = Math.floor(Date.now() / 1000);
  if (!payment || payment.status !== "complete" || Number(payment.expires_at) < now) {
    return json({ error: "This download link is invalid or has expired. Contact support@removalinspector.co.za with your PayFast reference." }, 403);
  }
  const product = Object.values(PRODUCT_MAP).find(p => p.id === payment.product_id);
  if (!product) return json({ error: "Product configuration error." }, 500);

  const object = await env.KITS_BUCKET.get(product.key);
  if (!object) {
    console.error("Missing private R2 product object", product.key);
    return json({ error: "Your payment is recorded, but this file is not available yet. Contact support@removalinspector.co.za." }, 503);
  }
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("content-type", "application/zip");
  headers.set("content-disposition", `attachment; filename="${product.id}-removal-inspector-kit.zip"`);
  headers.set("cache-control", "private, no-store, max-age=0");
  headers.set("x-content-type-options", "nosniff");
  return new Response(object.body, { headers });
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/purchase-complete" || url.pathname === "/purchase-complete/") return new Response(PURCHASE_PAGE, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    if (url.pathname === "/api/claim") return handleClaim(request, env);
    if (url.pathname === "/api/payfast-itn") return handleITN(request, env);
    if (url.pathname === "/api/download") return handleDownload(request, env);
    if (url.pathname === "/api/health") {
      return json({ service: "removal-inspector-delivery", status: "ok" });
    }
    return new Response("Not found", { status: 404 });
  },
};
