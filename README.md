# Magpie 面板签到与统计插件

一个精简的 Magpie 供应商插件，通过 `auth.checkin` 接入 Magpie 原生自动签到机制，受 Magpie 的供应商签到开关控制。

安装后插件有两类入口：

- `设置 → 供应商`：签到区域由 Magpie 根据 `auth.checkin` 能力绘制，包含签到状态、自动签到开关、签到时间和手动签到按钮。
- `设置 → 用量 → 概览`：账号卡片显示签到状态、自动签到开关和手动签到按钮；统计可按需刷新。

插件首次注册时读取 Magpie `providers.json` 中已有的供应商 ID。如果站点 ID 已被普通供应商占用，会选用第一个可用 ID：`<id>-plugin`、`<id>-plugin-2`，依此类推。所选 ID 固定保存在 Magpie 数据目录的 `account-tools-provider-ids/<站点ID>.json` 中；后续重启、重载、退出登录或删除原同名普通供应商，都继续使用该 ID。登录、配置、用量和签到 hook 使用同一固定 ID。

从 0.1.1 / 0.1.2 升级时，若账号含有本插件保存的 `metadata.accountTools` 标记，会优先沿用其已有 ID，因此凭据、签到开关和时间仍绑定原 ID，无需重新登录。更早的未标记账号，只有 `plugin-providers.json` 能明确将其 ID 归属到本插件时才会沿用。若同一站点已有多个不同 ID 的本插件账号，或旧账号归属不明确，插件会报告需要确认的 ID，不自动迁移、删除或接管账号。

如果普通供应商后来占用了已固定的 ID，插件在加载或登录时报告冲突，保持固定记录不变；请通过 Magpie 修改冲突的普通供应商 ID 后重新加载。某个站点初始化失败时，仅跳过该站点，并在 Magpie 插件日志中输出 `[account-tools] <站点ID> 未注册：…`，其他站点继续加载。固定记录损坏或写入失败也不会静默重新分配。首次写入使用逐站点目录锁与原子重命名，不依赖文件系统硬链接；若进程在首次发布前异常退出，遗留锁会明确提示，确认无其他实例正在初始化后再清理对应锁目录。该目录只保存站点与 ID 的对应关系，不含令牌；迁移 Magpie 数据时请一并保留。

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

每个供应商分别登录，选择“面板令牌”，依次填写：必填的网页面板 `access_token` / `auth_token`、可选的 `refresh_token`、可选的账号标识。面板令牌保存为该账号的凭据；留空时提示补填，只有账号标识或 `refresh_token` 不会完成登录。首次注册发生 ID 冲突时，使用插件自动选定并固定的新 ID 登录。插件不会在登录时联网验证令牌；若令牌无效，统计/签到接口会显示站点返回的错误。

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
