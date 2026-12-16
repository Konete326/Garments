---
name: unslop
description: Eliminate AI-generated writing patterns ("AI slop") across UI copy, documentation, notifications, and prose. Covers 3 levels: Typography & Mechanics, Vocabulary & Rhetoric (19 categories), and Structure & Epistemics, plus Voice Calibration and a Final Check.
---

# Unslop — Human-First Copy & Prose Guide

Use this skill whenever writing or reviewing UI copy, empty states, onboarding text, error messages, tooltips, documentation, commit/PR notes, or marketing/landing prose for **Fitness360 (Gymkhana)**.

Write like a sharp, practical human speaking to another human—clear, concrete, direct, and free of LLM ticks.

---

## Level 1: Typography & Mechanics

1. **No em-dash overload (`—`)**: Replace em-dashes used as dramatic pauses or parenthetical crutches with commas, periods, colons, or parentheses. Max 1 em-dash per paragraph, and prefer 0 in UI copy.
2. **No smart/curly quote leakage in code or mixed copy**: Keep straight quotes (`'` / `"`) in code and technical copy; don't mix typographic styles inconsistently.
3. **No decorative emoji clutter**: Never add sparkles (`✨`), rockets (`🚀`), checkmarks (`✅`), or fire (`🔥`) to headings, buttons, badges, or labels unless an explicit icon system requires it.
4. **No Title Case Everywhere**: Use sentence case for headings, buttons, labels, and navigation items (`Add member`, `Monthly dues`, `Payment failed`), not `Every Word Capitalized`.
5. **No bold lead-in bullet spam**: Avoid lists where every bullet starts with `**Bold Phrase:** Explanation...`. Write plain, scannable lines or concise sentences.
6. **No ellipsis (`...`) as fake suspense**: Use a period, or omit trailing dots in buttons and labels (except genuine truncation or active loading states like `Saving...`).
7. **Clean punctuation**: Avoid exclamation marks (`!`) in operational UI, errors, and confirmations. Reserve `!` for rare, genuine celebrations.

---

## Level 2: Vocabulary & Rhetoric (19 Categories)

Eliminate words and phrasings from these 19 AI-slop categories:

1. **Delve & Explore Verbs**: *delve, dive into, unpack, explore, navigate, embark, journey, traverse, unearth, shed light on*. -> Use: *check, read, open, look at, handle, start*.
2. **Elevate & Empower Verbs**: *elevate, empower, supercharge, turbocharge, revolutionize, transform, unlock, unleash, amplify, catalyze*. -> Use: *improve, speed up, help, enable, change*.
3. **Streamline & Leverage Verbs**: *streamline, leverage, utilize, harness, optimize, maximize, spearhead, orchestrate, synergize*. -> Use: *use, simplify, run, coordinate, speed up*.
4. **Seamless & Effortless Adjectives**: *seamless, effortless, frictionless, intuitive, turnkey, plug-and-play, out-of-the-box*. -> Use: *fast, simple, automatic, ready to use*.
5. **Robust & Cutting-Edge Adjectives**: *robust, cutting-edge, state-of-the-art, next-gen, world-class, best-in-class, bespoke, tailored*. -> Use: *reliable, modern, custom, built for*.
6. **Comprehensive & Holistic Adjectives**: *comprehensive, holistic, end-to-end, all-in-one, multifaceted, overarching, exhaustive*. -> Use: *full, complete, covers X and Y*.
7. **Crucial & Paramount Adjectives**: *crucial, pivotal, paramount, vital, indispensable, imperative, quintessential*. -> Use: *important, key, needed, required*.
8. **Dynamic & Vibrant Adjectives**: *dynamic, vibrant, thriving, bustling, ever-evolving, fast-paced, rapidly changing*. -> Use: *active, busy, changing*.
9. **Tapestry & Landscape Nouns**: *tapestry, landscape, ecosystem, paradigm, synergy, nexus, cornerstone, bedrock, pillar, realm*. -> Use: *system, setup, market, base, part, area*.
10. **Game-Changer & Milestone Nouns**: *game-changer, paradigm shift, silver bullet, deep dive, takeaway, blueprint, roadmap*. -> Use: *big improvement, summary, plan*.
11. **Dead Metaphors & Clichés**: *at the end of the day, double-edged sword, tip of the iceberg, needle in a haystack, hit the ground running, move the needle*. -> State the literal fact.
12. **Fake Enthusiasm & Hype**: *exciting, thrilled, delighted, amazing, incredible, game-changing, revolutionary*. -> State what the feature actually does.
13. **Hedge & Filler Adverbs**: *essentially, basically, arguably, undeniably, undoubtedly, interestingly, notably, importantly, remarkably*. -> Delete the adverb; keep the claim.
14. **Prepositional Padding**: *in order to, due to the fact that, in terms of, with respect to, for the purpose of, on a daily basis*. -> Use: *to, because, about, for, daily*.
15. **Inflated Transitions**: *moreover, furthermore, additionally, consequently, nevertheless, notwithstanding, in conclusion, to summarize*. -> Use: *also, so, but, still*, or start the next sentence directly.
16. **Echo & Mirror Phrases**: *not only X, but also Y*, *whether you're A or B*, *from X to Y, we've got you covered*. -> Say who it's for and what it does directly.
17. **Self-Referential AI Politeness**: *certainly, absolutely, of course, I'd be happy to, let's break this down, here's a breakdown*. -> Start directly with the content.
18. **Abstract Nominalizations**: *implementation, utilization, facilitation, optimization, operationalization, prioritization*. -> Use active verbs (*set up, use, help, tune, run, rank*).
19. **Vague Quantifiers & Buzz-Plurals**: *a myriad of, a plethora of, countless, various, myriad, solutions, offerings, capabilities, functionalities*. -> Give the real number or name the actual items (*tools, features, plans*).

