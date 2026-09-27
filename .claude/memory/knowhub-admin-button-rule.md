---
name: knowhub-admin-button-rule
description: Owner ruling 2026-09-13 on admin action buttons — one style per ACTION TYPE (all Create alike, all Edit alike), not one style for everything
metadata:
  type: feedback
---

Owner ruling 2026-09-13: "one button style" means every Create button is identical
across pages, every Edit button is identical, every Delete identical — it does NOT mean
Create and Edit share one style. Mapping in `admin/src/app/shared/buttons.ts`:
Create/Add/Save/Approve → primary; Edit/Cancel/Refresh → secondary; View → ghost;
Delete/Reject arm → danger stroked; confirm destructive → danger; icon-only → icon.

**Why:** the owner reads visual consistency per action, so a user learns "blue = create,
grey = edit" across the whole admin.

**How to apply:** any new admin page or dialog picks the variant from the action, never
invents a class string; reviewers check the page→button→variant table. See
[[phase-7-5-resume]].
