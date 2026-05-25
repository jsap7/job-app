import { readFile, writeFile } from "node:fs/promises";
import { companies as COMPANY_ORDER } from "./enrich-companies.js";

const COMPANIES_PATH = "data/companies.json";
const FAILED_PATH = "data/companies-failed.json";

const BATCH_SIZE = 5;
const BATCH_DELAY_MS = 500;
const MAX_FETCH_RETRIES = 4;
const FETCH_TIMEOUT_MS = 12_000;
const CRUNCHBASE_DELAY_MS = 2_000;
const CURRENT_YEAR = new Date().getFullYear();
const USER_AGENT = "meerko-failed-company-enricher/1.0 (local seed data script)";

const SIZE_BUCKETS = new Set(["1-50", "51-200", "201-500", "501-1000", "1001-5000", "5000+"]);
const REQUIRED_FIELDS = [
  "name",
  "website",
  "logo",
  "hq",
  "founded",
  "size",
  "description",
  "stage",
  "sector",
  "domains",
];

const PUBLIC_COMPANIES = new Set([
  "Abbott", "Accenture", "Activision Blizzard", "Adobe", "Airbnb", "Allstate", "Amazon", "American Airlines", "American Express", "Apple", "Asana", "AstraZeneca", "AT&T", "Atlassian",
  "Bank of America", "Best Buy", "Boeing", "Booking.com", "Booz Allen Hamilton", "Bumble",
  "Capital One", "Chegg", "Chipotle", "Citi", "Cloudflare", "Comcast", "Costco", "Coursera", "CrowdStrike", "CVS Health",
  "Datadog", "Delta Air Lines", "Disney", "DoorDash", "Doximity", "DraftKings", "Duolingo",
  "eBay", "Electronic Arts", "ESPN", "Etsy", "Expedia",
  "FanDuel", "FedEx", "Ford",
  "Gap", "Geico", "General Motors", "Genentech", "Genius Sports", "Google", "Goldman Sachs",
  "HashiCorp", "Hims & Hers", "Home Depot", "HubSpot",
  "IBM", "Illumina", "Instacart", "Intel",
  "JetBlue", "Johnson & Johnson", "JPMorgan",
  "L3Harris", "Lemonade", "Lockheed Martin", "Loom", "Lowes", "Lyft",
  "Mastercard", "Match Group", "McDonald's", "Medtronic", "Merck", "Meta", "Microsoft", "Moderna", "MongoDB", "Monday.com", "Morgan Stanley",
  "Netflix", "New York Times", "Nike", "Northrop Grumman", "Nvidia",
  "Okta", "Oracle", "Oscar Health",
  "PagerDuty", "Palantir", "Palo Alto Networks", "Paramount", "PayPal", "Pfizer", "Pinterest", "Planet Labs", "Progressive",
  "Qualcomm",
  "Raytheon", "Reddit", "Redfin", "Riot Games", "Rivian", "Robinhood", "Roblox", "Rocket Lab",
  "Salesforce", "SentinelOne", "Shopify", "Snapchat", "Snowflake", "Southwest Airlines", "Spotify", "Starbucks", "Sweetgreen",
  "Target", "Tesla", "The Athletic", "Toast", "Toyota Research Institute", "Tripadvisor", "T-Mobile", "Twilio",
  "Uber", "United Airlines", "Unity", "Universal", "UPS",
  "Veeva Systems", "Verizon", "Visa",
  "Walmart", "Warner Bros", "Wayfair", "Waymo", "Wells Fargo", "Wix",
  "Yelp",
  "Zillow",
]);

const KNOWN_BAD_PARTIAL_FIELDS = {
  "AT&T": ["hq", "founded"],
  "FanDuel": ["website", "logo", "hq", "founded", "description"],
  "Loom": ["website", "logo", "description"],
  "OpenAI": ["founded"],
  "Snowflake": ["website", "logo", "description"],
  "StockX": ["hq", "description"],
  "Vercel": ["website", "logo"],
};

const HQ_BY_COMPANY = {
  "American Express": "New York, New York",
  "Airbnb": "San Francisco, California",
  "AstraZeneca": "Cambridge, England",
  "Atlassian": "Sydney, New South Wales",
  "Bloomberg": "New York, New York",
  "Boeing": "Arlington, Virginia",
  "Chick-fil-A": "College Park, Georgia",
  "Chipotle": "Newport Beach, California",
  "Epic Games": "Cary, North Carolina",
  "Goldman Sachs": "New York, New York",
  "Linear": "San Francisco, California",
  "Match Group": "Dallas, Texas",
  "Medtronic": "Dublin, Ireland",
  "Merck": "Rahway, New Jersey",
  "Northrop Grumman": "Falls Church, Virginia",
  "Oura": "Oulu, Finland",
  "Palantir": "Denver, Colorado",
  "Paramount": "New York, New York",
  "Raytheon": "Arlington, Virginia",
  "Riot Games": "Los Angeles, California",
  "Salesforce": "San Francisco, California",
  "Tesla": "Austin, Texas",
  "Two Sigma": "New York, New York",
  "United Airlines": "Chicago, Illinois",
  "Universal": "Universal City, California",
  "Yelp": "San Francisco, California",
};

