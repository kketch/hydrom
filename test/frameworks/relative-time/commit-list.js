// A hydrom component that uses GitHub's <relative-time> custom element, as
// github.com does for its timestamps. hydrom renders the component; the element
// renders its own shadow root. Nothing here is specific to the server or the browser.
export function CommitList(document, { commits, timeZone = 'UTC' }) {
  const zones = ['UTC', 'Asia/Tokyo'];
  let zone = timeZone;
  let updates = 0;

  const root = document.createElement('section');
  root.className = 'commits';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'zone';
  toggle.textContent = `Times in ${zone}`;

  const list = document.createElement('ul');
  const times = commits.map(commit => {
    const item = document.createElement('li');
    const message = document.createElement('span');
    message.className = 'message';
    message.textContent = commit.message;
    const time = document.createElement('relative-time');
    time.setAttribute('datetime', commit.date);
    time.setAttribute('format', 'datetime');
    time.setAttribute('weekday', '');
    time.setAttribute('year', 'numeric');
    time.setAttribute('month', 'long');
    time.setAttribute('day', 'numeric');
    time.setAttribute('time-zone', zone);
    item.append(message, time);
    list.append(item);
    return time;
  });

  const status = document.createElement('output');
  status.textContent = 'No updates yet';

  // The element's own event, listened to through hydrom (attached in the browser only).
  root.addEventListener('relative-time-updated', () => {
    status.textContent = `Updated ${++updates} times`;
  });
  toggle.addEventListener('click', () => {
    zone = zones[(zones.indexOf(zone) + 1) % zones.length];
    toggle.textContent = `Times in ${zone}`;
    for (const time of times) time.setAttribute('time-zone', zone);
  });

  root.append(toggle, list, status);
  return root;
}

export const sampleCommits = [
  { message: 'Support shadow DOM', date: '2026-12-24T23:30:00Z' },
  { message: 'Test with D3', date: '2026-12-24T08:15:00Z' },
  { message: 'First release', date: '2026-12-23T16:00:00Z' }
];
