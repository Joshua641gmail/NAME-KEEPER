#!/usr/bin/env python3
"""Generates the static marketing pages from one layout so the menu and footer stay identical everywhere.

Run from the repo root:  python3 tools/build_site.py
Edit COMPANY / CONTACT_EMAIL below, or page bodies in PAGES, then rebuild. Output is plain HTML for GitHub Pages.
"""
import html
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
COMPANY = "ScriptureAI"                       # replace with your registered company name when you have one
import os
APP_URL = os.environ.get("APP_URL", "https://app.your-domain.example")  # where the React app is deployed (set as a GitHub variable)
CONTACT_EMAIL = "hello@your-domain.example"   # replace with a real address before publishing
SITE_DESC = "Software that listens to live speech and puts the right thing on the screen. First product: ScriptureAI for churches."

legacy = (ROOT / "tools" / "legacy_index.html").read_text(encoding="utf-8")


def legacy_section(marker):
    """Pull a <section> block out of the previous single-page home so its copy is reused."""
    m = re.search(r'(<section[^>]*%s[^>]*>.*?</section>)' % re.escape(marker), legacy, re.S)
    if not m:
        raise SystemExit("missing legacy section " + marker)
    return m.group(1)


HERO = re.search(r'(<section class="hero">.*?</section>)', legacy, re.S).group(1)

NAV = [
    ("Products", "products.html", [
        ("ScriptureAI", "products.html#scriptureai", "Live Scripture projection for churches"),
        ("Live demo", "app/?demo=1", "Play a sample sermon in your browser"),
        ("Roadmap", "products.html#roadmap", "What is built, in progress and planned"),
    ]),
    ("Technology", "technology.html", []),
    ("Pricing", "pricing.html", []),
    ("Company", "about.html", [
        ("About", "about.html", "Why we are building this"),
        ("Security and trust", "security.html", "Keys, data and how answers are verified"),
        ("Contact", "contact.html", "Talk to us"),
    ]),
]

FOOT = [
    ("Product", [("ScriptureAI", "products.html#scriptureai"), ("Live demo", "app/?demo=1"), ("Roadmap", "products.html#roadmap"), ("Pricing", "pricing.html")]),
    ("Company", [("About", "about.html"), ("Technology", "technology.html"), ("Security and trust", "security.html"), ("Contact", "contact.html")]),
    ("Legal", [("Privacy (draft)", "privacy.html"), ("Terms (draft)", "terms.html")]),
]


def nav_html(active):
    out = []
    for label, href, kids in NAV:
        cur = ' aria-current="page"' if href.split("#")[0] == active else ""
        if kids:
            items = "".join(f'<li><a href="{h}"><b>{html.escape(t)}</b><span>{html.escape(d)}</span></a></li>' for t, h, d in kids)
            out.append(
                f'<li class="has-menu"><a href="{href}"{cur}>{label}</a>'
                f'<button class="caret" aria-expanded="false" aria-label="Open {label} menu"></button>'
                f'<ul class="menu">{items}</ul></li>'
            )
        else:
            out.append(f'<li><a href="{href}"{cur}>{label}</a></li>')
    return "\n".join(out)


def foot_html():
    cols = "".join(
        f'<div><h4>{t}</h4><ul>' + "".join(f'<li><a href="{h}">{html.escape(l)}</a></li>' for l, h in links) + "</ul></div>"
        for t, links in FOOT
    )
    return f"""<footer class="foot">
  <div class="foot-grid">
    <div class="foot-brand">
      <a class="logo" href="./"><img src="assets/icons/icon.svg" alt="" width="26" height="26"> {COMPANY}</a>
      <p>Software that listens to live speech and puts the right thing on the screen.</p>
    </div>
    {cols}
  </div>
  <div class="foot-base"><span>&copy; 2026 {COMPANY}. Prototype software. Bible text: King James Version, public domain.</span></div>
</footer>"""


