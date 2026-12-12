# dsh-aliyun-voucher

[English](README.md) | 中文

一个 [DeepSeek Harness](https://github.com/deepseek-ai) 插件：盯着你的阿里云代金券，别让它悄悄过期。

> 为什么做这个：券会到期作废，而阿里云不会主动提醒你。写这个插件的账号上，一年里**白扔了 ¥660** —— 一张 ¥300 的代金券，加六张满减券，都在没人看的时候过期了。

## 它能做什么

- **查代金券**：券面金额、剩余余额、状态（可用 / 已过期 / 已作废）、生效与到期时间、剩余天数、适用范围。
- **按到期天数过滤**：默认只看 30 天内到期的券；`withinDays` 临时改窗口，`includeAll` 连过期的一起看。
- **查账户余额**：可用额度、现金余额、信用额度。
- **验证凭据**：只调一次接口确认 AccessKey 能用，不返回明细。
- **多账号**：同时监控多个阿里云账号，某个账号失败不影响其他账号。

所有查询都是只读的，不产生费用，也不会修改任何云上资源。

## 安装

DSH 里：**插件** → **添加插件** → 选择本目录。或者直接让 agent 装：

```
安装本地插件 D:\桌面\1234\dsh-aliyun-voucher
```

装好后，插件页顶部会多一个 **「代金券」** 标签，插件条目里也会多一个 **「配置」** 面板。两个入口打开的是同一块界面。

![面板](docs/panel-connected.jpg)

## 配置

首次打开面板会让你填 AccessKey：粘贴 ID 和 Secret，点保存。写入 `%USERPROFILE%\.dsh\aliyun-voucher.json`，立即生效。

**你需要的是一个只读 RAM 用户，不是主账号的 AccessKey。**

1. 阿里云控制台 → **访问控制 RAM** → **身份管理** → **用户** → **创建用户**
2. 访问方式勾 **「使用永久AccessKey访问」**（不要勾控制台访问）
3. 复制生成的 **AccessKey ID + Secret** —— Secret **只显示一次**
4. 给这个用户挂 **`AliyunBSSReadOnlyAccess`**（资源范围选账号级别）

**第 4 步不做，后面一切查询都会报 `NotAuthorized`** —— 这是最常见的卡点。

完整步骤（含配图、报错对照表）：见 [docs/教程.md](docs/教程.md)。

凭据来源，按顺序取第一个命中的：

1. `%USERPROFILE%\.dsh\aliyun-voucher.json`（面板写入）
2. 插件设置里的 `accessKeyId` / `accessKeySecret`
3. 环境变量 `ALIBABA_CLOUD_ACCESS_KEY_ID` / `ALIBABA_CLOUD_ACCESS_KEY_SECRET`
4. `%USERPROFILE%\.aliyun\config.json`（`aliyun configure` 生成）

## 在聊天里怎么问

说人话就行，agent 会自己挑工具：

| 你说 | 它做什么 |
| --- | --- |
| 「我的代金券什么时候过期？」 | 列 30 天内到期的券 |
| 「查全部代金券，不限到期时间」 | 连远期和过期的都列出来 |
| 「云账户还剩多少钱」 | 查账户余额 |
| 「我配了哪些账号」 | 只列账号，不调接口 |

工具参数：

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `action` | `vouchers` / `balance` / `check` / `accounts` | 查代金券（默认）/ 查余额 / 只验证凭据 / 只列账号 |
| `account` | string | 只查这个账号（按名字）；不传则查全部 |
| `withinDays` | number | 只返回这么多天内到期的券；`0` 表示不过滤 |
| `includeAll` | boolean | 连已过期、已作废的券一起返回 |
| `endpoint` | string | 覆盖服务地址，默认 `business.aliyuncs.com` |

## 多个账号

面板底部有 **「添加账号」**。每个账号独立一段：状态点、打码后的 Key、三个汇总数字、券卡列表、各自的刷新/移除按钮。

```json
{
  "accounts": [
    { "name": "公司账号", "accessKeyId": "LTAI...", "accessKeySecret": "..." },
    { "name": "个人账号", "accessKeyId": "LTAI...", "accessKeySecret": "..." }
  ]
}
```

- **同名保存会覆盖** —— 这就是轮换密钥的方式。
- 旧的单账号格式（顶层 `accessKeyId` / `accessKeySecret`）仍然兼容，会被当作名为「默认」的账号。
- 每个账号要有自己的 RAM 用户和权限；RAM 用户组**不跨账号**。

## 插件设置项

在 profile 的插件行上配置，一般不用动：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `warnDays` | `30` | 到期预警窗口（天） |
| `endpoint` | `business.aliyuncs.com` | 服务接入地址 |
| `timeZone` | 系统时区 | 渲染到期时间用的 IANA 时区 |
| `signatureVersion` | `auto` | `auto` 先用 V3，遇签名类错误退回 V2 |

## 自检

不需要联网，也不需要真实 AccessKey：

```bash
node scripts/selfcheck.mjs     # 签名对拍阿里云官方 V3 样例 + 请求拼装
node scripts/integration.mjs   # apply → execute → render，含多账号与错误翻译
```

`selfcheck.mjs` 会把 canonical request 摘要和最终签名与阿里云文档里的示例**逐字节比对**，所以不填密钥也能验证签名实现是否正确。

## 实现说明

- 接口：BSS OpenAPI `2017-12-14` 的 `QueryCashCoupons` 与 `QueryAccountBalance`。
- 签名：默认 V3（`ACS3-HMAC-SHA256`），遇签名类错误自动退回 V2（RPC `HMAC-SHA1`）。
- 依赖：零第三方包，只用 Node 内置模块。
- 凭据明文存储（与阿里云 CLI 一致），靠文件权限保护，别提交到 git。

## 已知边界

- 不会自动刷新，也不会主动提醒 —— 想要每日巡检请配定时任务。
- 只覆盖**代金券**。控制台的「满减券」「储值卡」「提货券」是不同对象，`QueryCashCoupons` 不返回。
- 默认 30 天窗口会让聊天回答里隐藏远期券（面板不受此限）。
- 改了插件代码要重启 DSH，宿主会缓存已加载模块。

## License

MIT