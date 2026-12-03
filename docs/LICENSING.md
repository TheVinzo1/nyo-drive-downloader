# Selling Nyo Drive Assistant with Polar license keys

For the owner. Plain steps, exact clicks, and an honest note on what this does and does not protect.

> **Short version.** Scanning stays free. Starting a download needs a license key that Polar verifies. There is no
> server of ours and no secret in the extension: it calls Polar's public customer-portal license endpoints at
> `api.polar.sh`. The two values it needs (Polar organization ID and license-key benefit ID) live in **one file**
> (`src/lib/license-config.ts`) and are **already filled in** for this shop, together with the checkout link. Launch
> price: **$5**.

> **Status (3 Dec 2026): Polar product set up, IDs filled in.** The owner created the product and the License Keys
> benefit on Polar, and `src/lib/license-config.ts` now holds the real organization ID, benefit ID and checkout link,
> so builds are **gated for real** and `npm run package` no longer stops on placeholders. Background: Polar's account
> review had earlier rejected the product with "Use case not supported: this is still a third-party content
> downloader for Google Drive, which is not allowed." Nothing in this repo has been confirmed against Polar's final
> decision, so treat section 6 (test with a real key) as the gate before you tell anyone to buy. The user-facing
> name in this repo is **Nyo Drive Assistant**. If the Polar catalog product or its license benefit is still
> titled NyoDriveDown, rename those labels in the Polar dashboard to Nyo Drive Assistant. The organization ID,
> benefit ID and checkout link in `src/lib/license-config.ts` stay as they are. If Polar stays closed to this
> product, the provider-specific parts are small: `src/lib/license.ts`
> (the three HTTP calls and response parsing), `src/lib/license-config.ts`, the host permission in `manifest.json`,
> the ID checks in `scripts/license-flag.mjs` and `scripts/build.mjs`, and the wording in
> `src/sidepanel/license-ui.ts`. The gate, the 7-day re-check and grace, the runtime, the build flag and the tests of
> that logic are not tied to Polar.

## 1. How it works (30 seconds)

1. Someone buys (or is given) the product on Polar. Polar emails the receipt and shows the **license key** in the
   customer portal.
2. They paste it in the side panel (the **License** block in Settings, or the card that appears after a scan) and press
   **Activate**.
3. The extension calls Polar's public endpoint `POST /v1/customer-portal/license-keys/activate` once per computer. This
   takes one of the key's **computer slots** (you choose the limit in Polar, section 3). It then validates the key with
   that activation. The result is saved on that PC with a timestamp.
4. About every **7 days** it checks again quietly (a Chrome alarm, plus whenever someone presses Start and a check is
   due). A refund that revokes the key, a disabled or expired key, a removed activation, or an ended subscription
   locks downloads at the next check.
5. If a check cannot complete (offline, Polar down, rate limit) it keeps working for **14 more days**, then asks the user
   to connect and press **Check again**. A failed check never locks a paying user out by itself.
6. A batch that is already downloading is **never** interrupted, whatever happens to the license.
7. **Deactivate** in Settings frees that computer's slot at Polar, so the customer can move to a new PC.

What needs a license: **pressing Start/Download** (side panel and the in-page panel on drive.google.com). The check
happens in the extension's service worker, so both panels are covered by one rule.
What is free: scanning, the file list, filters, diagnostics, settings, exporting the report. Pause, resume, retry and
cancel of a batch that already started also stay free.

## 2. Values you fill in

All in `src/lib/license-config.ts`. Nothing there is secret (these two IDs are not credentials; the extension never
holds a Polar access token, and never should).

| Value | Status | What it is |
|---|---|---|
| `POLAR_ORGANIZATION_ID` | **Filled in** (`76023dac-513a-4229-b6ab-72b39b4f9478`) | Your Polar organization ID. |
| `POLAR_BENEFIT_ID` | **Filled in** (`4f9574e6-f04a-44ac-a98f-f4fda644e2dd`) | The ID of your **License Keys** benefit. Keys from any other benefit are rejected. |
| `PURCHASE_URL` | **Filled in** (`https://buy.polar.sh/polar_cl_wD7HXAo1756914YYCpbOkkc51swxXWKDxo5Hp0ps9jr`) | Your Polar checkout link. The prompt shows a "Get a license" link to it. |
| `CHECK_INTERVAL_DAYS` | `7` (default, optional) | How often the key is re-checked. |
| `OFFLINE_GRACE_DAYS` | `14` (default, optional) | Extra days it keeps working when a re-check cannot complete. |

