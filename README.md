# dsh-aliyun-voucher

DSH 插件：查询阿里云代金券的余额、状态与到期时间，以及账户可用额度。

装好之后 agent 就有了一个 `aliyun_voucher` 只读工具，可以按到期天数过滤、查余额、验证 AccessKey 是否可用。

📖 **第一次用请先看**：[使用教程](docs/教程.md) —— 从申请 AccessKey 到看懂面板，含常见报错对照表。

![预览](docs/preview.jpg)

## 可视化面板

两个入口，随便用哪个：

- **快**：「插件」页顶部新增的 **「代金券」** 标签，点开就是完整面板。
- 细：「插件」页 → 阿里云代金券监控 → 本行右侧的**配置**，打开同一块面板。

面板内容：

- 顶部一行状态：已连接 / 未配置 / 查询失败，附凭据来源和打码后的 key。
- 三个数字：可用张数、剩余合计、预警窗口内到期张数。
- 券卡列表：金额、适用范围、到期时间，右侧是剩余天数（≤7 天标红，≤30 天标黄），已过期/已作废单独归组。
- 底部：账户可用余额、更新时间、接入地址。
- 没配 AccessKey 时，面板直接把表单顶上来，填完保存即写进 `~/.dsh/aliyun-voucher.json`，不用手工改文件。

面板数据走宿主的 `/dsh-aliyun-voucher/api/*` 两个端点，跟聊天里的工具共用同一套凭据解析。

首次打开（还没配 AccessKey）：

![未配置时的面板](docs/panel-setup.jpg)

配好之后：

![已连接时的面板](docs/panel-connected.jpg)

上面两张图是用 `node scripts/preview-panel.mjs` 跑**真实组件代码**生成的（React 垫片 + 真实形状数据），不是另画的示意图。

> 装完或改过 `client.js` 之后，需要刷新一次页面（Ctrl+R）才会加载新的浏览器端代码。

## 安装

在 DSH 的 **插件** 页面用 **添加插件** 选择本目录，或直接让 agent 装：

```
安装本地插件 D:\桌面\1234\dsh-aliyun-voucher
```

## 配置 AccessKey

最省事的方式是面板：「插件」→「代金券」→ 填 ID / Secret → 保存并连接。写进 `%USERPROFILE%\.dsh\aliyun-voucher.json`，立即生效。

按顺序取第一个命中的来源：

1. `%USERPROFILE%\.dsh\aliyun-voucher.json`（面板写入，推荐）
2. 插件设置里的 `accessKeyId` / `accessKeySecret`
3. 环境变量 `ALIBABA_CLOUD_ACCESS_KEY_ID` / `ALIBABA_CLOUD_ACCESS_KEY_SECRET`
4. `%USERPROFILE%\.aliyun\config.json`（`aliyun configure` 生成）

RAM 权限：`bss:DescribeCoupons`（代金券）、`bss:DescribeAcccount`（余额），直接挂 `AliyunBSSReadOnlyAccess` 也行。

## 多个阿里云账号

支持。凭据文件里存一组带名字的账号：

```json
{
  "accounts": [
    { "name": "公司账号", "accessKeyId": "LTAI...", "accessKeySecret": "..." },
    { "name": "个人账号", "accessKeyId": "LTAI...", "accessKeySecret": "..." }
  ]
}
```

- **面板里直接加**：底部「添加账号」，起个名字填一对 Key 即可；每个账号单独一段展示，右上角「移除」可单独删。
- **旧格式兼容**：文件里只有顶层一对 `accessKeyId` / `accessKeySecret` 时，会被当作名为「默认」的账号，不用重填。
- **工具用法**：`account` 参数指定账号名，不传就查全部；`action=accounts` 只列账号。
- **互不影响**：某个账号密钥失效或缺权限，只在它自己那一段报错，其他账号照常出数据。

## 插件设置项

| 键 | 默认值 | 说明 |
| --- | --- | --- |
| `warnDays` | `30` | 到期预警窗口（天），也是 `withinDays` 的缺省值 |
| `endpoint` | `business.aliyuncs.com` | 费用与成本的服务接入地址 |
| `timeZone` | 系统时区 | 渲染到期时间用的 IANA 时区 |
| `signatureVersion` | `auto` | `auto` 先用 V3 签名，遇到签名类错误自动退回 V2 |
| `accessKeyId` / `accessKeySecret` | 空 | 直接写密钥；优先级最高，但不如上面第 3 种安全 |

## 自检

不需要真实 AccessKey，也不需要联网：

```powershell
node scripts/selfcheck.mjs     # 签名对拍（阿里云官方 V3 样例）+ 请求拼装 + 错误解析
node scripts/integration.mjs   # apply → execute → render 全链路，含权限错误翻译
```

## 实现说明

- 接口：BSS OpenAPI `2017-12-14` 的 `QueryCashCoupons`（代金券）与 `QueryAccountBalance`（余额）。
- 签名：默认 V3（`ACS3-HMAC-SHA256`），与阿里云官方文档给出的样例逐字节对齐；失败自动退回 V2（RPC `HMAC-SHA1`）。
- 依赖：只用 Node 内置模块，不引入任何第三方包。

## License

MIT
