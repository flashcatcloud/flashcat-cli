import fs from 'fs'
import os from 'os'
import path from 'path'

import {CommandClass} from 'clipanion'
import {Cli} from 'clipanion/lib/advanced'

import {UploadStatus, upload} from '../upload'

/** Writes `files` (relative path -> content) into a new temporary directory. */
export const createFixture = (files: Record<string, Buffer | string>) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flashcat-symbols-'))
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name)
    fs.mkdirSync(path.dirname(file), {recursive: true})
    fs.writeFileSync(file, content)
  }

  return dir
}

const createStream = () => {
  let output = ''

  return {
    toString: () => output,
    write: (input: string) => {
      output += input
    },
  }
}

export const runCommand = async (command: CommandClass, args: string[]) => {
  const cli = new Cli()
  cli.register(command)
  const context = {stderr: createStream(), stdout: createStream()}
  const code = await cli.run(args, context as any)

  return {code, stderr: context.stderr.toString(), stdout: context.stdout.toString()}
}

/** Makes the mocked `upload` succeed and returns the uploads it receives, as event + file paths. */
export const captureUploads = (status = UploadStatus.Success) => {
  const uploads: {event: any; files: Record<string, string>}[] = []
  ;(upload as jest.MockedFunction<typeof upload>).mockImplementation(() => async (payload) => {
    const files: Record<string, string> = {}
    let event: any
    payload.content.forEach((value, key) => {
      if (value.type === 'file') {
        files[key] = value.path
      } else {
        event = JSON.parse(value.value)
      }
    })
    uploads.push({event, files})

    return status
  })

  return uploads
}