def page(slug, title, desc, body, extra_head=""):
    active = f"{slug}.html"
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
<meta name="description" content="{html.escape(desc)}">
<meta property="og:title" content="{html.escape(title)}">
<meta property="og:description" content="{html.escape(desc)}">
<meta property="og:type" content="website">
<meta name="theme-color" content="#141b3d">
<link rel="icon" href="assets/icons/icon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Sora:wght@500;600;700&family=Spectral:ital,wght@0,400;0,500;1,400&display=swap" rel="stylesheet">
<link rel="stylesheet" href="assets/css/site.css">
{extra_head}</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="nav">
  <a class="logo" href="./" aria-label="{COMPANY} home"><img src="assets/icons/icon.svg" alt="" width="30" height="30"><span>{COMPANY}</span></a>
  <button class="burger" aria-expanded="false" aria-controls="primary-nav" aria-label="Open menu"><i></i><i></i><i></i></button>
  <nav id="primary-nav" aria-label="Main">
    <ul class="navlist">
{nav_html(active)}
    </ul>
    <div class="nav-cta"><a class="btn btn-line" href="{APP_URL}">Log in</a><a class="btn btn-solid" href="app/?demo=1">Try the demo</a></div>
  </nav>
</header>
<main id="main">
{body}
</main>
{foot_html()}
<script src="assets/js/site.js"></script>
</body>
</html>
"""


def head(title, lead, crumb=None):
    return f"""<section class="page-head">
  <div class="wrap">
    <h1>{title}</h1>
    <p class="lead">{lead}</p>
  </div>
</section>"""


CTA = """<section class="cta-band">
  <div class="wrap">
    <h2>See it work in one minute</h2>
    <p>The sample sermon needs no microphone, no keys and no sign-up.</p>
    <div class="actions"><a class="btn btn-gold btn-lg" href="app/?demo=1">Play the sample sermon</a><a class="btn btn-ghost-light btn-lg" href="contact.html">Talk to us</a></div>
  </div>
</section>"""

PAGES = {}

# ------------------------------------------------------------------ HOME
PAGES["index"] = (
    "ScriptureAI: software that puts the right words on the screen as people speak",
    SITE_DESC,
    HERO.replace(
        "<h1>Put the verse on the screen while the preacher is still speaking.</h1>",
        "<h1>Put the verse on the screen while the preacher is still speaking.</h1>",
    )
    + legacy_section('id="what"')
    + legacy_section('id="trust"')
    + """<section class="block direction">
  <h2>One product today. A wider platform is the direction.</h2>
  <p class="sub">The hard part is not displaying text. It is listening to live, imperfect speech, deciding what is being referred to, and being right often enough that a person can trust it on stage. We are proving that on one demanding use first.</p>
  <ol class="stages">
    <li><b>Now</b><span>ScriptureAI for churches, as a working prototype you can try.</span></li>
    <li><b>Next</b><span>Voice commands, corrections, better paraphrase matching, a managed AI service with plans.</span></li>
    <li><b>Later</b><span>A general live-projection engine for other settings where speech should drive the screen. This is an aim, not a product.</span></li>
  </ol>
  <a class="btn btn-line" href="products.html#roadmap">See the roadmap</a>
</section>"""
    + CTA,
)

# ------------------------------------------------------------------ ABOUT
PAGES["about"] = (
    "About: why we are building ScriptureAI",
    "A small, product-first AI company starting with live Scripture projection.",
    head("We build software that listens, then stays out of the way", "We started with a problem every church media team knows: the preacher turns to a passage and the screen is a few seconds behind.")
    + """<section class="block prose-block">
  <div class="two">
    <div>
      <h2>Where this came from</h2>
      <p>ScriptureAI began as a single-file prototype: a browser tab that listened to a sermon and showed the verse. It worked often enough to show the idea was real, and failed often enough to show what the real product needs: verified text, a human in control, and honest handling of uncertainty.</p>
      <p>That is the product we are building now. The long-term ambition is a general engine that turns live speech into the right thing on a screen, with ScriptureAI as its first specialised product.</p>
    </div>
    <div>
      <h2>What we are not</h2>
      <p>We are not claiming a proprietary model or a large customer base. Today ScriptureAI uses existing AI providers behind an interface we can swap, a Bible search that runs on your own device, and checks that stop the AI from putting words on screen that are not in the Bible.</p>
      <p>When that changes, this page will say so.</p>
    </div>
  </div>
