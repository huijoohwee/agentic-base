import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { build, transform, version } from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourceRoot = 'packages/views-react/src'
const outputRoot = path.join(root, 'packages/views-react/dist')
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const digest = value => createHash('sha256').update(value).digest('hex')
function readCentralProjection(id) {
  const cssPath = `${sourceRoot}/browser/${id}-profile.css`, pinPath = `${sourceRoot}/browser/${id}-profile.pin.json`
  const css = fs.readFileSync(path.join(root, cssPath)), pin = JSON.parse(fs.readFileSync(path.join(root, pinPath), 'utf8'))
  if (pin.schema !== 'agentic-design-system/consumer-pin/v1' || pin.profile?.id !== id
    || pin.profile.owner !== 'github.com/huijoohwee/agentic-design-system'
    || !/^[a-f0-9]{40}$/.test(pin.profile.sourceRevision ?? '') || !/^[a-f0-9]{40}$/.test(pin.profile.registryRevision ?? '')
    || !/^sha256:[a-f0-9]{64}$/.test(pin.profile.sourceSha256 ?? '')
    || `sha256:${digest(css)}` !== pin.profile.projectionSha256
    || !css.toString().includes('agentic-design-system') || !css.toString().includes(pin.profile.sourceSha256.slice(7))) {
    throw new Error(`${id} projection does not match its immutable Design System pin.`)
  }
  return { cssPath, pinPath, css }
}
const iconPath = `${sourceRoot}/controls/icons.json`, iconPinPath = `${sourceRoot}/controls/icons.pin.json`
const iconPin = JSON.parse(fs.readFileSync(path.join(root, iconPinPath), 'utf8'))
if (iconPin.owner !== 'github.com/huijoohwee/agentic-design-system' || !/^[a-f0-9]{40}$/.test(iconPin.revision)
  || iconPin.sha256 !== digest(fs.readFileSync(path.join(root, iconPath)))) throw new Error('Central icon library pin drift.')
