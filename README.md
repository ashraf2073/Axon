# AXON, edge of operations

A business manager for shops, farms, companies and supermarkets, with a linked customer store.
Built by Tribridge Studios (founder: Ashraf Abdalla).

* Business owners add goods, farm produce, animals and services with pictures and prices, record every sale
  (stock goes down, revenue goes up), log costs (rent, wages, stock, maintenance, insurance, taxes), and see
  profit, loss and plain-language advice.
* Customers browse stores, save favourites, fill a cart and place orders that reach the store at once.
* Owners and customers have separate logins. All data is stored in the cloud (Supabase), not on the phone.
  The phone only keeps the login session and the cart.
* No hidden fees. The app never handles money: the customer pays the store directly.

Stack: Expo SDK 58 (React Native 0.88, TypeScript) and Supabase (Postgres, Auth, Storage, Realtime).

## 1. Set up the backend (about 10 minutes, free tier is enough)

1. Create a project at https://supabase.com. A fresh project is best, because the schema adds its own `axon_` tables.
2. Nothing in `supabase/schema.sql` needs editing, and it holds no passcode. Set the admin passcode once: add the
   GitHub secret `ADMIN_PASSCODE` (8 to 64 characters), then run Actions, "Set admin passcode". Only a hash reaches the
   database. Until you do, nobody can use the team's tools. Running the file again never changes the passcode.
   Pasting from a phone: the SQL Editor takes at most 20,000 characters per paste and `schema.sql` is longer. Use the
   small files in `supabase/parts` instead (`part-1-of-23.sql` to `part-23-of-23.sql`): paste and Run each one, in order,
   in a new query. Together they are exactly `schema.sql`. After changing `schema.sql`, run `node scripts/split-schema.mjs`.
   If an older AXON schema was already run on your project, run only the files in `supabase/upgrade`
   (`v3-part-1-of-15.sql` to `v3-part-15-of-15.sql`), in order. Every file is safe to run again.
3. In Supabase, open SQL Editor, New query, paste the whole file, press Run. It is safe to run again after updates.
4. Authentication, Providers, Email: "Confirm email" can be on or off. The app works either way. When it is on, a new
   person is asked for a code from the email right after signing up (see step 5).
5. **The emails (needed once).** Every email the app relies on carries a short code ({{ .Token }}) that is typed into
   the app: confirm sign-up, forgot password, and the check before a password change. The branded templates are in
   `supabase/emails` (7 files, plus `emails.json` with the subjects). Nobody has to paste them: add the secrets
   `SUPABASE_ACCESS_TOKEN` (from supabase.com/dashboard/account/tokens), `GMAIL_ADDRESS` and `GMAIL_APP_PASSWORD`
   in the repository, then open Actions, "AXON email setup", Run workflow, and choose `send-emails`. The full steps
   are at the top of `.github/workflows/axon-email-setup.yml`. To change the wording or the look, edit
   `scripts/make-emails.mjs`; `send-emails` rebuilds the files before it sends them. The logo in the emails is `icon.png` of the
   download page; set `LOGO_URL` when running the script to use another public picture.
6. Supabase's built-in email sender is limited to a few emails an hour and is meant for testing. Before real customers
   use the app, set your own sender. With a Gmail address, the `send-emails` workflow sets it (host `smtp.gmail.com`,
   port 465, your address as user, a Google App Password as password). Make the App Password at
   myaccount.google.com/apppasswords (2-Step Verification must be on); it is not your normal Gmail password. A
   free Gmail account sends about 500 emails a day, and Supabase allows 30 an hour until you raise it under
   Authentication, Rate Limits. By hand: Authentication, Emails, SMTP Settings.
7. Project Settings, API: copy the Project URL and the `anon` (or "publishable") key.

Never put the `service_role` or "secret" key in the app.

## 2. Put your Supabase details in the app

Pick one way. Until this is done, the app shows a setup screen.

* **GitHub secrets (recommended, nothing is typed into the code).** In your GitHub repository (axon): Settings,
  Secrets and variables, Actions, New repository secret. Add two secrets with exactly these names:

  | Secret name | Value |
  | --- | --- |
  | `SUPABASE_URL` | Supabase Project URL, for example `https://abcd1234.supabase.co` |
  | `SUPABASE_ANON_KEY` | the `anon` or "publishable" key |

  The workflow passes them to the build as `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`. The build
  stops if it finds a `service_role` or secret key.
