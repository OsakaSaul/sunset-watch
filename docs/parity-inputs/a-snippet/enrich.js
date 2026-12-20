// Input (a), JavaScript half: four calls a 2023-era codebase would carry.
import Stripe from 'stripe';
import OpenAI from 'openai';

const stripe = new Stripe(process.env.STRIPE_KEY, { apiVersion: '2019-12-03' });
const openai = new OpenAI();

export async function enrich(linkedinUrl, domain) {
  // Proxycurl person profile
  const res = await fetch(`https://nubela.co/proxycurl/api/v2/linkedin?url=${encodeURIComponent(linkedinUrl)}`, {
    headers: { Authorization: `Bearer ${process.env.PROXYCURL_KEY}` },
  });
  const person = await res.json();
  const logo = `https://logo.clearbit.com/${domain}`;
  const summary = await openai.chat.completions.create({
    model: 'gpt-4o',
    messages: [{ role: 'user', content: `Summarise ${person.full_name}` }],
  });
  const customer = await stripe.customers.create({ email: person.email });
  return { person, logo, summary: summary.choices[0].message.content, customer: customer.id };
}
