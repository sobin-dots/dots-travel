# Meta (Facebook) Ads Platform App Setup & App Review Guide

This guide covers configuring the single platform-owned Meta App used by **Settings -> Meta Ads** (`/console/settings/meta-ads`).

## 1. Environment Variables

Configure these variables in `.env` (and your production hosting secrets):

```env
META_APP_ID=<your-meta-app-id>
META_APP_SECRET=<your-meta-app-secret>
META_WEBHOOK_VERIFY_TOKEN=<long-random-verify-token>
META_GRAPH_VERSION=v22.0
# Optional: Facebook Login for Business Configuration ID
META_LOGIN_CONFIG_ID=
```

`PUBLIC_BASE_URL` (e.g. `https://ta.zowiz.ai`) is used to generate the OAuth Redirect URI and Webhook URL.

## 2. Meta Developer Dashboard Setup

1. Create a **Business** type app in [Meta for Developers](https://developers.facebook.com/apps/).
2. Add **Facebook Login for Business** (or Facebook Login):
   - If using **Facebook Login for Business → Configurations**, create a Configuration with Assets (**Pages** + **Ad accounts**) and all Lead Ads permissions below, then optionally set `META_LOGIN_CONFIG_ID=<config_id>` in `.env`.
   - Valid OAuth Redirect URIs:
     - `https://<your-domain>/api/v1/meta/oauth/callback`
     - (Optional local staging: `https://<your-ngrok-domain>/api/v1/meta/oauth/callback`)
   - Deauthorize Callback URL:
     - `https://<your-domain>/api/v1/webhooks/meta/deauthorize`
   - Data Deletion Request URL:
     - `https://<your-domain>/api/v1/webhooks/meta/data-deletion`
3. Add **Webhooks**:
   - Object: **Page**
   - Callback URL: `https://<your-domain>/api/v1/webhooks/meta`
   - Verify Token: exact value of `META_WEBHOOK_VERIFY_TOKEN`
   - Subscribe to field: **`leadgen`**
4. Under **App Settings -> Basic**, set:
   - Public Privacy Policy URL: `https://<your-domain>/privacy`
   - Terms of Service URL: `https://<your-domain>/terms`
   - Business Verification (required before Meta grants Advanced Access to customer workspaces outside app Admin/Developer/Tester roles).

## 3. Permissions & App Review Justifications

| Permission | Access Level Needed | Reason / Justification |
|---|---|---|
| `pages_show_list` | Advanced | Lists the Facebook Pages managed by the signed-in admin so they can pick which Page(s) send Lead Ads to their CRM. |
| `pages_manage_metadata` | Advanced | Subscribes the agency's chosen Facebook Page to the platform's `leadgen` webhook (`/{page-id}/subscribed_apps`). |
| `pages_read_engagement` | Advanced | Reads Page-scoped Lead Ad form names (`/{page-id}/leadgen_forms`) and lead details alongside Page access tokens. |
| `pages_manage_ads` | Advanced | Authorizes reading Page-owned Lead Ads forms and retrieving leads connected to Page ad campaigns. |
| `leads_retrieval` | Advanced | Fetches customer answers from Meta `/{leadgen_id}` and backfills past leads (`/{form_id}/leads`) into the agency CRM enquiry inbox. |
| `ads_management` | Advanced | Required alongside `leads_retrieval` by Meta Lead Ads verification and Ad Account/Lead retrieval endpoints. |
| `ads_read` | Advanced | Lists the agency's Ad Accounts (`/me/adaccounts`) and Campaigns (`/{act_id}/campaigns`) so admins can choose which campaigns sync into the CRM. |
| `business_management` | Optional / Advanced | Only required if the customer's ad accounts live inside a Business Portfolio that `ads_read` alone does not enumerate. |

## 4. Screencast Walkthrough Script (for Meta App Review)

1. Sign in to the console as an Administrator and open **Settings -> Meta Ads**.
2. Click **Connect Facebook**, log in with Facebook, and approve permissions (`pages_show_list`, `pages_manage_metadata`, `pages_read_engagement`, `pages_manage_ads`, `leads_retrieval`, `ads_management`, `ads_read`).
3. Verify the connected user's name and avatar appear in **Manage accounts**, select an Ad Account, and toggle/browse Campaigns.
4. Click **Connect** beside a test Facebook Page and show its status change to **Receiving leads**.
5. Submit a test lead using Meta's **Lead Ads Testing Tool**, switch to the **Leads** tab (or click **Import Past Leads**), and show the captured lead record appearing inside the CRM with campaign, form, and contact details.

## 5. Agency Admin Prerequisites

Even after App Review approval, each connecting Facebook user must:
1. Hold an Admin / full-control role on the Facebook Page they connect.
2. Have accepted **Meta Lead Ads Terms** for that Page.
3. Have CRM / **Leads Access** granted in **Meta Business Suite -> All tools -> Leads Access** for our Meta App.
