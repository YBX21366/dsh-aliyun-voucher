# dsh-aliyun-voucher

English | [中文](README.zh-CN.md)

A [DeepSeek Harness](https://github.com/deepseek-ai) plugin that watches your Alibaba Cloud cash coupons (代金券) so they don't expire unnoticed.

> Why this exists: coupons expire silently and Alibaba Cloud does not remind you. The account this was built for burned **¥660 of vouchers** in a single year — one ¥300 coupon and six discount coupons that expired while nobody was looking.

## What it does

- **Query cash coupons** — face value, remaining balance, status (available / expired / cancelled), effective and expiry time, days left, applicable scope.
- **Filter by days-to-expiry** — defaults to coupons expiring within 30 days; `withinDays` overrides the window, `includeAll` also returns expired ones.
- **Query account balance** — available amount, cash amount, credit limit.
- **Verify credentials** — one API call to confirm the AccessKey works, without returning details.
- **Multiple accounts** — monitor several Alibaba Cloud accounts side by side; a failing account never breaks the others.

Every call is read-only. It costs nothing and cannot modify anything in your account.

## Install

In DSH: **Plugins** → **Add plugin** → pick this directory. Or just ask the agent:

```
Install the local plugin at /path/to/dsh-aliyun-voucher
```

Once installed, a **代金券 (Coupons)** tab appears at the top of the Plugins page, plus a **Configure** panel on the plugin row. Both open the same dashboard.

![Dashboard](docs/panel-connected.jpg)

## Configure

The panel asks for an AccessKey on first open — paste the ID and Secret, click save. It writes to `%USERPROFILE%\.dsh\aliyun-voucher.json` and takes effect immediately.

**You need a read-only RAM user, not the primary account AccessKey.**

1. Alibaba Cloud console → **RAM** → **Identities** → **Users** → **Create user**
2. Access mode: tick **"Access via permanent AccessKey"** (not console access)
3. Copy the generated **AccessKey ID + Secret** — the Secret is shown **once**
4. Grant the user **`AliyunBSSReadOnlyAccess`** (resource scope: account level)

Skipping step 4 is the most common failure: every query then returns `NotAuthorized`.

Full walkthrough, including screenshots and a troubleshooting table: [docs/教程.md](docs/教程.md) (Chinese).

Credential sources, tried in order:

1. `%USERPROFILE%\.dsh\aliyun-voucher.json` (written by the panel)
2. Plugin settings `accessKeyId` / `accessKeySecret`
3. Env vars `ALIBABA_CLOUD_ACCESS_KEY_ID` / `ALIBABA_CLOUD_ACCESS_KEY_SECRET`
4. `%USERPROFILE%\.aliyun\config.json` (from `aliyun configure`)

## Talk to it

Just ask in plain language — the agent picks the tool:

| You say | It does |
| --- | --- |
| "When do my Alibaba Cloud coupons expire?" | Lists coupons expiring within 30 days |
| "Show all coupons, any expiry" | Includes far-future and expired ones |
| "How much balance is left?" | Queries account balance |
| "Which accounts do I have configured?" | Lists accounts without calling the API |

Tool parameters:

| Parameter | Type | Description |
| --- | --- | --- |
| `action` | `vouchers` / `balance` / `check` / `accounts` | Query coupons (default) / balance / verify credentials / list accounts |
| `account` | string | Only query this account by name; omit to query all |
| `withinDays` | number | Only return coupons expiring within N days; `0` disables the filter |
| `includeAll` | boolean | Also return expired and cancelled coupons |
| `endpoint` | string | Override the service endpoint, default `business.aliyuncs.com` |

## Multiple accounts

The dashboard has **Add account** at the bottom. Each account gets its own section with a status dot, masked key, three summary numbers, coupon cards and its own refresh/remove buttons.

```json
{
  "accounts": [
    { "name": "work", "accessKeyId": "LTAI...", "accessKeySecret": "..." },
    { "name": "personal", "accessKeyId": "LTAI...", "accessKeySecret": "..." }
  ]
}
```

- Saving with an existing name overwrites that account — that's how you rotate a key.
- The legacy single-account format (top-level `accessKeyId` / `accessKeySecret`) still works and is treated as an account named `默认`.
- Each account needs its own RAM user with the policy attached; RAM user groups do **not** span accounts.

## Settings

Configured on the plugin row in your DSH profile. Rarely needed:

| Key | Default | Description |
| --- | --- | --- |
| `warnDays` | `30` | Expiry warning window in days |
| `endpoint` | `business.aliyuncs.com` | Service endpoint |
| `timeZone` | system zone | IANA zone used to render expiry times |
| `signatureVersion` | `auto` | `auto` tries V3 and falls back to V2 on signature errors |

## Self-check

No network and no real AccessKey required:

```bash
node scripts/selfcheck.mjs     # signature against Alibaba's official V3 sample + request shaping
node scripts/integration.mjs   # apply → execute → render, including multi-account and error translation
```

`selfcheck.mjs` compares the canonical request digest and final signature byte-for-byte with the worked example in Alibaba Cloud's documentation, so the signing implementation is verifiable without credentials.

## Implementation notes

- APIs: BSS OpenAPI `2017-12-14` — `QueryCashCoupons` and `QueryAccountBalance`.
- Signing: V3 (`ACS3-HMAC-SHA256`) by default; falls back to V2 (RPC `HMAC-SHA1`) on signature-class errors.
- Dependencies: none. Only Node built-ins.
- Credentials are stored in plaintext (same as the Alibaba Cloud CLI), protected by file permissions. Do not commit them.

## Known limits

- Does not auto-refresh and does not notify on its own — pair it with a scheduled task for daily monitoring.
- Covers **cash coupons only**. The console's 满减券 / 储值卡 / 提货券 are different objects; `QueryCashCoupons` does not return them.
- The default 30-day window hides coupons with distant expiry in chat answers (the dashboard is not filtered).
- Changing plugin code requires restarting DSH; the host caches loaded modules.

## License

MIT