const HQ_BY_LOCATION = {
  "140 New Montgomery": "San Francisco, California",
  "200 West Street": "New York, New York",
  "341 George Street, Sydney": "Sydney, New South Wales",
  "731 Lexington Avenue": "New York, New York",
  "Armonk": "Armonk, New York",
  "Amsterdam": "Amsterdam, Netherlands",
  "Atlanta": "Atlanta, Georgia",
  "Austin": "Austin, Texas",
  "Beaverton": "Beaverton, Oregon",
  "Bedford": "Bedford, Massachusetts",
  "Bellevue": "Bellevue, Washington",
  "Bentonville": "Bentonville, Arkansas",
  "Berlin": "Berlin, Germany",
  "Bethesda": "Bethesda, Maryland",
  "Bloomington": "Bloomington, Illinois",
  "Boston": "Boston, Massachusetts",
  "Bozeman": "Bozeman, Montana",
  "Bristol": "Bristol, Connecticut",
  "Brookfield Place": "New York, New York",
  "Brooklyn": "Brooklyn, New York",
  "Burbank": "Burbank, California",
  "Burlingame": "Burlingame, California",
  "Cambridge": "Cambridge, Massachusetts",
  "Charlotte": "Charlotte, North Carolina",
  "Chevy Chase": "Chevy Chase, Maryland",
  "Chicago": "Chicago, Illinois",
  "Costa Mesa": "Costa Mesa, California",
  "Cupertino": "Cupertino, California",
  "Dallas": "Dallas, Texas",
  "Darmstadt": "Darmstadt, Germany",
  "Dearborn": "Dearborn, Michigan",
  "Deerfield": "Deerfield, Illinois",
  "Denver": "Denver, Colorado",
  "Detroit": "Detroit, Michigan",
  "Dublin": "Dublin, Ireland",
  "Fort Worth": "Fort Worth, Texas",
  "Georgia": "College Park, Georgia",
  "Hawthorne": "Hawthorne, California",
  "Huntington Beach": "Long Beach, California",
  "Ireland": "Dublin, Ireland",
  "Issaquah": "Issaquah, Washington",
  "Kerrville": "Dallas, Texas",
  "Linnanmaa": "Oulu, Finland",
  "London": "London, England",
  "Long Island City": "Queens, New York",
  "Los Angeles": "Los Angeles, California",
  "Los Gatos": "Los Gatos, California",
  "Manhattan": "New York, New York",
  "Mayfield": "Mayfield Village, Ohio",
  "McLean": "McLean, Virginia",
  "Melbourne": "Melbourne, Florida",
  "Memphis": "Memphis, Tennessee",
  "Menlo Park": "Menlo Park, California",
  "Miami": "Miami, Florida",
  "Milpitas": "Milpitas, California",
  "Minneapolis": "Minneapolis, Minnesota",
  "Mountain View": "Mountain View, California",
  "Needham": "Needham, Massachusetts",
  "New Brunswick": "New Brunswick, New Jersey",
  "New York City": "New York, New York",
  "New York Times Building": "New York, New York",
  "North Carolina": "Cary, North Carolina",
  "North Chicago": "North Chicago, Illinois",
  "Northbrook": "Northbrook, Illinois",
  "Ottawa": "Ottawa, Ontario",
  "Palo Alto": "Palo Alto, California",
  "Paris": "Paris, France",
  "Philadelphia": "Philadelphia, Pennsylvania",
  "Pittsburgh": "Pittsburgh, Pennsylvania",
  "Pleasanton": "Pleasanton, California",
  "Prague": "Prague, Czech Republic",
  "Purchase": "Purchase, New York",
  "Redmond": "Redmond, Washington",
  "Redwood Shores": "Redwood City, California",
  "Richfield": "Richfield, Minnesota",
  "Salesforce Tower": "San Francisco, California",
  "San Diego": "San Diego, California",
  "San Francisco": "San Francisco, California",
  "San Jose": "San Jose, California",
  "San Mateo": "San Mateo, California",
  "Santa Clara": "Santa Clara, California",
  "Santa Monica": "Santa Monica, California",
  "Seattle": "Seattle, Washington",
  "Singapore": "Singapore, Singapore",
  "SoHo": "New York, New York",
  "South San Francisco": "South San Francisco, California",
  "Stockholm": "Stockholm, Sweden",
  "Sydney": "Sydney, New South Wales",
  "Tel Aviv": "Tel Aviv, Israel",
  "Toronto": "Toronto, Ontario",
  "Verona": "Verona, Wisconsin",
  "Waltham": "Waltham, Massachusetts",
  "Washington, D.C.": "Washington, D.C.",
  "West Los Angeles": "Los Angeles, California",
  "Willis Tower": "Chicago, Illinois",
  "Woonsocket": "Woonsocket, Rhode Island",
};

