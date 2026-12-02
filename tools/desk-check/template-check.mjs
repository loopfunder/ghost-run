// The local entry point uses the same parser, base data and replay as CI.
import { join, basename } from 'node:path';
import { judgeFile, resultVerdict } from './run.mjs';

export async function runTemplateCheck({ text, itemId, path, root, publication = false }) {
  try {
    if (path !== `runs/${itemId}.json`) throw new Error('item id must match its slot path');
    const verdict = judgeFile(text, {
      itemId, publication,
      specsDir: join(root, 'desk', 'items'),
      existingDir: join(root, 'runs'),
      skipName: basename(path),
    });
    return resultVerdict(itemId, verdict);
  } catch (error) {
    return resultVerdict(itemId, { ok: false, reason: error.message });
  }
}
