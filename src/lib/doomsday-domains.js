// Row 6064: the well-known SaaS and API vendors (500 base domains, most used first, roughly). A Doomsday Check result is
// indexed only for these (and only with at least one sourced sign); the weekly refresh looks them up in this order.
export const WELL_KNOWN = new Set(`
stripe.com twilio.com sendgrid.com mailgun.com postmarkapp.com mailchimp.com sparkpost.com mandrillapp.com resend.com brevo.com
algolia.com auth0.com okta.com supabase.com google.com vercel.com netlify.com heroku.com render.com fly.io
cloudinary.com imgix.com mapbox.com plaid.com launchdarkly.com segment.com mixpanel.com amplitude.com heap.io posthog.com
sentry.io datadoghq.com newrelic.com pagerduty.com opsgenie.com statuspage.io atlassian.com slack.com zoom.us dropbox.com
box.com notion.so airtable.com asana.com trello.com monday.com clickup.com linear.app github.com gitlab.com
bitbucket.org circleci.com travis-ci.com jfrog.com docker.com hashicorp.com digitalocean.com linode.com vultr.com cloudflare.com
fastly.com akamai.com shopify.com bigcommerce.com woocommerce.com squarespace.com wix.com webflow.com contentful.com sanity.io
strapi.io prismic.io storyblok.com ghost.org wordpress.com hubspot.com salesforce.com zendesk.com intercom.com freshworks.com
drift.com crisp.chat tawk.to livechat.com helpscout.com front.com gorgias.com vonage.com plivo.com bandwidth.com
messagebird.com sinch.com telnyx.com nexmo.com pusher.com ably.com pubnub.com stream.io sendbird.com agora.io
daily.co livekit.io mux.com vimeo.com wistia.com brightcove.com jwplayer.com youtube.com spotify.com paypal.com
braintreepayments.com adyen.com squareup.com checkout.com mollie.com razorpay.com paddle.com chargebee.com recurly.com zuora.com
gocardless.com wise.com revolut.com brex.com ramp.com mercury.com yodlee.com finicity.com truelayer.com marqeta.com
unit.co synapsefi.com dwolla.com coinbase.com circle.com moonpay.com alchemy.com infura.io docusign.com hellosign.com
pandadoc.com adobe.com figma.com canva.com miro.com lucid.co loom.com calendly.com typeform.com jotform.com
surveymonkey.com qualtrics.com tally.so formstack.com zapier.com make.com ifttt.com n8n.io workato.com tray.io
pipedream.com retool.com bubble.io glideapps.com appsheet.com smartsheet.com coda.io clearbit.com fullcontact.com hunter.io
apollo.io zoominfo.com lusha.com peopledatalabs.com crunchbase.com pitchbook.com builtwith.com similarweb.com semrush.com ahrefs.com
moz.com serpapi.com scrapingbee.com apify.com browserless.io diffbot.com proxycurl.com openweathermap.org weatherapi.com tomorrow.io
accuweather.com here.com tomtom.com what3words.com geocod.io opencagedata.com ipinfo.io ipstack.com maxmind.com abstractapi.com
rapidapi.com postman.com kong.com apigee.com tyk.io readme.com stoplight.io swagger.io mongodb.com redis.com
cockroachlabs.com planetscale.com neon.tech fauna.com couchbase.com elastic.co snowflake.com databricks.com fivetran.com airbyte.com
dbt.com hightouch.com census.com rudderstack.com mparticle.com braze.com iterable.com customer.io klaviyo.com onesignal.com
pushwoosh.com airship.com branch.io appsflyer.com adjust.com kochava.com singular.net revenuecat.com stytch.com clerk.com
magic.link frontegg.com workos.com descope.com fusionauth.io onelogin.com ping.com duo.com 1password.com lastpass.com
bitwarden.com dashlane.com keeper.io vault.com doppler.com snyk.io sonarsource.com veracode.com checkmarx.com mend.io
socket.dev dependabot.com renovatebot.com codecov.io coveralls.io browserstack.com saucelabs.com lambdatest.com cypress.io percy.io
chromatic.com applitools.com testrail.com bugsnag.com rollbar.com raygun.com honeybadger.io logrocket.com fullstory.com hotjar.com
smartlook.com mouseflow.com crazyegg.com optimizely.com vwo.com abtasty.com split.io statsig.com growthbook.io configcat.com
flagsmith.com unleash.io grafana.com prometheus.io honeycomb.io lightstep.com dynatrace.com appdynamics.com splunk.com sumologic.com
loggly.com papertrailapp.com logz.io betterstack.com uptimerobot.com pingdom.com checkly.com twitch.tv discord.com telegram.org
whatsapp.com messenger.com line.me viber.com wechat.com x.com twitter.com facebook.com instagram.com linkedin.com
pinterest.com reddit.com tiktok.com snapchat.com tumblr.com medium.com substack.com mastodon.social bsky.app threads.net
quora.com stackoverflow.com producthunt.com hackernews.com dev.to hashnode.com wordpress.org microsoft.com apple.com amazon.com
oracle.com ibm.com sap.com servicenow.com workday.com adp.com gusto.com rippling.com deel.com remote.com
bamboohr.com greenhouse.io lever.co ashbyhq.com workable.com indeed.com glassdoor.com ziprecruiter.com upwork.com fiverr.com
toptal.com freelancer.com intuit.com xero.com freshbooks.com wave.com sage.com netsuite.com bill.com expensify.com
avalara.com taxjar.com vertexinc.com shipstation.com shippo.com easypost.com aftership.com shipbob.com flexport.com fedex.com
ups.com usps.com dhl.com openai.com anthropic.com cohere.com mistral.ai huggingface.co replicate.com together.ai
groq.com perplexity.ai stability.ai elevenlabs.io deepgram.com assemblyai.com rev.ai speechmatics.com pinecone.io weaviate.io
qdrant.tech chroma.com zilliz.com langchain.com llamaindex.ai scale.com labelbox.com roboflow.com clarifai.com runwayml.com
midjourney.com jasper.ai copy.ai grammarly.com deepl.com smartling.com lokalise.com phrase.com crowdin.com transifex.com
weglot.com unbabel.com gengo.com dropboxsign.com box.net egnyte.com wetransfer.com backblaze.com wasabi.com bunny.net
keycdn.com uploadcare.com filestack.com transloadit.com imagekit.io kraken.io tinypng.com mailjet.com elasticemail.com smtp2go.com
socketlabs.com mailerlite.com convertkit.com activecampaign.com constantcontact.com getresponse.com aweber.com drip.com sendinblue.com moosend.com
campaignmonitor.com emma.com omnisend.com yotpo.com trustpilot.com bazaarvoice.com okendo.io judge.me loox.io recharge.com
bold.com smile.io gainsight.com totango.com churnzero.com pendo.io appcues.com userpilot.com whatfix.com walkme.com
chameleon.io productboard.com canny.io uservoice.com aha.io jira.com confluence.com basecamp.com wrike.com teamwork.com
zoho.com pipedrive.com close.com copper.com freshsales.io insightly.com nutshell.com outreach.io salesloft.com gong.io
chorus.ai savvycal.com cal.com acuityscheduling.com doodle.com eventbrite.com hopin.com bizzabo.com cvent.com meetup.com
`.split(/\s+/).filter(Boolean));
export const WELL_KNOWN_LIST = [...WELL_KNOWN];
