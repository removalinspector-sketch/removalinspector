# Removal Inspector WhatsApp AI Agent — setup and launch

## What this branch contains

- `whatsapp-agent-worker.js`: webhook verification, signed inbound webhook validation, multilingual AI replies, D1 conversation storage, opt-out handling, and WhatsApp Cloud API responses.
- `whatsapp-agent-schema.sql`: D1 tables for contacts and conversation messages.

This is a staging implementation. It is not live until Meta credentials, AI API credentials, D1, webhook subscriptions, and end-to-end tests are configured.

## Important South Africa number constraint

The business number is +27. WhatsApp Business App + Cloud API Coexistence availability has conflicting partner documentation. Some partner documentation still lists South Africa as unsupported; newer documentation claims the restriction was lifted in April 2026. The Meta Embedded Signup flow is authoritative for this exact number. **Do not delete or migrate the existing WhatsApp Business App number until Meta explicitly offers a supported onboarding route and the chat backup/export has been completed.** If Meta does not offer coexistence, the same number must be migrated to Cloud API (app functionality ends) or a separate number must be used.

## Required Cloudflare setup

1. Create a new D1 database named `removal-inspector-whatsapp`.
2. Apply `whatsapp-agent-schema.sql` to that database.
3. Create a new Worker named `removal-inspector-whatsapp-agent` and deploy `whatsapp-agent-worker.js`.
4. Bind the D1 database to the Worker as `DB`.
5. Set these Worker secrets:
   - `WHATSAPP_ACCESS_TOKEN`: Meta system-user/permanent access token with the required WhatsApp messaging permissions.
   - `WHATSAPP_APP_SECRET`: Meta app secret, used to validate webhook signatures.
   - `WHATSAPP_VERIFY_TOKEN`: a long random string you create; use the same value in Meta webhook setup.
   - `OPENAI_API_KEY`: OpenAI API key. This is separate from a ChatGPT subscription and may incur API charges.
6. Set these Worker variables:
   - `WHATSAPP_PHONE_NUMBER_ID`: phone number ID from Meta WhatsApp API Setup.
   - `GRAPH_API_VERSION`: currently supported Graph API version shown in Meta's documentation/dashboard.
   - `OPENAI_MODEL`: model available to the API account, e.g. `gpt-4.1-mini`.
7. Add a Worker route or custom domain for the chosen endpoint. The webhook URL must be HTTPS and publicly reachable, e.g. `https://whatsapp-agent.removalinspector.co.za/webhook`.

Do not reuse the existing PayFast delivery Worker route. Keep the WhatsApp agent isolated in its own Worker and D1 database.

## Meta setup

1. In Meta for Developers, create/select the Removal Inspector app and add WhatsApp.
2. Associate it with the correct Meta Business Portfolio and WhatsApp Business Account.
3. For initial testing, use Meta's test phone number and test recipient.
4. Configure the webhook callback URL to the Worker `/webhook` endpoint and the verify token above.
5. Subscribe the WhatsApp Business Account to the `messages` webhook field.
6. Generate/assign a production system-user token and ensure the app has the required permissions (typically `whatsapp_business_messaging` and `whatsapp_business_management`).
7. Complete Meta business verification and any display-name/number review that Meta requires.
8. Only after the test number works reliably should the existing +27 number be onboarded. Export/backup chats first. Confirm exact number eligibility in Embedded Signup before proceeding.

Meta's own documentation:
- https://developers.facebook.com/docs/whatsapp/cloud-api/get-started
- https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks
- https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages

## Customer messaging rules

- This first version replies to customer-initiated messages only. It does not send unsolicited campaigns or scheduled follow-ups.
- Free-form replies are intended for the 24-hour customer service window. Outside that window, approved message templates and the applicable Meta rules/charges are required.
- The bot respects STOP/UNSUBSCRIBE requests.
- It must identify itself as an automated assistant.
- It does not accept IDs, full credit reports, card details, PINs, passwords, or OTPs.
- It does not make legal determinations or guarantee credit-record changes.
- It does not claim PayFast payment verification or WhatsApp file delivery. The existing payment Worker sends email after validated ITN, but its production readiness must be separately completed and tested.
- Escalation triggers are stored as `needs_human=1` and `human_reason` in D1. This first version has no operator dashboard or push notification yet; a human must inspect the D1 handoff queue until that interface is built.

## Test checklist before connecting the real number

- GET webhook verification succeeds only with the correct verify token.
- Invalid/missing X-Hub-Signature-256 POST requests are rejected.
- Meta test number receives and sends messages.
- English, isiZulu, and Afrikaans responses are checked by fluent speakers.
- Repeated webhook delivery does not create duplicate replies.
- STOP/UNSUBSCRIBE is honoured.
- Human escalation works for refunds, complaints, legal/court matters, payment disputes, and requests for a person.
- Product prices and checkout links match the live site.
- AI hallucination tests confirm no invented kit contents, guarantees, or payment status.
- D1 retention, access controls, and privacy notice are reviewed before real customer data is stored.

## Cost and access

- Cloudflare usage depends on plan and traffic.
- OpenAI API usage is billed separately from ChatGPT.
- Meta WhatsApp Platform charges may apply depending on message category, destination, and current pricing.
- Never paste tokens, app secrets, API keys, or customer personal data into GitHub or chat.