// Hardcoded fallback for public, well-known company facts that are often absent
// from free scrapeable sources or blocked by static-site/anti-bot pages.
const KNOWN_DATA = {
  "OpenAI": { website: "https://openai.com/", hq: "San Francisco", founded: 2015, size: "1001-5000", description: "OpenAI is an AI research and deployment company that develops foundation models and AI products including ChatGPT.", sector: "AI/ML", domains: ["AI/ML"] },
  "xAI": { website: "https://x.ai/", hq: "Burlingame, California", founded: 2023, size: "1001-5000", description: "xAI is an artificial intelligence company developing large language models, consumer AI products, and AI infrastructure.", sector: "AI/ML", domains: ["AI/ML"] },
  "Cohere": { size: "501-1000" },
  "ElevenLabs": { hq: "New York City", founded: 2022, size: "201-500" },
  "Runway": { size: "201-500" },
  "Cursor": { website: "https://cursor.com/", hq: "San Francisco", founded: 2022, size: "201-500", description: "Cursor is an AI-powered code editor from Anysphere that helps developers write, understand, and modify software.", sector: "AI/ML", domains: ["AI/ML", "Developer Tools"] },
  "Cognition": { founded: 2023, size: "51-200" },
  "Harvey": { hq: "San Francisco", founded: 2022, size: "201-500" },
  "Glean": { website: "https://www.glean.com/", hq: "Palo Alto", founded: 2019, size: "501-1000", description: "Glean builds enterprise AI search and assistant tools that help employees find and use workplace knowledge.", sector: "AI/ML", domains: ["AI/ML", "Software/SaaS"] },
  "Hebbia": { website: "https://www.hebbia.ai/", hq: "New York City", founded: 2020, size: "51-200" },
  "Vercel": { website: "https://vercel.com/", size: "501-1000" },
  "Supabase": { website: "https://supabase.com/", hq: "Singapore", founded: 2020, size: "201-500", description: "Supabase is an open-source backend platform that provides hosted Postgres, authentication, storage, edge functions, and developer tooling.", sector: "Developer Tools", domains: ["Developer Tools", "Cloud/Infrastructure"] },
  "Figma": { size: "1001-5000" },
  "Retool": { website: "https://retool.com/", hq: "San Francisco", founded: 2017, size: "201-500", description: "Retool is a developer platform for building internal tools, admin panels, workflows, and business applications.", sector: "Developer Tools", domains: ["Developer Tools", "Software/SaaS"] },
  "Postman": { hq: "San Francisco", size: "1001-5000" },
  "Datadog": { size: "5000+" },
  "MongoDB": { hq: "New York City", size: "5000+" },
  "Temporal": { website: "https://temporal.io/", hq: "Bellevue, Washington", founded: 2019, size: "201-500", description: "Temporal builds an open-source durable execution platform for reliable cloud applications and distributed systems.", sector: "Developer Tools", domains: ["Developer Tools", "Cloud/Infrastructure"] },
  "PlanetScale": { website: "https://planetscale.com/", hq: "San Francisco", founded: 2018, size: "51-200", description: "PlanetScale provides a serverless MySQL-compatible database platform built around Vitess and developer-friendly workflows.", sector: "Developer Tools", domains: ["Developer Tools", "Cloud/Infrastructure"] },
  "Ramp": { website: "https://ramp.com/", hq: "New York City", founded: 2019, size: "1001-5000", description: "Ramp is a financial operations platform offering corporate cards, expense management, bill pay, procurement, and accounting automation.", sector: "Fintech", domains: ["Fintech"] },
  "Brex": { size: "1001-5000" },
  "Plaid": { size: "1001-5000" },
  "Robinhood": { size: "1001-5000" },
  "Chime": { size: "1001-5000" },
  "Carta": { website: "https://carta.com/", hq: "San Francisco", founded: 2012, size: "1001-5000", description: "Carta provides equity management, cap table, valuation, and fund administration software for companies and investors.", sector: "Fintech", domains: ["Fintech", "Software/SaaS"] },
  "Rippling": { website: "https://www.rippling.com/", hq: "San Francisco", founded: 2016, size: "5000+" },
  "Deel": { website: "https://www.deel.com/", hq: "San Francisco", founded: 2019, size: "5000+", description: "Deel provides global payroll, HR, compliance, and contractor management software for distributed teams.", sector: "Software/SaaS", domains: ["Software/SaaS"] },
  "Mercury": { website: "https://mercury.com/", hq: "San Francisco", founded: 2017, size: "501-1000", description: "Mercury is a financial technology company offering banking, treasury, and finance workflows for startups and growing businesses.", sector: "Fintech", domains: ["Fintech"] },
  "Citi": { website: "https://www.citi.com/", hq: "New York City", founded: 1812, size: "5000+" },
  "Capital One": { size: "5000+" },
  "PayPal": { website: "https://www.paypal.com/", hq: "San Jose", founded: 1998, size: "5000+" },
  "Citadel": { size: "5000+" },
  "Jane Street": { size: "1001-5000" },
  "Two Sigma": { size: "1001-5000" },
  "Spotify": { size: "5000+" },
  "Deloitte": { hq: "London", founded: 1845, size: "5000+" },
  "Booz Allen Hamilton": { website: "https://www.boozallen.com/", hq: "McLean, Virginia", founded: 1914, size: "5000+", description: "Booz Allen Hamilton is a management and technology consulting firm serving government, defense, intelligence, and commercial clients.", sector: "Consulting", domains: ["Consulting"] },
  "Delta Air Lines": { size: "5000+" },
  "United Airlines": { size: "5000+" },
  "AT&T": { hq: "Dallas", founded: 1983, size: "5000+" },
  "Comcast": { size: "5000+" },
  "Best Buy": { size: "5000+" },
  "Lowes": { website: "https://www.lowes.com/", hq: "Mooresville, North Carolina", founded: 1921, size: "5000+", description: "Lowe's is a home improvement retailer selling building supplies, tools, appliances, hardware, and home services.", sector: "Retail/E-commerce", domains: ["Retail/E-commerce"] },
  "Wayfair": { size: "5000+" },
  "Etsy": { website: "https://www.etsy.com/", hq: "Brooklyn", founded: 2005, size: "1001-5000", description: "Etsy is an online marketplace for handmade, vintage, custom, and creative goods sold by independent sellers.", sector: "Retail/E-commerce", domains: ["Retail/E-commerce"] },
  "Chick-fil-A": { size: "5000+" },
  "Sweetgreen": { website: "https://www.sweetgreen.com/", hq: "Los Angeles", founded: 2007, size: "5000+", description: "Sweetgreen is a fast-casual restaurant company focused on salads, bowls, seasonal ingredients, and digital ordering.", sector: "Food/Restaurant", domains: ["Food/Restaurant"] },
  "Toast": { website: "https://pos.toasttab.com/", hq: "Boston", founded: 2011, size: "5000+", description: "Toast provides restaurant point-of-sale, payments, ordering, payroll, and operations software.", sector: "Software/SaaS", domains: ["Software/SaaS", "Food/Restaurant"] },
  "Walgreens": { size: "5000+" },
  "Rite Aid": { website: "https://www.riteaid.com/", hq: "Philadelphia", founded: 1962, size: "5000+", description: "Rite Aid is a pharmacy retailer offering prescription services, health products, wellness services, and retail goods.", sector: "Pharmacy", domains: ["Pharmacy", "Retail/E-commerce"] },
  "DoorDash": { size: "5000+" },
  "Instacart": { website: "https://www.instacart.com/", hq: "San Francisco", founded: 2012, size: "1001-5000", description: "Instacart is a grocery technology company that powers online grocery ordering, delivery, pickup, and retail media services.", sector: "Delivery/Logistics", domains: ["Delivery/Logistics", "Retail/E-commerce"] },
  "Lyft": { size: "1001-5000" },
  "UPS": { website: "https://www.ups.com/", hq: "Atlanta", founded: 1907, size: "5000+", description: "UPS is a global package delivery and logistics company providing shipping, freight, supply chain, and delivery services.", sector: "Delivery/Logistics", domains: ["Delivery/Logistics"] },
  "Convoy": { website: "https://convoy.com/", hq: "Seattle", founded: 2015, size: "1-50", description: "Convoy built a digital freight network for truckload shipping and logistics before its assets were acquired by Flexport.", sector: "Delivery/Logistics", domains: ["Delivery/Logistics"] },
  "Motive": { website: "https://gomotive.com/", hq: "San Francisco", founded: 2013, size: "1001-5000", description: "Motive provides fleet management, driver safety, compliance, equipment monitoring, and operations software for physical economy businesses.", sector: "Delivery/Logistics", domains: ["Delivery/Logistics", "Software/SaaS"] },
  "Roblox": { hq: "San Mateo", founded: 2004, size: "1001-5000" },
  "Unity": { hq: "San Francisco", size: "5000+" },
  "Niantic": { size: "501-1000" },
  "L3Harris": { website: "https://www.l3harris.com/", hq: "Melbourne, Florida", founded: 2019, size: "5000+", description: "L3Harris Technologies is an aerospace and defense company supplying communications, sensors, space, avionics, and mission systems.", sector: "Defense", domains: ["Defense"] },
  "Anduril": { website: "https://www.anduril.com/", hq: "Costa Mesa, California", founded: 2017, size: "1001-5000", description: "Anduril builds autonomous systems, defense hardware, software, and AI-enabled command-and-control products for military and security missions.", sector: "Defense", domains: ["Defense", "AI/ML"] },
  "TikTok": { hq: "Los Angeles", size: "5000+" },
  "Snapchat": { website: "https://www.snapchat.com/", hq: "Santa Monica", founded: 2011, size: "5000+", description: "Snapchat is a multimedia messaging and social networking app from Snap Inc. focused on camera-first communication and short-form content.", sector: "Consumer Apps", domains: ["Consumer Apps"] },
  "Pinterest": { website: "https://www.pinterest.com/", hq: "San Francisco", founded: 2010, size: "1001-5000" },
  "Reddit": { size: "1001-5000" },
  "Duolingo": { website: "https://www.duolingo.com/", hq: "Pittsburgh", founded: 2011, size: "1001-5000", description: "Duolingo is an education technology company best known for its language learning app and other digital learning products.", sector: "Edtech", domains: ["Edtech", "Consumer Apps"] },
  "Bumble": { hq: "Austin", size: "501-1000" },
  "Match Group": { size: "1001-5000" },
  "Calm": { website: "https://www.calm.com/", hq: "San Francisco", founded: 2012, size: "201-500", description: "Calm is a digital wellness company offering meditation, sleep, relaxation, and mental health content through its app.", sector: "Consumer Apps", domains: ["Consumer Apps"] },
  "Headspace": { size: "501-1000" },
  "Strava": { website: "https://www.strava.com/", hq: "San Francisco", founded: 2009, size: "201-500", description: "Strava is a social fitness platform for tracking, sharing, and analyzing activities such as running, cycling, hiking, and workouts.", sector: "Consumer Apps", domains: ["Consumer Apps"] },
  "AllTrails": { website: "https://www.alltrails.com/", hq: "San Francisco", founded: 2010, size: "201-500", description: "AllTrails is an outdoor recreation platform for discovering, reviewing, navigating, and sharing hiking, biking, and trail routes.", sector: "Consumer Apps", domains: ["Consumer Apps"] },
  "SoundCloud": { hq: "Berlin", size: "501-1000" },
  "Whatnot": { size: "501-1000" },
  "StockX": { website: "https://stockx.com/", hq: "Detroit", founded: 2015, size: "1001-5000", description: "StockX is an online marketplace for sneakers, apparel, electronics, collectibles, and other high-demand consumer products.", sector: "Retail/E-commerce", domains: ["Retail/E-commerce"] },
  "GOAT": { website: "https://www.goat.com/", hq: "Los Angeles", founded: 2015, size: "501-1000", description: "GOAT is an online marketplace for sneakers, apparel, and accessories operated by GOAT Group.", sector: "Retail/E-commerce", domains: ["Retail/E-commerce"] },
  "Expedia": { size: "5000+" },
  "Zillow": { website: "https://www.zillow.com/", hq: "Seattle", founded: 2006, size: "5000+", description: "Zillow is a real estate marketplace and technology company for home search, listings, rentals, mortgages, and housing data.", sector: "Platforms/Websites", domains: ["Platforms/Websites"] },
  "Redfin": { website: "https://www.redfin.com/", hq: "Seattle", founded: 2004, size: "5000+", description: "Redfin is a real estate brokerage and technology company offering online home search, agent services, listings, and mortgage products.", sector: "Platforms/Websites", domains: ["Platforms/Websites"] },
  "Squarespace": { size: "1001-5000" },
  "Webflow": { website: "https://webflow.com/", hq: "San Francisco", founded: 2013, size: "501-1000" },
  "Canva": { hq: "Sydney", size: "5000+" },
  "Miro": { website: "https://miro.com/", hq: "San Francisco", founded: 2011, size: "1001-5000", description: "Miro is a visual collaboration platform for whiteboarding, diagramming, product planning, workshops, and distributed teamwork.", sector: "Software/SaaS", domains: ["Software/SaaS"] },
  "Loom": { website: "https://www.loom.com/", hq: "San Francisco", founded: 2015, size: "201-500", description: "Loom is a video messaging platform for recording, sharing, and managing asynchronous workplace videos.", sector: "Software/SaaS", domains: ["Software/SaaS"] },
  "Airtable": { website: "https://www.airtable.com/", hq: "San Francisco", founded: 2012, size: "501-1000", description: "Airtable provides a low-code platform that combines databases, spreadsheets, workflows, and collaborative app building.", sector: "Software/SaaS", domains: ["Software/SaaS"] },
  "Asana": { hq: "San Francisco", size: "1001-5000" },
  "Monday.com": { size: "1001-5000" },
  "Twilio": { size: "5000+" },
  "Okta": { website: "https://www.okta.com/", hq: "San Francisco", founded: 2009, size: "5000+", description: "Okta provides identity and access management software for workforce identity, customer identity, authentication, and security.", sector: "Cybersecurity", domains: ["Cybersecurity", "Software/SaaS"] },
  "PagerDuty": { size: "1001-5000" },
  "Framer": { website: "https://www.framer.com/", hq: "Amsterdam", founded: 2014, size: "201-500", description: "Framer is a web design and publishing platform for building responsive websites, prototypes, and interactive product pages.", sector: "Developer Tools", domains: ["Developer Tools", "Software/SaaS"] },
  "New York Times": { size: "5000+" },
  "The Athletic": { website: "https://www.nytimes.com/athletic/", hq: "San Francisco", founded: 2016, size: "501-1000", description: "The Athletic is a subscription sports journalism publication owned by The New York Times Company.", sector: "Media/Entertainment", domains: ["Media/Entertainment"] },
  "Warner Bros": { size: "5000+" },
  "Paramount": { size: "5000+" },
  "ESPN": { size: "5000+" },
  "Genius Sports": { founded: 2001, size: "1001-5000" },
  "Stats Perform": { founded: 2019, size: "1001-5000" },
  "DraftKings": { website: "https://www.draftkings.com/", hq: "Boston", founded: 2012, size: "5000+", description: "DraftKings is a digital sports entertainment and gaming company offering sports betting, fantasy sports, casino, and media products.", sector: "Sports Tech", domains: ["Sports Tech"] },
  "FanDuel": { website: "https://www.fanduel.com/", hq: "New York City", founded: 2009, size: "1001-5000", description: "FanDuel is a sports betting, fantasy sports, and online gaming company within Flutter Entertainment.", sector: "Sports Tech", domains: ["Sports Tech"] },
  "Epic Systems": { size: "5000+" },
  "Veeva Systems": { size: "5000+" },
  "Doximity": { website: "https://www.doximity.com/", hq: "San Francisco", founded: 2010, size: "501-1000", description: "Doximity is a professional network and digital platform for clinicians, offering workflow, telehealth, hiring, and news tools.", sector: "Healthcare/Health Tech", domains: ["Healthcare/Health Tech"] },
  "Hims & Hers": { hq: "San Francisco", size: "1001-5000" },
  "Ro": { website: "https://ro.co/", hq: "New York City", founded: 2017, size: "501-1000", description: "Ro is a direct-to-patient healthcare company offering telehealth, pharmacy, diagnostics, and treatment programs.", sector: "Healthcare/Health Tech", domains: ["Healthcare/Health Tech"] },
  "Oscar Health": { hq: "New York City", size: "1001-5000" },
  "Devoted Health": { website: "https://www.devoted.com/", hq: "Waltham, Massachusetts", founded: 2017, size: "1001-5000", description: "Devoted Health is a Medicare Advantage company that combines health plans, clinical care, and member support for older adults.", sector: "Healthcare/Health Tech", domains: ["Healthcare/Health Tech"] },
  "Noom": { hq: "New York City", founded: 2008, size: "1001-5000" },
  "Whoop": { founded: 2012, size: "501-1000" },
  "Oura": { size: "501-1000" },
  "Lemonade": { website: "https://www.lemonade.com/", hq: "New York City", founded: 2015, size: "1001-5000", description: "Lemonade is an insurance technology company offering renters, homeowners, car, pet, and life insurance products.", sector: "Insurance", domains: ["Insurance"] },
  "Allstate": { size: "5000+" },
  "Geico": { size: "5000+" },
  "Rivian": { size: "5000+" },
  "Toyota Research Institute": { website: "https://www.tri.global/", hq: "Los Altos, California", founded: 2015, size: "501-1000", description: "Toyota Research Institute develops robotics, automated driving, machine learning, materials discovery, and human-centered AI research for Toyota.", sector: "Transportation/Automotive", domains: ["Transportation/Automotive", "AI/ML"] },
  "Snowflake": { website: "https://www.snowflake.com/", hq: "Bozeman, Montana", founded: 2012, size: "5000+", description: "Snowflake is a cloud data platform company providing data warehousing, data lakes, analytics, sharing, and AI data services.", sector: "Cloud/Infrastructure", domains: ["Cloud/Infrastructure"] },
  "HashiCorp": { size: "1001-5000" },
  "Grafana": { hq: "New York City", founded: 2014, size: "1001-5000" },
  "SentinelOne": { size: "1001-5000" },
  "Wiz": { website: "https://www.wiz.io/", hq: "New York City", founded: 2020, size: "1001-5000", description: "Wiz provides cloud security software for finding, prioritizing, and reducing risks across cloud environments.", sector: "Cybersecurity", domains: ["Cybersecurity", "Cloud/Infrastructure"] },
  "Coursera": { size: "1001-5000" },
  "Chegg": { size: "1001-5000" },
  "Khan Academy": { website: "https://www.khanacademy.org/", hq: "Mountain View", founded: 2008, size: "501-1000", description: "Khan Academy is a nonprofit education platform offering free online lessons, exercises, and learning tools.", sector: "Edtech", domains: ["Edtech"] },
  "Quizlet": { size: "201-500" },
  "Commonwealth Fusion Systems": { size: "501-1000" },
  "Arcadia": { website: "https://arcadia.com/", hq: "Washington, D.C.", founded: 2014, size: "201-500", description: "Arcadia is a climate technology company providing energy data, utility data APIs, and community solar products.", sector: "Climate/Energy", domains: ["Climate/Energy"] },
  "Rocket Lab": { size: "1001-5000" },
};

