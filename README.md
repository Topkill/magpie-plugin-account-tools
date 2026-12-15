# Magpie 面板签到与统计插件

一个精简的 Magpie 供应商插件，通过 `auth.checkin` 接入 Magpie 原生自动签到机制，受 Magpie 的供应商签到开关控制。

安装后插件有两类入口：

- `设置 → 供应商`：签到区域由 Magpie 根据 `auth.checkin` 能力绘制，包含签到状态、自动签到开关、签到时间和手动签到按钮。
- `设置 → 用量 → 概览`：账号卡片显示签到状态、自动签到开关和手动签到按钮；统计可按需刷新。

插件在启动注册时读取 Magpie `providers.json` 中已有的供应商 ID。如果站点 ID 已被普通供应商占用，会自动选用第一个可用 ID：`<id>-plugin`、`<id>-plugin-2`，依此类推。登录对话框打开前，签到 hook、配置和 provider 会统一使用所选 ID，因此 Magpie 编辑页和签到组的 ID 一致。若供应商列表在插件运行期间改变，并占用了已选 ID，登录会提示先重新加载插件，再使用下一个可用 ID。

ID 冲突导致供应商 ID 改变时，旧登录记录仍留在原 ID 下，插件不复制或删除凭据；请在新供应商 ID 下重新登录。新的自动签到开关和时间也按新 ID 设置。

支持星驰、ChatflowsAI、OmniAI、Apifuli、Apikey Casa、轻享AI、OpenMinds、AGI、KEY RUO、JarvisAI。本插件中的 OpenMinds、AGI 和 KEY RUO 仅提供统计读取。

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

每个供应商分别登录，选择“面板令牌”，依次填写：必填的网页面板 `access_token` / `auth_token`、可选的 `refresh_token`、可选的账号标识。面板令牌保存为该账号的凭据；留空时提示补填，只有账号标识或 `refresh_token` 不会完成登录。遇到 ID 冲突时，先重新加载插件，再在自动选择的新供应商 ID 下登录。插件不会在登录时联网验证令牌；若令牌无效，统计/签到接口会显示站点返回的错误。

自动签到由 Magpie 原生调度器执行；请在对应供应商的签到区域打开开关并设置签到时间。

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
- JarvisAI：`https://jarvisai.to` 面板，`/perks/api/status` 读取福利签到状态，`/perks/api/checkin` 领取；状态含 `checkin.done`、奖励金额与连续天数，北京时间 00:00 重置。
- OpenMinds / AGI / KEY RUO：本插件仅接入统计读取。

请求目标固定为每个站点的 HTTPS 面板 origin，拒绝跨 origin 地址和重定向。此插件不会尝试访问其他目标。

## 测试

```sh
node --test
```