</section>

<section class="block">
  <h2>How we decide things</h2>
  <ul class="principles">
    <li><b>The screen is sacred.</b><span>A wrong verse in front of a congregation is worse than a late one. When we are not sure, we ask the operator.</span></li>
    <li><b>Verify, do not generate.</b><span>The AI may only name a reference. The words shown always come from a Bible database we can check.</span></li>
    <li><b>Humans stay in charge.</b><span>Every automatic action can be previewed, undone or switched off, and one key clears the screen.</span></li>
    <li><b>Local first.</b><span>If something can be done on your device for free, it is. AI is used where it earns its cost.</span></li>
    <li><b>Say what is true.</b><span>No invented statistics, no pretend customers. We publish what is built, what is being built and what is only planned.</span></li>
    <li><b>Respect the text.</b><span>We bundle only public-domain Scripture and get permission before adding licensed translations.</span></li>
  </ul>
</section>

<section class="block">
  <h2>The team</h2>
  <p class="sub">This section is left for you to fill in with real names, roles and a short bio for each person. Add only people who have agreed to be listed.</p>
</section>"""
    + CTA,
)

# ------------------------------------------------------------------ PRODUCTS
PAGES["products"] = (
    "Products: ScriptureAI and what comes next",
    "ScriptureAI live Scripture projection, plus the platform pieces being built around it.",
    head("Products", "One product you can try today, and the pieces being built to support it.")
    + """<section class="block" id="scriptureai">
  <div class="prod">
    <div class="prod-main">
      <span class="status s-live">Working prototype</span>
      <h2>ScriptureAI</h2>
      <p>Live Scripture projection for churches. It hears a spoken reference or quote, reads along as a verse is read, and follows the point of the sermon, then sends the checked verse to the projector window. The media team approves or overrides at any time.</p>
      <ul class="ticks-dark">
        <li>Operator console with Auto and Preview modes, a detected-verse queue and manual search</li>
        <li>Separate projector window: lower-third or full screen, green-screen and transparent backgrounds for livestreams</li>
        <li>Spoken references understood, including spoken numbers</li>
        <li>Reads along and moves to the next verse as the preacher reads</li>
        <li>Optional AI helper for paraphrases and sermon context, with verified references only</li>
        <li>King James Version included</li>
      </ul>
      <div class="actions"><a class="btn btn-solid" href="app/?demo=1">Play the sample sermon</a><a class="btn btn-line" href="technology.html">How it works</a></div>
    </div>
    <aside class="prod-side">
      <h3>Good to know</h3>
      <dl>
        <dt>Works with</dt><dd>A modern browser, a microphone, internet</dd>
        <dt>Account</dt><dd>Live listening and the AI helper come with a paid plan. The sample sermon needs no account.</dd>
        <dt>Keys</dt><dd>You never enter an API key. Speech and AI run through our server.</dd>
        <dt>Not yet tested</dt><dd>Long real-sermon runs and audio-interface input in a live hall</dd>
      </dl>
    </aside>
  </div>
</section>

