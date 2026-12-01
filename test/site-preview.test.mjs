import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import test from 'node:test';

test('the static share card includes a small local image and accessible description', () => {
  const page = new URL('../index.html', import.meta.url);
  const html = readFileSync(page, 'utf8');
  const image = html.match(/<meta property="og:image" content="(\.\/src\/[^"]+)"/);
  assert.ok(image, 'the share image is present before JavaScript runs');
  assert.ok(statSync(new URL(image[1], page)).size <= 200_000);
  assert.match(html, /property="og:image:alt" content="[^"]+"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
});
