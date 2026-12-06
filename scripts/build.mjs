import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { build } from 'esbuild';

const root = (path) => new URL(path, new URL('../', import.meta.url));
const text = (path) => readFile(root(path), 'utf8');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const pg = root('node_modules/@electric-sql/pglite/');
const source = new Map();
for (const folder of ['judge', 'search']) {
  for (const file of await readdir(root(`src/${folder}/`))) {
    source.set(`${folder}/${file}`, await text(`src/${folder}/${file}`));
  }
}

const judgeFile = 'index.html';
const pilotFile = '拨云见山-独立评审试点.html';
const legacyJudge = await text(judgeFile);
const legacyPilot = await text(pilotFile);
const assets = new Map();
for (const page of [legacyJudge, legacyPilot]) {
  for (const [uri, mime, encoded] of page.matchAll(/data:([a-z/+-]+);base64,([A-Za-z0-9+/=]+)/g)) {
    assets.set(`${mime},${digest(Buffer.from(encoded, 'base64')).slice(0, 16)}`, uri);
  }
}

function inlineAsset(text) {
  return text.replace(/@@ASSET\(([a-z/+-]+),([a-f0-9]{16})\.[a-z0-9]+\)@@/g, (_, mime, digest) => {
    const uri = assets.get(`${mime},${digest}`);
    assert.ok(uri, `Missing reviewed media ${mime}, ${digest}`);
    return uri;
  });
}

function injectText(template) {
  return template.replace(/@@TEXT\(([^)]+)\)@@/g, (_, name) => {
    assert.ok(source.has(name), `Missing source: ${name}`);
    return source.get(name);
  });
}

const searchHtml = inlineAsset(injectText(source.get('search/page.html')));
const votes = JSON.parse(source.get('judge/votes.json'));
const questions = JSON.parse(source.get('judge/question-bank.json'));
assert.deepEqual(Object.keys(votes).sort(), questions.map(([id]) => id).sort());
for (const [id, counts] of Object.entries(votes)) {
  assert.ok(Array.isArray(counts) && counts.length === 3, `Expected three vote counts: ${id}`);
  assert.ok(counts.every(n => Number.isInteger(n) && n >= 0), `Invalid vote counts: ${id}`);
  assert.equal(counts.reduce((total, count) => total + count, 0), 100, `Votes must sum to 100: ${id}`);
  assert.equal(counts.filter(count => count === Math.max(...counts)).length, 1, `Expected a unique majority: ${id}`);
}
const assembled = inlineAsset(injectText(source.get('judge/page.html')))
  .replace("'@@JSON(search/page.html)@@'", () => JSON.stringify(searchHtml).replaceAll('</', '<\\/'))
  .replace("'@@JSON(judge/votes.json)@@'", () => `{${Object.keys(votes).sort().map(id => `${JSON.stringify(id)}:${JSON.stringify(votes[id])}`).join(',')}}`);
assert.doesNotMatch(assembled, /@@(?:TEXT|ASSET|JSON)\(/);
const judgeHtml = assembled.replaceAll('\n', '\r\n');

function readPilotAsset(pattern) {
  const asset = legacyPilot.match(pattern)?.[1];
  assert.ok(asset, `Missing pilot release asset: ${pattern}`);
  return asset;
}

const [font, art, fontLicense] = [
  readPilotAsset(/@font-face\{font-family:"Ink Title";src:url\("(data:font\/woff2;base64,[A-Za-z0-9+/=]+)"\)/),
  readPilotAsset(/<figure class="pilot-art"[^>]*><img src="(data:image\/png;base64,[A-Za-z0-9+/=]+)"/),
  readPilotAsset(/<script type="text\/plain" id="ink-font-license">([\s\S]*?)<\/script>/),
];
const pilotSource = 'src/pilot/';
const migrations = (await readdir(root(`${pilotSource}migrations/`))).sort();
const sql = (await Promise.all(migrations.map((file) => text(`${pilotSource}migrations/${file}`)))).join('\n');
const input = {
  engine: await readFile(new URL('dist/pglite.wasm', pg)),
  initializer: await readFile(new URL('dist/initdb.wasm', pg)),
  fs: await readFile(new URL('dist/pglite.data', pg)),
  migration: Buffer.from(sql),
};
const payload = Object.fromEntries(Object.entries(input).map(([name, data]) => [name, gzipSync(data, { level: 9 }).toString('base64')]));
const { outputFiles } = await build({
  absWorkingDir: fileURLToPath(root('./')),
  entryPoints: [`${pilotSource}browser.mjs`], bundle: true, platform: 'browser',
  format: 'esm', target: 'es2022', external: ['node:*'], write: false, logLevel: 'warning',
  banner: { js: '/* Includes PGlite. See the bundled license below. */' },
});
const escapeScript = (content) => content.replace(/<\/script/gi, '<\\/script');
const pilotBundle = outputFiles[0].text.replace(/^\/\/ src\/pilot\/(browser|fixture|pilot|providers)\.mjs$/gm, '// $1.mjs');
const pgLicense = escapeScript(await readFile(new URL('LICENSE', pg), 'utf8'));
const pilotHtml = (await text(`${pilotSource}preview.html`))
  .replace('__INK_ART__', () => art)
  .replace('__INK_FONT__', () => font)
  .replace('__INK_LICENSE__', () => fontLicense)
  .replace('<script>/* BUNDLE */</script>', () =>
    `<script type="application/json" id="pglite-assets">${JSON.stringify(payload)}</script>\n` +
    `<script type="text/plain" id="pglite-license">${pgLicense}</script>\n` +
    `<script type="module">${escapeScript(pilotBundle)}</script>`);
assert.doesNotMatch(pilotHtml, /__INK_(?:ART|FONT|LICENSE)__|\/\* BUNDLE \*\//);

if (process.argv.includes('--check')) {
  assert.equal(digest(judgeHtml), digest(legacyJudge), 'Main build differs from the reviewed release');
  // Compare decompressed PGlite payloads separately so platform gzip headers do not affect verification.
  const unpack = (html) => html.match(/(<script type="application\/json" id="pglite-assets">)([^<]+)(<\/script>)/);
  const rebuiltPayload = JSON.parse(unpack(pilotHtml)[2]);
  const releasedPayload = JSON.parse(unpack(legacyPilot)[2]);
  for (const name of Object.keys(input)) {
    assert.equal(digest(gunzipSync(Buffer.from(rebuiltPayload[name], 'base64'))), digest(gunzipSync(Buffer.from(releasedPayload[name], 'base64'))), `Pilot payload differs: ${name}`);
  }
  const withoutPayload = (html) => html.replace(unpack(html)[0], '').replaceAll('\r\n', '\n');
  assert.equal(digest(withoutPayload(pilotHtml)), digest(withoutPayload(legacyPilot)), 'Pilot template or bundle differs from release');
  console.log(`Release verified: ${judgeFile} sha256 ${digest(judgeHtml)}; pilot source, bundle, and four unpacked payloads match.`);
}

await mkdir(root('dist/'), { recursive: true });
await Promise.all([[judgeFile, judgeHtml], [pilotFile, pilotHtml]].map(([file, content]) => writeFile(root(`dist/${file}`), content)));
console.log('Built both pages in dist/.');