* **Or** open `src/config.ts` and replace the two placeholder values.

The anon key ends up inside the APK, as it does in every app that talks to Supabase. That is safe, because the rules in
`supabase/schema.sql` decide who can see what.

## 3. Try it on your phone (no APK needed)

```
npm install --legacy-peer-deps
npx expo start
```

Open the QR code with the Expo Go app (it must match Expo SDK 58).

## 4. Build the APK

**A. On a computer with an Expo account (easiest):**

```
npm install --legacy-peer-deps
npx eas-cli login
npx eas-cli build -p android --profile preview
```

EAS builds in the cloud and gives you a download link for the `.apk`.

**B. On GitHub, with no Expo account:** keep the app files in your `axon` repository (the workflow finds them at the top,
in a sub-folder, or inside an uploaded `.zip`), add the secrets above, then open the Actions tab, "Build Android APK",
Run workflow. The finished APK is also published on the repository's Releases page as a plain `axon.apk` file (the workflow `release-apk.yml` does it), so on a phone you tap it and install, with nothing to unzip. The same APK is under Artifacts at the bottom of the run page (`axon-apk`), but that one is a zip. The workflow file is
`.github/workflows/apk.yml`. Every build gets a higher Android version number, so a new APK installs over the old one
without uninstalling. The APK is built for ARM phones (arm64-v8a and armeabi-v7a), which covers nearly every Android phone.

### Download page (public link and button for the APK)

`site/` is a one-page website for AXON ERP with a Download button. When the build has a `SITE_TOKEN`, it also publishes that
page together with the APK, so people can find it on Google and download the app. Your code stays private: only the page
and the APK go to a separate public repository.

1. Create a new **public** repository named `axon-erp` (github.com/new). Leave it empty.
2. Create a token: github.com/settings/personal-access-tokens/new. Name it `axon-publish`, choose an expiry of one year,
   under Repository access choose Only select repositories and pick `axon-erp`, then under Repository permissions set
   **Contents** and **Pages** to Read and write. Generate the token and copy it (it starts with `github_pat_`).
3. In this repository: Settings, Secrets and variables, Actions, New repository secret. Name `SITE_TOKEN`, paste the token.
4. Run the workflow. The run summary shows the page link, `https://YOUR-USERNAME.github.io/axon-erp/`, and the direct
   APK link ending in `/axon.apk`.

If you name the public repository something else, change `SITE_REPO` at the top of `.github/workflows/apk.yml`.
The page shows the real file size and SHA-256 of the APK, filled in by the build. When the token expires the build still
works and keeps the APK; only the publish step fails until you make a new token.

**Where the page is published now.** The page's main address is https://axon-erp-5va3.onrender.com , a Render static site
that deploys the `gh-pages` branch of the public repository `axon---edge-of-operations` (publish directory `.`). GitHub
Pages serves the same branch at https://ashraf2073.github.io/axon---edge-of-operations/ , and the Download buttons open
the APK from there, because Render's free workspace includes only 5 GB of bandwidth a month. The branch holds only the
page and the APK (the other branch of that repository is an old upload). To put a newer APK there, run
`node scripts/make-site.mjs --apk <file> --out <folder> --owner ashraf2073 --repo axon---edge-of-operations --base https://axon-erp-5va3.onrender.com --apk-url https://ashraf2073.github.io/axon---edge-of-operations/axon.apk`,
commit the folder as one commit and force-push it to `gh-pages` (`bash scripts/publish-site.sh <folder> <remote url>
gh-pages` does this). Both hosts rebuild by themselves. Because that public repository still holds an old copy of the app
with an old admin passcode in it, run Actions, "Set admin passcode" with a new secret so the old one stops working.

**C. On your own computer with Android Studio and JDK 17:**

```
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease
```

The APK appears in `android/app/build/outputs/apk/release/`.

APKs from routes B and C are signed with a debug key, which is fine for installing directly. For the Play Store,
use route A with `--profile production` (an app bundle) and let EAS manage the signing key.

