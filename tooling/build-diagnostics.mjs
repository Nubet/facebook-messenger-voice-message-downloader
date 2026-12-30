import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const browser = process.argv[2]
if (!['chrome', 'firefox'].includes(browser)) throw new Error('Choose chrome or firefox.')
const cli = fileURLToPath(new URL('../node_modules/extension/bin/extension.cjs', import.meta.url))
const result = spawnSync(process.execPath, [cli, 'build', '--browser', browser], {
  stdio: 'inherit',
  env: {...process.env, FVM_DIAGNOSTICS: '1'},
})
process.exit(result.status ?? 1)