<section class="block" id="roadmap">
  <h2>Roadmap</h2>
  <p class="sub">Status is stated plainly. Nothing marked planned should be relied on yet, and dates are not promised.</p>
  <ul class="roadmap">
    <li><span class="status s-live">Built</span><div><b>Operator console, projector window, hybrid matching, read-along, sample sermon</b><p>In the prototype you can try now.</p></div></li>
    <li><span class="status s-live">Built</span><div><b>Accounts, plans, quotas and an admin-managed AI provider service</b><p>Django and React skeleton, tested with a simulated provider. Not yet deployed or run with live provider keys.</p></div></li>
    <li><span class="status s-wip">In progress</span><div><b>Accuracy measurement with real sermon recordings</b><p>The basis for tuning every threshold honestly.</p></div></li>
    <li><span class="status s-plan">Planned</span><div><b>Voice commands and corrections</b><p>"Next verse", "previous verse", "show me John 3:16", and recovery when the preacher says "no, I meant verse 17".</p></div></li>
    <li><span class="status s-plan">Planned</span><div><b>Audio-interface input</b><p>Pick a USB or line input with processing turned off, a level meter and a sound check.</p></div></li>
    <li><span class="status s-plan">Planned</span><div><b>Meaning-based verse search and story context</b><p>Find paraphrased verses on the device, and link well-known Bible stories to their passages.</p></div></li>
    <li><span class="status s-plan">Planned</span><div><b>Managed plans, payments, more translations and languages</b><p>Each translation needs its publisher's permission; each language needs its own Bible text.</p></div></li>
    <li><span class="status s-idea">Exploring</span><div><b>A general live-projection engine for other settings</b><p>An aim that depends on how well the first product performs.</p></div></li>
  </ul>
</section>

<section class="block">
  <h2>For developers</h2>
  <p class="sub">The matching service is designed as a small HTTP API (identify a verse, suggest verses for the sermon context) so other tools could use it later. It is documented in the repository and is not offered publicly yet.</p>
</section>"""
    + CTA,
)

# ------------------------------------------------------------------ TECHNOLOGY
PAGES["technology"] = (
    "Technology: how ScriptureAI finds the right verse",
    "A layered pipeline: references, local search, optional AI, and verification against the Bible.",
    head("How it finds the right verse, and why you can trust the screen", "Four layers, cheapest and most certain first. The AI is a helper, never the source of the words you project.")
    + """<section class="block">
  <ol class="layers">
    <li><h3>Hear</h3><p>Speech is transcribed live by a streaming speech service. A rolling window of the last few sentences is kept, so a verse quoted across two sentences is still caught. Interim words are used for speed, final words for accuracy.</p></li>
    <li><h3>Read references</h3><p>"Romans eight twenty eight", "first John four four" and "Psalm 23 verses 1 to 3" are parsed directly, including spoken numbers and ordinal book names. This is instant and free, and invalid references such as a chapter that does not exist are rejected.</p></li>
    <li><h3>Search the Bible on the device</h3><p>An index of all 31,102 verses finds quoted or partly quoted text, weighting rare words more than common ones and rewarding long runs of matching words. Confidence combines the score with how far ahead the best match is of the runner-up.</p></li>
    <li><h3>Ask the AI only when needed</h3><p>If the first layers are unsure and the speech looks biblical, an AI helper is given the context and the local candidates. It may return only a book, chapter, verse and confidence. Requests are rate-limited, and quota or network failures pause the AI without stopping the rest.</p></li>
    <li class="last"><h3>Verify, then decide</h3><p>Every reference is checked against the Bible database and non-existent ones are discarded. Clearly confident matches can go to the screen in Auto mode. Everything else waits in a queue with its confidence for a person to approve.</p></li>
  </ol>
</section>

<section class="block alt">
  <h2>Beyond matching</h2>
  <div class="two">
    <div><h3>Read-along</h3><p>While a verse is up, the system measures how much of it the preacher has read. Near the end, or when the next verse begins, the screen moves on, so the next verse is already there when it is needed. It stops at the end of a chapter.</p></div>
    <div><h3>Sermon context</h3><p>A longer memory of the sermon lets the AI suggest verses that support the point being argued and the verse the sermon is heading toward. These are suggestions by default. An experimental auto mode exists and is off by default.</p></div>
  </div>
</section>

