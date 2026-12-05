export function reviewDialog({title, badge = 'AI Agent Review', details = [], items = [], confirm, decline}) {
 const dialog = document.createElement('dialog');
 dialog.className = 'workflow-review';
 dialog.setAttribute('aria-label', title);
 const form = document.createElement('form');
 form.method = 'dialog';
 form.addEventListener('submit', event => event.stopPropagation());
 if (badge) {
  const pill = document.createElement('span');
  pill.className = 'workflow-review-badge';
  pill.textContent = badge;
  form.append(pill);
 }
 const heading = document.createElement('h2');
 heading.textContent = title;
 form.append(heading);
 for (const detail of details) {
  const paragraph = document.createElement('p');
  paragraph.textContent = detail;
  form.append(paragraph);
 }
 if (items.length) {
  const list = document.createElement('ul');
  for (const item of items) {
   const entry = document.createElement('li');
   entry.textContent = item;
   list.append(entry);
  }
  form.append(list);
 }
 const controls = document.createElement('div');
 controls.className = 'workflow-review-actions';
 for (const [value, label] of [
  ['cancel', confirm ? 'Review later' : 'Close'], ...(decline ? [['decline', decline]] : []), ...(confirm ? [['accept', confirm]] : [])
 ]) {
  const button = document.createElement('button');
  button.value = value;
  button.type = 'submit';
  button.className = value === 'accept' ? 'btn primary' : 'btn secondary';
  button.textContent = label;
  button.autofocus = value === 'accept' || (!confirm && value === 'cancel');
  controls.append(button);
 }
 form.append(controls);
 dialog.append(form);
 document.body.append(dialog);
 return new Promise(resolve => {
  dialog.addEventListener('close', () => {
   const result = dialog.returnValue;
   dialog.remove();
   resolve(result);
  }, {once:true});
  dialog.showModal();
 });
}