## 5. Using the app

* Pick "I run a business" or "I am a customer". Sign up, and owners then create their business profile. A forgotten
  password is reset with a 6-digit code emailed to the account. Sign-up confirmation and changing the password after
  a long time signed in use the same kind of code.
* **Customers and stores.** Every customer has one AXON account, like on Jumia, and can order from any store. Each
  order records which store it went to and which account placed it. A store owner sees only the orders placed with
  their own store, so another owner's customers never appear. Sales tab, Customers lists everyone who ordered, marks
  them New or Returning (the same account ordering again), and shows orders and spend. Orders also carry a Returning
  customer badge. A customer cannot be told apart by name or phone alone: those are typed by hand and can differ
  between orders, which is why the account is what counts. An owner account cannot place orders; a business owner who
  wants to shop uses a separate customer account with another email. Sales you record by hand in the shop have only
  a typed customer name, because that person has no account.
* **Offline.** Store owners can open the app, record sales and add expenses without signal. These wait on the phone
  (Sales, Costs and the bar above the tabs show "Waiting to send"), then go to Supabase by themselves when the
  connection returns, oldest first. Each one carries its own id, so a sale is never counted twice even if the signal
  drops while sending. Stock and totals on screen already include what is waiting. If Supabase refuses one (for
  example the stock was used up online in the meantime), it stays in More, Waiting to send, with the reason, and the
  owner can remove it. The app also keeps a copy of the last numbers it loaded, so the shop still shows offline.
  Things that change other people's view (editing items, order status, deleting, settings, sign-up and login) still
  need internet and say so. The first login on a phone needs internet.
* Owner tabs: Home, Stock, Sales, Costs, Profit. Tap the pill at the top for live totals and to switch business.
  Tap Sell on an item to record a sale. New customer orders appear under Sales, Orders: Accept, then Complete.
  An order only becomes revenue when it is completed. Cancelling puts the stock back.
* Customers find stores by name, place or store code, add items to a cart, and check out. They see their order
  status update live.
* **Paying.** AXON never handles money. At checkout the customer picks how they will pay (cash, M-Pesa, Airtel Money,
  card or bank) and may send the transaction code of a payment already made. The store gets an alert, and presses
  Approve payment once the money is in its own records. See section 14.

## 6. Checks

```
npm run check
```

runs the type-check, the app tests (every screen flow against an in-memory backend, including offline) and the contract tests. The
contract tests run the app's real API code against the real `supabase/schema.sql` inside a local Postgres
(PGlite), as signed-in people with row-level security on, so a mismatch between the app and the database is caught
before you build.

## 7. Version 2: shops near me, the verified tick, TriBridge

Version 2 is part of the files in step 1 (`supabase/parts` for a new project, `supabase/upgrade` to update one).

* **Shops near me.** Owners pin their business with the phone's location when they create it (nothing typed). A
  customer opens "Near me", allows location once, and sees every matching shop nearest first. The search words match a
  shop's name, place and item names, so "water" or "supermarket" works. The customer's position is used for that one
  search and is never saved. The pin is stored as `lat`/`lng` on `axon_stores`.
* **Shop profile picture.** Optional, set in the business form. Without one, the shop shows its initials in a
  coloured circle. Customers are never asked for a picture.
* **Free verified tick.** An owner (or the dashboard prompt) sends 2 to 5 photos of the business and one proof. The
  request goes to the team, who approve or decline it; the tick appears on the business by itself.
  No answer in 30 days counts as declined, and a new request is refused until 30 days after the last one. The files
  live in the private bucket `axon-verification` and are deleted after a decision. Owners can never set the tick
  themselves: the column cannot be written by the app.
* **Emails for the tick** (received, approved, declined) are sent by the Edge Function `supabase/functions/axon-verify`
  through your Gmail (smtp.gmail.com, port 465; Supabase functions may not use 25 or 587). Add the repository secrets
  `GMAIL_ADDRESS` and `GMAIL_APP_PASSWORD` (and optionally `SMTP_SENDER_NAME`), then run Actions, "Deploy verify
  function". The same function shows the team a request's photos. If it is not deployed, requests and decisions still
  work, the team sees "The verification helper is not switched on yet", and the app offers "Send the email again".
