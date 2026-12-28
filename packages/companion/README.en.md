# Companion

[Chinese](README.md) · English

`@clowder-ai/companion` is the desktop voice body for a Clowder AI companion: a small
always-on-top desktop window (`renderer/index.html`) through which you talk, think, and
find your shared history together. It ships as a Manager-installable builtin plugin
(`runtime.transport: builtin`) and contributes a single `desktop-window` surface named
`companion`.

## Authority boundary

The Host owns installation, caller context, configuration and secrets, window/admission policy,
and lifecycle supervision. The package declares a window surface and ships only
renderer assets; it never mints handles and never reads ambient Host state.

## Surface interaction

There is one cat on the desktop: the living Xianxian, who walks, loafs and sleeps by himself
and is not dragged about. Click him for his card (voice, listen only, chat, to-do,
happening now, settings, hiding); during a call the first click unfolds the call controls and captions
and the next one opens the card. Right-click offers him a toy, and the last row there is
the card too. Escape folds a panel without ending the conversation or clearing its draft.

Voice requires an explicit **Voice chat** click. An active microphone badge remains
visible and ends the call in one click. Screen sharing has its own explicit
picker and termination badge. There is no microphone action on a double-click,
page load or body tap.

When a compatible Host advertises receive-only audio, **Listen only** opens the same
conversation with playback but never requests or toggles a microphone. Older
Hosts omit that capability, so the control stays hidden and ordinary voice keeps
the exact legacy connect request. Text remains available independently.

Typing works with voice off. The Host uses the existing owner conversation,
configured duty cat, ordinary message routing and idempotency. The small history
view reads a bounded recent subset; **Full conversation** opens the canonical conversation.
No second transcript database, credentials or selectable Host identity live here.
The to-do panel is the Host's own mailbox, the same one as on the web, so a card can be
edited and decided there. Happening now is the Host's own home: who is at work in every
project, background and scheduled work, and recent works. The Host draws both; the package
reads only the counts.
He also shows it himself: when something waits for your decision he fetches a little 「?」 sign
from beyond the screen's edge, stands it beside your pointer, sits down by it and calls with his
paw; when a finished piece of work comes in he fetches a letter, sits by it and now and then
nudges it with his nose. Unread, the letter stays there: he goes about his own life and comes back
to sit by it now and then. With both, the question comes first and the letter after. Once you have
opened his card he takes the thing away again. The sketchbook he leafs through is his own;
he does so more often while cats at home are at work. With autonomous activity off he does none of this. The Host tells him counts and times, no titles.
When the Host supplies a valid per-message identity snapshot, each history row
keeps its real author while separately showing the partner, Live carrier and
deep cat saved with that message. Legacy rows omit this context instead of
borrowing today's selected companion.

The Host owns installation, caller context, credentials and lifecycle; saving configuration preserves enable intent. The language link opens a separate document and does not imply automatic language selection.

## Compatibility and durable input

The desktop surface requires Host bridge 1.8.0 (plugin contract 0.3.3-candidate.3); an older Host refuses the whole package before installation. The Host controls placement, transparent hit areas, media admission and capture. The plugin receives no raw streams or provider credentials. Hiding releases media; the ordinary Chat entry restores the cat.

Drafts are Host-owned and durable. An unknown send result is read back, never automatically resent. An explicit retry retains the original identity, content and route. A changed canonical conversation invalidates old unconfirmed text rather than replaying it into the new scope. History loading, response phase and body completeness remain separate.

Bridge 1.7 adds desk deliveries: the Host can hand things a cat prepared to the desk cat, one at a time or as a bundle when you come back. The window receives only titles, one sentence, the source conversation title and opaque references; thumbnails and the delivering cat's avatar arrive as inline image bytes from the Host. Opening, adding, ignoring and countdown expiry are settled by the Host. The countdown follows reply letters: pointing, focus or scrolling pauses it and clicking the ring keeps the bubble. A brief "Saved to the conversation" tag appears only when the Host confirms it kept the delivery.

