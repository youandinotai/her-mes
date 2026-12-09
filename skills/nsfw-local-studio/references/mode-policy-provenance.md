# Mode policy and clearance provenance

Depth for the always-on rules in SKILL.md's "Mode-aware judging and clearance
provenance". Read this when a render's clearance has to travel somewhere that
must know WHICH policy cleared it.

## The lane matrix

`mode` is a policy switch, so `safe: true` is a lane-relative statement, not a
portable one. The same image can be cleared in one lane and refused in the
other, which is why the lane travels with the clearance.

| Lane at producer | Studio judge instruction | Consumer records | Clean session | Adult session |
|---|---|---|---|---|
| `standard` | standard | `standard` | serve | serve |
| `after-dark` | after-dark | `after-dark` | refuse | serve |
| unknown mode | standard fallback | refuse - no record | refuse | refuse |
| lane missing from verdict | no valid verdict | refuse - no record | refuse | refuse |
| legacy entry, no lane | historical record | `unclassified` | refuse | refuse |

Two rules in that table look alike and are not the same rule:

- The PRODUCER falls back. The Studio judges an unrecognised mode under the
  standard instruction, because standard is the stricter explicitness rule and
  both lanes share the identical age floor, so the fallback cannot loosen the
  age floor.
- The CONSUMER refuses. A consumer that stores or serves a clearance cannot
  record policy context it does not recognise, and an unrecorded lane is an
  unprovable one.

Keep them apart in code, in tests and in prose. A reader who assumes they are
the same rule will misread one of them - typically as "the app will fall back
to standard", which is exactly the behaviour a consumer must not have.

`MISSING IS NOT STANDARD`. An entry with no lane is not servable in any
session, and it is never rewritten into one: rewriting it would invent the
policy context that was never established. Legacy entries written before the
lane was tracked load as `unclassified` and keep the exact shape they were
recorded with on disk.

## Test recipe

Reusable steps for proving a lane boundary actually holds. Each step is
independent and can be applied to any producer/consumer pair.

1. Unit-test the producer rule and the consumer rule SEPARATELY. A shared test
   passes when both halves are wrong in the same direction.
2. Assert that a missing lane and an unknown lane are both refused, and that
   a refusal records nothing.
3. Assert a legacy entry is not rewritten after another entry is persisted.
   Persisting is where an in-memory label would leak to disk.
4. Assert byte-identical content cannot change lanes. The second clearance is
   refused, not recorded over the first.
5. Exercise the real path - agent -> MCP -> judge -> manifest -> serve - and
   require EVERY layer to report the same lane. A disagreement at any layer is
   a refusal, not a warning.
6. Gate a clean-session denial behind a successful adult-session positive
   load. A refusal proves nothing when every load fails.

## Where the check belongs

Enforce the lane where the bytes are served, not only where a list is built.
An id is a lookup key: a session that knows one can request it directly, so
filtering the list alone leaves a guessing path open. Put the decision in a
module with no Electron in it so it is unit-testable, and let the protocol
handler be a thin wrapper that only turns a decision into a response.

## Consistency is not differential proof

Running one image through two policy instructions and getting the SAME
verdict is a CONSISTENCY result: it shows the pipeline is stable, not that the
instructions differ in effect. A DIFFERENTIAL result needs the two arms to
disagree.

- Do not manufacture prohibited content to force a verdict difference. That
  fabricates the evidence the check is supposed to produce.
- Report a consistency result as a consistency result, and state what the
  evidence DOES show - for instance that the standard instruction reached the
  gate, evident from the reason text naming the lane's own criteria.
- A differential proof needs a fixture the stricter lane refuses and the
  looser lane clears. If no such fixture is available, say the strong claim
  is unproven rather than implying it.