# 3HK Hub / AIconnect 2.0

一个单人使用的中文商务工作空间。公开首页只接受合作来询。点击「私人工作空间」或进入 `/#workspace`，用本人密钥或配置好的 Cloudflare Access 身份解锁。页面刷新或锁定后需要重新验证。

## 日常工作

- 在「今日」查看承诺、待办、回访、推荐匹配及经营复盘。日期使用香港时间。
- 「快速记录」从会面笔记提取待确认字段。支持系统语音输入。名片文字识别需单独配置模型，手动录入可以独立使用。
- 人与机构通过任职关联。关系图谱使用实线表示已记录的关系，用虚线表示尚待核实的供需候选。图谱支持拖动、缩放、搜索与路径查询。
- 「AI 助理」使用浏览器中的中文分词、行业词典和结构化记录查询。简报、草稿、匹配均在本机生成。系统不自动向联系人发送信息。
- 匹配分表示证据覆盖度。需合规复核的候选只允许创建核实任务。正常候选经本人确认才能立项。拒绝、暂停、失效的线索不参与推荐。
- 「商机」记录阶段和引荐授权。「收入」按收费委托的币种汇总已验收应收、回款、退款、分成和成本。项目简报可下载。
- 「设置」提供完整 JSON 快照和 Excel 名录。导入先预览再原子写入，导入不会自动删除未出现在文件内的记录。归档可恢复。

## 运行

需要 Node.js 24 及 npm。安装与生产设置见 [部署与备份](IMPLEMENTATION_STEPS.md)。

```sh
npm ci
npm run build
npm start
```

只在 `127.0.0.1:4763` 运行本地私库。静态预览和 Vite 不能代替工作空间服务。本机和云端为独立数据库，选择一个作为日常主库，避免双向修改。

## 数据边界

所有私人资料、快照和密钥仅存放在 Git 忽略的 `.private/` 目录或授权 D1。不要提交资料、密钥、真实测试截图或含个人数据的表格。不要使用开发服务器托管私有目录。V2 的记录按集合和永久标识保存，旧版模拟库与旧版估值不会自动导入。

- `GET /api/workspace` 返回授权用户的 `{data,revision}`。
- `POST /api/workspace` 接受 `{revision,changes:[{table,record}]}`。陈旧版本返回 409，重新核对后再保存。
- `POST /api/inquiry` 只接收 `name,contact,kind,notes`，仅返回受理状态。
- `POST /api/scan-business-card` 仅在本人确认上传时由服务端调用图像模型。

## 测试

```sh
npm test
npm run test:cards
npm run test:server
npm run test:cloudflare
npm run build
npm run test:e2e
```

浏览器测试优先使用 `CHROME_PATH` 或 Mac 的 Chrome，否则使用 Playwright Chromium。测试使用独立临时库、随机密钥与模拟名片。
