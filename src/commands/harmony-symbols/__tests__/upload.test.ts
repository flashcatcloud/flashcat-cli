import path from 'path'

import {MACHINE, buildElf} from '../../../helpers/__tests__/elf-fixture'
import {captureUploads, createFixture, runCommand} from '../../../helpers/__tests__/symbol-test-utils'
import {upload} from '../../../helpers/upload'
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

const ELF_ID = 'aa'.repeat(16)
const SOURCEMAP = JSON.stringify({'entry|entry|1.0.0|src/main/ets/pages/Index.ts': {mappings: 'AAAA', version: 3}})

const run = (dir: string, args: string[] = []) =>
  runCommand(UploadCommand, [
    'harmony-symbols',
    'upload',
    dir,
    '--service',
    'my-app',
    '--release-version',
    '1.0.0',
    ...args,
  ])

describe('harmony-symbols upload', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    process.env = {FLASHCAT_API_KEY: 'PLACEHOLDER'}
  })

  test('uploads the packaged sourcemap, name cache and native symbols of a build directory', async () => {
    const uploads = captureUploads()
    const dir = createFixture({
      'cache/default/esmodule/release/obfuscation/nameCache.json': '{}',
      'cache/default/esmodule/release/sourceMaps.map': 'stale',
      'intermediates/cmake/default/obj/arm64-v8a/libentry.so': buildElf({buildId: ELF_ID, machine: MACHINE.arm64}),
      'intermediates/loader_out/default/ets/sourceMaps.map': SOURCEMAP,
      'intermediates/stripped_native_libs/default/arm64-v8a/libentry.so': buildElf({
        buildId: ELF_ID,
        machine: MACHINE.arm64,
        symbols: false,
      }),
      'outputs/default/mapping/sourceMaps.map': SOURCEMAP,
    })

    const {code, stderr} = await run(dir)

    expect(code).toBe(0)
    expect(stderr).toBe('')
    const event = {cli_version: version, service: 'my-app', version: '1.0.0'}
    expect(uploads).toEqual([
      {
        event: {...event, type: 'harmony_sourcemap'},
        files: {
          name_cache: path.join(dir, 'cache/default/esmodule/release/obfuscation/nameCache.json'),
          source_map: path.join(dir, 'outputs/default/mapping/sourceMaps.map'),
        },
      },
      {
        event: {...event, arch: 'arm64', build_id: ELF_ID, lib_name: 'libentry.so', type: 'harmony_symbol_file'},
        files: {symbol_file: path.join(dir, 'intermediates/cmake/default/obj/arm64-v8a/libentry.so')},
      },
    ])
    const request = (getRequestBuilder as jest.Mock).mock.calls[0][0]
    expect(request.overrideUrl).toBe('/sourcemap/upload')
    expect(request.headers.get('DD-EVP-ORIGIN')).toBe('flashcat-hvigor-plugin')
  })

  test('accepts files copied into a flat directory', async () => {
    const uploads = captureUploads()
    const dir = createFixture({
      'libentry.so': buildElf({buildId: ELF_ID, machine: MACHINE.arm64}),
      'sourceMaps.map': SOURCEMAP,
    })

    expect((await run(dir)).code).toBe(0)
    expect(uploads.map(({event}) => event.type)).toEqual(['harmony_sourcemap', 'harmony_symbol_file'])
    expect(uploads[0].files).toEqual({source_map: path.join(dir, 'sourceMaps.map')})
  })

  test('refuses to guess between different sourcemaps', async () => {
    const dir = createFixture({
      'entry/build/default/outputs/default/mapping/sourceMaps.map': 'a',
      'feature/build/default/outputs/default/mapping/sourceMaps.map': 'b',
    })

    const {code, stderr} = await run(dir)

    expect(code).toBe(1)
    expect(stderr).toContain('Found 2 different sourceMaps.map files')
    expect(upload).not.toHaveBeenCalled()
  })

  test.each([
    ['{}', 'contains no modules'],
    ['not json', 'is not valid JSON'],
  ])('refuses the sourcemap %p', async (content, message) => {
    const {code, stderr} = await run(createFixture({'sourceMaps.map': content}))

    expect(code).toBe(1)
    expect(stderr).toContain(message)
    expect(upload).not.toHaveBeenCalled()
  })

  test('fails when there is nothing to upload', async () => {
    expect((await run(createFixture({'readme.txt': ''}))).stderr).toContain('No sourceMaps.map or unstripped .so')
    const missing = await run('/does/not/exist')
    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('is not a directory')
  })
})