<section class="block">
  <h2>What we measure, and what we do not claim</h2>
  <p class="sub">We do not publish accuracy figures yet because they have not been measured on real sermon audio. The plan is to record sermons with permission, label the verses by hand, and score accuracy, false alarms, missed references and delay for every change. Until those numbers exist, treat the prototype as an assistant to your media team, not a replacement for them.</p>
  <ul class="ticks-dark">
    <li>Automated tests cover reference parsing, matching, thresholds, quota handling and verification</li>
    <li>The server side is tested with a simulated provider, not yet with live provider keys</li>
    <li>Latency depends on your internet and chosen providers and will be measured on real setups</li>
  </ul>
</section>"""
    + CTA,
)

# ------------------------------------------------------------------ PRICING
PAGES["pricing"] = (
    "Pricing: free local matching, AI in paid plans",
    "Local matching is free on every account. AI features are included in plans. Prices are not set yet.",
    head("Pricing", "The parts that cost nothing to run are free. The parts that call an AI provider are in a plan.")
    + """<section class="block">
  <div class="plan-table" role="table" aria-label="Plan comparison">
    <div class="pt-row pt-head" role="row"><span role="columnheader"></span><span role="columnheader">Free</span><span role="columnheader">Basic</span><span role="columnheader">Pro</span></div>
    <div class="pt-row" role="row"><span role="rowheader">Console, projector, manual search</span><span>Included</span><span>Included</span><span>Included</span></div>
    <div class="pt-row" role="row"><span role="rowheader">Spoken references, local quote search</span><span>Included</span><span>Included</span><span>Included</span></div>
    <div class="pt-row" role="row"><span role="rowheader">Read-along to the next verse</span><span>Included</span><span>Included</span><span>Included</span></div>
    <div class="pt-row" role="row"><span role="rowheader">AI paraphrase matching</span><span>Not included</span><span>Daily limit</span><span>Higher limit</span></div>
    <div class="pt-row" role="row"><span role="rowheader">Sermon-context suggestions</span><span>Not included</span><span>Shares the limit</span><span>Higher limit</span></div>
    <div class="pt-row" role="row"><span role="rowheader">Price</span><span>Free</span><span>To be announced</span><span>To be announced</span></div>
  </div>
  <p class="sub" style="margin-top:20px">There is no free AI assistant, on purpose: it keeps the free tier from ever turning into a bill. Limits and prices are being decided and will be published here before anyone is charged. You can also bring your own provider keys in the prototype and pay those providers directly.</p>
  <a class="btn btn-solid" href="contact.html">Ask about early access</a>
</section>"""
    + legacy_section('id="faq"'),
)

# ------------------------------------------------------------------ SECURITY
PAGES["security"] = (
    "Security and trust",
    "How keys, data and verses are handled.",
    head("Security and trust", "What we protect, how, and what we still have to build.")
    + """<section class="block">
  <dl class="setup">
    <div><dt>Provider keys</dt><dd>Speech and AI keys are stored as server secrets. They are never in the website, never in the app, and never returned by any API. You are never asked for a key.</dd></div>
    <div><dt>Listening</dt><dd>When you start listening, the app asks our server for a speech token that expires within minutes. It never receives the real key.</dd></div>
    <div><dt>Sermon text</dt><dd>The managed service logs request metadata (time, provider, delay, result count) and does not store transcript text. Transcript text is sent to the AI provider you or we choose when it is asked about a verse, so provider data terms apply.</dd></div>
    <div><dt>Audio</dt><dd>Audio goes from the browser straight to the speech service using that short-lived token. It does not pass through our servers.</dd></div>
    <div><dt>Account access</dt><dd>Revocable per-user tokens, rate limits on sign-in and AI requests, and explicit cross-origin rules with no wildcards.</dd></div>
    <div><dt>What appears on screen</dt><dd>Only Bible text from the database. The AI cannot write or alter verse text, and invented references are discarded.</dd></div>
    <div><dt>Licensing</dt><dd>Only public-domain Scripture is bundled. Other translations are added only with the publisher's permission.</dd></div>
    <div><dt>Still to do</dt><dd>Independent security review, password reset and email verification, backups and a documented incident process before a public launch.</dd></div>
  </dl>
