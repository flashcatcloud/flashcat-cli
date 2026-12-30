# Flashcat CLI

Flashcat CLI 是一个用于支持 Flashcat 相关操作的命令行工具。  
Flashcat CLI is a command-line tool for supporting Flashcat-related operations.

详细文档请参见 [官方文档](https://docs.flashcat.cloud/zh/flashduty/introduction)。  
See the [documentation](https://docs.flashcat.cloud/zh/flashduty/rum/sourcemap) for more details.

---

## 安装 | Installation

```bash
npm install -g @flashcatcloud/flashcat-cli
```

---

## 快速开始 | Quick Start

### Sourcemap 上传 | Sourcemap Upload

```bash
flashcat-cli sourcemaps upload <filepath> --service <service> --minified-path-prefix <minified-path> --release-version <version>
```

**参数说明 | Option Descriptions:**

- `<filepath>`：需要上传的文件目录  
  File directory to upload
- `--service` (必填 | required)：服务名称  
  Service name
- `--minified-path-prefix` (必填 | required)：所有 JS 源文件的公共前缀，通常为它们部署后的 URL 或绝对路径  
  The common prefix for all JS source files, depending on their deployed URL. It can be a complete URL or an absolute path.
- `--release-version`：版本号  
  Version

### Android 符号上传 | Android Symbols Upload

无需运行 Gradle，可在打包机以外的机器上执行。  
Runs without Gradle, so the machine that uploads does not have to be the one that built the app.

```bash
flashcat-cli android-symbols upload --mapping ./mapping.txt --ndk ./obj --apk ./app-release.apk --service <service> --release-version <version>
```

- `--mapping`：ProGuard/R8 的 `mapping.txt`  
  The ProGuard/R8 `mapping.txt`
- `--ndk`：未剥离符号的 `.so` 所在目录；`--mapping` 与 `--ndk` 至少传一个  
  Directory of unstripped `.so` files. Pass `--mapping`, `--ndk` or both
- `--apk`：同一次构建产出的 APK 或 AAB，用于读取构建 ID；也可以用 `--build-id` 直接传入  
  The APK or AAB from the same build, to read the build ID from. Alternatively pass the ID with `--build-id`

构建 ID 由 Flashcat Gradle 插件在打包时写入，每次构建都不同。未使用该插件打包的应用按服务名和版本号匹配，因此每次发布都要使用不同的版本号。  
The Flashcat Gradle plugin writes a new build ID into the app on every build. Apps built without the plugin are matched on service and version, so every build you release needs its own version.

### HarmonyOS 符号上传 | HarmonyOS Symbols Upload

无需运行 hvigor，可在打包机以外的机器上执行。每个模块执行一次。  
Runs without hvigor, so the machine that uploads does not have to be the one that built the app. Run it once per module.

```bash
flashcat-cli harmony-symbols upload ./entry/build/default --service <service> --release-version <version>
```

目录可以是模块的构建目录，也可以是存放 `sourceMaps.map`、`nameCache.json`（混淆构建）和未剥离符号的 `.so` 的任意目录。  
The directory is a module's build directory, or any directory holding its `sourceMaps.map`, `nameCache.json` (obfuscated builds) and unstripped `.so` files.

### 小程序回放标记 | Miniprogram Session Replay Mark

对小程序构建产物目录（包含 `miniprogram_npm`，自动跳过 `node_modules`）中的 `.wxml` 注入会话重放标记。请在构建输出目录或 CI 副本上运行，不要直接修改源码目录。  
Injects Session Replay attributes into `.wxml` files under a compiled miniprogram output directory (including `miniprogram_npm`, skipping `node_modules`). Run on build output or a CI copy rather than your source tree.

> 配套 SDK 版本要求：`@flashcatcloud/miniprogram-session-replay >= 0.3.1` 与同版本 `@flashcatcloud/miniprogram-rum >= 0.3.1`。请在 `app.js` / `app.ts` 顶部**先调用 `flashcatRum.init(...)`、再调用 `sessionReplay.init(...)`**，且两者均需早于任何 `Page()` / `Component()` 注册。  
> SDK requirements: `@flashcatcloud/miniprogram-session-replay >= 0.3.1` with matching `@flashcatcloud/miniprogram-rum >= 0.3.1`. Call `flashcatRum.init(...)` before `sessionReplay.init(...)` at app entry, and ensure both run before any `Page()` or `Component()` registration.

```bash
flashcat-cli miniprogram mark ./dist/build/mp-weixin
```

- `--pages`（可重复 | repeatable）：仅标记指定页面或目录前缀  
  Only mark matching page or directory prefixes
- `--exclude`（可重复 | repeatable）：排除指定页面或目录前缀  
  Exclude matching page or directory prefixes
- `--use-project-sdk`：显式从可信目标目录加载本地安装的 `@flashcatcloud/miniprogram-session-replay` 标记器（默认使用内置标记器，避免执行外部目录代码）  
  Explicitly load the locally installed `@flashcatcloud/miniprogram-session-replay` marker from a trusted project directory (defaults to the built-in marker)
- `--dry-run`：仅预览将要标记的文件数，不改写磁盘文件  
  Preview how many files would be marked without writing changes
- `--quiet`：静默输出  
  Suppress summary output

### 私有化部署 | Self-hosted Deployments

设置 `FLASHCAT_SOURCEMAP_INTAKE_URL` 为上传地址（协议 + 域名，不带路径），对所有上传命令生效。  
Set `FLASHCAT_SOURCEMAP_INTAKE_URL` to your upload address (scheme and host, no path). It applies to every upload command.

---

## 功能特性 | Features

- 一键上传 sourcemap 文件，便于前端错误追踪  
  One-click upload of sourcemap files for easier frontend error tracking
- 支持多服务、多版本管理  
  Supports multiple services and version management
- 简单易用的命令行界面  
  Simple and user-friendly CLI

---


## 联系我们 | Contact

如有疑问或需求，欢迎通过 [issues](https://github.com/flashcatcloud/flashcat-cli/issues) 提交。
For questions or support, please open an [issue](https://github.com/flashcatcloud/flashcat-cli/issues).

---

## 许可证 | License

[Apache License, v2.0](./LICENSE)

---

## 引用 | Credits

本项目部分初始化代码基于 [datadog-ci](https://github.com/DATADOG/datadog-ci) 项目。  
Some of the initial code in this project is derived from the [datadog-ci](https://github.com/DATADOG/datadog-ci) project.

原始作品版权归 Datadog, Inc., 2020 所有。  
The original work is copyright Datadog, Inc., 2020.

本项目的修改部分版权归 Flashcat, Inc., 2025 所有。  
Modifications copyright Flashcat, Inc., 2025.