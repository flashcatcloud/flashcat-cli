import fs from 'fs'
import os from 'os'
import path from 'path'

import {readElfInfo} from '../elf'

import {MACHINE, buildElf} from './elf-fixture'

const BUILD_ID = '00112233445566778899aabbccddeeff00112233'

const write = (content: Buffer | string) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'flashcat-elf-')), 'lib.so')
  fs.writeFileSync(file, content)

  return file
}

describe('readElfInfo', () => {
  test.each([
    ['arm64', true],
    ['x64', true],
    ['arm', false],
    ['x86', false],
  ] as const)('reads arch and build-id of a %s library', (arch, is64) => {
    const file = write(buildElf({buildId: BUILD_ID, is64, machine: MACHINE[arch]}))
    expect(readElfInfo(file)).toEqual({arch, buildId: BUILD_ID, hasSymbols: true})
  })

  test('reports stripped libraries, missing build-ids and unknown machines', () => {
    expect(readElfInfo(write(buildElf({buildId: BUILD_ID, machine: MACHINE.arm64, symbols: false})))).toEqual({
      arch: 'arm64',
      buildId: BUILD_ID,
      hasSymbols: false,
    })
    expect(readElfInfo(write(buildElf({machine: MACHINE.arm64})))?.buildId).toBeUndefined()
    expect(readElfInfo(write(buildElf({machine: MACHINE.riscv})))?.arch).toBeUndefined()
  })

  test('returns undefined for files that are not well-formed ELF', () => {
    const valid = buildElf({buildId: BUILD_ID, machine: MACHINE.arm64})
    expect(readElfInfo(write(''))).toBeUndefined()
    expect(readElfInfo(write('this is not an ELF library'))).toBeUndefined()
    expect(readElfInfo(write(valid.subarray(0, valid.length - 10)))).toBeUndefined()
  })
})