const sharedUi = readCentralProjection('shared-ui'), baseProfile = readCentralProjection('base')
const centralBaseCss = new URL('./base-profile.css', import.meta.resolve('agentic-design-system/profile.css'))
if (!baseProfile.css.equals(fs.readFileSync(centralBaseCss))) {
  throw new Error('Base theme projection must match the pinned Design System package.')
}
// The shared viewer entry also offers these, and a bundler keeps the styles of components that nobody uses.
const unusedComponents = /agentic-design-system[/\\]packages[/\\]react-viewer[/\\]src[/\\](?:review-bar|slide-bar)\.tsx$/
const built = await build({
  absWorkingDir: root,
  entryPoints: [`${sourceRoot}/browser/index.ts`],
  outfile: 'browser-data-view.js',
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  // The consumer profile is already pinned and embedded below. Keep the chart's hover CSS.
  plugins: [{ name: 'existing-shared-profile', setup(plugin) {
    plugin.onLoad({ filter: /agentic-design-system[/\\]site[/\\]vendor[/\\]shared-ui-profile\.css$/ }, () => ({ contents: '', loader: 'css' }))
  } }, { name: 'unused-shared-components', setup(plugin) {
    plugin.onResolve({ filter: /^\.\/(?:review-bar|slide-bar)$/ }, async ({ path: target, importer, resolveDir, kind, pluginData }) => pluginData === 'resolved' ? undefined
      : { ...await plugin.resolve(target, { importer, resolveDir, kind, pluginData: 'resolved' }), sideEffects: false })
    plugin.onResolve({ filter: /\.css$/ }, ({ path: target, importer }) => unusedComponents.test(importer) ? { path: target, namespace: 'unused-style' } : undefined)
    plugin.onLoad({ filter: /./, namespace: 'unused-style' }, () => ({ contents: '', loader: 'css' }))
  } }],
  minify: true,
  alias: {
    react: path.join(root, 'node_modules/react'),
    'react-dom': path.join(root, 'node_modules/react-dom'),
  },
  legalComments: 'inline',
  treeShaking: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  metafile: true,
})
const js = built.outputFiles.find(file => file.path.endsWith('.js'))
const css = built.outputFiles.find(file => file.path.endsWith('.css'))
if (!js || !css || built.outputFiles.length !== 2) throw new Error('Expected dashboard JavaScript and hover CSS.')
const outputMetadata = Object.values(built.metafile.outputs).find(output => output.entryPoint === `${sourceRoot}/browser/index.ts`)
if (!outputMetadata || outputMetadata.imports.length) throw new Error('Browser artifact must contain no external imports.')
const styled = Object.entries(outputMetadata.inputs).find(([file, input]) => unusedComponents.test(file) && input.bytesInOutput > 0)
if (styled) throw new Error(`${styled[0]} is used now, so its styles belong in the data view.`)
const dropdown = await build({ absWorkingDir: root, entryPoints: [fileURLToPath(import.meta.resolve('agentic-design-system/dropdown/native'))], bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2022', minify: true, metafile: true })
if (dropdown.outputFiles.length !== 1 || Object.values(dropdown.metafile.outputs).some(output => output.imports.length)) throw new Error('Dropdown browser artifact must be self-contained.')
const inputRows = [...Object.keys(built.metafile.inputs), ...Object.keys(dropdown.metafile.inputs)]
  .filter(relative => relative.startsWith(`${sourceRoot}/`) || relative.startsWith('src/'))
  .concat(iconPath, iconPinPath, `${sourceRoot}/browser/browserDataView.css`, sharedUi.cssPath, sharedUi.pinPath, baseProfile.cssPath, baseProfile.pinPath)
  .filter((relative, index, inputs) => inputs.indexOf(relative) === index)
  .sort()
  .map(relative => {
    const bytes = fs.readFileSync(path.join(root, relative))
    return { path: relative, bytes: bytes.length, sha256: digest(bytes) }
  })
// Retain redistributable notices for every third-party package contributing executable bytes.
const packages = new Set(Object.entries(outputMetadata.inputs).filter(([, input]) => input.bytesInOutput > 0)
  .map(([file]) => file.match(/(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean))
const notices = [...packages].sort().map(name => {
  const dir = path.join(root, 'node_modules', name)
  const file = fs.readdirSync(dir).find(file => /^LICEN[SC]E(?:\.md|\.txt)?$/i.test(file))
  if (!file) throw new Error('Missing package license: ' + name)
  return name + '\n' + fs.readFileSync(path.join(dir, file), 'utf8').replaceAll('*/', '* /')
}).join('\n')
const files = new Map([
  ['browser-data-view.js', Buffer.concat([js.contents, Buffer.from('\n/*!\n' + notices + '\n*/\n')])],
  ['dropdown-menus.js', dropdown.outputFiles[0].contents],
  ['browser-data-view.css', Buffer.concat([
    sharedUi.css,
    baseProfile.css,
    css.contents,
    Buffer.from('\n'),
    Buffer.from((await transform(fs.readFileSync(path.join(root, `${sourceRoot}/browser/browserDataView.css`), 'utf8'), {
      loader: 'css', minifyWhitespace: true, legalComments: 'inline',
    })).code),
  ])],
])
for (const [name, bytes] of files) {
  if (!bytes.length || bytes.length >= 500000) throw new Error(`${name} exceeds the 500 kB artifact cap.`)
}
const manifest = {
  schema: 'agentic-base/browser-data-view-artifact/v1',
  package: '@agentic-base/views-react',
  sourceContract: 'agentic-base/browser-data-view/v1',
  bundle: {
    esbuild: version,
    react: packageJson.devDependencies.react,
    reactDom: packageJson.devDependencies['react-dom'],
    format: 'esm',
    target: 'es2022',
    offline: true,
  },
  inputs: inputRows,
  outputs: [...files].map(([name, bytes]) => ({ path: name, bytes: bytes.length, sha256: digest(bytes) })),
}
files.set('browser-data-view.manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`))
const check = process.argv.includes('--check')
if (!check && !process.argv.includes('--write')) throw new Error('Use --write or --check.')
if (check) {
  for (const [name, expected] of files) {
    const target = path.join(outputRoot, name)
    const actual = fs.existsSync(target) ? fs.readFileSync(target) : Buffer.alloc(0)
    if (!actual.equals(expected)) {
      let offset = 0
      while (offset < actual.length && offset < expected.length && actual[offset] === expected[offset]) offset += 1
      throw new Error(`${name} is stale at byte ${offset}; tracked sha256=${digest(actual)}; generated sha256=${digest(expected)}; run npm run build:browser-data-view.`)
    }
  }
} else {
  fs.mkdirSync(outputRoot, { recursive: true })
  for (const [name, bytes] of files) fs.writeFileSync(path.join(outputRoot, name), bytes)
}
console.log(JSON.stringify({ ok: true, mode: check ? 'check' : 'write', files: [...files].map(([name, bytes]) => ({ name, bytes: bytes.length })) }))
