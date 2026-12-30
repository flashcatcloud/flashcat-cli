import fs from 'fs'
import path from 'path'

import JSZip from 'jszip'

import {MACHINE, buildElf} from '../../../helpers/__tests__/elf-fixture'
import {captureUploads, createFixture, runCommand} from '../../../helpers/__tests__/symbol-test-utils'
import {UploadStatus, upload} from '../../../helpers/upload'
import {getRequestBuilder} from '../../../helpers/utils'
import {version} from '../../../helpers/version'
import {UploadCommand} from '../upload'

jest.mock('../../../helpers/upload', () => ({
  ...jest.requireActual('../../../helpers/upload'),
  upload: jest.fn(),
}))
jest.mock('../../../helpers/utils', () => {
  const actual = jest.requireActual('../../../helpers/utils')

  return {...actual, getRequestBuilder: jest.fn(actual.getRequestBuilder)}
})

const APP_BUILD_ID = '11111111-2222-4333-8444-555555555555'
const ELF_ID = 'aa'.repeat(20)
const OTHER_ELF_ID = 'bb'.repeat(20)

const run = (args: string[]) =>
  runCommand(UploadCommand, ['android-symbols', 'upload', '--service', 'my-app', '--release-version', '1.2.3', ...args])

const writeZip = async (dir: string, name: string, entries: Record<string, string>) => {
  const zip = new JSZip()
  Object.entries(entries).forEach(([entry, content]) => zip.file(entry, content))
  const file = path.join(dir, name)
  fs.writeFileSync(file, await zip.generateAsync({type: 'nodebuffer'}))

  return file
}

