# Sasta Safar Bike Rental — Admin Dashboard

Rental agreement, OTP-verified customer intake, PDF contract/invoice generation, and fleet/payments/expenses tracking for Sasta Safar Bike Rental.

## Local development

```bash
npm install
cp .env.example .env   # fill in SESSION_SECRET, ADMIN_USERNAME/PASSWORD, etc.
npm run dev             # node --watch server.js
```

The app listens on `PORT` (default `3000`). Login with `ADMIN_USERNAME`/`ADMIN_PASSWORD` from `.env` — these only seed the admin account the first time the app runs; after that, the Settings page is authoritative.

## Deploying to Railway

1. **Create the project** — push this repo to GitHub and create a new Railway project from it (or `railway init` + `railway up` from the CLI). Railway auto-detects this as a Node app via Nixpacks and runs `npm install` then `npm start`.

2. **Set environment variables** (Railway dashboard → your service → Variables). See `.env.example` for the full list; at minimum:
   - `SESSION_SECRET` — a long random string (e.g. `openssl rand -hex 32`)
   - `ADMIN_USERNAME` / `ADMIN_PASSWORD` — only used to seed the first admin login
   - `NODE_ENV=production`
   - `DATA_DIR=/data` (see next step — required for data to survive redeploys)
   - WhatsApp credentials (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`) for OTPs and documents, see "WhatsApp setup" below

3. **Attach a persistent Volume** — this app stores rentals, vehicles, expenses, settings, generated PDFs, signatures, and uploaded customer documents as files under `DATA_DIR`. Railway's container filesystem is wiped on every deploy, so **without a volume you will lose all data on your next deploy**.
   - In the Railway dashboard: your service → **Volumes** → **New Volume** → mount path `/data`
   - Set `DATA_DIR=/data` in your service's environment variables (done in step 2)
   - The app creates all its files under that path automatically on first run

4. **Deploy.** Railway builds and starts the app; `/health` is used as the healthcheck path (see `railway.json`).

5. **First login** — visit your Railway-provided domain, log in with `ADMIN_USERNAME`/`ADMIN_PASSWORD`, and immediately change the password from the Settings page (it's now stored — not the env vars — going forward).

### Notes

- Sessions use the default in-memory store, which is fine for a single admin on a single Railway instance. If you ever scale to multiple instances, sessions won't be shared between them.
- Customer OTP verification is **off** unless `WHATSAPP_OTP_ENABLED=true`. While off, the New Rental form has no OTP step and rentals are saved without one. When on, and the WhatsApp credentials are unset, the OTP is shown on screen ("dev mode") instead of being sent.

## WhatsApp setup (customer OTP, agreement + tax invoice)

When the admin saves a rental, the app sends the customer one WhatsApp message from the business number, with a single PDF holding the rental agreement followed by the tax invoice. The send runs in the background, so saving a rental never waits on WhatsApp or fails because of it. The New Rental success screen shows the result and has a **Resend on WhatsApp** button. The result is also stored on the rental record (`whatsapp.status`: `sent` / `failed` / `dev-mode`).

Until the variables below are set, it runs in **dev mode**: nothing is sent, and the success screen says so.

1. **Meta Business account + WhatsApp number.** In [Meta for Developers](https://developers.facebook.com/), create an app of type *Business*, add the **WhatsApp** product, and register the business phone number. This number can't also be used in the normal WhatsApp app. Complete business verification so you can message any customer.
2. **Create and get approval for one message template.** In WhatsApp Manager, go to Message templates and create:
   - **Name:** `rental_document` (a different name needs `WHATSAPP_TEMPLATE_NAME`)
   - **Category:** Utility | **Language:** English (`en`, or set `WHATSAPP_TEMPLATE_LANG`)
   - **Header:** Document
   - **Body:**
     ```
     *🙏 Thank You for Choosing Sasta Safar Bike Rental!*

     Dear {{1}},

     Thank you for choosing Sasta Safar Bike Rental for your journey.

     As discussed, please find attached the documents for your rental agreement no. *{{2}}*:

     📄 Rental Agreement – for your records and reference.
     🧾 Tax Invoice – details of your rental booking and payment.

     Kindly review and keep this document safe for future reference.

     We wish you a Safe, Smooth & Happy Journey! 🛵
     ```
   - **Footer:** `Sasta Safar Bike Rental – Your Journey, Our Responsibility!`
   - **Sample values** for review: `{{1}}` = `Rahul Sharma`, `{{2}}` = `RNT-12`

   The app fills `{{1}}` with the customer name and `{{2}}` with the agreement number (e.g. `RNT-12`). If you change the wording, keep exactly these two variables, in this order. The template is created in the WhatsApp Business account that owns the sending number. Templates in a test account can't be used from the production number.

   Create a second template for **customer OTPs** (the New Rental form verifies the customer's mobile with a 6-digit code sent on WhatsApp):
   - **Name:** `otp_verification` (a different name needs `WHATSAPP_OTP_TEMPLATE_NAME`)
   - **Category:** Authentication | **Language:** English (`en`)
   - **Code delivery:** Copy code. Meta writes the body text itself ("*123456* is your verification code."). Optionally tick the security recommendation and set the code to expire in **5 minutes**, which matches the app.

   The app generates the code, keeps only a hash of it, allows 5 wrong attempts per code and 1 new code per number every 30 seconds. Once this template is approved, set `WHATSAPP_OTP_ENABLED=true` to turn the OTP step on.
3. **Permanent access token.** In Business Settings, go to System users, add a system user with the `whatsapp_business_messaging` permission, and generate a token. Don't use the temporary 24-hour token from the API setup page.
4. **Set the variables** (Railway → Variables): `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` (from WhatsApp → API Setup), and optionally `WHATSAPP_TEMPLATE_NAME` / `WHATSAPP_TEMPLATE_LANG`. Then redeploy.

Notes:
- "Sent" means Meta accepted the message. It does not confirm delivery. If the customer's number isn't on WhatsApp, Meta accepts the message and then drops it.
- Meta charges per conversation. Utility templates in India cost a few paise to well under ₹1 each; see Meta's current pricing.