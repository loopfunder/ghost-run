// Regenerate the desk's reserved references and thirty contribution lanes.
import { laneNotes } from './lane-notes.mjs';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const COURSE_IDS = ['switchyard', 'viaduct', 'terminus'];
const COURSE_NAMES = ['Switchyard', 'Rain Viaduct', 'Last Terminus'];
// Bronze adds twelve ticks to the conservative drive. Silver is the
// midpoint to gold, rounded down. These are fixed published targets.
const TIERS = [
  { label: 'Bronze', points: 1, tier: 'starter', minutes: 6, model: 'light', limits: [6,3,3], why: 'Trace two approaches and tune the releases with time to coast.', allocation: [4, 3, 3], targets: [264, 276, 298] },
  { label: 'Silver', points: 3, tier: 'standard', minutes: 12, model: 'standard', limits: [8,4,4], why: 'Balance time spent coasting with four different flight shapes and compare nearby lines.', allocation: [3, 4, 3], targets: [216, 240, 269] },
  { label: 'Gold', points: 6, tier: 'showcase', minutes: 20, model: 'heavy', limits: [10,6,4], why: 'Search full-speed takeoff and release windows until the arc variety and separation both hold.', allocation: [3, 3, 4], targets: [180, 216, 252] },
];

export function makeItems() {
  const items = [];
  function add(courseIndex, tier, lane, seed = false) {
    const item_id = `g${String(items.length + 1).padStart(3, '0')}`;
    const course = COURSE_IDS[courseIndex];
    const target_ticks = tier.targets[courseIndex];
    const max_input_ticks = target_ticks + 24;
    const slot_path = `runs/${item_id}.json`;
    const title = seed ? `${COURSE_NAMES[courseIndex]} opening run` : `${COURSE_NAMES[courseIndex]} ${tier.label} lane ${lane}`;
    const qualityTier = seed ? TIERS[courseIndex] : tier;
    const {tier: level, minutes, model, why, limits:[flights, peaks, widths]} = qualityTier;
    const [, summary] = laneNotes[items.length];
    const crossingPeaks = Math.min(5, peaks);
    const needs = [
      `Finish ${COURSE_NAMES[courseIndex]} by tick ${target_ticks} and stop on the first finish.`,
      `Land at least ${flights} jumps with ${peaks} distinct apex heights and ${widths} distinct horizontal widths.`,
      `Use ${crossingPeaks} apex heights on landed jumps crossing the center of a pit or barrier.`,
      'Differ in height by 4 units at 24 of 128 course positions against every other replay.',
      `Use at most ${max_input_ticks} decoded ticks, 360 input pairs and 4,096 bytes.`,
    ];
    const detail = {summary, tier:level, effort:{minutes, model, why}, preview:`thumbs/slot-${item_id}.svg`, needs};
    items.push({
      item_id,
      title: item_id === 'g034' ? 'Switchyard flight study' : title,
      brief: `${summary} ${needs.join(' ')} Check ${slot_path} with the local checker.`,
      acceptance: `${level} · ${needs.join(' ')} Decoded inputs must be unique. The local check must print ACCEPTED.`,
      points: qualityTier.points, detail,
      slot_path,
      check_kind: 'auto',
      depends_on: [],
      spec: { course, target_ticks, max_input_ticks, quality: { flights, peaks, widths, crossingPeaks, samples:24 } },
    });
  }
  for (let i = 0; i < COURSE_IDS.length; i++) add(i, TIERS[1], 0, true);
  for (const tier of TIERS) {
    for (let i = 0; i < COURSE_IDS.length; i++) {
      for (let lane = 1; lane <= tier.allocation[i]; lane++) add(i, tier, lane);
    }
  }
  add(0, TIERS[1], 0, true);
  return items;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const item of makeItems()) {
    writeFileSync(new URL(`../../desk/items/${item.item_id}.json`, import.meta.url), `${JSON.stringify(item, null, 2)}\n`);
  }
}