let lastCrunchbaseFetchAt = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function compactSlug(value) {
  return slugify(value).replace(/-/g, "");
}

function titleCaseFromSlug(value) {
  return slugify(value)
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function truncate(value, max = 200) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > 100 ? lastSpace : cut.length).trim()}...`;
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function stripTags(value) {
  return decodeHtml(String(value || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function normalizeUrl(value) {
  if (!value) return null;
  let text = stripTags(value)
    .replace(/%7D/gi, "")
    .replace(/%7B/gi, "")
    .replace(/^\[|\]$/g, "")
    .replace(/^url\s*=\s*/i, "")
    .replace(/\{\{URL\|/gi, "")
    .replace(/[{}|]+$/g, "")
    .trim();
  const externalMatch = text.match(/https?:\/\/[^\s\]|<>"']+/i);
  if (externalMatch) text = externalMatch[0];
  text = text.replace(/[{}|.)]+$/g, "");
  const domainMatch = text.match(/(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+/i);
  if (!/^https?:\/\//i.test(text) && domainMatch) text = domainMatch[0];
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  try {
    const url = new URL(text);
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function getDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

function logoForWebsite(website) {
  const domain = getDomain(website);
  return domain ? `/api/logo?domain=${encodeURIComponent(domain)}` : null;
}

function normalizeYear(value) {
  if (Number.isInteger(value) && value >= 1600 && value <= CURRENT_YEAR) return value;
  const match = String(value || "").match(/\b(16|17|18|19|20)\d{2}\b/);
  if (!match) return null;
  const year = Number(match[0]);
  return year <= CURRENT_YEAR ? year : null;
}

function parseNumberWithUnit(value) {
  const text = String(value || "").toLowerCase().replace(/,/g, "");
  const match = text.match(/(\d+(?:\.\d+)?)\s*(m|million|k|thousand)?\+?/);
  if (!match) return null;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return null;
  const unit = match[2] || "";
  if (unit === "m" || unit === "million") return Math.round(base * 1_000_000);
  if (unit === "k" || unit === "thousand") return Math.round(base * 1_000);
  return Math.round(base);
}

function normalizeSize(value) {
  if (!value) return null;
  if (SIZE_BUCKETS.has(value)) return value;
  const count = typeof value === "number" ? value : parseEmployeeCount(value);
  if (!Number.isFinite(count)) return null;
  if (count <= 50) return "1-50";
  if (count <= 200) return "51-200";
  if (count <= 500) return "201-500";
  if (count <= 1000) return "501-1000";
  if (count <= 5000) return "1001-5000";
  return "5000+";
}

function parseEmployeeCount(value) {
  const text = stripTags(value);
  const enumMatch = text.match(/c_0*(\d+)_0*(\d+)/i);
  if (enumMatch) return Number(enumMatch[2]);

  const rangeMatch = text.match(/(\d[\d,.]*)\s*(?:-|to|&ndash;|–)\s*(\d[\d,.]*)\s*(k|thousand|m|million)?/i);
  if (rangeMatch) return parseNumberWithUnit(`${rangeMatch[2]} ${rangeMatch[3] || ""}`);

  const employeesMatch = text.match(/(?:over|more than|about|around|approximately|team of|team has|employs|employees?)?\s*(\d[\d,.]*(?:\.\d+)?)\s*(k|thousand|m|million)?\+?\s+(?:employees|people|team members|staff)/i);
  if (employeesMatch) return parseNumberWithUnit(`${employeesMatch[1]} ${employeesMatch[2] || ""}`);

  return parseNumberWithUnit(text);
}

function cleanWikitext(value) {
  let text = String(value || "");
  text = text.replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, " ");
  text = text.replace(/<ref\b[^/]*\/>/gi, " ");
  text = text.replace(/\{\{URL\|([^}|]+).*?\}\}/gi, "$1");
  text = text.replace(/\{\{ubl\|/gi, "");
  text = text.replace(/\{\{plainlist\|/gi, "");
  text = text.replace(/\{\{nowrap\|([^{}]+)\}\}/gi, "$1");
  text = text.replace(/\{\{start date(?: and age)?\|(\d{4})(?:\|[^}]*)?\}\}/gi, "$1");
  text = text.replace(/\{\{start date(?: and age)?\|[^|}]+\|[^|}]+\|(\d{4})(?:\|[^}]*)?\}\}/gi, "$1");
  text = text.replace(/\{\{[^{}]*\|([^{}|]+)\}\}/g, "$1");
  text = text.replace(/\{\{[^{}]*\}\}/g, " ");
  text = text.replace(/\[\[File:[^\]]+\]\]/gi, " ");
  text = text.replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, "$1");
  text = text.replace(/\[\[([^\]]+)\]\]/g, "$1");
  text = text.replace(/\[https?:\/\/[^\s\]]+\s*([^\]]*)\]/gi, "$1");
  text = text.replace(/'''|''/g, "");
  text = text.replace(/<br\s*\/?>/gi, ", ");
  text = text.replace(/<[^>]+>/g, " ");
  return decodeHtml(text).replace(/\s+/g, " ").replace(/\s+,/g, ",").trim();
}

function cleanLocation(value) {
  const text = cleanWikitext(value)
    .replace(/\bheadquarters\b:?/i, "")
    .replace(/\bUnited States\b/gi, "")
    .replace(/\bUSA\b/gi, "")
    .replace(/,\s*U\.S\.?$/i, "")
    .replace(/,\s*U\.S\.A\.?$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  return text
    .split(/;|\n|\s{2,}/)[0]
    .replace(/,\s*,/g, ",")
    .replace(/^,|,$/g, "")
    .trim() || null;
}

function normalizeHq(name, value) {
  if (HQ_BY_COMPANY[name]) return HQ_BY_COMPANY[name];
  const cleaned = cleanLocation(value);
  if (!cleaned) return null;
  return HQ_BY_LOCATION[cleaned] || cleaned;
}

async function fetchWithRetry(url, { responseType = "text", headers = {}, crunchbase = false, retries = MAX_FETCH_RETRIES, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (crunchbase) await throttleCrunchbase();

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "Accept": responseType === "json" ? "application/json" : "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "User-Agent": USER_AGENT,
          ...headers,
        },
      });

      if (res.ok) {
        if (responseType === "json") return res.json();
        return res.text();
      }

      if ([429, 500, 502, 503, 504].includes(res.status) && attempt < retries) {
        const retryAfter = Number(res.headers.get("retry-after"));
        const backoff = Number.isFinite(retryAfter) ? retryAfter * 1000 : 750 * 2 ** attempt;
        await sleep(backoff);
        continue;
      }

      throw new Error(`${res.status} ${res.statusText}`);
    } catch (err) {
      if (attempt >= retries) throw err;
      await sleep(750 * 2 ** attempt);
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error("Request failed after retries");
}

async function throttleCrunchbase() {
  const now = Date.now();
  const wait = Math.max(0, CRUNCHBASE_DELAY_MS - (now - lastCrunchbaseFetchAt));
  if (wait > 0) await sleep(wait);
  lastCrunchbaseFetchAt = Date.now();
}

async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

function normalizeCompanyFromFailure(failed) {
  const name = failed.name;
  const partial = { ...(failed.partial || {}) };
  const company = {
    id: partial.id || slugify(name),
    name,
    logo: partial.logo || null,
    website: partial.website || null,
    hq: partial.hq || null,
    founded: partial.founded || null,
    size: partial.size || null,
    description: partial.description || null,
    stage: partial.stage || "private",
    domains: Array.isArray(partial.domains) && partial.domains.length ? partial.domains : [partial.sector || "Technology"],
    sector: partial.sector || partial.domains?.[0] || "Technology",
    careersUrl: partial.careersUrl || null,
    ats: partial.ats || null,
    atsSlug: partial.atsSlug || null,
  };

  for (const field of KNOWN_BAD_PARTIAL_FIELDS[name] || []) {
    company[field] = field === "domains" ? [] : null;
  }

  if (company.website) company.website = normalizeUrl(company.website);
  if (company.website) company.logo = logoForWebsite(company.website);
  company.founded = normalizeYear(company.founded);
  company.size = normalizeSize(company.size);
  company.description = company.description ? truncate(company.description) : null;
  return company;
}

function missingFields(company) {
  const missing = [];
  for (const field of REQUIRED_FIELDS) {
    const value = company[field];
    if (value == null || value === "" || (Array.isArray(value) && value.length === 0)) missing.push(field);
  }
  return missing;
}

function isMissing(company, field) {
  return missingFields(company).includes(field);
}

function fillCompany(company, data, sourceName, { overwrite = false } = {}) {
  if (!data || typeof data !== "object") return [];
  const changed = [];

  const setField = (field, value) => {
    if (value == null || value === "" || (Array.isArray(value) && value.length === 0)) return;
    const oldValue = company[field];
    const shouldSet = overwrite || oldValue == null || oldValue === "" || (Array.isArray(oldValue) && oldValue.length === 0);
    if (!shouldSet) return;
    const same = JSON.stringify(oldValue) === JSON.stringify(value);
    company[field] = value;
    if (!same) changed.push(field);
  };

  if (data.website) {
    const website = normalizeUrl(data.website);
    if (website && (overwrite || isMissing(company, "website"))) {
      const oldWebsite = company.website;
      company.website = website;
      if (oldWebsite !== website) changed.push("website");
      const logo = logoForWebsite(website);
      if (logo && company.logo !== logo) {
        company.logo = logo;
        changed.push("logo");
      }
    }
  }

  setField("hq", data.hq ? normalizeHq(company.name, data.hq) : null);
  setField("founded", normalizeYear(data.founded));
  setField("size", normalizeSize(data.size));
  setField("description", data.description ? truncate(stripTags(data.description)) : null);
  setField("sector", data.sector);
  setField("domains", Array.isArray(data.domains) ? data.domains.filter(Boolean) : null);

  if (company.website) {
    const logo = logoForWebsite(company.website);
    if (logo && company.logo !== logo) {
      company.logo = logo;
      changed.push("logo");
    }
  }

  if (changed.length > 0) company.lastEnrichedSource = sourceName;
  return [...new Set(changed)];
}

function inferStage(company) {
  if (PUBLIC_COMPANIES.has(company.name)) return "public";
  if (Number.isInteger(company.founded) && company.founded >= CURRENT_YEAR - 6) return "startup";
  return "private";
}

function finalizeCompany(company) {
  if (company.website) {
    company.website = normalizeUrl(company.website) || company.website;
    const domain = getDomain(company.website);
    company.logo = logoForWebsite(company.website);
    if (domain) company.logoDomain = domain;
  }
  company.hq = normalizeHq(company.name, company.hq) || company.hq;
  if (!company.sector && company.domains?.length) company.sector = company.domains[0];
  if (!company.domains?.length && company.sector) company.domains = [company.sector];
  company.stage = inferStage(company);
  delete company.lastEnrichedSource;
  return company;
}

function normalizeOutputCompany(company) {
  const normalized = {
    ...company,
    domains: Array.isArray(company.domains) ? [...company.domains] : [],
  };

  fillCompany(normalized, knownDataSource(normalized), "known data", { overwrite: true });
  normalized.founded = normalizeYear(normalized.founded);
  normalized.size = normalizeSize(normalized.size) || normalized.size;
  normalized.description = normalized.description ? truncate(stripTags(normalized.description)) : null;
  return finalizeCompany(normalized);
}

function sourceLog(logs, sourceName, fields) {
  if (fields.length === 0) return;
  logs.push(`${sourceName}: ${fields.join(", ")}`);
}

function searchKeywordsFor(company) {
  const keywords = ["company", "inc", "corporation", "software", "technology"];
  const sector = company.sector || "";
  if (/AI|ML/i.test(sector)) keywords.push("artificial intelligence", "AI", "machine learning");
  if (/Fintech/i.test(sector)) keywords.push("financial", "banking", "fintech");
  if (/Defense/i.test(sector)) keywords.push("defense", "aerospace");
  if (/Restaurant|Food/i.test(sector)) keywords.push("restaurant", "food");
  if (/Health/i.test(sector)) keywords.push("health", "healthcare");
  if (/Retail/i.test(sector)) keywords.push("retail", "marketplace");
  return keywords;
}

async function wikipediaSource(company) {
  const title = await findWikipediaTitle(company);
  if (!title) return null;

  const data = {};
  const parseUrl = new URL("https://en.wikipedia.org/w/api.php");
  parseUrl.searchParams.set("action", "parse");
  parseUrl.searchParams.set("page", title);
  parseUrl.searchParams.set("prop", "wikitext");
  parseUrl.searchParams.set("format", "json");

  try {
    const parsed = await fetchWithRetry(parseUrl.toString(), { responseType: "json" });
    const wikitext = parsed?.parse?.wikitext?.["*"] || "";
    Object.assign(data, parseWikipediaInfobox(wikitext));
  } catch {
    // Summary can still be useful even when infobox parse fails.
  }

  if (!data.description && isMissing(company, "description")) {
    const description = await wikipediaSummary(title);
    if (description) data.description = description;
  }

  return Object.keys(data).length > 0 ? data : null;
}

async function findWikipediaTitle(company) {
  const searchUrl = new URL("https://en.wikipedia.org/w/api.php");
  searchUrl.searchParams.set("action", "query");
  searchUrl.searchParams.set("list", "search");
  searchUrl.searchParams.set("srsearch", `${company.name} company`);
  searchUrl.searchParams.set("format", "json");

  const json = await fetchWithRetry(searchUrl.toString(), { responseType: "json" });
  const results = Array.isArray(json?.query?.search) ? json.query.search : [];
  const tokens = slugify(company.name).split("-").filter((part) => part.length > 1);
  const keywords = searchKeywordsFor(company);

  const scored = results
    .map((result) => {
      const title = stripTags(result.title || "");
      const snippet = stripTags(result.snippet || "");
      const haystack = `${title} ${snippet}`.toLowerCase();
      const titleLower = title.toLowerCase();
      let score = 0;
      if (titleLower === company.name.toLowerCase()) score += 8;
      if (titleLower.includes(company.name.toLowerCase())) score += 5;
      for (const token of tokens) if (haystack.includes(token)) score += 2;
      for (const keyword of keywords) if (haystack.includes(keyword.toLowerCase())) score += 2;
      if (/\b(disambiguation|album|song|film|novel|episode|character|person|footballer|politician)\b/.test(haystack)) score -= 8;
      if (/\bcompany|corporation|inc\.?|software|platform|startup|technology|headquartered|founded\b/.test(haystack)) score += 3;
      return { title, snippet, score };
    })
    .sort((a, b) => b.score - a.score);

  return scored[0]?.score > 0 ? scored[0].title : null;
}

async function wikipediaSummary(title) {
  try {
    const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`;
    const json = await fetchWithRetry(url, { responseType: "json" });
    return json?.extract ? truncate(json.extract) : null;
  } catch {
    return null;
  }
}

