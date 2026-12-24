import { hydrateOrMount } from 'hydrom/signals';
import { Counter } from './counter.js';

const props = JSON.parse(document.getElementById('props').textContent);
const { mode } = hydrateOrMount(document.querySelector('#app > .counter'), Counter, props);
console.log(`hydrom: ${mode}`);
