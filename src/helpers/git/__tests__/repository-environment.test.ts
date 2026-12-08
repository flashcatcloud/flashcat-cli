import childProcess from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'

import {newSimpleGit as newGitMetadataSimpleGit} from '../../../commands/git-metadata/git'
import {GIT_REPOSITORY_URL, GIT_SHA} from '../../tags'
import {newSimpleGit} from '../format-git-sourcemaps-data'
import {getGitMetadata} from '../format-git-span-data'

describe('Git repository environment', () => {
  test.each([
    ['sourcemaps', newSimpleGit],
    ['git-metadata', newGitMetadataSimpleGit],
  ])('%s finds the repository through inherited GIT_DIR and GIT_WORK_TREE', async (_, createGit) => {
    const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flashcat-cli-git-env-')))
    const workTree = path.join(directory, 'work-tree')
    const gitDir = path.join(directory, 'git-dir')
    const cwd = path.join(directory, 'elsewhere')
    const originalEnv = process.env

    try {
      // Isolate the fixture from Git variables inherited from CI.
      const env = Object.fromEntries(Object.entries(originalEnv).filter(([key]) => !key.startsWith('GIT_')))
      const repositoryEnv = {...env, HOME: directory, GIT_DIR: gitDir, GIT_WORK_TREE: workTree}
      fs.mkdirSync(workTree)
      fs.mkdirSync(cwd)
      childProcess.execFileSync('git', ['init', '--quiet'], {cwd: workTree, env: repositoryEnv})
      fs.writeFileSync(path.join(workTree, 'tracked.txt'), 'tracked file\n')
      childProcess.execFileSync('git', ['add', 'tracked.txt'], {cwd: workTree, env: repositoryEnv})
      childProcess.execFileSync(
        'git',
        ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '-m', 'Test commit'],
        {cwd: workTree, env: repositoryEnv}
      )
      const repositoryURL = 'https://github.com/example/repository.git'
      childProcess.execFileSync('git', ['remote', 'add', 'origin', repositoryURL], {cwd: workTree, env: repositoryEnv})
      const hash = childProcess
        .execFileSync('git', ['rev-parse', 'HEAD'], {cwd: workTree, env: repositoryEnv, encoding: 'utf8'})
        .trim()

      // The working directory is outside the work tree: only the environment points at the repository.
      process.env = repositoryEnv
      jest.spyOn(process, 'cwd').mockReturnValue(cwd)
      // Spawned processes otherwise inherit Node's environment rather than the patched process.env.
      const spawn = childProcess.spawn
      jest
        .spyOn(childProcess, 'spawn')
        .mockImplementation((command, args, options) => spawn(command, args, {...options, env: options?.env ?? process.env}))

      const git = await createGit()

      await expect(git.raw(['ls-files'])).resolves.toBe('tracked.txt\n')
      await expect(getGitMetadata()).resolves.toMatchObject({
        [GIT_SHA]: hash,
        [GIT_REPOSITORY_URL]: repositoryURL,
      })
    } finally {
      process.env = originalEnv
      jest.restoreAllMocks()
      fs.rmSync(directory, {recursive: true, force: true})
    }
  })
})
