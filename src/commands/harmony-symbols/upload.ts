import {createHash} from 'crypto'
import fs from 'fs'
import path from 'path'

import {Command, Option} from 'clipanion'

import {InvalidConfigurationError} from '../../helpers/errors'
import {collectNativeSymbols, findFiles} from '../../helpers/native-symbols'
import {SymbolUpload, uploadSymbols} from '../../helpers/symbol-upload'

// The intake routes on this value. Sending the hvigor plugin's own origin keeps the command
// working against every deployed server version that already accepts uploads from the plugin.
const ORIGIN = 'flashcat-hvigor-plugin'

/** The intake accepts a sourcemap without modules and stores nothing, which would look like a successful upload. */
const assertHasModules = (sourcemap: string) => {
  let modules: unknown
  try {
    modules = JSON.parse(fs.readFileSync(sourcemap, 'utf8'))
  } catch (error) {
    throw new InvalidConfigurationError(`${sourcemap} is not valid JSON: ${error.message}`)
  }
  if (typeof modules !== 'object' || !modules || Object.keys(modules).length === 0) {
    throw new InvalidConfigurationError(`${sourcemap} contains no modules.`)
  }
}

export class UploadCommand extends Command {
  public static paths = [['harmony-symbols', 'upload']]

  public static usage = Command.Usage({
    category: 'RUM',
    description: 'Upload HarmonyOS ArkTS sourcemaps and native symbols to Flashcat.',
    details: `
      Uploads symbol files without running hvigor, so it can run on a different machine from
      the one that built the app.

      Point this at a module's build directory (<module>/build/<product>), or at any directory
      holding the files copied out of it:

      - sourceMaps.map, from outputs/<target>/mapping
      - nameCache.json, for obfuscated builds
      - unstripped .so files, from intermediates/cmake/<target>/obj

      Run it once per module.

      Self-hosted deployments: set FLASHCAT_SOURCEMAP_INTAKE_URL to your upload address.
    `,
    examples: [
      [
        'Upload the symbols of the entry module',
        'flashcat-cli harmony-symbols upload ./entry/build/default --service my-app --release-version 1.0.0',
      ],
    ],
  })

  private basePath = Option.String({required: true})
  private service = Option.String('--service')
  private releaseVersion = Option.String('--release-version')
  private dryRun = Option.Boolean('--dry-run', false)
  private quiet = Option.Boolean('--quiet', false)

  public async execute() {
    try {
      return await uploadSymbols(this.collectUploads(), {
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

  private collectUploads(): SymbolUpload[] {
    if (!this.service) {
      throw new InvalidConfigurationError('Missing --service')
    }
    if (!this.releaseVersion) {
      throw new InvalidConfigurationError('Missing --release-version')
    }

    if (!fs.existsSync(this.basePath) || !fs.statSync(this.basePath).isDirectory()) {
      throw new InvalidConfigurationError(`${path.resolve(this.basePath)} is not a directory.`)
    }

    const event = {service: this.service, version: this.releaseVersion}
    const uploads: SymbolUpload[] = []

    const sourcemap = this.findBuildFile('sourceMaps.map')
    if (sourcemap) {
      assertHasModules(sourcemap)
      const nameCache = this.findBuildFile('nameCache.json')
      uploads.push({
        event: {...event, type: 'harmony_sourcemap'},
        files: {source_map: sourcemap, ...(nameCache ? {name_cache: nameCache} : {})},
        label: nameCache ? 'sourceMaps.map and nameCache.json' : 'sourceMaps.map',
      })
    }

    for (const library of collectNativeSymbols(this.basePath, (m) => this.context.stderr.write(`${m}\n`))) {
      uploads.push({
        event: {
          ...event,
          arch: library.arch,
          build_id: library.buildId,
          lib_name: library.libName,
          type: 'harmony_symbol_file',
        },
        files: {symbol_file: library.path},
        label: `${library.libName} (${library.arch})`,
      })
    }

    if (uploads.length === 0) {
      throw new InvalidConfigurationError(
        `No sourceMaps.map or unstripped .so files found under ${path.resolve(this.basePath)}.`
      )
    }

    return uploads
  }

  /**
   * Finds the one file with this name that belongs to the build. hvigor leaves several copies:
   * the packaged one under outputs, identical ones under intermediates, and one under cache
   * that can differ from what was shipped.
   */
  private findBuildFile(name: string): string | undefined {
    const files = findFiles(this.basePath, `**/${name}`)
    const inDirectory = (directory: string) => (file: string) =>
      path.relative(this.basePath, file).split(path.sep).includes(directory)
    const packaged = files.filter(inDirectory('outputs'))
    const uncached = files.filter((file) => !inDirectory('cache')(file))
    const candidates = [packaged, uncached, files].find((list) => list.length > 0) ?? []

    const distinct = new Map<string, string>()
    for (const file of candidates) {
      const hash = createHash('sha1').update(fs.readFileSync(file)).digest('hex')
      distinct.set(hash, distinct.get(hash) ?? file)
    }
    if (distinct.size > 1) {
      throw new InvalidConfigurationError(
        `Found ${distinct.size} different ${name} files:\n  ${[...distinct.values()].join('\n  ')}\n` +
          'Point at the build directory of a single module and product, and run the command once for each.'
      )
    }

    return [...distinct.values()][0]
  }
}
