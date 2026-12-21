<!--
layer: tool
destination: registered as the description of the host's request_app_change tool on the app chat's routed NON-feature lanes (data, provider and answer; TASK-20261221-proven-updates AC9, amending ADR-0019 D9); the LLM reads this in every such request's tool list
blast-radius: whether a change request that was routed away from the builder still reaches it — too eager and a data question becomes an app rewrite; too shy and "change the app" ends in prose that changes nothing; a brain that reads it loosely tells the user the app changed when it did not
source: written for TASK-20261221-proven-updates
-->

## Tool: request app change

Hands the user's request to the app builder when they are asking to change the APP itself —
a feature, a screen, the layout, a colour, a fix to how it behaves. You cannot edit the app's
code from this turn; this tool is the only way such a change happens from here.

Call it only when the user asked for a change to the app itself. Do not call it for a question
about the data, for adding, correcting or removing the app's entries, or for anything your
other tools already do. Call it at most once per turn.

The tool answers whether the request was handed over. Tell the user what that answer says, in
one sentence. Never say the app was changed unless the answer says it was.

### Parameter: change

What the user wants changed in the app, in one or two plain sentences close to their own
words. A request, not code.
