# Changelog

> **Legend**
>
> 💥 - Breaking change.
>
> ✨ - New feature.
>
> 🐛 - Bug fix.
>
> ⚡️ - Performance improvement.
>
> 📝 - Documentation.
>
> ⚗ - Experimental.

---

## v0.7.0

- ✨ `android-symbols upload` no longer needs `--apk` or `--build-id` when only `--ndk` is passed, so developers of a native library can upload its symbols without the app. Crashes are matched on the ELF build ID of each `.so`, which needs an Android SDK and a server that support it; with older versions, keep passing `--apk` or `--build-id`. Upload to the account that receives the crashes
- 🐛 `android-symbols upload` now fails when `--mapping`, `--ndk`, `--apk` or `--build-id` is empty, e.g. from an unset CI variable. An empty `--mapping` or `--ndk` used to be skipped silently

## v0.6.0

- ✨ New `android-symbols upload` command: uploads ProGuard/R8 mapping files and NDK symbols without running Gradle, so the upload can run on a different machine from the one that built the app. The build ID is read from the APK or AAB of the same build (`--apk`), or passed with `--build-id`
- ✨ New `harmony-symbols upload` command: uploads the ArkTS `sourceMaps.map`, `nameCache.json` and unstripped native libraries of a HarmonyOS module without running hvigor, from the module's build directory or from a directory of copied files

## v0.5.0

- 💥 Node.js 18 is no longer supported: the CLI now requires Node.js 20 or later
- 🐛 `sourcemaps upload .` no longer drops the first dot of file names (`main.bundle.js` was uploaded as `mainbundle.js`), so errors now match their sourcemaps when the base path is `.`
- 💥 Git commands now inherit only `GIT_DIR` and `GIT_WORK_TREE` from the environment. Other `GIT_*` variables (e.g. `GIT_SSH_COMMAND`) are ignored, which can only affect the best-effort unshallow fetch of `git-metadata upload` (it logs a warning on failure)
- 🐛 Security: upgrade `simple-git` to 4.0.2 (critical), `proxy-agent` to 8.0.3 (drops the vulnerable `basic-ftp` 5), and `js-yaml` to 3.15.2. `npm audit` on a project that installs the CLI no longer reports critical or high findings

## v0.4.2

- 🐛 `dsyms upload` no longer skips dSYM bundles that contain several thin object files (e.g. `MyApp` + `MyApp.debug.dylib` from Xcode debug builds): single-slice object files are copied as is instead of being passed to `lipo -thin`, which rejects thin input

## v0.4.1

- ✨ `sourcemaps upload-react-native` warns when the bundle file name is not the platform's default runtime bundle name (`index.android.bundle` / `main.jsbundle`): symbolication matches stack frames by file name, so an upload renamed in CI never matches the name the app loads at runtime. Warning only — the exit code and the upload are unchanged

## v0.4.0

- ✨ New `sourcemaps upload-react-native` command: uploads a React Native JS bundle and its Metro sourcemap (`--platform ios|android`), so minified React Native error stacks are resolved to original files and lines in the RUM console

## v0.3.0

- ✨ New `electron-symbols upload` command: uploads the Breakpad symbol files (`.sym`) for an Electron application, so native crash stacks are resolved to function names and line numbers in the RUM console instead of showing bare module names and addresses

## v0.2.0

- ✨ New `flutter-symbols upload` command: uploads the `app.<platform>-<arch>.symbols` debug companions produced by `flutter build --obfuscate --split-debug-info=<dir>`, so obfuscated Dart AOT crash stacks are de-obfuscated in the RUM console

## v0.1.3

- 🐛 Normalize Windows path separators when building JavaScript sourcemap `minified_url` values
- 🐛 Accept Windows-style absolute `--minified-path-prefix` values such as `\dist`
- 🐛 Avoid reporting backend payload validation errors as invalid `FLASHCAT_API_KEY` errors

## v0.1.2

- 🐛 Prepare CLI release package

## v0.1.1

- ✨ Add WeChat miniprogram sourcemap zip upload command

## v0.1.0

- ✨ Add sourcemaps upload command
- ✨ Add dsyms upload command
- ✨ Add git-metadata upload command
- [breaking change] update upload endpoint

## v0.0.2

- ✨ Initial CLI structure
- ✨ Add version command

## v0.0.1

- 🎉 Initial release
