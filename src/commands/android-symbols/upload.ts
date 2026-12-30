import fs from 'fs'
import path from 'path'

import {Command, Option} from 'clipanion'
import JSZip from 'jszip'

import {InvalidConfigurationError} from '../../helpers/errors'
import {collectNativeSymbols} from '../../helpers/native-symbols'
import {SymbolUpload, assertFile, uploadSymbols} from '../../helpers/symbol-upload'

// The intake routes on this value. Sending the Gradle plugin's own origin keeps the command
// working against every deployed server version that already accepts uploads from the plugin.
const ORIGIN = 'dd-sdk-android-gradle-plugin'

// Written into the app by the Gradle plugin and reported by the SDK with every event.
// APK: assets/datadog.buildId, AAB: <module>/assets/datadog.buildId
const BUILD_ID_ENTRY = /^(?:[^/]+\/)?assets\/datadog\.buildId$/
// APK: AndroidManifest.xml, AAB: <module>/manifest/AndroidManifest.xml
const MANIFEST_ENTRY = /^(?:[^/]+\/manifest\/)?AndroidManifest\.xml$/

export const readAppBuildId = async (appPath: string): Promise<string | undefined> => {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(await fs.promises.readFile(appPath))
  } catch (error) {
    throw new InvalidConfigurationError(`Cannot read ${path.resolve(appPath)} as an APK or AAB: ${error.message}`)
  }
  if (zip.file(MANIFEST_ENTRY).length === 0) {
    // Any other archive would look like an app without a build ID, and the upload would never match.
    throw new InvalidConfigurationError(`${path.resolve(appPath)} is not an APK or AAB: it has no AndroidManifest.xml.`)
  }
  const content = await zip.file(BUILD_ID_ENTRY)[0]?.async('string')

  return content?.trim() || undefined
}

export class UploadCommand extends Command {
  public static paths = [['android-symbols', 'upload']]

  public static usage = Command.Usage({
    category: 'RUM',
    description: 'Upload Android ProGuard/R8 mapping files and NDK symbols to Flashcat.',
    details: `
      Uploads symbol files without running Gradle, so it can run on a different machine from
      the one that built the app.

      Crashes are matched on the build ID that the Flashcat Gradle plugin writes into the app.
      Pass the APK or AAB from the same build with --apk and the command reads the ID from it,
      or pass the ID itself with --build-id. The ID changes on every build.

      Both are optional when only --ndk is passed, for example to upload the symbols of a native
      library that ships inside other apps. Crashes are then matched on the ELF build ID of each
      library, which needs an Android SDK and a server that support it. Upload to the account
      that receives the crashes: symbols are not shared between accounts.

      If the APK or AAB was built without the plugin, crashes are matched on service and
      version instead, so every build you release needs its own version.

      For --ndk, pass the unstripped libraries, usually found under
      build/intermediates/cxx/<build type>/<hash>/obj.

      Self-hosted deployments: set FLASHCAT_SOURCEMAP_INTAKE_URL to your upload address.
    `,
    examples: [
      [
        'Upload a mapping file',
        'flashcat-cli android-symbols upload --mapping ./mapping.txt --apk ./app-release.apk --service com.example.app --release-version 1.2.3',
      ],
      [
        'Upload a mapping file and NDK symbols',
        'flashcat-cli android-symbols upload --mapping ./mapping.txt --ndk ./obj --apk ./app-release.apk --service com.example.app --release-version 1.2.3',
      ],
      [
        'Upload the symbols of a native library, without the app',
        'flashcat-cli android-symbols upload --ndk ./obj --service my-library --release-version 1.2.3',
      ],
    ],
  })

