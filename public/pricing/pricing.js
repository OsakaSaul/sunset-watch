// Row 6169: scriptsold.com/pricing. Monthly/yearly switch; "Get Pro" / "Get Team" open Stripe's payment page in a new
// tab when signed in, else the Projects page signs you in and keeps the chosen plan (?plan=pro_monthly).
import { startCheckout } from '/projects/upgrade.js';

let cycle = 'monthly';
const status = document.getElementById('buy-status');

function show() {
  for (const b of document.querySelectorAll('.seg')) b.setAttribute('aria-pressed', String(b.dataset.cycle === cycle));
  for (const n of document.querySelectorAll('[data-monthly]')) n.textContent = n.dataset[cycle];
}
for (const b of document.querySelectorAll('.seg')) b.addEventListener('click', () => { cycle = b.dataset.cycle; show(); });

for (const b of document.querySelectorAll('.buy')) {
  b.addEventListener('click', async () => {
    const plan = b.dataset.plan;
    b.disabled = true;
    status.textContent = 'Opening the payment page...';
    const r = await startCheckout(window, plan, cycle);
    b.disabled = false;
    if (r.ok) { status.textContent = 'The payment page is open in a new tab. Your plan changes on your Projects page as soon as it is paid.'; return; }
    if (r.status === 401) { location.href = `/projects/?plan=${plan}_${cycle}`; return; }
    status.textContent = r.error;
  });
}
show();