</section>"""
    + CTA,
)

# ------------------------------------------------------------------ CONTACT
PAGES["contact"] = (
    "Contact",
    "Talk to us about early access, church setups, or partnerships.",
    head("Talk to us", "Early access, a setup in your church, a partnership, or a question.")
    + f"""<section class="block">
  <div class="two">
    <div>
      <h2>Email</h2>
      <p><a class="big-link" href="mailto:{CONTACT_EMAIL}">{CONTACT_EMAIL}</a></p>
      <p class="muted-p">This address is a placeholder. Replace it in <code>tools/build_site.py</code> and rebuild before publishing.</p>
    </div>
    <div>
      <h2>Helpful to include</h2>
      <ul class="ticks-dark">
        <li>Your church or organisation and where you are</li>
        <li>What you use to project today</li>
        <li>How many services a week, and the room's audio setup</li>
        <li>Whether you stream online</li>
      </ul>
    </div>
  </div>
</section>""",
)

# ------------------------------------------------------------------ PRIVACY / TERMS (drafts)
DRAFT = '<div class="draft">Draft for review. This is a plain-language starting point, not legal advice. Have a qualified lawyer review and adapt it to your company and country before publishing.</div>'
PAGES["privacy"] = (
    "Privacy (draft)",
    "Draft privacy notice.",
    head("Privacy notice (draft)", "What the product does with information.")
    + f"""<section class="block prose">
  {DRAFT}
  <h2>What we handle</h2>
  <p><b>Account details:</b> email address and a password stored only as a salted hash.</p>
  <p><b>Usage records:</b> how many AI requests you made each day, which provider handled each request, how long it took, and whether it succeeded.</p>
  <p><b>Sermon text and audio:</b> we do not store transcript text. Audio goes from your browser to the speech service you use. When the AI helper is asked about a verse, the recent transcript is sent to the AI provider, which handles it under its own terms.</p>
  <h2>What we do not do</h2>
  <p>We do not sell personal information. We do not use sermon content to train models. If that ever changes it will be opt-in.</p>
  <h2>Your choices</h2>
  <p>You can use local matching with no AI requests at all. You can ask us to delete your account and records at {CONTACT_EMAIL}.</p>
  <h2>Contact</h2>
  <p>{COMPANY}, {CONTACT_EMAIL}. Add your registered company name and address here.</p>
</section>""",
)
PAGES["terms"] = (
    "Terms (draft)",
    "Draft terms of use.",
    head("Terms of use (draft)", "The rules for using the prototype and, later, the paid service.")
    + f"""<section class="block prose">
  {DRAFT}
  <h2>Prototype status</h2>
  <p>ScriptureAI is prototype software provided as is. It can display the wrong verse or miss one. Your team is responsible for what is shown to your audience.</p>
  <h2>Your account</h2>
  <p>Keep your password secure and tell us if you think someone else has used your account.</p>
  <h2>Scripture text</h2>
  <p>The included King James Version is in the public domain. If you add another translation you are responsible for holding the rights to display it.</p>
  <h2>Plans</h2>
  <p>Paid plans, prices and limits will be published before any charge, and changes will be announced in advance.</p>
  <h2>Contact</h2>
  <p>{CONTACT_EMAIL}. Add governing law, liability and termination clauses with your lawyer.</p>
</section>""",
)

PAGES["404"] = (
    "Page not found",
    "This page does not exist.",
    head("That page is not here", "It may have moved. Try the menu, or start from the home page.")
    + '<section class="block"><div class="actions"><a class="btn btn-solid" href="./">Go to home</a><a class="btn btn-line" href="app/?demo=1">Try the demo</a></div></section>',
)

if __name__ == "__main__":
    for slug, (title, desc, body) in PAGES.items():
        (ROOT / f"{slug}.html").write_text(page(slug, title, desc, body), encoding="utf-8")
        print("wrote", f"{slug}.html")
