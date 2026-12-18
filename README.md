# Fuel economy tracker

A simple React + Supabase web app for phone-friendly fuel tracking. Each user can:

- sign up or sign in with email and password
- add multiple cars
- save refills with odometer, fuel price, liters added, and a full-tank flag
- view fuel economy in liters per 100 km using the full-to-full method
- log oil changes and see when the next one is due (by distance or time, whichever comes first)
- scan a pump receipt photo to fill in litres, price, fuel and date

## Stack

- React + Vite
- Supabase Auth
- Supabase Postgres with row-level security

## Local setup

1. Create a Supabase project.
2. In Supabase SQL Editor, run `supabase/schema.sql`.
   Upgrading an existing project? Run the files in `supabase/migrations/` in order instead.
3. Copy `.env.example` to `.env`.
4. Fill in your Supabase values:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
   - optional: `VITE_APP_TITLE`
   - optional: `VITE_CURRENCY`
5. Install dependencies:
   - `npm install`
6. Start the app:
   - `npm run dev`

## Fuel economy logic

The app uses the **full-to-full** method:

- partial refills are saved and carried forward
- once a refill is marked as **filled to the top**, the app calculates fuel economy for the distance since the previous full refill
- economy is shown as liters per 100 km

This gives more accurate numbers than trying to estimate consumption from partial fills alone.

## Oil changes

Each car has an oil interval (default 15,000 km or 12 months). The next change is due at whichever limit comes first, measured from the last logged oil change. The current odometer is the highest reading across fills and oil changes, so the status moves forward every time a fill is logged. A yellow warning appears under the car sign within 1,000 km or 30 days of the limit, and it turns orange once overdue.

## Receipt scanning

Receipts are read entirely in the browser with [Tesseract.js](https://github.com/naptha/tesseract.js). The photo is never uploaded; only the OCR language data is downloaded from a CDN, the first time someone scans.

- `src/features/receipts/scanReceipt.js` cleans up the photo (scale, greyscale, contrast) and runs OCR in Bulgarian and English.
- `src/features/receipts/parseReceipt.js` finds litres, price per litre, total, fuel and date. It prefers the combination where litres × price matches the total.
- When you save a scanned fill, the app remembers which receipt line held each confirmed value for that station (`receipt_patterns` table). The next receipt from the same station is read the same way, so corrections stick.

## Log fills with Siri

Fills can be logged by voice, on the phone or through CarPlay, with an iOS Shortcut that calls the `log-fill` Supabase Edge Function (`supabase/functions/log-fill`).

1. Run `supabase/migrations/003_api_keys.sql` and deploy the function with JWT verification off (it checks its own key).
2. In the app, open **Garage → Log fills with Siri → Create Siri key**. The key is shown once; only its SHA-256 hash is stored.
3. Build a Shortcut named **Log fill** that asks for litres, price and odometer, then sends
   `POST <SUPABASE_URL>/functions/v1/log-fill` with header `x-fuelbuddy-key: <key>` and JSON body
   `{ "litres": …, "price": …, "odometer": … }` (optional `"full": false`, `"car": "<name>"`), and speaks the response.

The fill goes to the named car, the only car, or the car filled most recently. The reply includes L/100 km when the fill closes a full-to-full cycle.
