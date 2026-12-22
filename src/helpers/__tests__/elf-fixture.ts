/** Builds a minimal little-endian ELF file with the sections the CLI looks at. */
export const buildElf = ({
  buildId,
  is64 = true,
  machine,
  symbols = true,
}: {
  buildId?: string
  is64?: boolean
  machine: number
  symbols?: boolean
}): Buffer => {
  const sections: {content: Buffer; name: string; type: number}[] = [{content: Buffer.alloc(0), name: '', type: 0}]
  if (buildId) {
    const id = Buffer.from(buildId, 'hex')
    const note = Buffer.alloc(16)
    note.writeUInt32LE(4, 0)
    note.writeUInt32LE(id.length, 4)
    note.writeUInt32LE(3, 8)
    note.write('GNU\0', 12, 'latin1')
    sections.push({content: Buffer.concat([note, id]), name: '.note.gnu.build-id', type: 7})
  }
  if (symbols) {
    sections.push({content: Buffer.alloc(24), name: '.symtab', type: 2})
  }
  sections.push({content: Buffer.alloc(0), name: '.shstrtab', type: 3})

  const nameOffsets: number[] = []
  let names = ''
  for (const section of sections) {
    nameOffsets.push(names.length)
    names += `${section.name}\0`
  }
  sections[sections.length - 1].content = Buffer.from(names, 'latin1')

  const headerSize = is64 ? 64 : 52
  const entrySize = is64 ? 64 : 40
  const table = Buffer.alloc(entrySize * sections.length)
  let offset = headerSize
  sections.forEach((section, i) => {
    const entry = i * entrySize
    table.writeUInt32LE(nameOffsets[i], entry)
    table.writeUInt32LE(section.type, entry + 4)
    if (is64) {
      table.writeBigUInt64LE(BigInt(offset), entry + 0x18)
      table.writeBigUInt64LE(BigInt(section.content.length), entry + 0x20)
    } else {
      table.writeUInt32LE(offset, entry + 0x10)
      table.writeUInt32LE(section.content.length, entry + 0x14)
    }
    offset += section.content.length
  })

  const header = Buffer.alloc(headerSize)
  header.writeUInt32BE(0x7f454c46, 0)
  header[4] = is64 ? 2 : 1
  header[5] = 1
  header.writeUInt16LE(machine, 18)
  if (is64) {
    header.writeBigUInt64LE(BigInt(offset), 0x28)
  } else {
    header.writeUInt32LE(offset, 0x20)
  }
  header.writeUInt16LE(entrySize, is64 ? 0x3a : 0x2e)
  header.writeUInt16LE(sections.length, is64 ? 0x3c : 0x30)
  header.writeUInt16LE(sections.length - 1, is64 ? 0x3e : 0x32)

  return Buffer.concat([header, ...sections.map((s) => s.content), table])
}

export const MACHINE = {arm: 40, arm64: 183, riscv: 243, x64: 62, x86: 3}
