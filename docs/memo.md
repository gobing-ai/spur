/skill:sp-dev-find-issue "help to analyze the conversation session for the last step to `xxxx` to see:

- 1, why we cost so long time and so many tokens to deal with it; do we encountered any issue/loop/incorrect workflow? If any, you should find all of them and fix them all.
- 2, whether we encountered any issues need to be fixed;
- 3, whether we have any performance issues can be improve; 4, whether we have any process / workflow issues we can enhance
  "

====================================

Anything remained in current task? if any, you should get all of them done and all PASS and shippable before we commit all the changes in next step

Anything remained in these tasks for feature L6? if any, you should get all of them done and all PASS and shippable before we commit all the changes in next step

====================================
You should figure out proper and safe ways to merge the following worktrees/branches back to the main branch if needed, then get rid of them if the mergings are done successfully or they are already landed on the main branch:

```
════════ Worktrees ════════
/Users/robin/xprojects/spur-new-worktrees/routing-surface  [sp/routing-surface-align]

════════ Local branches ════════
+ sp/routing-surface-align c541c3bb03 (/Users/robin/xprojects/spur-new-worktrees/routing-surface) docs(tasks): file B22 stage model routing and three backlog features
```

===================================
For Grok Bot/Muse/Rakazo, one question here is how can we leverage their capacity with our agents or how to communicate with them or their leader bots with our bots. Via MCP? or any other solution? Or any other existing open source solutions?

I already downloaded the source code of Rakazo in `vendors/rakazo` for your reference. If needed, you should find out the answer based on the comprehensive code review on it;

For Grok Bot and Muse, we should have some web researches to figure out the proper solution.

By the end of this study, if we can figure out an universdal solution with them, that will be great.

=====================
More questions here:

- For Spur, do you thing it's a good idea to mapping spur tasks with the bot task? or decorate the bot task as somekind of special spur tasks, so that we can manage them centralizely? and why?
- For Spur, for the same reason, how about spur inbox with the bot inbox as you just mentioned? and why?
- For superskill, as of today, we leverage it to make a given claude code style plugin to support all coding agents. but MCP configuration is not included. As we will add more and more MCP config for Grok Bot/Muse/Rakazo, do you think it's worth to includ MCP config into it as a worth feature for current job? Or we'd better implement it as a seperated and independent feature for superskill?
- As we mentioned before, for programming language preference, we should go with Typescript > Bash shell > Python. so if possible, for these `adaptors/`, `scripts/` and etc, we should go with Bun + Typescript + Biome tech stack.