function parseWikipediaInfobox(wikitext) {
  const infobox = extractInfobox(wikitext);
  if (!infobox) return {};
  const fields = parseTemplateFields(infobox);
  const read = (...keys) => keys.map((key) => fields[key]).find(Boolean);

  const employees = read("num_employees", "employees", "employee_count");
  const hq = read("headquarters", "hq_location", "location_city");
  const founded = read("founded", "foundation", "formation");
  const website = read("website", "url", "homepage");

  const data = {};
  if (employees) data.size = employees;
  if (hq) data.hq = hq;
  if (founded) data.founded = founded;
  if (website) data.website = website;
  return data;
}

function extractInfobox(wikitext) {
  const match = wikitext.match(/\{\{Infobox/i);
  if (!match) return null;
  const lines = wikitext.slice(match.index).split(/\r?\n/);
  const captured = [];
  let depth = 0;
  for (const line of lines) {
    captured.push(line);
    depth += (line.match(/\{\{/g) || []).length;
    depth -= (line.match(/\}\}/g) || []).length;
    if (captured.length > 1 && depth <= 0) break;
  }
  return captured.join("\n");
}

function parseTemplateFields(template) {
  const fields = {};
  let key = null;
  let value = "";

  const commit = () => {
    if (!key) return;
    fields[key] = value.trim();
  };

  for (const line of template.split(/\r?\n/)) {
    const match = line.match(/^\|\s*([^=]+?)\s*=\s*(.*)$/);
    if (match) {
      commit();
      key = match[1].trim().toLowerCase();
      value = match[2] || "";
    } else if (key) {
      value += `\n${line}`;
    }
  }
  commit();
  return fields;
}

async function websiteSource(company) {
  const candidates = guessWebsiteCandidates(company);
  for (const website of candidates) {
    try {
      const html = await fetchWithRetry(website, { retries: 1, timeoutMs: 6_000 });
      if (!looksLikeCompanySite(html, company.name, website)) continue;
      const data = parseCompanySiteHtml(html);
      if (!company.website) data.website = website;

      const aboutUrl = new URL("/about", website).toString();
      try {
        const aboutHtml = await fetchWithRetry(aboutUrl, { retries: 0, timeoutMs: 5_000 });
        if (looksLikeCompanySite(aboutHtml, company.name, website)) {
          Object.assign(data, emptyAwareMerge(data, parseCompanySiteHtml(aboutHtml)));
        }
      } catch {
        // Many company sites do not expose /about. Homepage data is enough.
      }

      return Object.keys(data).length > 0 ? data : { website };
    } catch {
      // Try the next guessed domain.
    }
  }
  return null;
}

function emptyAwareMerge(first, second) {
  const merged = { ...first };
  for (const [key, value] of Object.entries(second || {})) {
    if (merged[key] == null || merged[key] === "") merged[key] = value;
  }
  return merged;
}

function guessWebsiteCandidates(company) {
  const candidates = [];
  const knownWebsite = KNOWN_DATA[company.name]?.website;
  if (knownWebsite) candidates.push(knownWebsite);
  if (company.website) candidates.push(company.website);

  if (knownWebsite) return [...new Set(candidates)];

  const name = company.name;
  const base = compactSlug(name.replace(/^the\s+/i, ""));
  const hyphen = slugify(name.replace(/^the\s+/i, ""));
  const variants = [...new Set([base, hyphen].filter(Boolean))];
  const tlds = ["com", "io", "ai", "co", "org"];

  for (const variant of variants) {
    for (const tld of tlds) {
      candidates.push(`https://www.${variant}.${tld}/`);
      candidates.push(`https://${variant}.${tld}/`);
    }
  }

  return [...new Set(candidates)].slice(0, 14);
}

function looksLikeCompanySite(html, name, website) {
  const text = stripTags(html).toLowerCase();
  const domain = getDomain(website)?.split(".")[0] || "";
  const tokens = slugify(name).split("-").filter((token) => token.length > 2);
  const hasNameToken = tokens.some((token) => text.includes(token));
  return hasNameToken || (domain.length > 2 && text.includes(domain));
}

function parseCompanySiteHtml(html) {
  const data = {};
  const cleaned = stripTags(html);

  const metaDescription = html.match(/<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["'](?:description|og:description)["']/i);
  if (metaDescription) data.description = metaDescription[1];

  for (const json of extractJsonLd(html)) {
    Object.assign(data, emptyAwareMerge(data, dataFromStructuredJson(json)));
  }

  const foundedMatch = cleaned.match(/\b(?:founded in|founded|est\.?|established in|since)\s+(?:the year\s+)?((?:16|17|18|19|20)\d{2})\b/i);
  if (foundedMatch) data.founded = foundedMatch[1];

  const hqMatch = cleaned.match(/\b(?:headquartered|headquarters|based)\s+(?:in|at)\s+([A-Z][A-Za-z .'-]+(?:,\s*[A-Z][A-Za-z .'-]+){0,2})/);
  if (hqMatch) data.hq = hqMatch[1];

  const employeeMatch = cleaned.match(/(?:over|more than|about|around|approximately|team of|employs)\s+\d[\d,.]*(?:\.\d+)?\s*(?:k|thousand|m|million)?\+?\s+(?:employees|people|team members|staff)/i);
  if (employeeMatch) data.size = employeeMatch[0];

  return data;
}

function extractJsonLd(html) {
  const blocks = [];
  const regex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = regex.exec(html))) {
    const raw = decodeHtml(match[1].trim());
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) blocks.push(...parsed);
      else blocks.push(parsed);
    } catch {
      // Ignore invalid JSON-LD blocks.
    }
  }
  return blocks;
}

