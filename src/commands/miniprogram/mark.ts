import fs from 'fs'
import path from 'path'

import {Command, Option} from 'clipanion'

import {resolveMarkWxml, shouldMarkWxml} from './markWxml'

export class MarkMiniprogramCommand extends Command {
  public static paths = [['miniprogram', 'mark']]

  public static usage = Command.Usage({
    category: 'RUM',
    description: 'Mark WXML templates in a WeChat miniprogram build output for Session Replay.',
    details: `
      Recursively walks a compiled miniprogram output directory (including miniprogram_npm, skipping node_modules)
      and injects Flashcat Session Replay attributes into .wxml files in place.
      Run this on build output (e.g. ./dist/build/mp-weixin) or a CI copy rather than your source tree.
    `,
    examples: [
      ['Mark a compiled miniprogram output directory', 'flashcat-cli miniprogram mark ./dist/build/mp-weixin'],
      [
        'Mark only specific pages and preview changes',
        'flashcat-cli miniprogram mark ./dist --pages pages/home/index --dry-run',
      ],
    ],
  })

  private directory = Option.String()
  private pages = Option.Array('--pages')
  private exclude = Option.Array('--exclude')
  private dryRun = Option.Boolean('--dry-run', false)
  private quiet = Option.Boolean('--quiet', false)
  private useProjectSdk = Option.Boolean('--use-project-sdk', false)

  public async execute() {
    const rootDir = path.resolve(this.directory)
    if (!fs.existsSync(rootDir)) {
      this.context.stderr.write(`Directory not found: ${rootDir}\n`)

      return 1
    }
    if (!fs.statSync(rootDir).isDirectory()) {
      this.context.stderr.write(`Not a directory: ${rootDir}\n`)

      return 1
    }

    let markWxml: (source: string, fileKey: string) => string
    try {
      ;({markWxml} = resolveMarkWxml(rootDir, {useProjectSdk: this.useProjectSdk}))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.context.stderr.write(`Failed to load project SDK marker: ${message}\n`)

      return 1
    }
    const filterOptions = {pages: this.pages, exclude: this.exclude}
    let marked = 0
    let scanned = 0

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const fullPath = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
            walk(fullPath)
          }
          continue
        }
        if (!entry.isFile() || !entry.name.endsWith('.wxml')) {
          continue
        }
        const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/')
        if (!shouldMarkWxml(relPath, filterOptions)) {
          continue
        }
        scanned++
        const source = fs.readFileSync(fullPath, 'utf8')
        const result = markWxml(source, relPath)
        if (result !== source) {
          if (!this.dryRun) {
            fs.writeFileSync(fullPath, result, 'utf8')
          }
          marked++
        }
      }
    }

    walk(rootDir)

    if (!this.quiet) {
      if (this.dryRun) {
        this.context.stdout.write(
          `[DRYRUN] would mark ${marked} of ${scanned} .wxml file(s) under ${this.directory}\n`
        )
      } else {
        this.context.stdout.write(`Marked ${marked} of ${scanned} .wxml file(s) under ${this.directory}\n`)
      }
    }

    return 0
  }
}