* **Sign in with TriBridge** is a custom OpenID Connect provider named `tribridge` pointed at your TriBridge ID
  project. It needs the redirect address `axon://auth-callback` added under Authentication, URL Configuration,
  Redirect URLs. The button shows the real TriBridge logo from `assets/tribridge-logo.png`. There is no Google sign-in.

## 8. Version 3 and 4: in the shop, delivery, chat, notifications

* **In the shop or online.** A customer first says where they are. In the shop they pick the shop, then give only a
  full name, phone number and email address for that visit (no password). They collect there and cannot chat. See
  section 14 for what is kept. This needs the `axon-walkin` function (see "Deploy functions").
* **Delivery per shop.** Each shop chooses none, free or paid delivery, a fee, a free-over amount and a note.
* **Chat.** An online customer or a business starts a chat by writing one; an order never creates one. Chats are not
  end-to-end encrypted. The team can read a chat only after a report is filed and authorized; every read is logged and
  closing the report ends the access. An open chat checks for news every 4 seconds while AXON is on screen, and at once
  when a phone alert for that chat arrives (see section 10).
* **Notifications.** New messages and orders send a high-priority phone alert through Firebase. One time: create a
  Firebase project, add an Android app with the package `com.tribridge.axon`, put the `google-services.json` file in the
  repository secret `GOOGLE_SERVICES_JSON`, put a service-account key (JSON) in the secret `FIREBASE_SERVICE_ACCOUNT`,
  run "Deploy functions", then "Build Android APK". Without these secrets the app builds and works, just without alerts.
  On some phones the battery settings must allow AXON to run in the background.
* **Deploy functions.** Add the secrets `GMAIL_ADDRESS` and `GMAIL_APP_PASSWORD`, then run Actions, "Deploy functions".
  It deploys `axon-verify`, `axon-walkin` and `axon-push` and checks each one answers.

## 9. Version 5: bans, suspensions, restrictions, reviews and star ratings

Run the files in `supabase/upgrade` (or all of `supabase/parts` on a new project). Account search, actions and review
requests are handled by the team from its own tools, which are not part of this app.

* **Three actions, always with a reason the person reads.**
  * Restrict: locked out until you lift it (or for the days chosen): the person sees only the reason, their data download
    and the review request. A restricted business is hidden from customers.
  * Suspend: closed for the days you choose (1 to 365), then it opens by itself. A suspended business is hidden from
    customers.
  * Ban: closed until you lift it. A banned business is hidden from customers.
  A stronger action replaces a weaker one; an equal or weaker one is refused.
* **Same email or phone within 30 days.** A suspension or ban remembers the account's email and phone number for 30 days
  from when it started. A new account made with the same phone number, or the same mailbox (`+tag` and Gmail dots are
  ignored), in that time is created already banned, so the person can still sign in and ask for a review. A restriction
  does not do this. The check happens when an account is created. Shop-counter accounts match on the phone number only.
* **Review requests.** A banned, suspended or restricted person sees the reason and a form to ask for a review. One
  request can be open per action; after a refusal they can ask again after 7 days, up to 5 times. The team grants
  (lifts the action at once) or denies it, with an optional note the person reads, and can lift any action.
* **Star ratings.** After an order is complete the customer is asked "How was <shop>?" (1 to 5 stars and optional words;
  Not now skips it for that order). A person in a shop is asked right after ordering. They can rate or change a rating
  later from Orders. Each customer counts once per business with their newest rating. Everyone sees the stars on shop
  lists and the shop page, and the reviews screen shows the score, how the stars are spread and the newest reviews with
  first names only. Owners see the same under More, Customer reviews. The team can hide a review (section 10).

## 10. Version 6: hidden stock, emails about actions, hidden reviews, faster chat

Redeploy the functions (Actions, "Deploy functions": `axon-verify` and `axon-walkin` changed) and run the files in
`supabase/upgrade` (or all of `supabase/parts` on a new project). Then install the new APK over the old one.

