import fs from 'fs'

const ELF_MAGIC = 0x7f454c46
const SHT_SYMTAB = 2
const NT_GNU_BUILD_ID = 3

// e_machine -> the arch names used by the symbol intake.
const ARCH_BY_MACHINE: Record<number, string> = {
  3: 'x86',
  40: 'arm',
  62: 'x64',
  183: 'arm64',
}

export interface ElfInfo {
  /** arm | arm64 | x86 | x64, or undefined for any other machine. */
  arch?: string
  /** GNU build-id as lowercase hex, or undefined when the library was linked without one. */
  buildId?: string
  /** Whether a symbol table or DWARF debug info is present, i.e. the library is not stripped. */
  hasSymbols: boolean
}

/**
 * Reads the few parts of an ELF file that matter for symbolication, without loading the whole
 * library (unstripped ones run to hundreds of MB). Returns undefined when the file is not a
 * well-formed ELF file.
 */
export const readElfInfo = (filePath: string): ElfInfo | undefined => {
  const fd = fs.openSync(filePath, 'r')
  try {
    return parseElf(fd, fs.fstatSync(fd).size)
  } catch (error) {
    if (error instanceof RangeError) {
      return undefined
    }
    throw error
  } finally {
    fs.closeSync(fd)
  }
}

const parseElf = (fd: number, fileSize: number): ElfInfo | undefined => {
  const read = (offset: number, length: number): Buffer => {
    if (offset + length > fileSize) {
      throw new RangeError('ELF structure extends past the end of the file')
    }
    const buffer = Buffer.alloc(length)
    fs.readSync(fd, buffer, 0, length, offset)

    return buffer
  }

  const ident = read(0, 16)
  if (ident.readUInt32BE(0) !== ELF_MAGIC) {
    return undefined
  }
  const is64 = ident[4] === 2
  const little = ident[5] === 1
  const u16 = (b: Buffer, o: number) => (little ? b.readUInt16LE(o) : b.readUInt16BE(o))
  const u32 = (b: Buffer, o: number) => (little ? b.readUInt32LE(o) : b.readUInt32BE(o))
  const address = (b: Buffer, o: number) =>
    is64 ? Number(little ? b.readBigUInt64LE(o) : b.readBigUInt64BE(o)) : u32(b, o)

  const header = read(0, is64 ? 64 : 52)
  const arch = ARCH_BY_MACHINE[u16(header, 18)]
  const tableOffset = address(header, is64 ? 0x28 : 0x20)
  const entrySize = u16(header, is64 ? 0x3a : 0x2e)
  const count = u16(header, is64 ? 0x3c : 0x30)
  const namesIndex = u16(header, is64 ? 0x3e : 0x32)
  if (tableOffset === 0 || count === 0) {
    return {arch, hasSymbols: false}
  }

  const table = read(tableOffset, count * entrySize)
  const sections = Array.from({length: count}, (_, i) => {
    const entry = table.subarray(i * entrySize, (i + 1) * entrySize)

    return {
      nameOffset: u32(entry, 0),
      offset: address(entry, is64 ? 0x18 : 0x10),
      size: address(entry, is64 ? 0x20 : 0x14),
      type: u32(entry, 4),
    }
  })
  const namesSection = sections[namesIndex]
  const names = namesSection ? read(namesSection.offset, namesSection.size) : Buffer.alloc(0)
  const nameOf = (nameOffset: number) => {
    const end = names.indexOf(0, nameOffset)

    return names.toString('latin1', nameOffset, end === -1 ? names.length : end)
  }

  let buildId: string | undefined
  let hasSymbols = false
  for (const section of sections) {
    const name = nameOf(section.nameOffset)
    if (section.type === SHT_SYMTAB || name === '.debug_info' || name === '.zdebug_info') {
      hasSymbols = true
    } else if (name === '.note.gnu.build-id') {
      buildId = parseBuildIdNote(read(section.offset, section.size), u32)
    }
  }

  return {arch, buildId, hasSymbols}
}

const align4 = (n: number) => Math.ceil(n / 4) * 4

const parseBuildIdNote = (notes: Buffer, u32: (b: Buffer, o: number) => number): string | undefined => {
  let position = 0
  while (position + 12 <= notes.length) {
    const nameSize = u32(notes, position)
    const descSize = u32(notes, position + 4)
    const type = u32(notes, position + 8)
    const nameStart = position + 12
    const descStart = nameStart + align4(nameSize)
    if (descStart + descSize > notes.length) {
      return undefined
    }
    if (type === NT_GNU_BUILD_ID && notes.toString('latin1', nameStart, nameStart + 3) === 'GNU') {
      return notes.toString('hex', descStart, descStart + descSize)
    }
    position = descStart + align4(descSize)
  }

  return undefined
}