The device limit is **not** in the code: it is the benefit's **Limit Activations** setting in Polar (section 3), so
you can change it without rebuilding, and the change applies to keys already sold.

If any ID is ever missing or set back to its `REPLACE_WITH_...` placeholder, the gate switches itself off (no real key
could verify, and a build nobody can unlock helps nobody). `npm run package` **refuses** to build a release in that
state, so it cannot ship by accident.

Also in the manifest: one host permission, `https://api.polar.sh/*`. Justification for the Chrome Web Store form:
*"Used only to verify a customer's license key with Polar's public license-key API (activate, validate and deactivate
endpoints under /v1/customer-portal/license-keys). Nothing else is sent."* In the Web Store **Privacy practices** tab,
disclose that the license key is sent to Polar for verification; it is not sold, used for anything else, or sent to any
server of ours.

## 3. Set up Polar (exact clicks)

Steps 1-7 are **done** by the owner (the IDs and checkout link are in section 2). They stay here as a reference and
as a checklist for what the Polar side must look like: in particular that the benefit has **Limit Activations** on
(3 suggested) and **Enable user to deactivate instances via Polar** on, and the product is a $5 one-time price.

Polar's screens change now and then; names below match its docs
([License Keys benefit](https://polar.sh/docs/features/benefits/license-keys),
[Refunds](https://polar.sh/docs/features/refunds), [Discounts](https://polar.sh/docs/features/discounts),
[Payout accounts](https://polar.sh/docs/features/finance/accounts)) as read in December 2026. I could not click through
a real Polar account from here, so treat the labels as a guide and tell me if one has moved.

1. **Create the account.** Sign up at polar.sh. Create an **organization** (name it for the shop, for example
   "Nyopus"; it also becomes your public page address).
2. **Get paid.** Open **Finance, then Account**, press **Create payout account**, choose **Bangladesh** (section 9) and
   finish the Stripe onboarding (identity and your bank account). Polar will not take payments until a working payout
   account exists, and it reviews new organizations before you can sell: see **Settings, then account review** and the
   [review checklist](https://polar.sh/docs/merchant-of-record/review-checklist) (support email verified, honest
   product description, and so on).
3. **Copy the organization ID.** Open **Settings** and find the **Identifiers** section. Copy the organization ID into
   `POLAR_ORGANIZATION_ID`. (Terminal alternative: `polar organizations list`.)
4. **Create the license benefit first.** Open **Catalog, then Benefits**, press **Create Benefit**, choose
   **License Keys** as the type, and set:
   * **Description**: "Nyo Drive Assistant license".
   * **Key prefix** (optional): for example `NYO`.
   * **Expires**: leave **off** for a lifetime license.
   * **Limit Activations**: turn **on** and enter **3** (desktop, laptop, one spare). This is the device limit.
   * **Enable user to deactivate instances via Polar**: turn **on**. Customers can then free a computer themselves in
     the customer portal when they replace a PC, so you get fewer support emails.
   * **Limit Usage**: leave **off**. The extension never consumes usage.
   Press **Create**.
5. **Create the product at the launch price.** Open **Catalog, then Products**, press **New Product**. Name:
   "Nyo Drive Assistant". Add the description and image. Pricing: **One-time purchase**, fixed price **$5**. Under
   **Benefits**, attach the license benefit from step 4. Press **Create**.
6. **Copy the benefit ID** (open the benefit under Catalog, then Benefits; it is in the page address and the details
   panel; `polar benefits list` also shows it) into `POLAR_BENEFIT_ID`.
7. **Checkout link.** On the product, copy its **Checkout Link** into `PURCHASE_URL` (optional).
8. Build the real release (`npm run package`) and **test with a real key before you sell** (section 6).

**About the price.** $5 is the launch price. Raising it later is only an edit to the product's price in
**Catalog, then Products** on Polar: no code change, no rebuild, no new extension version, and keys already sold stay
valid. Polar's Starter plan takes **5% + 50 cents** per sale (plus 1.5% more on cards issued outside the US, plus
Stripe payout fees later; see its [Fees page](https://polar.sh/docs/merchant-of-record/fees)), so a $5 sale nets
roughly **$4.20**. Polar is the Merchant of Record: it collects and pays the sales tax and VAT, so you do not register
for tax in every country.

## 4. Free keys for agency members

A free key is an ordinary key from a $0 order, so it verifies exactly like a paid one.

**A. 100% off discount code (recommended: one product, one build, you control who gets a code)**

1. Polar: **Catalog, then Discounts**, press **New Discount**.
2. **Name** it (for example "Agency free"), set a **Code** (3-256 letters and digits, such as `AGENCYNYO`), choose
   **Percentage discount** and enter **100**.
3. Restrict it to the Nyo Drive Assistant product (**Products**), and set **Maximum redemptions per customer** to **1**.
   Optional: **Maximum number of redemptions** (for example 20) and **Ends at**.
4. Send the member your checkout link and the code (or add `?discount_code=AGENCYNYO` to the link). They enter their
   email, pay $0, and get the key like any customer. You see them under **Sales, then Orders**.

Polar's own docs confirm the discount mechanics above. What I could **not** confirm without a real account is that
Polar still issues the license-key benefit on a fully discounted $0 order; it grants benefits per order, so it should
(section 6, step 7 tests exactly this).

**B. A separate $0 product** with the same license benefit attached. It works the same way for the extension, because
the extension checks the benefit, not the product. Polar documents free products, but I have not verified that a free
product can carry the License Keys benefit; use A first.

Free keys take computer slots like any other (the Limit Activations setting).

## 5. Refunds, revoking, and extra computers

**Default policy in this repo: refund, and revoke the key.** If you refund a one-time purchase and leave Polar's
**Revoke Benefits** option ticked (it is preselected in the dashboard), the key becomes **revoked** and stops
validating. The extension locks downloads for that customer at its next check (up to 7 days, or immediately on
**Check again** or the next Start). A download batch that is already running finishes.

* **Refund:** **Sales, then Orders**, open the order, **Refund order**, pick a reason, keep **Revoke Benefits** ticked,
  press **Refund Order**.
* **The alternative (your choice):** refund but **untick Revoke Benefits**. The buyer gets their money back and keeps a
  working key, so effectively they keep the extension free. Only sensible for a goodwill gesture.
* **Tell customers your policy** in the product description. "No refunds, except where the law requires one" is
  common for digital goods, but you cannot stop a refund request reaching Polar or a chargeback reaching the bank, and
  some countries (the EU, for example) give buyers a cancellation right for digital purchases unless they agree to
  immediate delivery. This is not legal advice.
* **Polar may refund on its own.** As the Merchant of Record, Polar can refund a purchase itself up to 60 days later to
  head off a likely chargeback, even if your policy is "no refunds". That refund revokes the key too.
* **Chargebacks** cost a $15 dispute fee (deducted from your balance whatever the outcome). Keep the product
  description honest and support email answered to avoid them.
* **Subscriptions:** not used here. (A refund cannot revoke subscription benefits; the key is revoked when the
  subscription ends.)
* **Revoke without refunding** (agency member left, key leaked): **Catalog, then Benefits, then your benefit, then the
  License Keys tab**, open the key and set its status to **Disabled** (set it back to **Granted** to re-enable). You can
  also **rotate** a leaked key there; the old string stops working immediately.
* **Give someone another computer:** the customer can free a slot themselves in the customer portal (because you
  enabled "deactivate instances"), or you open the key on the same License Keys tab and remove the activation. Raising
  **Limit Activations** on the benefit raises it for everyone.

## 6. Test with a real key (do this before selling)

I could **not** do this part: it needs your Polar account. Everything else was tested against a fake Polar (section 11).

1. Put the real IDs in `src/lib/license-config.ts` and run `npm run build`. The simplest honest test is on your real
   (production) Polar account: make a 100% off code (section 4) and "buy" your own product with it, which costs
   nothing. (Polar also has a sandbox at `sandbox.polar.sh` for card testing. The shipping build only allows
   `api.polar.sh`, so a sandbox run needs a throwaway build with `NYO_POLAR_API=https://sandbox-api.polar.sh`,
   `NYO_ORGANIZATION_ID`, `NYO_BENEFIT_ID` and `LICENSE_REQUIRED=true` set for `npm run build:e2e`, plus
   `https://sandbox-api.polar.sh/*` added to `dist-e2e/manifest.json` host permissions. That build also points Drive at
   a fake server, so it only tests licensing, never real downloads. Do not commit or ship it.)
2. Load `dist/` in Chrome (`chrome://extensions`, Developer mode, **Load unpacked**).
3. Copy the key from the Polar customer portal (or the receipt email) after your test purchase.
4. Scan a small folder, press Start: you should see the activation card. Paste the key, press **Activate**.
   Expected: card disappears; Settings, then License shows **Active** and "Computers allowed up to 3".
5. In Polar, open the key (License Keys tab): **1 activation** with a label naming your Chrome. Press **Check again**
   in the extension: it must stay 1.
6. **Wrong key:** paste a made-up key: "Polar did not accept that key".
7. **Free key check:** if the key in step 3 came from a 100% off code, you have already proved that a $0 order still
   issues a key. If a $0 order gets no key, use a normal paid test order instead and tell me.
8. **Refund test:** refund your test order with **Revoke Benefits** ticked, press **Check again**: the license becomes
   **Not valid** and Start is refused. (Not verified against the real API: that a revoked key returns the 404 the code
   expects. The code treats a 404, or a 200 whose `status` is not `granted`, as "not valid", and any other unexpected
   answer as a temporary problem that never locks anyone out. If the status stays Active after the refund, run step
   10 and send me the raw response.)
9. **Limit test:** with Limit Activations 1, activate on a second browser profile: you should see "already active on 1
   computer". Then in the customer portal remove the first activation and retry: it works.
10. Raw checks from a terminal (replace the values):
    `curl -X POST https://api.polar.sh/v1/customer-portal/license-keys/validate -H "Content-Type: application/json" -H "Polar-Version: 2026-10" -d '{"key":"YOUR_KEY","organization_id":"YOUR_ORG","benefit_id":"YOUR_BENEFIT"}'`
11. **Offline:** turn Wi-Fi off after activating. Everything keeps working. (To see the grace message you would have to
    wait 7 days; the unit tests and the smoke test cover that by moving the clock.)

## 7. Device counting (the tradeoff)

Polar enforces the limit itself, server-side, so the extension does not have to guess:

* **Activate** takes one slot at Polar, **once per computer**. The extension stores the activation ID and uses it on
  every re-check, so checking never takes another slot.
* **Deactivate** in Settings frees the slot at Polar (best effort: if you are offline the local license is cleared and
  the panel says the slot may still be held, which you or the customer can free in the portal).
* A **reinstall** of Chrome or the extension (or "clear extension data") forgets the activation ID, so the next
  Activate takes a **new** slot while the old one stays taken until freed. The customer frees it in the portal if you
  enabled that option, or you remove it in the License Keys tab. That is the price of having no accounts or server.
* **3** computers is a middle path. Lower stops sharing but creates support mail; higher is friendlier but shares more
  easily. Change it any time in Polar (Limit Activations); it applies to keys already sold.
* Polar also lets two activations race; at worst a customer briefly gets one more than the limit. Harmless.
* If a key has **no** activation limit, the extension still works: it validates the key without taking any slot.

## 8. Builds: with and without the gate

| What you want | Command (Windows PowerShell works too) | Result |
|---|---|---|
| Release | `npm run package` | Gated. Refuses if the IDs are still placeholders or the build is ungated. |
| Test build with no license needed | `npm run build:ungated` | `dist/` with the gate off. Settings shows "Licensing is turned off in this build". |
| Same, via env var | bash: `LICENSE_REQUIRED=false npm run build`; PowerShell: `$env:LICENSE_REQUIRED="false"; npm run build` | Same. `false`, `0`, `no`, `off` all work. Default is `true`. |
| Ungated zip for testers | `npm run package -- --no-license --allow-ungated` | Prints a warning. Never publish or sell it. |
| Package with no IDs yet | `npm run package -- --allow-placeholder-license` | Only for dry runs. |

The console build output says `(license required)` or `(UNGATED ...)` so you can see which one you made.

## 9. Bangladesh payout notes

Verified on Polar's pages (December 2026):

* **Bangladesh is on Polar's payout country list** ([Supported countries](https://polar.sh/docs/merchant-of-record/supported-countries)).
  Payouts go through **Stripe Connect Express**; you do not need Stripe *Payments* to be available in Bangladesh,
  because Polar (as Merchant of Record) charges your customers.
* The payout account's bank must be **in Bangladesh and in the local currency**. Wise, Payoneer and similar virtual
  accounts usually fail Stripe's check.
* Whether Stripe lets an **individual** (not a registered business) in Bangladesh onboard is a Stripe rule that
  can change; Polar's page tells you how to check it in Stripe's verification table. Check before you rely on it.
* New transactions are **held 7 days** before they count toward your balance. Withdrawing needs a minimum balance
  (USD $10 in most currencies; the withdraw screen shows the figure for yours) and Stripe payout fees
  (0.25% + $0.25, plus a cross-border fee of 0 to 1.25%, plus $2 if you had no payout in the last 30 days). The money
  then reaches your bank in about 4-7 business days.

Not verified: Stripe's current verification rules for Bangladeshi individuals, the exact minimum for your
currency, and Polar's account-review outcome for your shop.

## 10. What this does and does not protect (honest)

The extension's code is public (this repo is public for now) and runs on the customer's PC. **A determined person can
always bypass any local license check**: edit one line, remove the check, or load an ungated build they made
themselves. Obfuscating or minifying the code is **not security**; it only slows a curious person for a few minutes.

What this system **does** do:

* Stops casual sharing: the Web Store copy, a friend's copy or a leaked zip does nothing without a key that Polar
  confirms.
* Makes keys revocable (refund with revoke, disable, rotate) and limits computers per key, enforced by Polar.
* Keeps honest customers happy: no server of ours to go down, offline works, a bad network day never locks anyone out.

What it **cannot** do: stop someone who forks the repo, removes `gateDenial()` and builds their own copy.

Realistic options **later**, if piracy becomes a real cost (in rising order of effort):

1. **Private repo + private release builds.** Make the GitHub repo private and sell only the built zip (or deliver a
   build per customer as a Polar file benefit). People can still patch the zip, but the effort jumps and forks
   disappear. This is the best first step and costs nothing.
2. **Keep the valuable part off the client.** The only strong protection is that the paid feature runs somewhere you
   control (a server that checks the license on each request). That means a backend, which this project deliberately
   does not have. For a downloader that works with the user's own Google session, it does not fit well.
3. **Accept it.** Most of the sales come from people who prefer to pay for something that works and is updated.

## 11. What was tested, and what was not

Tested (see the PR for the real output):

* Unit tests with mocked Polar responses (valid, 404 invalid, activation limit, 403 revoked or disabled, validate-only
  keys without a limit, rate limit, 5xx, garbage, network failure, timeout, offline grace start/end, clock going
  backwards, activation reuse, switching keys, deactivate online and offline, key never leaking).
* A real Chromium with the real built extension against a **fake** Polar server and fake Drive
  (`scripts/smoke/license-gate.mjs`, `scripts/smoke/fake-polar.mjs`): activation prompt, invalid and refunded keys, key
  at its computer limit, activation takes exactly one slot, downloads allowed, grace, rate limit, needs-check, revoked
  while a batch runs, deactivate frees the slot and re-activate takes it again, key absent from diagnostics, storage
  dumps, CSV and console, and the in-page panel.

**Not tested** (needs your real Polar account): the real `api.polar.sh` responses (the exact bodies of 403/404, whether
validate without an activation works for keys with a limit, whether a refund with Revoke Benefits turns the key
revoked as documented), that a 100% off order still issues a key, real rate limits, whether Polar's CORS rules allow
the calls from an extension (extensions with the host permission bypass CORS, so this is expected to work), and the
Chrome Web Store review of the new host permission. Section 6 is the checklist for that.

## 12. Remove or change the gate

* The decision lives in **one small file**: `src/lib/license-gate.ts` (`isGated()`, `gateDenial()`).
* It is enforced by **one call**: `gateDenial` via `licenseGate()` in the `"start"` case of
  `src/background/messages.ts`.
* To **remove licensing**: delete that `licenseGate()` call (and the `get/activate/deactivate/check-license` cases),
  delete `src/lib/license*.ts`, `src/background/license-runtime.ts`, `src/sidepanel/license-ui.ts`, and the License
  lines in `src/sidepanel/main.ts`; drop `https://api.polar.sh/*` from `manifest.json`.
* To **change what is gated**, change only `licenseGate()` / `isGated()`.
* Privacy: the key is saved only in `chrome.storage.local` on the PC, sent only to `api.polar.sh`, never logged, never
  put in diagnostics or the CSV report, and there is no analytics anywhere.