function dataFromStructuredJson(json) {
  const data = {};
  const queue = Array.isArray(json?.["@graph"]) ? [...json["@graph"]] : [json];

  for (const node of queue) {
    if (!node || typeof node !== "object") continue;
    if (node.url) data.website = node.url;
    if (node.description) data.description = node.description;
    if (node.foundingDate || node.foundingYear) data.founded = node.foundingDate || node.foundingYear;
    if (node.numberOfEmployees) data.size = typeof node.numberOfEmployees === "object"
      ? node.numberOfEmployees.value || node.numberOfEmployees.maxValue || node.numberOfEmployees.name
      : node.numberOfEmployees;

    const address = Array.isArray(node.address) ? node.address[0] : node.address;
    if (address && typeof address === "object") {
      const parts = [address.addressLocality, address.addressRegion, address.addressCountry].filter(Boolean);
      if (parts.length) data.hq = parts.join(", ");
    }
  }

  return data;
}

async function crunchbaseSource(company) {
  if (company.stage === "public") return null;

  const slugs = [
    slugify(company.name),
    compactSlug(company.name),
    slugify(company.name.replace(/\b(inc|corp|corporation|company)\b/gi, "")),
  ].filter(Boolean);

  for (const slug of [...new Set(slugs)]) {
    try {
      const url = `https://www.crunchbase.com/organization/${slug}`;
      const html = await fetchWithRetry(url, {
        crunchbase: true,
        retries: 1,
        timeoutMs: 8_000,
        headers: {
          "Accept-Language": "en-US,en;q=0.9",
        },
      });
      const data = parseCrunchbaseHtml(html);
      if (Object.keys(data).length > 0) return data;
    } catch {
      // Crunchbase commonly blocks anonymous fetches. Try the next variation.
    }
  }

  return null;
}

