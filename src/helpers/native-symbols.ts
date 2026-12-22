import fs from 'fs'
import path from 'path'

import {glob} from 'glob'

import {readElfInfo} from './elf'
import {InvalidConfigurationError} from './errors'

export interface NativeSymbolFile {
  arch: string
  buildId: string
  libName: string
  path: string
}

/** Lists the files matching `pattern` under `basePath`, in a stable order. `basePath` may also be a single file. */
export const findFiles = (basePath: string, pattern: string): string[] => {
  if (!fs.existsSync(basePath)) {
    throw new InvalidConfigurationError(`${path.resolve(basePath)} does not exist.`)
  }
  if (fs.statSync(basePath).isFile()) {
    return [basePath]
  }

  return glob
    .sync(pattern, {cwd: basePath, nodir: true})
    .sort()
    .map((file) => path.join(basePath, file))
}

/**
 * Finds the native libraries usable for symbolication: unstripped, with a GNU build-id.
 *
 * Everything is read from the libraries themselves rather than from their directory names, so
 * files copied out of the build tree work as well as the build tree itself. The same library is
 * usually present several times in a build directory; copies are uploaded once.
 */
export const collectNativeSymbols = (basePath: string, onSkip: (message: string) => void): NativeSymbolFile[] => {
  const found = new Map<string, NativeSymbolFile>()
  const stripped: {buildId?: string; key: string; path: string}[] = []

  for (const file of findFiles(basePath, '**/*.so')) {
    if (!fs.existsSync(file)) {
      onSkip(`Skipping ${file}: it is a broken symbolic link.`)
      continue
    }
    const info = readElfInfo(file)
    if (!info) {
      onSkip(`Skipping ${file}: not an ELF library.`)
      continue
    }
    if (!info.arch) {
      onSkip(`Skipping ${file}: unsupported architecture (expected arm, arm64, x86 or x64).`)
      continue
    }
    const libName = path.basename(file)
    const key = `${info.arch}/${libName}`
    if (!info.hasSymbols) {
      stripped.push({buildId: info.buildId, key, path: file})
      continue
    }
    if (!info.buildId) {
      onSkip(`Skipping ${file}: it has no GNU build-id. Link it with -Wl,--build-id.`)
      continue
    }

    const existing = found.get(key)
    if (existing && existing.buildId !== info.buildId) {
      throw differentBuildsError(existing, file)
    }
    if (!existing) {
      found.set(key, {arch: info.arch, buildId: info.buildId, libName, path: file})
    }
  }

  // Build directories hold stripped copies next to the originals. One from another build means the
  // symbols are not those of the library that ships.
  for (const copy of stripped) {
    const original = found.get(copy.key)
    if (!original) {
      onSkip(`Skipping ${copy.path}: it is stripped and has no symbols.`)
    } else if (copy.buildId && copy.buildId !== original.buildId) {
      throw differentBuildsError(original, copy.path)
    }
  }

  return [...found.values()]
}

// Crashes are matched on the arch and library name, so picking one would risk resolving them
// against the wrong build.
const differentBuildsError = (library: NativeSymbolFile, otherPath: string) =>
  new InvalidConfigurationError(
    `Found two different builds of ${library.libName} (${library.arch}):\n  ${library.path}\n  ${otherPath}\n` +
      'Point at a directory that only contains the release you ship.'
  )
