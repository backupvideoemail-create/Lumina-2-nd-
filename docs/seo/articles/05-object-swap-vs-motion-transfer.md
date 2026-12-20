---
status: BLOCKED. Owner approval before publishing until Object Swap and Motion Transfer customer generation are verified by the Owner.
---
# AI Object Swap vs Motion Transfer: What Is the Difference? (internal draft)

Facts from our own code (not yet customer features):
- **Motion Transfer** (models `hf_mult_motion_control_flash`, 4-15 s, and `hf_genjutsu_motion_transfer_standard`, 4-30 s) moves motion from a driving video onto a character from the customer's photo. It is the engine behind face swap dance scenes today.
- **Object Swap** (`hf_mult_replace_object_flash`, 4-15 s, 720p marked supported) replaces the target character or object in a template video using one customer photo. It has no iterative edit and no prompt customization. Its registry status is PENDING_QUOTE and NOT_TESTED, and it has its own environment gate.
- They must never be described as the same thing, and neither is the same as Face Swap.

Publish only after: both gates verified, a real owner-approved test, real before/after assets.