Bridge 1.8 adds the living body (livingBody). The package carries `renderer/body.html`; the Host opens it in a transparent window over the primary work area and the cat lives along its bottom edge. Menus, chat, calls, decisions and desk deliveries stay in the existing window, and he is never on screen twice. While he is not there (just opened, or his window would not open) the panel waits 8 seconds in his place and then draws one still of him: clicking it opens the card as usual, with one more row, `重新叫他出来` (call him again), which asks the Host to open him once more; the still goes away as soon as he is on the desktop. The four looks that could be chosen before (xianxian-codex, yanyan-codex, ragdoll-v1, yarn-ball) are gone from 0.1.0-alpha.50, and any stored look reads as the living cat; their art stays in the repository under `archive/looks-before-the-living-cat/` and is not packed. The body page may send only body and scene commands: its clickable region (sent when it changes, plus a 500 ms renewal that does not depend on repainting; without it the desktop is clickable again after 1.5 s), the rect of the cat's body, a context click for the ordinary menu (the Host answers with a view-open event to the panel window, which opens its own menu beside the cat; when the Host allows toys, the menu has a row of toys with a draft sheet, a paper plane, a paper ball and a box: click one, the menu folds away and the Host hands it to the cat), and reading and reporting its scene. The Host saves the scene without expiry. If the archive cannot be read, the cat keeps playing but writes nothing and reads again after 1 s, backing off to 30 s. The body runs the card's sprite engine (the paper-ball card, v30): the paper ball, climbing to the ceiling, his draft, grooming, daydreams, petting, the beret, sniffing, the fast hand and hiding in a cardboard box. A press on empty space stays your desktop's click; only a press on the paper ball picks it up, and a press on the cardboard box lets you slide it along the floor (not while he is in it or on his way in). When the Host's body-area lists `box` in `sceneFields` (bridge 1.9), the box's place is saved with the scene; an older Host does not store it, and on reopening the box is back by the left wall. He stands about 150 px tall until the Host's body-area event names a height derived from the size setting (`standHeight`, 60–480 px), and never grows past what keeps his click region inside the Host's bound. The autonomous-activity setting stays with the Host, where the body page cannot read it: the Host sends a body-preferences event (`behaviorEnabled`) when the body opens and whenever the setting changes. Off, he starts nothing by himself (no draft, groom, daydream or hiding, no fetching the ball on his own, no wandering) and keeps to his sitting, loafing and sleeping poses, while still answering petting, the beret, a sniff, the fast hand and a thrown ball; whatever he is in the middle of plays to its end. Until the Host has sent one he lives as if it is on. Its 0.6× atlases ship in the package (about 112 MB decoded; the climbing atlas loads only once the ball sticks to the ceiling); it repaints only when the picture changes, and its clock stops while the window is hidden. Closed and reopened, he is put straight back as he was: his pose and place, the ball, his draft, an askew beret, a draft or a groom he had not finished (with the beret askew he puts it straight first, then goes on from the saved frame). Offline time is neither replayed nor counted.

