export const card = d => {
  const root = document.createElement('article')
  root.className = 'card'
  root.id = `p-${d.id}`
  const title = document.createElement('h2')
  title.textContent = d.title
  const link = document.createElement('a')
  link.className = d.sold ? 'buy off' : 'buy'
  link.setAttribute('href', '/p/' + d.id)
  link.onclick = () => track(d.id)
  link.append('Buy for ', d.price.toFixed(2), ' EUR')
  const badge = document.createElement('b')
  badge.textContent = 'Sold out'
  const tags = document.createElement('ul')
  tags.append(...d.tags.map((t, i) => {
    const li = document.createElement('li')
    li.className = i === 0 ? 'first' : 'tag'
    li.textContent = t
    return li
  }))
  const foot = document.createElement('footer')
  const small = document.createElement('small')
  small.textContent = 'Free returns within 30 days'
  foot.append(small)
  root.append(title, d.sold ? badge : '', link, tags, foot)
  return root
}
export const data = Array.from({length: 64}, (_, id) => ({id, title: id % 5 ? 'Product ' + id : 'Salt & <Pepper> ' + id, price: 9.5 + id, sold: id % 3 === 0, tags: ['new', 'blue', 'size ' + id].slice(0, 1 + id % 3)}))
export const hand = d => { // hand-written ceiling
  let s = `<article class="card" id="p-${d.id}"><h2>${E(d.title)}</h2>${d.sold ? '<b>Sold out</b>' : ''}<a class="${d.sold ? 'buy off' : 'buy'}" href="/p/${d.id}">Buy for ${E(d.price.toFixed(2))} EUR</a><ul>`
  for (let i = 0; i < d.tags.length; i++) s += `<li class="${i === 0 ? 'first' : 'tag'}">${E(d.tags[i])}</li>`
  return s + '</ul><footer><small>Free returns within 30 days</small></footer></article>'
}
const E = v => /[&<>\xA0]/.test(v) ? v.replace(/[&<>\xA0]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '\xA0': '&nbsp;'})[c]) : v
