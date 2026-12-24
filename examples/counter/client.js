import { hydrate } from 'hydrom/signals';
import { Counter } from './counter.js';

const props = JSON.parse(document.getElementById('props').textContent);
const { strategy } = hydrate(document.querySelector('#app > .counter'), Counter, props);
console.log(`hydrom: ${strategy}`);
