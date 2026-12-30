import fs from 'fs'
import os from 'os'
import path from 'path'

import {Cli} from 'clipanion/lib/advanced'

import {MarkMiniprogramCommand} from '../mark'
import {markWxml} from '../markWxml'

const runCLI = async (args: string[]) => {
  const cli = new Cli()
  cli.register(MarkMiniprogramCommand)

  let stdout = ''
  let stderr = ''
  const context = {
    stdin: process.stdin,
    stdout: {
      write: (chunk: string) => {
        stdout += chunk

        return true
      },
    },
    stderr: {
      write: (chunk: string) => {
        stderr += chunk

        return true
      },
    },
  } as any
  const code = await cli.run(args, context)

  return {code, stdout, stderr}
}

const createTempProject = (files: Record<string, string>) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flashcat-cli-mp-'))
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel)
    fs.mkdirSync(path.dirname(full), {recursive: true})
    fs.writeFileSync(full, content, 'utf8')
  }

  return dir
}

describe('MarkMiniprogramCommand', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, {recursive: true, force: true})
    }
  })

  test('marks wxml under pages, components, and miniprogram_npm while skipping node_modules and dotfiles', async () => {
    const dir = createTempProject({
      'pages/home/index.wxml': '<view><t-button theme="primary">\n  Submit\n</t-button><cover-view>Pin</cover-view></view>',
      'miniprogram_npm/ui/btn.wxml': '<button><slot/></button>',
      'node_modules/pkg/ignored.wxml': '<view>Skip</view>',
      '.hidden/ignored.wxml': '<view>Skip</view>',
      'pages/home/index.js': 'Page({})',
    })
    tempDirs.push(dir)

    const first = await runCLI(['miniprogram', 'mark', dir])
    expect(first.code).toBe(0)
    expect(first.stdout).toContain('Marked 2 of 2 .wxml file(s)')

    const home = fs.readFileSync(path.join(dir, 'pages/home/index.wxml'), 'utf8')
    expect(home).toContain('capture-bind:tap="__fcReplayTap"')
    expect(home).toMatch(/<t-button theme="primary" class="fc-r" data-fci="[0-9a-f]+-1"><text class="fc-r" data-fci="[0-9a-f]+-2" data-fct="Submit">Submit<\/text><\/t-button>/)
    expect(home).toMatch(/<cover-view class="fc-r" data-fci="[0-9a-f]+-3" data-fct="Pin">Pin<\/cover-view>/)

    expect(fs.readFileSync(path.join(dir, 'miniprogram_npm/ui/btn.wxml'), 'utf8')).toContain('data-fci=')
    expect(fs.readFileSync(path.join(dir, 'node_modules/pkg/ignored.wxml'), 'utf8')).not.toContain('data-fci=')
    expect(fs.readFileSync(path.join(dir, '.hidden/ignored.wxml'), 'utf8')).not.toContain('data-fci=')

    // Second run is idempotent
    const second = await runCLI(['miniprogram', 'mark', dir])
    expect(second.code).toBe(0)
    expect(second.stdout).toContain('Marked 0 of 2 .wxml file(s)')
  })

  test('respects --pages, --exclude, --dry-run, and --quiet', async () => {
    const dir = createTempProject({
      'pages/home/index.wxml': '<view>Home</view>',
      'pages/homepage/index.wxml': '<view>Homepage</view>',
      'pages/about/index.wxml': '<view>About</view>',
      'pages/home/skip.wxml': '<view>Skip</view>',
    })
    tempDirs.push(dir)

    const dry = await runCLI([
      'miniprogram',
      'mark',
      dir,
      '--pages',
      'pages/home',
      '--exclude',
      'pages/home/skip',
      '--dry-run',
    ])
    expect(dry.code).toBe(0)
    expect(dry.stdout).toContain('[DRYRUN] would mark 1 of 1 .wxml file(s)')
    expect(fs.readFileSync(path.join(dir, 'pages/home/index.wxml'), 'utf8')).not.toContain('data-fci=')

    const quiet = await runCLI([
      'miniprogram',
      'mark',
      dir,
      '--pages',
      'pages/home',
      '--exclude',
      'pages/home/skip',
      '--quiet',
    ])
    expect(quiet.code).toBe(0)
    expect(quiet.stdout).toBe('')
    expect(fs.readFileSync(path.join(dir, 'pages/home/index.wxml'), 'utf8')).toContain('data-fci=')
    expect(fs.readFileSync(path.join(dir, 'pages/homepage/index.wxml'), 'utf8')).not.toContain('data-fci=')
    expect(fs.readFileSync(path.join(dir, 'pages/about/index.wxml'), 'utf8')).not.toContain('data-fci=')
    expect(fs.readFileSync(path.join(dir, 'pages/home/skip.wxml'), 'utf8')).not.toContain('data-fci=')
  })

  test('uses built-in marker by default and only loads local SDK when --use-project-sdk is passed', async () => {
    const dir = createTempProject({
      'package.json': '{"name":"demo-mp"}',
      'node_modules/@flashcatcloud/miniprogram-session-replay/bin/markWxml.js':
        'module.exports = { markWxml: (src) => src.replace("<view>", "<view data-fci=\\"local-0\\">") }',
      'pages/index/index.wxml': '<view>Hi</view>',
    })
    tempDirs.push(dir)

    // Default run (including --dry-run) must NOT execute code from the target directory.
    const dryDefault = await runCLI(['miniprogram', 'mark', dir, '--dry-run'])
    expect(dryDefault.code).toBe(0)
    expect(fs.readFileSync(path.join(dir, 'pages/index/index.wxml'), 'utf8')).toBe('<view>Hi</view>')

    // Opting in via --use-project-sdk loads the local project SDK marker.
    const optedIn = await runCLI(['miniprogram', 'mark', dir, '--use-project-sdk'])
    expect(optedIn.code).toBe(0)
    expect(fs.readFileSync(path.join(dir, 'pages/index/index.wxml'), 'utf8')).toBe(
      '<view data-fci="local-0">Hi</view>'
    )
  })

  test('fails explicitly when --use-project-sdk encounters a broken local SDK export', async () => {
    const dir = createTempProject({
      'package.json': '{"name":"broken-mp"}',
      'node_modules/@flashcatcloud/miniprogram-session-replay/bin/markWxml.js': 'module.exports = {}',
      'pages/index/index.wxml': '<view>Hi</view>',
    })
    tempDirs.push(dir)

    const res = await runCLI(['miniprogram', 'mark', dir, '--use-project-sdk'])
    expect(res.code).toBe(1)
    expect(res.stderr).toContain('Invalid export')
  })

  test('returns non-zero exit code when directory does not exist or is a file', async () => {
    const missing = await runCLI(['miniprogram', 'mark', '/nonexistent/flashcat-mp-dir'])
    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('Directory not found')

    const dir = createTempProject({'file.txt': 'hello'})
    tempDirs.push(dir)
    const notDir = await runCLI(['miniprogram', 'mark', path.join(dir, 'file.txt')])
    expect(notDir.code).toBe(1)
    expect(notDir.stderr).toContain('Not a directory')
  })

  test('markWxml handles scroll-view nesting and quotes inside expressions', () => {
    const input =
      '<scroll-view><scroll-view><view>{{ok ? "a" : \'b\'}}</view></scroll-view></scroll-view>'
    const marked = markWxml(input, 'pages/list/index.wxml')
    expect(marked).toContain('mark:fcsv=')
    expect(marked).toContain('data-fcp=')
    expect(marked).toContain('data-fct="{{ok ? \'a\' : \'b\'}}"')
  })

  test('markWxml promotes unattributed text-only <block> (Taro text template) to marked <text>', () => {
    const input =
      '<template name="tmpl_0_9"><block>{{i.v}}</block></template><block wx:if="{{ok}}"><view>Hi</view></block><cover-view><block>Overlay</block></cover-view><view><block>\n  Trimmed\n</block></view>'
    const marked = markWxml(input, 'base.wxml')
    expect(marked).toMatch(
      /<template name="tmpl_0_9"><text class="fc-r" data-fci="[0-9a-f]+-0" data-fct="\{\{i\.v\}\}">\{\{i\.v\}\}<\/text><\/template>/
    )
    expect(marked).toContain('<block wx:if="{{ok}}">')
    expect(marked).toContain('<cover-view class="fc-r"')
    expect(marked).not.toContain('<cover-view><text')
    expect(marked).toMatch(/<text class="fc-r" data-fci="[0-9a-f]+-\d+" data-fct="Trimmed">/)
    expect(markWxml(marked, 'base.wxml')).toBe(marked)
  })

  test('markWxml handles nested mustache braces, preserves expression spaces, ignores comment markers, and treats swiper-item as built-in', () => {
    const input = [
      '<!-- data-fci= is injected during build -->',
      '<view>{{ {a: {b: 1}}.a.b > 0 ? "ok" : "no" }}</view>',
      '<view>{{dict[\'a  b\']}}</view>',
      '<swiper-item>Slide 1</swiper-item>',
      '<cover-view><custom-badge>3</custom-badge></cover-view>',
    ].join('')
    const marked = markWxml(input, 'pages/edge/index.wxml')
    expect(marked).toMatch(/<view class="fc-r" data-fci="[0-9a-f]+-0"/)
    expect(marked).toContain("data-fct=\"{{dict['a  b']}}\"")
    expect(marked).toMatch(
      /<swiper-item class="fc-r" data-fci="[0-9a-f]+-2"[^>]*data-fct="Slide 1">Slide 1<\/swiper-item>/
    )
    expect(marked).not.toMatch(/<swiper-item[^>]*><text/)
    expect(marked).not.toMatch(/<cover-view[^>]*>.*<text/)
  })
})