---

## Level 3: Structure & Epistemics

1. **Lead with the point**: Put the action, outcome, or answer in the first sentence. Never warm up with throat-clearing ("In today's fast-paced fitness industry...").
2. **Rule of Three rejection**: Don't force every idea into triplets ("fast, reliable, and scalable"). Use 1 or 2 concrete facts if that's all that's true.
3. **No false symmetry or manufactured balance**: Avoid "On one hand... on the other hand..." when one side is clearly right or the UI just needs one instruction.
4. **Specifics over abstractions**:
   - Bad: *Manage your gym operations seamlessly with comprehensive member insights.*
   - Good: *Track member check-ins, monthly dues, and trainer schedules in one place.*
5. **Honest epistemics**: Never invent metrics, guarantees, or fake certainty. If a field is optional or an action is permanent, say so plainly (*"This permanently deletes the member's attendance history."*).
6. **Short paragraphs and tight UI strings**:
   - Button labels: 1–3 words (`Save member`, `Record payment`, `Export CSV`).
   - Empty states: 1 short sentence explaining what appears here + 1 clear action.
   - Error messages: What went wrong + how to fix it in plain words.

---

## Voice Calibration (Fitness360 / Gymkhana)

- **Tone**: Practical, grounded, respectful, and crisp—built for gym owners, front-desk staff, trainers, and members.
- **Reading level**: Everyday English (plain words a front-desk receptionist or member reads in one glance).
- **UI consistency**:
  - Use consistent domain nouns: `Member`, `Plan`, `Payment`, `Check-in`, `Trainer`, `Expense`.
  - Never switch mid-screen between *Client / Customer / Member* or *Fee / Due / Subscription* without a clear reason.
- **Bilingual/Roman Urdu friendliness**: When replying to the user in Roman Urdu, keep the same direct, slop-free clarity—no robotic filler.

---

## Final Check (Before Shipping Any Copy)

Run this 5-point pass before finalizing text:

1. **Em-dash & emoji scan**: Zero decorative emojis, zero em-dash crutches.
2. **19-category word scan**: No *delve, leverage, seamless, robust, comprehensive, elevate, tapestry, myriad, utilize*, etc.
3. **Sentence case & active voice**: Headings/buttons in sentence case; verbs are concrete actions.
4. **First-sentence test**: Does the first line state the real point with zero throat-clearing?
5. **Read-aloud test**: Would a real gym manager say this out loud? If it sounds like a brochure or chatbot, rewrite it shorter.
