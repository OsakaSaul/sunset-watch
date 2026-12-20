# Input (a), Python half.
import os
import requests
import stripe
from openai import OpenAI

stripe.api_key = os.environ["STRIPE_KEY"]
stripe.api_version = "2019-12-03"
client = OpenAI()


def enrich(linkedin_url, domain):
    r = requests.get(
        "https://nubela.co/proxycurl/api/v2/linkedin",
        params={"url": linkedin_url},
        headers={"Authorization": "Bearer " + os.environ["PROXYCURL_KEY"]},
    )
    person = r.json()
    logo = "https://logo.clearbit.com/" + domain
    summary = client.chat.completions.create(
        model="gpt-4o",
        messages=[{"role": "user", "content": "Summarise " + person["full_name"]}],
    )
    customer = stripe.Customer.create(email=person["email"])
    return person, logo, summary.choices[0].message.content, customer.id