  private mapping = Option.String('--mapping', {description: 'Path to the ProGuard/R8 mapping.txt'})
  private ndk = Option.String('--ndk', {description: 'Directory of unstripped .so files, or a single .so file'})
  private apk = Option.String('--apk', {description: 'APK or AAB from the same build, to read the build ID from'})
  private buildId = Option.String('--build-id', {description: 'Build ID, instead of reading it from --apk'})
  private service = Option.String('--service', {description: 'Service name, the application ID by default in the SDK'})
  private releaseVersion = Option.String('--release-version', {description: 'versionName of the app'})
  private dryRun = Option.Boolean('--dry-run', false)
  private quiet = Option.Boolean('--quiet', false)

  public async execute() {
    try {
      return await uploadSymbols(await this.collectUploads(), {
        context: this.context,
        dryRun: this.dryRun,
        origin: ORIGIN,
        quiet: this.quiet,
      })
    } catch (error) {
      if (error instanceof InvalidConfigurationError) {
        this.context.stderr.write(`${error.message}\n`)

        return 1
      }
      throw error
    }
  }

  private async collectUploads(): Promise<SymbolUpload[]> {
    if (!this.service) {
      throw new InvalidConfigurationError('Missing --service')
    }
    if (!this.releaseVersion) {
      throw new InvalidConfigurationError('Missing --release-version')
    }
    if ([this.mapping, this.ndk, this.apk, this.buildId].includes('')) {
      // An unset variable in a script must not pass for leaving the option out.
      throw new InvalidConfigurationError('--mapping, --ndk, --apk and --build-id cannot be empty.')
    }
    if (!this.mapping && !this.ndk) {
      throw new InvalidConfigurationError('Nothing to upload: pass --mapping, --ndk or both.')
    }

    const buildId = await this.resolveBuildId()
    const event = {service: this.service, version: this.releaseVersion}

    const uploads: SymbolUpload[] = []
    if (this.mapping) {
      assertFile(this.mapping)
      uploads.push({
        event: {
          ...event,
          type: 'jvm_mapping_file',
          // The intake requires one of the two. Crashes are looked up without a variant, so its value does not matter.
          ...(buildId ? {build_id: buildId} : {variant: 'release'}),
        },
        files: {jvm_mapping_file: this.mapping},
        label: path.basename(this.mapping),
      })
    }
    if (this.ndk) {
      const libraries = collectNativeSymbols(this.ndk, (message) => this.context.stderr.write(`${message}\n`))
      if (libraries.length === 0) {
        throw new InvalidConfigurationError(`No unstripped .so files found under ${path.resolve(this.ndk)}.`)
      }
      for (const library of libraries) {
        uploads.push({
          event: {
            ...event,
            arch: library.arch,
            // Required by the intake, which reads the ELF build ID from the library itself. Without
            // an app build ID nothing is looked up by this value, so it only has to fill the field.
            build_id: buildId ?? library.buildId,
            type: 'ndk_symbol_file',
          },
          files: {ndk_symbol_file: library.path},
          label: `${library.libName} (${library.arch})`,
        })
      }
    }

    return uploads
  }

  private async resolveBuildId(): Promise<string | undefined> {
    if (this.buildId && this.apk) {
      throw new InvalidConfigurationError('Pass either --apk or --build-id, not both.')
    }
    if (this.buildId) {
      return this.buildId
    }
    if (!this.apk) {
      if (this.mapping) {
        // Uploading without it would succeed and then never match a crash from an app that has one.
        throw new InvalidConfigurationError(
          'Missing build ID: --mapping needs --apk with the APK or AAB from the same build, or --build-id.'
        )
      }
      this.context.stderr.write(
        'No --apk or --build-id: crashes will be matched on the ELF build ID of each library. ' +
          'This needs an Android SDK and a server that support it. With older versions, pass --apk or --build-id.\n'
      )

      return undefined
    }

    assertFile(this.apk)
    const buildId = await readAppBuildId(this.apk)
    if (!buildId) {
      this.context.stderr.write(
        `${path.basename(this.apk)} has no build ID because it was built without the Flashcat Gradle plugin. ` +
          'Crashes will be matched on service and version.\n'
      )
    }

    return buildId
  }
}
