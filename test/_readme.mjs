import { document } from './frameworks/relative-time/server-dom.js';
import { renderToString } from 'hydrom';
function CommitList(document, { commits, timeZone }) {
  const list = document.createElement('ul');
  const times = commits.map(commit => {
    const item = document.createElement('li');
    const time = document.createElement('relative-time');
    time.setAttribute('datetime', commit.date);
    time.setAttribute('time-zone', timeZone);
    item.append(time);
    list.append(item);
    return time;
  });
  list.addEventListener('relative-time-updated', () => { /* the element's own event */ });
  return list;
}

console.log(renderToString(CommitList, { document, props: { commits: [{ date: '2026-12-24T23:30:00Z' }], timeZone: 'Asia/Tokyo' } }));