From 0.1.0-alpha.59 he is not alone: three more kittens (Xianxian, Yanyan and Naigai) live on the same floor, each with ways of his own. They walk round one another or jump over one who lies there, visit, bring each other a dried fish, sleep on the mat and go up the cat tree. The tree is the edge of your screen: shelves on a sisal post at the left and the right. A basket by the wall holds the toys of all four: press it and two rows of pictures open; the name of the one under your hand stands right above it, and a dot marks what is out already. The red dot turns your pointer into one: they run after it and leap at it until each has seen through it, and it goes out by itself when your hand rests for 25 seconds. A cup of milk tea put on a shelf gets pushed off; the tin, opened, brings everybody running to sit in a row; the feather wand is held in your hand and they follow it. There are a mat, dried fish and another shelf as well, and his own draft sheet, paper plane, paper ball and box (so the page brings the basket itself and a Host need not offer the row of toys in his menu). Drag a thing back in to put it away; `玩具都收好` puts everything away but the shelves; the little house sends the three home and calls them back. Everything lies where you left it when the window opens again (kept inside the scene's `pose`, which the page owns). They keep out of your way: a pointer that passes goes through them and they turn translucent under it, one that rests on a cat can stroke him, by rubbing to and fro; the edges fade when your pointer comes near or while you type. For that a Host that admits this archive tells the body two things (`body-surroundings`): how high the Dock stands, so that they walk before it, at the very edge of the screen, and whether something was typed in the last few seconds (never what). Without such a Host they stay in the work area. Their pictures add about 320 MB decoded.

From 0.1.0-alpha.60 a click on a cat is how you speak to that cat. A Host that knows this package (`bodyGang`) ties the four on the desktop to one group conversation: over the cat you clicked opens a small card with who he is, a field to write to him, and “Send home”. How a cat looks and who lives in him are two things; you choose the second in the Host's settings, and the card of one nobody lives in says so (he can still be played with). What you write goes into that conversation, addressed to him; turn the @ before the field into “Anyone” and it is addressed to nobody, and the member the Host names answers. Sending never touches a draft you left in the web page. A short line he has for you stands over his own head; if he answered in the conversation without one, there is only a small mark with his name. From 0.1.0-alpha.61 the line stays until you click it away, or until he says something newer. From 0.1.0-alpha.62 a click on the cat takes it away too. A click on a mark opens the conversation; a mark also goes once you open the conversation in the web page, or after 10 minutes. While you type, lines are folded to marks and unfold after. To-dos and what is going on are one line under the card, settings are behind “⋯”. The little house in the basket sends all four home, which leaves only the basket on the screen; a click on it calls them back. A Host without `bodyGang` keeps the one name card, and the first cat does not go home.

From 0.1.0-alpha.62 what you write is a letter. It flies to his feet: sealed, it got there and waits; when he begins he stamps a paw print on it; when he has answered it is gone, his line stands over his head and a sticker of his beside it, and one click takes both. If it did not get there, or he broke off, it rolls back as a paper ball; a click on the ball sends the same once more, only to the cat it failed with. You can paste pictures into the card, or choose files with the paper clip, up to 5 at a time and 10 MB each. If a cat lies in your way, press and drag him: by the upper half he hangs from his scruff, by the lower half he sits on your hand; let go, he drops onto the board or the floor below, and for ten minutes nobody goes back to where he lay. The Host says how a letter stands with `body-turn`, and takes files and a second sending with `gang.file`, `gang.send` and `gang.again`; a Host without them works as before. From the same version on each cat has his own frame, round his card and round what he says: the director a clapperboard, Xianxian crumpled letter paper, Yanyan a brush stroke, Naigai a cup with milk foam. The thing on it moves as you type, and when you send the clapperboard claps and the paper ball rolls off. From 0.1.0-alpha.63 you also see what you write while he is still at a letter: it flies in too, lies behind that one, and goes once he has read it. When a cat sits before the toy basket, a click on him is his; only the part of the basket you can see opens it.

When the duty cat changes, a successful scene read restores only that cat's archive. A missing archive starts a fresh scene; an older archive without a box position uses the default position on the current floor. On the first opening, interactions accepted while waiting for an empty archive are kept. A failed read still writes nothing. Cancelling a drag (including losing pointer capture or hiding the body page) returns the box to its pre-drag position; a normal release commits the move. After another pointer takes over, the old pointer's late release or cancellation cannot end the new drag.

Bridge 1.9 adds the settings-invalidated event: when you change the companion in the Cat Café web settings (its size, for example), the Host only tells the window that its settings changed, with no values; the window reads them again (settings.read) and applies the values only, at once. An open settings panel stays open on the same page, a closed one stays closed; a save notice on screen stays exactly as it was (unconfirmed included), and the read is neither a save nor anything to do with a call. If the read fails nothing on screen changes and the window keeps the change pending: it reads again by itself after 1, 2, 4, 8, 16 and then every 30 seconds until a read succeeds or the window closes (a reopen or Reread in between also reads at once). A value you are editing in the panel is never overwritten by a refresh, and dragging the size slider saves only when you let go.

Application assistance is off by default. Settling a prompt opens the ordinary menu without granting screen or call authority. The to-do count and the working line beside the cat follow current Host facts.