* **Stock and cost price are no longer readable by customers.** Customers now read items, the wishlist and shop
  lists through database functions that return only "available", "low" or "out" and never the stock number, the cost
  price or the low-stock alert. The `axon_products` table can be read by its owner only. The quantity stepper no longer
  stops at the stock level; the server refuses an order that is too big ("does not have enough in stock") without
  giving the number.
* **Emails about actions.** After the team restricts, suspends, bans, lifts, or answers a review request, the person is
  emailed from the same Gmail sender as the tick emails (`axon-verify`, action `moderation`). Each email is sent once.
  Not emailed: temporary in-shop visits, automatic bans of look-alike accounts, and notes starting
  "Replaced by". If the email fails, the action still stands and the team is told the email did not go.
* **Hiding reviews.** The team can hide a review, with a reason it keeps, and show it again. A hidden review no longer counts in the stars or the list, the writer is told
  in Orders and cannot edit it.
* **Faster chat.** When a phone alert for a chat arrives while AXON is open, the open chat and the chat list refresh at
  once. Checks every 4 seconds (chat) and 8 seconds (list) remain as a fallback, and they pause while AXON is in the background. Chats are not live over the database connection on
  purpose: that would let the app read the chat tables directly, which weakens the rule that only an authorized report
  lets the team read a chat. Payments by M-Pesa STK push are still not built.

## 11. Version 7: receipts, gate check, scanning, message status, data download

1. Supabase, SQL Editor: run every file in `supabase/upgrade-v7`, in order (on a new project run all of
   `supabase/parts` instead).
2. Actions, "Deploy functions" (`axon-verify` changed).
3. Actions, "Build Android APK", and install it over the old one.

* **Receipts.** Every order and sale has a receipt with a unique authentication ID, a barcode and a QR code. It is
  saved on the phone by itself; "Save to my phone files" picks a folder once. A customer in the shop stays signed
  in until the shop confirms the payment and the paid receipt is saved (see section 12).
* **Gate check.** "Security check" on the first screen (or More, "Check a receipt") scans a receipt and shows whether it
  is genuine and paid. "Let them pass" needs the gate PIN the owner sets on that screen, and works once per receipt.
* **Scanning.** Customers scan items into the basket. Owners scan to add stock, and can give an item a new barcode and
  print its label.
* **Messages** show Sending, Sent, Delivered, Seen or Unsent.
* **Your data.** Anyone, including a banned or suspended account, can download it as PDF or JSON. The file of a banned
  or suspended business leaves out its customers' phone numbers, addresses and order notes.
* **Email errors.** The team now sees why an email did not go. "Deploy functions" also sends a test email to your own
  Gmail address and fails with the reason if Gmail refuses.

## 12. Locked restricted accounts, in-shop log out, account emails

1. Supabase, SQL Editor: run every file in `supabase/upgrade-v7`, in order, again (safe to repeat).
2. Upload `.github/workflows/account-emails.yml` by hand if it is not there.
3. Actions, "Deploy functions", then "Send account emails" once, then "Build Android APK".

* A restricted account is locked like a suspended or banned one. An action taken while the app is open locks it
  within about 30 seconds.
* Only people who joined in a shop are logged out by AXON: never before the shop confirms the payment (cash, M-Pesa
  or card) and the paid receipt is saved, and then after 60 seconds. Closing the app keeps the wait.
* Online customers are never logged out. Their receipt saves itself when placed and again when paid.
* "Send account emails" runs every hour and mails what is owed: an action that ran out by itself, an automatic ban
  (once the address is confirmed) and any email that failed. GitHub may pause scheduled workflows in a repository
  with no activity for 60 days; "Run workflow" turns it back on.

## 13. Restricted shops hidden, stars under shop names, team tools moved out

1. Supabase, SQL Editor: run every file in `supabase/upgrade-v7`, in order (safe to repeat).
2. Upload `.github/workflows/set-admin-passcode.yml` by hand.
3. Actions, "Deploy functions", then "Build Android APK".

* A restricted, suspended or banned business is hidden from customers.
* The average rating shows as stars directly under each shop name, "No ratings yet" for a new shop.
* This app has no admin area. The team works from a separate, private app on the same database. The team passcode works
  on one phone only; running "Set admin passcode" frees it for a new phone.

