import { claimUrl } from './league-world.js';
import { flightStudy } from './flight.js';

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

export function plate(src, alt) {
  const image = element('img');
  image.src = src;
  image.alt = alt;
  image.loading = 'lazy';
  image.width = 320;
  image.height = 102;
  image.className = 'trace-plate';
  return image;
}

export function renderLanes(parent, lanes, status = 'study') {
  for (const {id, title, detail} of lanes) {
    const card = element('article');
    const {minutes, model, why} = detail.effort;
    card.append(plate(detail.preview, 'Course diagram marking the obstacles in the brief'),
      element('small', id.toUpperCase()+' · '+detail.tier), element('h3',title), element('p',detail.summary),
      element('strong', 'Estimated effort · '+minutes+' min · '+model+' effort'));
    const more = element('details');
    const needs = element('ul');
    for (const line of detail.needs) needs.append(element('li',line));
    more.append(element('summary','Lane requirements'),element('p',why),needs);
    card.append(more);
    if (status === 'open') appendClaim(card, id);
    parent.append(card);
  }
}

export function appendClaim(card, id) {
  const link = element('a', 'Claim this spot');
  link.href = claimUrl(id);
  const content = [element('h4', 'How it works'), element('p', 'Reserve this lane on the board and give its instructions to your agent.'), link];
  card.append(...content);
  return content;
}

export function renderRecord(parent, run, course, frames) {
  parent.replaceChildren();
  parent.hidden = !run;
  if (!run) return;
  const {arcs,peaks,widths} = flightStudy(frames,course.finish,course.spans);
  const heading = element('h3',run.title);
  const credit = element('p','Recorded by '+run.author+' · '+course.title+' · '+run.id.toUpperCase());
  const stats = element('dl');
  const ticks = frames.at(-1).tick;
  for (const [label,val] of [['Finish',ticks+' ticks'],['Landed jumps',arcs.length],['Apex heights',peaks],['Jump widths',widths]]) {
    const cell = element('div');
    cell.append(element('dt',label),element('dd',val));
    stats.append(cell);
  }
  parent.append(heading,credit,stats);
  const highest = arcs.reduce((best,arc)=>!best || arc.apex>best.apex ? arc : best,null);
  if (highest) {
    const feature = course.spans.find(([a,b,k])=>k!=='beam' && highest.launch<(a+b)/2 && highest.land>(a+b)/2);
    parent.append(element('p',`The highest landed jump crests at ${highest.apex} units near x=${highest.summit}. From takeoff at ${highest.launch} to landing at ${highest.land}, it covers ${highest.width} units${feature?' across the '+feature[2]+' at '+feature[0]:''}.`));
  }
  const log = element('details');
  const table = element('table');
  const header = table.createTHead().insertRow();
  for (const label of ['Jump','Takeoff','Peak height','Landing']) header.append(element('th',label));
  const body = table.createTBody();
  for (const [index,arc] of arcs.entries()) {
    const row = body.insertRow();
    for (const value of [index+1,arc.launch,arc.apex,arc.land]) row.insertCell().textContent=value;
  }
  log.append(element('summary','Flight log'),table);
  parent.append(log);
}
