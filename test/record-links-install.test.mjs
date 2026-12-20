import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('a headless consumer can install the published record links offline', t => {
  const directory = mkdtempSync(join(tmpdir(), 'base-install-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = fileURLToPath(new URL('../', import.meta.url));
  const npm = (args, cwd) => execFileSync('npm', args, { cwd, encoding: 'utf8' });
  const [archive] = JSON.parse(npm(['pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', directory], root));
  const consumer = join(directory, 'consumer');
  mkdirSync(consumer);
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({ private: true }));
  npm(['install', '--offline', '--ignore-scripts', '--no-fund', '--no-audit', join(directory, archive.filename)], consumer);
  const lock = JSON.parse(readFileSync(join(consumer, 'package-lock.json'), 'utf8'));
  assert.deepEqual(Object.keys(lock.packages).sort(), ['', 'node_modules/@agentic-base/views-react']);
  const output = execFileSync(process.execPath, ['--input-type=module', '-e',
    "import {createRecordRelation,createRecordLinkCodec} from '@agentic-base/views-react/record-links';" +
    `const sites=createRecordRelation({sources:['kiosk'],targets:['centre','remote'],links:[{source:'kiosk',target:'centre'}]});
    const access=createRecordRelation({sources:['centre','remote'],targets:['007','7'],links:[{source:'centre',target:'007'}]});
    const stop=access.from(sites.from('kiosk')[0].target)[0].target;
    const links=createRecordLinkCodec({fragment:'transit',views:[{view:'reach',record:'from',filters:['minutes','at']}]});
    const url=links.href({view:'reach',record:stop,filters:{minutes:'30',at:'08:10'}});
    const parsed=links.parse(url);
    console.log(JSON.stringify([parsed.record,parsed.filters.at,parsed.filters.minutes,access.from('remote').length,
      sites.to(access.to(stop)[0].source)[0].source,access.to('7').length]));`], { cwd: consumer, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(output), ['007','08:10','30',0,'kiosk',0]);
});
