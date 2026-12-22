import fs from 'fs'
import path from 'path'

import chalk from 'chalk'
import {BaseContext} from 'clipanion'

import {newApiKeyValidator} from './apikey'
import {getBaseSourcemapIntakeUrl} from './base-intake-url'
import {InvalidConfigurationError} from './errors'
import {MultipartFileValue, MultipartValue, UploadStatus, upload} from './upload'
import {getRequestBuilder} from './utils'
import {version} from './version'

export interface SymbolUpload {
  event: Record<string, string>
  /** Form field name -> path of the file to send. */
  files: Record<string, string>
  label: string
}

export interface SymbolUploadOptions {
  context: BaseContext
  dryRun: boolean
  /** DD-EVP-ORIGIN value: the intake picks the platform handler from it. */
  origin: string
  quiet: boolean
}

/** Uploads symbol files one at a time. Returns the process exit code. */
export const uploadSymbols = async (uploads: SymbolUpload[], options: SymbolUploadOptions): Promise<number> => {
  const {context, dryRun, origin, quiet} = options
  if (dryRun) {
    for (const item of uploads) {
      context.stdout.write(
        `[DRYRUN] would upload ${item.label}: ${Object.values(item.files).join(', ')} ${JSON.stringify(item.event)}\n`
      )
    }

    return 0
  }

  const apiKey = process.env.FLASHCAT_API_KEY
  const flashcatSite = process.env.FLASHCAT_SITE || 'flashcat.cloud'
  if (!apiKey) {
    throw new InvalidConfigurationError(`Missing ${chalk.bold('FLASHCAT_API_KEY')} in your environment.`)
  }

  const apiKeyValidator = newApiKeyValidator({apiKey, flashcatSite})
  const requestBuilder = getRequestBuilder({
    apiKey,
    baseUrl: getBaseSourcemapIntakeUrl(flashcatSite),
    headers: new Map([
      ['DD-EVP-ORIGIN', origin],
      ['DD-EVP-ORIGIN-VERSION', version],
    ]),
    overrideUrl: '/sourcemap/upload',
  })

  let failed = 0
  for (const item of uploads) {
    const status = await upload(requestBuilder)(
      {content: toMultipart(item)},
      {
        apiKeyValidator,
        onError: (e) => context.stderr.write(`Upload failed for ${item.label}: ${e.message}\n`),
        onRetry: (e, attempts) => {
          if (!quiet) {
            context.stdout.write(`Retry ${attempts} for ${item.label}: ${e.message}\n`)
          }
        },
        onUpload: () => {
          if (!quiet) {
            context.stdout.write(`Uploading ${item.label}...\n`)
          }
        },
        retries: 5,
        useGzip: true,
      }
    )
    if (status !== UploadStatus.Success) {
      failed++
    }
  }

  if (failed > 0) {
    context.stderr.write(`${failed} of ${uploads.length} upload(s) failed.\n`)

    return 1
  }
  if (!quiet) {
    context.stdout.write(`Uploaded ${uploads.length} symbol file(s).\n`)
  }

  return 0
}

const toMultipart = (item: SymbolUpload): Map<string, MultipartValue> => {
  const content = new Map<string, MultipartValue>([
    [
      'event',
      {
        options: {contentType: 'application/json'},
        type: 'string',
        value: JSON.stringify({...item.event, cli_version: version}),
      },
    ],
  ])
  for (const [field, file] of Object.entries(item.files)) {
    const value: MultipartFileValue = {options: {filename: path.basename(file)}, path: file, type: 'file'}
    content.set(field, value)
  }

  return content
}

export const assertFile = (file: string) => {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    throw new InvalidConfigurationError(`${path.resolve(file)} is not a file.`)
  }
}
