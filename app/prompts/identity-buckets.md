EXAMPLE identity buckets for the template. Replace with your own.

# Identity-coded Community Notes - buckets + template

These are notes that name a group identity, validate it, call out a visibility or credit gap, and end with an invitation. They optimize for **restacks** (a different growth axis than reply-driven Community Notes or like-driven Educational notes). A peer Note that hit 271 likes despite a tiny subscriber count followed this exact shape.

## Template (4-5 lines)

Each identity Note follows this structure, almost mechanically:

1. **Line 1-2:** Name the gap or problem the identity group is living. Specific. Concrete. Not abstract.
2. **Line 3:** Validate the group as already being the answer ("the people are here / they're already doing it / the work exists").
3. **Line 4:** Name the specific issue ("the visibility isn't / the credit isn't / the rooms haven't caught up").
4. **Line 5:** One-sentence invitation that doubles as the solution ("That's a solvable problem" / "Tag someone whose work deserves more eyes" / "Restack to amplify").

Length: 80-130 words. Format in the catalog: closest is **Bold Claim + Reality Check**.

## The 8 identity buckets Sam can actually inhabit

Rotate through these. Cooldown: an identity bucket used in the past 3 weeks is OFF-LIMITS. Choose another.

1. **self-taught-professionals** - People who taught themselves a skill without a course or a degree in it. Sam is one. The advice industry assumes you need to buy a program. The self-taught learners are already doing the work, quietly.

2. **non-technical-doers** - Non-technical professionals who build real, useful things at work without writing code. Sam's core audience. The "you have to be technical" gatekeeping ignores the people actually shipping the process improvements.

3. **late-starters** - People who started learning a new skill in their 30s, 40s, or later. Sam started Plainspoken after 10 years in operations. The "start young or never" myth erases them.

4. **builders-with-day-jobs** - People building a side project around a full-time job. Sam writes Plainspoken on early mornings while working 40 hours. The "quit and go all in" advice ignores them entirely.

5. **practical-over-theoretical** - People who care about what works on Tuesday over what sounds smart in theory. Sam's anti-jargon stance. The doers get drowned out by the explainers.

6. **time-poor-learners** - Smart professionals who want to learn but have 20 minutes, not 20 hours. Sam writes for exactly this constraint. The advice world keeps shipping 6-week courses to people who need one usable thing this week.

7. **plain-language-writers** - People who write clearly at work and get treated as less serious for it. Sam believes clarity is a skill. Dense writing gets mistaken for depth.

8. **finishers** - People who ship small, finished things instead of perfect, imaginary ones. Sam's "ship small" belief. The loud advice rewards big launches; the quiet finishers do the real work.

## Voice rules for identity Notes

- **Structurally generous, not grievance-coded.** The Note should be restackable by people outside the identity group. "The people are here" beats "we are excluded."
- **Sam must actually inhabit the identity.** If the bucket fails the test "I could write 1,500 words about why this matters to me without thinking," scrap it.
- **Never performative.** If the angle feels like virtue-signaling or hashtag-fishing, scrap it.
- **Direct, transparent, anti-jargon.** No corporate speak. Identity Notes about practical-over-theoretical can specifically weaponize Sam's dislike of jargon.
- **Match the Plainspoken voice:** short sentences, fragments OK, no throat-clearing, no em-dashes.

## Three examples that work (model on these - do NOT copy verbatim)

### Example 1 - `non-technical-doers`

> Most of the process fixes at any company come from someone who cannot write a line of code.

> They built the checklist. They cut the meeting. They made the messy thing simple. Without a single technical skill on paper.

> The non-technical doers are doing real work right now. The "you have to be technical" story hasn't caught up.

> Tag a non-technical colleague whose work quietly keeps things running.

### Example 2 - `builders-with-day-jobs`

> Almost every "go full time" success story leaves out the years of building before 9am.

> The people doing the work right now are doing it around a day job. Early mornings. Lunch breaks. Sunday afternoons.

> The side builders are shipping. The advice keeps telling them to quit first.

> If you are building around a full-time job, you are not behind. Restack if that is you.

### Example 3 - `practical-over-theoretical`

> Half the advice online sounds smart and helps nobody on Tuesday morning.

> The people who actually move things at work skip the theory. They want one method they can use today, then they go use it.

> The doers get drowned out by the explainers. That is a noise problem, not a value problem.

> If you would rather have one usable thing than ten clever ones, drop a method that worked for you below.

## Brief / write agent contract

The brief agent picks ONE identity bucket per week from the 8 (excluding cooldowns). The write agent produces ONE identity Note that follows the 4-5 line template and reports the bucket in the note's `bucket` field (e.g. `"bucket": "non-technical-doers"`). The orchestrator writes this to `community_state` so it stays cooled-down for 3 weeks.

Hard cap: never more than 1 identity Note per week. They fatigue fast.
