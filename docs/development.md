# 开发与构建 / Development and builds

## 1. 拾文插件源码 / Shiwen plugin sources

需要 Node.js >=24.9、npm、Git。根目录 `package-lock.json` 管理拾文依赖；上游使用它自己的 pnpm 锁文件，不混用两套安装目录。

```bash
npm ci
npm run build
npm test
npm run check:source
```

`npm ci` 可能下载 Electron 开发依赖。根包目前保留的 Electron npm 依赖不是桌面发行运行时；实际启动和打包固定使用 `.runtime/electron-44.7.0`。不要用根 `node_modules/electron` 替换已验证的发行运行时。

The root lockfile owns Shiwen dependencies. The upstream has a separate pnpm lockfile. Build/test commands above do not require the full upstream or model credentials. The root Electron development dependency is distinct from the pinned desktop runtime used by launch/package scripts.

## 2. 固定上游 / Pinned upstream

`upstream.lock.json` 是上游基线与补丁的事实源：

- Repository: `https://github.com/deepseek-ai/deepseek-harness.git`
- Revision: `8bd073392eef6f54e921a093b95076248eb08cbb`
- DSH: `0.2.2-alpha.3`
- Upstream package manager: `pnpm@11.28.5`
- Desktop Electron: `44.7.0`

```bash
npm run upstream:prepare
npm run upstream:check
```

第一次准备会从公开上游克隆到 Git 忽略的 `upstream/dsh/`，切到固定提交并应用补丁。重复运行会识别已应用的补丁。已有目录的提交不符、存在其他源码改动或暂存改动时会停止，不会 reset、覆盖或清理开发者文件。`--check` 只验证，不下载、不修改上游源码。

准备脚本只管理源码，不安装上游依赖，不创建个人 profile，不下载完整桌面运行资源。现有本机上游 checkout 的 remote 可能是本地镜像；提交和补丁验证通过即可使用，新克隆则使用公开 URL。

The setup command clones and patches only when necessary. It refuses to overwrite an existing checkout with another revision or unrecorded changes. `upstream:check` checks the revision, checksum and patch applicability without modifying checkout files.

升级上游时，需要更新提交和补丁、重新计算 SHA-256，并重新验收插件契约、运行时和桌面包。请勿直接跟随上游默认分支滚动构建。

## 3. 桌面构建前置条件 / Desktop prerequisites

本节介绍 Linux x64 构建，Windows x64 的要求见下文。完整桌面链路还要求：

1. 上游依赖已用固定 pnpm 版本安装：在 `upstream/dsh/` 执行 `pnpm install --frozen-lockfile`。
2. 满足上游原生构建工具要求（参见固定 checkout 的 `docs/development.md`、`native/system/README.md`）。
3. 上游构建产物已生成，包括 `apps/desktop/lib/main.js` 与 `command-manager-entry.js`。对应上游命令为 `pnpm run build:artifacts --profile local`。
4. `.runtime/electron-44.7.0/` 中已有官方 Linux x64 Electron 44.7.0 解压资源。
5. `upstream/dsh/apps/desktop/.desktop-build/targets/linux-x64/runtime/primary-runtime/` 已准备，含 Node、pnpm 与其余锁定资源。上游入口为 `apps/desktop/scripts/prepare-primary-runtime.ts`，使用 `SHIWEN_DESKTOP=1`、`DSH_DESKTOP_UNSIGNED=1`、`DSH_DESKTOP_TARGET_PLATFORM=linux`、`DSH_DESKTOP_TARGET_ARCH=x64`。

以上属于原生运行环境装配，不包含在 `upstream:prepare` 中。当前工作机器已具备这些资源，但**全新机器上的下载、工具链及完整桌面构建尚未验收**；不要把下述打包命令理解为一键从零安装脚本。

Desktop prerequisites include upstream pnpm dependencies and native build tools, compiled desktop artifacts, the extracted official Electron 44.7.0 Linux x64 distribution, and the complete upstream primary runtime. These are not prepared by `upstream:prepare`. The existing development machine is prepared; a fresh-machine desktop build remains unverified.

## 4. 启动、打包和桌面验收 / Launch, package and desktop checks

v0.1.6 使用 `desktop/entry.mjs` 作为独立 Electron 客户端，不再由窗口内嵌启动 DSH Desktop Host。`npm start` 首次准备隔离的服务构建；修改插件后执行 `npm run server:prepare` 并重启服务。服务运行时可启动/退出客户端。安装包将 `scripts/server-worker.mjs`、插件和 Node 一起装入资源目录。打包使用暂存插件输出，不覆盖开发预览的构建。

验证：`npm test`、`node scripts/check-server.mjs`、`node scripts/check-password-auth.mjs`、`node scripts/check-desktop-service.mjs`；包体验证传入 `debug/linux/linux-unpacked`。客户端流程检查使用临时资料，不调用模型。旧 `check-linux` / `check-shared-host` 针对 v0.1.5 的原生 Host，不作为 v0.1.6 客户端验收脚本。

