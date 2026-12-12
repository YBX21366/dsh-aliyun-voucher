# Alibaba Cloud voucher monitor

A read-only tool `aliyun_voucher` for DSH: query Alibaba Cloud cash coupons (代金券) — balance, status and expiry — plus the account balance.

**Why it exists**: coupons expire silently and Alibaba Cloud does not remind you. The account this was built for lost **¥660 of vouchers** in one year.

## Setup in three minutes

### Step 1 — Create a read-only AccessKey

**Do not use the primary account AccessKey.** Its key carries full permissions; a leak compromises the whole account.

1. Sign in to the [RAM console](https://ram.console.aliyun.com/) with the primary account
2. Left navigation: **Identities** → **Users** → **Create user**
3. Fill in **Login name** (required, e.g. `dsh-voucher`); the rest is optional
4. Under **Access mode**, tick **"Access via permanent AccessKey"**
   - Do not tick "Console access" — that is for humans logging into the web UI
   - A confirmation checkbox **"I confirm that an AccessKey must be created"** appears; tick it too
5. Confirm → the console shows an **AccessKey ID + Secret**; **copy them immediately**

> The Secret is shown only once. Close the dialog and you can never retrieve it — you would have to create a new key.

### Step 2 — Attach read-only permissions (skipping this makes every call fail with NotAuthorized)

1. Back in **Identities** → **Users**, click **"Grant permission"** in the **Actions** column of your new user
2. **Resource scope**: choose **account level**
3. **Policy**: search for `BSS` → tick **`AliyunBSSReadOnlyAccess`**
4. Click **"Confirm"** — it takes effect immediately, no re-login needed

`AliyunBSSReadOnlyAccess` is officially described as "read-only access to Expenses and Costs (BSS)". It grants a family of `bss:Describe*` actions, which covers both calls this plugin makes, and cannot modify anything.

> For stricter scoping, create a custom policy with only `bss:DescribeCoupons` + `bss:DescribeAcccount` (the doubled `c` is Alibaba's official spelling, not a typo).

### Step 3 — Paste into the panel

**Plugins** page → the **代金券** tab at the top (or **Configure** on this plugin's row — same dashboard).

With nothing configured, the panel shows the form directly: paste the ID and Secret → click **Save and connect**.

It takes effect immediately, no restart, and writes to `%USERPROFILE%\.dsh\aliyun-voucher.json`.

## What it does

- **Query cash coupons** — face value, remaining balance, status (available / expired / cancelled), effective and expiry time, days left, applicable scope.
- **Filter by days-to-expiry** — defaults to coupons expiring within 30 days; `withinDays` changes the window, `includeAll` also returns expired ones.
- **Query account balance** — available amount, cash amount, credit limit.
- **Verify credentials** — a single call to confirm the AccessKey works, without returning details.

All queries are read-only. They cost nothing and cannot modify any cloud resource.

## Talking to it

Once configured, ask in plain language:

- "When do my Alibaba Cloud coupons expire?"
- "Anything expiring this month?"
- "Show all coupons, any expiry"
- "How much account balance is left?"
- "Which accounts do I have configured?"

Tool parameters:

| Parameter | Type | Description |
| --- | --- | --- |
| `action` | `vouchers` / `balance` / `check` / `accounts` | Query coupons (default) / balance / verify credentials / list accounts |
| `account` | string | Only query this account by name; omit to query all |
| `withinDays` | number | Only return coupons expiring within N days; `0` disables the filter |
| `includeAll` | boolean | Also return expired and cancelled coupons |
| `endpoint` | string | Override the service endpoint, default `business.aliyuncs.com` |

## Dashboard

**Plugins** page → **代金券** tab, or **Configure** on this row.

- **Status line**: connected / not configured / query failed, with the credential source and the masked AccessKey.
- **Three numbers**: usable coupon count, total remaining balance, count expiring inside the warning window.
- **Coupon cards**: balance (face value shown when partially used), applicable scope, local expiry time, days left on the right (**≤7 days red, ≤30 days amber**); expired and cancelled coupons are grouped separately.
- **Footer**: account available balance and last update time.
- **Collapse**: click `▾` next to an account name to fold it down to a one-line summary; "expired / cancelled" starts collapsed.
- **Refresh**: the panel fetches once on open, then on demand. Refreshing any account re-queries all of them.
- **Remove**: click "Remove" → the button turns red "Confirm?" → click again to delete.

The panel does not talk to Alibaba Cloud directly; it calls the host endpoints `/dsh-aliyun-voucher/api/state`, `/accounts` and `/logout`, sharing the same credential resolution as the tool.

## Multiple accounts

Supported. Click **Add account** at the bottom of the panel, give it a name and a key pair.

- **Same name overwrites** — that is how you rotate a key.
- **Independent failures** — an invalid key marks only its own section red; the others keep returning data.
- **Each account needs its own policy** — RAM user groups do **not** span Alibaba Cloud accounts.

Credential file format:

```json
{
  "accounts": [
    { "name": "work", "accessKeyId": "LTAI...", "accessKeySecret": "..." },
    { "name": "personal", "accessKeyId": "LTAI...", "accessKeySecret": "..." }
  ]
}
```

The legacy format (top-level `accessKeyId` / `accessKeySecret`) is still accepted and treated as an account named `默认`.

## Where credentials come from

Tried in order, first hit wins:

1. `%USERPROFILE%\.dsh\aliyun-voucher.json` (written by the panel — recommended)
2. Plugin settings `accessKeyId` / `accessKeySecret`
3. Env vars `ALIBABA_CLOUD_ACCESS_KEY_ID` / `ALIBABA_CLOUD_ACCESS_KEY_SECRET` (also `ALIYUN_*` and `DSH_ALIYUN_*`)
4. `%USERPROFILE%\.aliyun\config.json` (from `aliyun configure`)

## Troubleshooting

| Symptom | Real cause | Fix |
| --- | --- | --- |
| `NotAuthorized` | RAM user has no policy attached | Attach `AliyunBSSReadOnlyAccess`. A primary account can also hit this (billing centre not activated / international site) |
| `InvalidAccessKeyId.NotFound` | Key disabled, deleted, or mistyped | Check for stray whitespace; confirm the key still exists in the console |
| `SignatureDoesNotMatch` | ID and Secret are not the same pair | Copy both again from the same user |
| `AuthSiteFail` | Account and endpoint do not match | Usually an international-site account; `business.aliyuncs.com` does not apply |
| Panel says "not configured" but the file has a key | New client against a stale host | Restart DSH |
| Chat says "no coupons" although some exist | They expire far out, outside the 30-day window | Ask for "all coupons, any expiry" |

## Known limits

- The default view only covers coupons expiring within 30 days (the dashboard is not filtered); adjust `warnDays`.
- It does not auto-refresh and does not notify — pair it with a scheduled task for daily monitoring.
- Covers **cash coupons only**; `QueryCashCoupons` does not return discount coupons, stored-value cards or pickup vouchers.
- Coupons are returned per account, so a RAM user sees the primary account's coupons; `NotApplicable` usually means an account/site mismatch.
- Expiry times are rendered from the API's UTC values using the configured `timeZone`.
- Credentials are stored in plaintext (same as the Alibaba Cloud CLI); do not commit them.
- Plugin code changes need a DSH restart; the host caches loaded modules.

Full walkthrough with screenshots: `docs/教程.md` (Chinese).