# Magpie 面板签到与统计插件

一个精简的 Magpie 供应商插件，只提供：

- Magpie 每日自动签到（通过 `auth.checkin`，受 Magpie 的供应商签到开关控制）。
- 账号卡片上的“手动签到”按钮。
- 按需查看面板统计；账号卡片的“刷新统计”操作会触发 Magpie 重新读取统计。

支持星驰、ChatflowsAI、OmniAI、Apifuli、Apikey Casa、轻享AI、OpenMinds、AGI、KEY RUO。后三个站点没有签到接口，只提供统计读取。

## 明确不做

- 不探测 API key 或网页登录令牌是否可用；登录保存令牌时不发网络请求。
- 不调用模型，不探测模型/工具能力，不访问模型列表或 `/responses`。
- 不创建、修改、选择或路由分组 API key；不访问 `/keys`。
- 不在统计读取时签到。自动签到由 Magpie 的每日签到 hook 调用；手动签到只在用户点按钮时执行。
- 不设置后台轮询器或定时器。

插件不提供模型，也不主动发起任何模型或 key 探测请求。`provider.models` 只返回空列表，不联网；模型 loader 若被外部调用，只会本地返回 403，不会转发请求。登录也不验证令牌。

## 安装

在本目录运行：

```sh
magpie plugin add ./magpie-plugin-account-tools
```

每个供应商分别登录，选择“面板令牌”，粘贴该站点网页面板的 `access_token` / `auth_token`。可选填 `refresh_token` 和账号标识。插件不会在登录时验证令牌；若令牌无效，统计/签到接口会显示站点返回的错误。

要开启自动签到，在 Magpie 中打开对应供应商的签到开关。Magpie 每个北京时间日调用一次 `auth.checkin`；卡片里的“手动签到”按钮则随时执行同一套状态检查与领取逻辑。手动读取或刷新统计不会领取签到。

## 可显示统计

依赖对应面板接口实际提供的数据：

- 当前余额、专属余额。
- 累计消费。
- 今日消费、今日请求数、今日 token 数。
- 面板明确返回额度上限时的已用/上限。
- 有签到的站点显示今日签到状态与可用奖励信息。

统计由账号的 `auth.usage` hook 读取；不主动轮询。若面板未提供某项数据，该项不显示。只有网页面板令牌可用于这些面板接口，本插件不接受 API key 登录。

## 站点签到接口

- 星驰：`/api/v1/user/checkin`（GET 状态、POST 领取）
- ChatflowsAI / OmniAI：`/api/checkin/status`、`/api/checkin`
- Apifuli / Apikey Casa：`/api/v1/redeem/checkin`
- 轻享AI：`/api/v1/check-in/status`、`/api/v1/check-in`
- OpenMinds / AGI / KEY RUO：无签到活动

请求目标固定为每个站点的 HTTPS 面板 origin，拒绝跨 origin 地址和重定向。此插件不会尝试访问其他目标。

## 测试

```sh
node --test
```
