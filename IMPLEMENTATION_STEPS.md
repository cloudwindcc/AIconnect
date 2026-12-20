# 際會 · 3HK / AIconnect 2.0 部署与备份

## 本地工作空间

在项目目录运行 `npm ci` 和 `npm run build`。仅在全新安装时创建随机密钥。文件存在时命令会拒绝覆盖。

```sh
umask 077
mkdir -p .private
node -e "require('fs').writeFileSync('.private/key',require('crypto').randomBytes(32).toString('hex'),{mode:0o600,flag:'wx'})"
npm start
```

打开 http://127.0.0.1:4763/#workspace ，选择「原空间密钥登录」，输入或粘贴 `.private/key` 内的密钥并按回车。账号绑定与邀请见 [使用说明](README.md)。请将密钥另存到密码管理器。文件系统权限保护本机副本，快照本身没有加密。

## Cloudflare Pages

沿用现有 Git 集成和 D1 绑定。构建命令为 `npm run build`，输出目录 `dist`。预览环境不得使用生产密钥或真实数据。新环境使用独立 D1，依次执行 `migrations/` 的 0001 至 0005。已有 0002 的库依次补齐 0003 至 0005。已启用邀请登录的库只需追加 `0005_circle_grants.sql`，保留原表。新表初始为空，禁止从同名联系人自动创建授权。应用新版本前核对原库版本号、新表及索引。普通账号不可使用旧接口。

保留 `nodejs_compat` 启用 [Workers Node.js 加密接口](https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/)。口令使用独立随机盐及 [OWASP 列出的 scrypt 参数](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt)，N 为 16384，r 为 8，p 为 5。发布时实测开通和登录。账号与 IP 的失败限额分别为 15 分钟 12 次与 80 次。会话和邀请码仅存摘要。D1 的原子写入使用 [batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)。

生产环境通过 Pages 加密变量 `HUB_KEY_HASH` 设置随机密钥去首尾空白后的 SHA-256 小写十六进制摘要。不要把密钥本身放在构建变量、Git、命令参数、URL 或日志中。更新摘要后需重新部署。另一种方式是配置 `ACCESS_TEAM_DOMAIN`、`ACCESS_AUD`、`ADMIN_EMAILS` 并对工作空间启用 Cloudflare Access。如采用单一 Access 登录，移除密钥摘要。未明确授权时默认拒绝。

正式环境在 `wrangler.toml` 的 `[env.production.ai]` 中绑定 Workers AI，名称为 `AI`。文本分析使用 GLM-4.7-Flash，名片识别使用 Gemma 4。模型只在主动触发时调用，用量计入所属 Cloudflare 账户。Pages 预览和独立 Node 服务默认不启用生成式分析，本地搜索、规则匹配、手动录入仍可使用。未绑定 Workers AI 时名片识别可选配置 `OPENAI_API_KEY` 和 `OPENAI_VISION_MODEL`。只允许受信任的服务端模型地址。

## 迁移、恢复、验证

1. 保留旧库备份。以下密钥脚本只处理原空间，不包含受邀账号、凭证或其他个人空间。各账号可通过自己的「设置」导出 JSON。完整灾备需覆盖 D1 全库并严格限制访问。在隔离环境用两个账号验证同一记录编号、AI 引用与导出互不影响。匿名访问工作空间、旧版导出及报告均须返回 401。
2. 在受保护的 `.private` 目录准备权限为 600 的批次 `batch.json`，格式与 V2 数据集合一致。先在空本机库演练。以下命令默认只请求回环服务。
3. `node scripts/transfer.mjs import` 按标识新增，不覆盖已有的不同数据。`node scripts/transfer.mjs check` 校验每条内容。`node scripts/transfer.mjs backup` 生成受保护的快照，并在隔离的内存数据库中试恢复。
4. 仅对正式站点操作时追加 `--production`，命令会在发送密钥前检查匿名访问隔离。再次导入相同资料不会新增记录。
5. 恢复到空库用 `node scripts/transfer.mjs import --file 快照文件名`，随后使用相同文件名执行 `check`。有内容冲突时先核对快照，避免覆盖新记录。
6. 上线后定期备份，检查未核实需求、逾期任务、授权和回款。回退代码前保持私有接口受保护。回退前端不会回滚 D1。
