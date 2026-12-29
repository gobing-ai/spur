/skill:sp-dev-find-issue "help to analyze the conversation session for the last step to `xxxx` to see:

- 1, why we cost so long time and so many tokens to deal with it; do we encountered any issue/loop/incorrect workflow? If any, you should find all of them and fix them all.
- 2, whether we encountered any issues need to be fixed;
- 3, whether we have any performance issues can be improve; 4, whether we have any process / workflow issues we can enhance
  "

====================================

Anything remained in current task? if any, you should get all of them done and all PASS and shippable before we commit all the changes in next step

Anything remained in these tasks for feature H? if any, you should get all of them done and all PASS and shippable before we commit all the changes in next step

====================================
You should figure out proper and safe ways to merge the following worktrees/branches back to the main branch if needed, then get rid of them if the mergings are done successfully or they are already landed on the main branch:

```
════════ Worktrees ════════
/Users/robin/xprojects/spur-new-worktrees/routing-surface  [sp/routing-surface-align]

════════ Local branches ════════
+ sp/routing-surface-align c541c3bb03 (/Users/robin/xprojects/spur-new-worktrees/routing-surface) docs(tasks): file B22 stage model routing and three backlog features
```

===================================

## Continue to enhance tabview `Decisions` in module `Observabilities`