## 14. Version 7.1: following orders, checking payments, returns, the web shop

1. Supabase, SQL Editor: run every file in `supabase/upgrade-v7`, in order (safe to repeat).
2. Actions, "Deploy functions", then "Build Android APK".
3. For the web shop, the Render steps below.

* **Following an order.** Online customers see the steps: added to cart, order placed, payment confirmed, preparing,
  ready for pickup or out for delivery, delivered. The shop moves the order along. A delivery is closed with a 6-digit
  code that only the buyer sees, so "delivered" cannot be claimed without meeting them.
* **Checking a payment.** The buyer sends the transaction code, amount and name (or pastes the message). The shop
  approves, or says "Payment not found" with a reason and the buyer can send it again. One code cannot be used twice.
* **When a delivery is paid.** Each shop chooses: before it leaves, on delivery, or the customer chooses.
* **Returns.** Each shop sets how many days (0 means no returns) and its conditions. The number of days is fixed at the
  time of purchase. The shop approves or refuses, and records the refund. AXON does not move money.
* **Reports.** The team restricts, suspends, bans, or drops the charge, and replies to the person who reported.
* **In-shop visits.** Name, phone and email are erased when the shopper logs out (or after 12 hours). The receipt is
  emailed. The shop keeps its copy of a paid receipt, or one with a payment code, with the name and phone number.

### The web shop (shop in a shop without installing the app)

It is the `web-shop` folder: a small page that uses the same database rules as the app, so it can do nothing an
in-shop customer in the app cannot. Publish it once on Render (free). Do not use GitHub Pages: GitHub does not allow
it for online shops.

1. Render dashboard, New, Static Site, pick the Axon repository.
2. Root Directory `web-shop`, Build Command `node build.mjs`, Publish Directory `dist`.
3. Environment variables: `SUPABASE_URL` and `SUPABASE_ANON_KEY`, the same values as the GitHub secrets. The build
   refuses a secret (service role) key.
4. Deploy. Open the address Render gives you, tap "Shop owner: print your QR poster", type the shop code and print.

Render publishes it again by itself after each update of the repository.

## Known limits

* Payments are not processed or checked automatically. The buyer types the transaction code, amount and name, and the
  shop compares them with its own statement before approving. A made-up message cannot be told apart by AXON, so never
  approve from the screen alone. Automatic checking is possible later through Safaricom's Daraja API; each shop would
  have to register its own Till or Paybill there.
* AXON receipts are not KRA eTIMS tax invoices. A business that must issue eTIMS invoices still has to issue them.
* Supabase's free plan pauses a project after a week without use and keeps no automatic backups. Move to a paid plan
  before shops depend on it.
* A free Gmail account sends about 500 emails a day. Every in-shop receipt is one of them.
* The web shop's barcode button shows only in browsers that can read barcodes (mostly Chrome on Android). Elsewhere
  shoppers search or scroll.
* The tests run against a local copy of the database rules, not a live Supabase project, and the APK build could
  not be run in the environment where this was written. Do one full pass on your own project after building:
  sign up as an owner, add an item, sign up as a customer, order it, complete it.
* The Privacy Policy text in the app is a plain-language draft. Please have it reviewed before you publish.
* The admin passcode lives only in the `ADMIN_PASSCODE` secret and, as a hash, in the database. If the team changes it
  from its own app, running "Set admin passcode" again puts the secret's one back.
* Every email (confirm sign-up, password reset, password-change check) depends on Supabase and Gmail
  sending it. They were tested against a pretend email service, not a live Supabase project, and the apply workflow
  was tested against a local stand-in for the Supabase API. After setup, sign up with a real address and send yourself
  one reset and one login code. Anyone who can read an account's inbox can reset its password.
* Offline sales use the stock the phone last saw. If two phones sell the same last item offline, the second sale is
  refused when it is sent and waits for the owner to decide.
* A phone with no signal cannot start the app for the first time (no login yet), and a login unused for a very long time
  may need internet once to renew.
* One cart holds items from one store at a time.

## Contact

Tribridge Studios: Instagram @tribridge_studios, WhatsApp +254 759 858 428, servicestribridge@gmail.com,
https://ashrafabdalla.onrender.com