describe('android-symbols upload', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    process.env = {FLASHCAT_API_KEY: 'PLACEHOLDER'}
  })

  test.each([
    ['app-release.apk', 'assets/datadog.buildId', 'AndroidManifest.xml'],
    ['app-release.aab', 'base/assets/datadog.buildId', 'base/manifest/AndroidManifest.xml'],
  ])('uploads the mapping file with the build ID read from %s', async (name, entry, manifest) => {
    const uploads = captureUploads()
    const dir = createFixture({'mapping.txt': 'mapping'})
    const app = await writeZip(dir, name, {[entry]: `${APP_BUILD_ID}\n`, [manifest]: ''})

    const {code} = await run(['--mapping', path.join(dir, 'mapping.txt'), '--apk', app])

    expect(code).toBe(0)
    expect(uploads).toEqual([
      {
        event: {
          build_id: APP_BUILD_ID,
          cli_version: version,
          service: 'my-app',
          type: 'jvm_mapping_file',
          version: '1.2.3',
        },
        files: {jvm_mapping_file: path.join(dir, 'mapping.txt')},
      },
    ])
    const request = (getRequestBuilder as jest.Mock).mock.calls[0][0]
    expect(request.overrideUrl).toBe('/sourcemap/upload')
    expect(request.headers.get('DD-EVP-ORIGIN')).toBe('dd-sdk-android-gradle-plugin')
  })

  test('uploads unstripped libraries once each, with the app build ID', async () => {
    const uploads = captureUploads()
    const arm64 = buildElf({buildId: ELF_ID, machine: MACHINE.arm64})
    const dir = createFixture({
      'copy/libfoo.so': arm64,
      'obj/arm64-v8a/libfoo.so': arm64,
      'obj/armeabi-v7a/libfoo.so': buildElf({buildId: OTHER_ELF_ID, is64: false, machine: MACHINE.arm}),
      'stripped/arm64-v8a/libfoo.so': buildElf({buildId: ELF_ID, machine: MACHINE.arm64, symbols: false}),
      'stripped/arm64-v8a/libvendor.so': buildElf({buildId: ELF_ID, machine: MACHINE.arm64, symbols: false}),
    })
    fs.symlinkSync('/does/not/exist', path.join(dir, 'libbroken.so'))

    const {code, stderr} = await run(['--ndk', dir, '--build-id', APP_BUILD_ID])

    expect(code).toBe(0)
    expect(uploads.map(({event}) => [event.type, event.arch, event.build_id]).sort()).toEqual([
      ['ndk_symbol_file', 'arm', APP_BUILD_ID],
      ['ndk_symbol_file', 'arm64', APP_BUILD_ID],
    ])
    expect(Object.keys(uploads[0].files)).toEqual(['ndk_symbol_file'])
    expect(stderr).toContain('libvendor.so: it is stripped')
    expect(stderr).toContain('libbroken.so: it is a broken symbolic link')
    expect(stderr).not.toContain('libfoo.so')
  })

  test('falls back to service and version when the app has no build ID', async () => {
    const uploads = captureUploads()
    const dir = createFixture({
      'libfoo.so': buildElf({buildId: ELF_ID, machine: MACHINE.arm64}),
      'mapping.txt': 'mapping',
    })
    const app = await writeZip(dir, 'app.apk', {'AndroidManifest.xml': ''})

    const {code, stderr} = await run([
      '--mapping',
      path.join(dir, 'mapping.txt'),
      '--ndk',
      path.join(dir, 'libfoo.so'),
      '--apk',
      app,
    ])

    expect(code).toBe(0)
    expect(stderr).toContain('matched on service and version')
    expect(uploads[0].event).not.toHaveProperty('build_id')
    expect(uploads[0].event.variant).toBe('release')
    expect(uploads[1].event.build_id).toBe(ELF_ID)
  })

  test('uploads libraries with their own ELF build ID when there is no app', async () => {
    const uploads = captureUploads()
    const dir = createFixture({
      'arm64-v8a/libfoo.so': buildElf({buildId: ELF_ID, machine: MACHINE.arm64}),
      'armeabi-v7a/libfoo.so': buildElf({buildId: OTHER_ELF_ID, is64: false, machine: MACHINE.arm}),
    })

    const {code, stderr} = await run(['--ndk', dir])

    expect(code).toBe(0)
    expect(stderr).toContain('matched on the ELF build ID')
    expect(uploads.map(({event}) => [event.type, event.arch, event.build_id]).sort()).toEqual([
      ['ndk_symbol_file', 'arm', OTHER_ELF_ID],
      ['ndk_symbol_file', 'arm64', ELF_ID],
    ])
  })

  test.each([
    ['unstripped', true],
    ['stripped', false],
  ])('refuses a different build of the same library that is %s', async (_, symbols) => {
    captureUploads()
    const dir = createFixture({
      'Debug/libfoo.so': buildElf({buildId: ELF_ID, machine: MACHINE.arm64}),
      'Release/libfoo.so': buildElf({buildId: OTHER_ELF_ID, machine: MACHINE.arm64, symbols}),
    })

    const {code, stderr} = await run(['--ndk', dir, '--build-id', APP_BUILD_ID])

    expect(code).toBe(1)
    expect(stderr).toContain('two different builds of libfoo.so (arm64)')
    expect(upload).not.toHaveBeenCalled()
  })

  test('requires a build ID source, something to upload, and readable files', async () => {
    const dir = createFixture({
      'libfoo.so': buildElf({buildId: ELF_ID, machine: MACHINE.arm64}),
      'mapping.txt': 'mapping',
    })
    const mapping = path.join(dir, 'mapping.txt')

    expect((await run(['--mapping', mapping])).stderr).toContain('Missing build ID')
    expect((await run(['--mapping', mapping, '--ndk', dir])).stderr).toContain('Missing build ID')
    expect((await run(['--mapping', mapping, '--apk', mapping, '--build-id', APP_BUILD_ID])).stderr).toContain(
      'not both'
    )
    expect((await run(['--build-id', APP_BUILD_ID])).stderr).toContain('Nothing to upload')
    expect((await run(['--mapping', `${mapping}.nope`, '--build-id', APP_BUILD_ID])).stderr).toContain('is not a file')
    expect((await run(['--mapping', mapping, '--apk', mapping])).stderr).toContain('as an APK or AAB')
    const archive = await writeZip(dir, 'artifacts.zip', {'app-release.apk': ''})
    expect((await run(['--mapping', mapping, '--apk', archive])).stderr).toContain('is not an APK or AAB')
    expect(upload).not.toHaveBeenCalled()
  })

  test.each([
    ['--apk', ['--ndk', 'obj']],
    ['--build-id', ['--ndk', 'obj']],
    ['--mapping', ['--ndk', 'obj']],
    ['--ndk', ['--mapping', 'mapping.txt', '--build-id', APP_BUILD_ID]],
  ])('refuses an empty %s', async (option, others) => {
    const {code, stderr} = await run([...others, option, ''])

    expect(code).toBe(1)
    expect(stderr).toContain('cannot be empty')
    expect(upload).not.toHaveBeenCalled()
  })

  test('dry run needs no API key and uploads nothing', async () => {
    process.env = {}
    const dir = createFixture({'mapping.txt': 'mapping'})
    const args = ['--mapping', path.join(dir, 'mapping.txt'), '--build-id', APP_BUILD_ID]

    const {code, stdout} = await run([...args, '--dry-run'])
    expect(code).toBe(0)
    expect(stdout).toContain(APP_BUILD_ID)
    expect(upload).not.toHaveBeenCalled()

    const missingKey = await run(args)
    expect(missingKey.code).toBe(1)
    expect(missingKey.stderr).toContain('FLASHCAT_API_KEY')
  })

  test('exits with 1 when an upload fails', async () => {
    captureUploads(UploadStatus.Failure)
    const dir = createFixture({'mapping.txt': 'mapping'})

    const {code, stderr} = await run(['--mapping', path.join(dir, 'mapping.txt'), '--build-id', APP_BUILD_ID])

    expect(code).toBe(1)
    expect(stderr).toContain('1 of 1 upload(s) failed')
  })
})
