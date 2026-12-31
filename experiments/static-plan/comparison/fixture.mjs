export const N=1000;
export function rowProps(i) {
  return {label:'Row '+i,onClick:(e)=>{e.currentTarget.previousElementSibling.textContent='clicked';}};
}
export function Row(document, props) {
  const li = document.createElement('li');
  li.className = 'row';
  const label = document.createElement('span');
  label.textContent = props.label;
  const button = document.createElement('button');
  button.textContent = 'x';
  button.addEventListener('click', props.onClick);
  li.append(label, button);
  return li;
}
export function List(document) {
  const ul=document.createElement('ul');
  for(let i=0;i<N;i++)ul.append(Row(document,rowProps(i)));
  return ul;
}
// Exact direct DOM fixture from the upstream benchmark; retained as an auxiliary check.
export function OriginalList(document) {
  const ul=document.createElement('ul');
  for(let i=0;i<N;i++){
    const li=document.createElement('li');li.className='row';
    const label=document.createElement('span');label.textContent='Row '+i;
    const button=document.createElement('button');button.textContent='x';
    button.addEventListener('click',()=>{label.textContent='clicked';});
    li.append(label,button);ul.append(li);
  }
  return ul;
}