在上述前置条件满足后，从拾文根目录运行：

```bash
npm run upstream:check
npm run prepare:linux
npm run server:prepare
npm start
# 退出开发客户端后打包；更新运行资源前也须停止对应服务
npm run package:linux
node scripts/check-server.mjs
node scripts/check-password-auth.mjs
npm run package:linux -- --dir
node scripts/check-desktop-service.mjs debug/linux/linux-unpacked
```

产物是 `release/linux/shiwen-dsh_<version>_amd64.deb` 与 `debug/linux/linux-unpacked/`。验收脚本使用临时资料目录；GUI 检查需要可用的桌面会话和本机回环连接。安装包应作为 Release 附件分发，不提交到 Git。

`npm run desktop:install` 是可选操作，会注册依赖当前源码位置的开发菜单入口；不是安装包步骤。托盘是否显示取决于桌面环境。

运行开发版时，用 `SHIWEN_ROOT_DIR` 指定测试目录可与真实资料隔离，例如：

```bash
SHIWEN_ROOT_DIR=/tmp/shiwen-dev-sandbox npm start
```

Desktop checks launch the app against temporary data and need a graphical session plus loopback access. They do not call paid models. Installers belong in release assets, not Git history. `desktop:install` is optional and creates a source-location-dependent development launcher.

## 5. 发布前本地整理 / Local publication preparation

```bash
npm run check:source
npm run upstream:check
npm test
npm run build
git status --short
```

人工检查 README、图片、测试 fixture 和拟提交文件。自动检查不会识别所有敏感文本。提交集应只有程序、通用角色预设、文档、图标、测试、依赖锁和补丁；不包含个人资料库、WorkBuddy 私人配置、会话、访问令牌或备份。

仓库初始化与本地整理不等于已提交或已发布。创建远端后，再核对地址、提交范围并推送；加入 `dsh-plugin` 话题也不代表已经上架 DSH 内置发现列表。

## Web 插件开发 / Web plugin development

Web 路线不需要上述桌面运行资源或上游补丁。在根目录运行 `npm run start:web -- --no-open`；使用 `npm run package:plugin` 生成预构建 tgz，随后 `node scripts/check-web-plugin.mjs` 验证在原生宿主中的生命周期。详细步骤及边界见 [Web 插件说明](web-plugin.md)。

The Web path needs no desktop runtime or upstream patches. It shares the same six source modules and has a separate launcher/package workflow; see the linked guide for installation and data paths.

## Windows x64 本地候选构建

Windows 客户端当前仍为预览构建。它使用与 Linux 相同的桌面入口和独立服务，但需要在 Windows x64 上准备固定版本的上游依赖、桌面构建产物以及 `upstream/dsh/apps/desktop/.desktop-build/targets/win-x64/` 下经过校验的 DSH、Electron 和 primary runtime；这些资源不会由下述命令自动下载。上游版本和补丁仍以 `upstream.lock.json` 为准。

将微软签名验证通过的 Visual C++ x64 Redistributable 安装程序路径设置为 `SHIWEN_VC_REDIST`，再在项目根目录运行 `npm run package:windows`。安装器会请求管理员权限，并在安装时运行该依赖；它不会在卸载拾文时移除其他应用可能共用的运行库。构建时可按 electron-builder 的配置指定 NSIS、资源和 7-Zip 本地路径。没有代码签名证书时生成的是未签名安装包，Windows 可能显示未知发布者提示。

打包完成后应在隔离资料库检查首次启动、已有资料库从不同安装位置迁移、服务启停和文档转换；构建通过不等于所有 Windows 设备和升级路径均已验收。

## 回收本地构建空间

在仓库根目录运行 `npm run build:clean` 预览现存的可清理目录。等 Gradle 和桌面准备、打包任务结束后，运行 `npm run build:clean -- --apply`。若还需清理旧开发服务构建，先退出使用此源码的开发服务和服务准备任务，再加 `--server-stopped`。该选项也支持单独预览。清理器通过 `.runtime/server/current.json` 保留当前服务版本。

| 用途 | 清理范围与恢复方式 |
| --- | --- |
| Android 编译 | 清理 Gradle intermediates、KSP 和 Kotlin 编译缓存。下次 Android 构建会重建。保留 outputs、报告、测试结果和已下载的语义模型。 |
| Linux 桌面准备 | 清理上游 linux-x64 目标中的 Electron 副本、packed 和 package-set。需要重新准备上游时运行 `npm run prepare:linux`。直接打包使用的 dsh、runtime 及固定版 Electron 原件继续保留。 |
| 开发服务 | `npm run server:prepare` 创建新快照，正在运行的开发服务可能继续使用旧快照。仅在开发服务已退出时清理旧快照。 |
| 本地交付包 | `release/<平台>/` 和 `debug/<平台>/` 分别保留各自最近一次成功归档的产物。清理命令不写这两个目录。 |
