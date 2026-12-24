// An ordinary D3 chart: scales, axes, a keyed data join and event handlers.
// Nothing in it is specific to hydrom except its signature: hydrom hands it a
// document and it returns the root element. The same file renders on the server
// and hydrates in the browser.
import * as d3 from 'd3';

export function BarChart(document, { data, width = 480, height = 240 }) {
  const margin = { top: 10, right: 10, bottom: 30, left: 40 };
  const root = document.createElement('figure');
  root.className = 'bar-chart';

  const figure = d3.select(root);
  const svg = figure.append('svg')
    .attr('viewBox', `0 0 ${width} ${height}`)
    .attr('width', width)
    .attr('height', height);

  const x = d3.scaleBand().range([margin.left, width - margin.right]).padding(0.1);
  const y = d3.scaleLinear()
    .domain([0, d3.max(data, d => d.value)]).nice()
    .range([height - margin.bottom, margin.top]);

  const xAxis = svg.append('g')
    .attr('class', 'x-axis')
    .attr('transform', `translate(0,${height - margin.bottom})`);
  svg.append('g')
    .attr('class', 'y-axis')
    .attr('transform', `translate(${margin.left},0)`)
    .call(d3.axisLeft(y).ticks(5));
  const bars = svg.append('g').attr('class', 'bars');

  const caption = figure.append('figcaption').text('Click a bar');
  const sort = figure.append('button').attr('type', 'button').text('Sort by value');
  const hover = figure.append('output').attr('class', 'hover');

  // d3.pointer needs real layout (getScreenCTM), so this only does anything in a
  // browser, after hydration. On the server the listener is never attached.
  svg
    .on('pointermove', event => {
      const [px] = d3.pointer(event);
      hover.text(x.domain().find(name => px >= x(name) && px < x(name) + x.bandwidth()) ?? '');
    })
    .on('pointerleave', () => hover.text(''));

  let order = data.slice();
  let selected = null;

  function update() {
    x.domain(order.map(d => d.name));
    xAxis.call(d3.axisBottom(x));
    // Keyed join: after hydration D3 finds the server's <rect>s by their data
    // and moves them, instead of creating new ones.
    bars.selectAll('rect')
      .data(order, d => d.name)
      .join('rect')
      .attr('x', d => x(d.name))
      .attr('y', d => y(d.value))
      .attr('width', x.bandwidth())
      .attr('height', d => y(0) - y(d.value))
      .attr('aria-label', d => `${d.name}: ${d.value}`)
      .attr('class', d => d.name === selected ? 'selected' : null)
      .on('click', (_event, d) => {
        selected = d.name;
        caption.text(`${d.name}: ${d.value}`);
        update();
      });
  }

  sort.on('click', () => {
    order = order.slice().sort((a, b) => d3.descending(a.value, b.value));
    update();
  });

  update();
  return root;
}

export const sampleData = [
  { name: 'Mon', value: 12 },
  { name: 'Tue', value: 31 },
  { name: 'Wed', value: 7 },
  { name: 'Thu', value: 24 },
  { name: 'Fri', value: 18 }
];