function parseCrunchbaseHtml(html) {
  const data = {};
  const text = stripTags(html);

  const descriptionMatch = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
  if (descriptionMatch) data.description = descriptionMatch[1];

  const foundedMatch = text.match(/\bFounded Date\s*((?:16|17|18|19|20)\d{2})\b/i)
    || text.match(/\bFounded\s*((?:16|17|18|19|20)\d{2})\b/i);
  if (foundedMatch) data.founded = foundedMatch[1];

  const hqMatch = text.match(/\bHeadquarters(?: Location)?\s*([A-Z][A-Za-z .'-]+,\s*[A-Z][A-Za-z .'-]+)/i);
  if (hqMatch) data.hq = hqMatch[1];

  const employeeEnum = html.match(/numEmployeesEnum["']?\s*:\s*["']([^"']+)["']/i);
  if (employeeEnum) data.size = employeeEnum[1];

  const employeesText = text.match(/\b(?:Number of Employees|Employees)\s*(\d[\d,.]*(?:\s*(?:-|to)\s*\d[\d,.]*)?\+?)\b/i);
  if (employeesText) data.size = employeesText[1];

  return data;
}

function knownDataSource(company) {
  return KNOWN_DATA[company.name] || null;
}

async function enrichFailedCompany(failed) {
  const company = normalizeCompanyFromFailure(failed);
  const logs = [];

  const sources = [
    ["wikipedia", wikipediaSource, false],
    ["company website", websiteSource, false],
    ["crunchbase", crunchbaseSource, false],
  ];

  for (const [sourceName, source, overwrite] of sources) {
    if (missingFields(finalizeCompany({ ...company })).length === 0) break;
    try {
      const data = await source(company);
      const fields = fillCompany(company, data, sourceName, { overwrite });
      sourceLog(logs, sourceName, fields);
    } catch (err) {
      logs.push(`${sourceName}: ${err?.message || "failed"}`);
    }
    finalizeCompany(company);
    if (missingFields(company).length === 0) break;
  }

  try {
    const fields = fillCompany(company, knownDataSource(company), "known data", { overwrite: true });
    sourceLog(logs, "known data", fields);
  } catch (err) {
    logs.push(`known data: ${err?.message || "failed"}`);
  }

  finalizeCompany(company);
  const missing = missingFields(company);
  return { company, missing, logs };
}

function failedRecord(original, result) {
  return {
    name: original.name,
    reason: result.missing.length > 0 ? "incomplete" : "not found",
    missing: result.missing,
    wikidataId: original.wikidataId || null,
    wikidataLabel: original.wikidataLabel || null,
    partial: result.company,
  };
}

function byOriginalOrder(a, b) {
  const aName = a.name;
  const bName = b.name;
  const ai = COMPANY_ORDER.indexOf(aName);
  const bi = COMPANY_ORDER.indexOf(bName);
  return (ai === -1 ? Number.MAX_SAFE_INTEGER : ai) - (bi === -1 ? Number.MAX_SAFE_INTEGER : bi);
}

function mergeCompanies(existingCompanies, resolvedCompanies, failedCompanies) {
  const failedNames = new Set(failedCompanies.map((item) => item.name));
  const mergedById = new Map();

  for (const company of existingCompanies) {
    if (!failedNames.has(company.name)) mergedById.set(company.id || slugify(company.name), company);
  }
  for (const company of resolvedCompanies) {
    mergedById.set(company.id || slugify(company.name), company);
  }

  return [...mergedById.values()].map(normalizeOutputCompany).sort(byOriginalOrder);
}

async function main() {
  const existingCompanies = await readJson(COMPANIES_PATH);
  const failedCompanies = await readJson(FAILED_PATH);
  const resolved = [];
  const remainingFailed = [];

  console.log(`Starting with ${existingCompanies.length} complete companies and ${failedCompanies.length} failed/incomplete companies.`);

  for (let i = 0; i < failedCompanies.length; i += BATCH_SIZE) {
    const batch = failedCompanies.slice(i, i + BATCH_SIZE);
    for (const failed of batch) {
      const result = await enrichFailedCompany(failed);
      const log = result.logs.length ? result.logs.join("; ") : "no source filled fields";

      if (result.missing.length === 0) {
        resolved.push(result.company);
        console.log(`✓ ${failed.name} | ${log}`);
      } else {
        remainingFailed.push(failedRecord(failed, result));
        console.log(`✗ ${failed.name} | ${log}; missing: ${result.missing.join(", ")}`);
      }
    }

    if (i + BATCH_SIZE < failedCompanies.length) await sleep(BATCH_DELAY_MS);
  }

  const mergedCompanies = mergeCompanies(existingCompanies, resolved, failedCompanies);
  remainingFailed.sort(byOriginalOrder);

  await writeFile(COMPANIES_PATH, `${JSON.stringify(mergedCompanies, null, 2)}\n`);
  await writeFile(FAILED_PATH, `${JSON.stringify(remainingFailed, null, 2)}\n`);

  console.log("");
  console.log(`Total resolved: ${resolved.length}`);
  console.log(`Total still failed: ${remainingFailed.length}`);
  if (remainingFailed.length > 0) {
    console.log("Still failed:");
    for (const failed of remainingFailed) {
      console.log(`- ${failed.name}: ${failed.missing.join(", ")}`);
    }
  }
}

if (import.meta.url === new URL(process.argv[1], "file:").href) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
