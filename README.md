# Satte Bazz

Private poker for friends. No-limit Texas hold'em, cash table, 2 to 9 players, tokens only. One laptop runs it, everybody else opens a link on a phone or laptop. Nothing to install for them, no accounts.

Every player picks 2D (default, just the table) or 3D (a hostel room) and can switch at any time, also in the middle of a hand. It changes nothing for anybody else.

**Open the game:** https://satte-bazz.vercel.app (works while the host has it open on their laptop)

## Play

1. Double-click **Satte Bazz.app**. The first time, macOS asks whether it may open files in the Desktop folder: **Allow**. The browser opens.
2. Enter a name, pick a character, **Create a table**.
3. Press **+**. Send the link on WhatsApp, or let friends scan the code with their phone.
4. Somebody opens the link: a bell rings, and you tap **Let in** or **No**.
5. **Start game**.

**To stop,** quit the app (Cmd+Q). Seats and chips are kept.

**The laptop has to stay on and open** while you play. The screen may be locked, the app keeps the Mac awake as long as somebody is at a table.

### The link for everyone

It works on every phone and laptop, on any Wi-Fi and on mobile data, in the same room or in another city. Cloudflare's free tunnel program connects it to the game on the laptop.

- **It is new at every start.** Send it again next time. Cloudflare gives out only a few new links in an hour, so after many starts in a row the game may have to wait. It then shows the time and opens the link by itself.
- Whoever has it can open the game and nothing else on the laptop. At a table they wait outside until the admin lets them in. Before that they see no cards and no chat, and hear nobody.
- If it breaks, the game opens a new one by itself, and the laptop shows it.
- Switch it on or off under **+**. The game remembers the choice.

**One address that never changes (optional).** The pages can be on Vercel. Friends then always open the same address, and it leads to the laptop that has the game open. If the game is closed, the page says so and opens by itself later. The cards are still dealt on the laptop. To set it up:

1. Put this folder on Vercel, with a public Blob store connected to the project and a secret `DEALER_KEY` of at least 32 characters.
2. On the laptop, add to `data/settings.json`: `"home": {"url": "https://your-project.vercel.app", "key": "the same secret"}`. Never share or upload that file.

If Vercel cannot be reached, the game hands out the changing link as before.

**Without internet:** switch the link off under **+**. **Only for the same Wi-Fi** then shows an address that never leaves the building. Many hostel networks keep devices apart, and some phones refuse links without a lock. Then a phone's hotspot for everybody helps, or the link for everyone.

### Talk

Tap the microphone and everybody at the table hears you. On phones and in small windows it is in the menu first, afterwards next to the chat. It is off until you tap it. If you sit in the same room, leave it off, or it echoes. If somebody is too loud, open **Players** and tap the microphone next to the name: only you stop hearing them. An iPhone that stays quiet is usually in silent mode. It works through the link for everyone and on the laptop itself, not through the Wi-Fi link, because browsers only allow a microphone on secure pages.

### A new phone, a new link, an empty battery

Open the link, tap your name under "Played here before?", the admin confirms, and seat and chips are back. If it is the admin's own phone that is gone, open the table on the laptop that runs the game: when no admin is there, nobody has to confirm it.

## The admin

Whoever creates the table is its admin. Only the admin can

- let somebody in, give out seats and more chips. Everybody else asks, and the admin says yes or no. That goes for everyone who gets up and wants to sit down again, too, because a seat always comes with new chips
- start and pause the game, change the blinds, the time to act and the chips, add bots, remove somebody and let them back in.

Everybody can read in the chat what the admin has changed.

**Leaving:** the game asks the admin who the new admin should be. The one who created the table can take it back at any time: **Players**, **Take it back**.

**Getting disconnected:** then nobody can be asked any more, so choose somebody before: **Players**, **If you get disconnected**. That player is the admin after half a minute and hands it back by itself when you return. If you choose nobody, the game goes on, but nobody can be let in or get chips until you are back.

**On the laptop that runs the game** nobody is ever locked out. When neither the admin nor whoever created the table has been there for half a minute, a page opened on that laptop comes in without asking, gets any old seat back, and can be the admin with one tap: **Be the admin**. The job goes back by itself when they return.

The admin is the device that created the table. So create it on the one you play on, or make your other device the admin under **Players**.

## Rules in short

Blinds 10/20 and 2,000 chips to start, everything can be changed. The button and blinds move on after every hand. 30 seconds per move plus a time bank. With the clock off, a player who does nothing for about three minutes is checked or folded, so a forgotten phone never blocks the table. Side pots, split pots, minimum raises and the order of showing cards follow the usual casino rules.

**Breaks:** menu, **Sit out next hand**. If the blinds go past you meanwhile, you pay one big blind when you come back, so skipping them never saves chips. When somebody leaves, the dealer button can lie in front of the empty chair for a hand, and whoever sits down between the button and the small blind gets cards one hand later.

**Out of chips:** ask for more as often as you like, the admin has to say yes. The players list shows what everybody has won or lost since sitting down, buy-ins included. All of it together is always zero.

**Full table:** if all chairs are taken, the chair of somebody who has been offline for 10 minutes goes to the next one who wants to play. The score of the person stays.

**After a hand** you can show one card, both or none. **Last hand** at the top shows who won, with which cards, and who folded when. **Every move** below it tells the whole hand, bet by bet.

Keys: `F` fold, `C` check or call, `R` raise, arrows change the amount, `1` to `5` bet sizes, `V` switches 2D and 3D, `M` the microphone, `Enter` opens the chat.

## Fair

- The laptop shuffles with the operating system's secure random numbers and locks the deck: every card gets a fingerprint, and it is fixed who gets which place in it.
- Only then does every player's device tell its own secret number, and the locked deck is shuffled again with all of them. So nobody can choose or predict the order.
- Every device checks all the cards it sees against the locked deck, by itself. A swapped card, a skipped shuffle or a deck that was thrown away shows a red warning at the top.
- Your cards are sealed for your device. Other players' cards are never sent to you, so there is nothing to find in the browser.
- Voices are sealed too on their way to the laptop and back. They are passed on, never stored.
- **The honest limit:** one laptop deals the cards and sends the page to everybody. Somebody who rewrites the program on that laptop could look at cards, or cheat and switch the checks off. Let someone you all trust run it. Nobody else at the table can do that.

Details in the game: menu, **Settings**, then **Is the deal fair?**

## Make it yours

| What | Where |
| --- | --- |
| Intro video | `media/intro.mp4` |
| Picture in the WhatsApp preview | `client/public/share.jpg`, 1200 x 630 |
| Pictures on the walls | `media/room/`, then the file name in `client/src/three/room.config.ts` |
| Room size, beds, wardrobes, table, seats, colours, things | `client/src/three/room.config.ts` |
| Things you can tap in the room | `client/src/three/interactions.ts` |
| Names of the characters, colours of their tops | `shared/looks.ts` |
| Their skin, brows, beards and hair | `tools/models/list.mjs`, then run `node tools/models/cast.mjs` |
| Their clothes, hats, glasses and watches | `tools/models/outfits.mjs`, then the same |
| Their pictures in 2D | made from the 3D people: keep `npm run dev` open and run `node tools/portraits.mjs` |
| Blinds, chips, time (default) | `DEFAULTS` in `shared/protocol.ts` |

Quit the game and start it again after a change. It rebuilds itself. If walls or furniture moved, it also works out the light of the room again, which takes about a minute.

## Sounds

Cards and chips are recordings from **Casino Audio** by Kenney (kenney.nl, CC0, free to use). `tools/sounds.mjs` packs them into `client/public/sound/`. The knock for a check and the small tones are made in `client/src/sound.ts`.

## For developers

```
npm start            the game in a terminal window (PORT=6000 npm start for another port)
npm run share        the same, and opens the link for everyone at once
npm run dev          page on 5199 that updates while you edit, game server on 5200
npm test             rules, shuffling, cheating attempts, reconnecting, bots, link, voices
npm run check        types
npm run light        works out the light of the room
sh tools/app/build.sh   builds Satte Bazz.app again (needs Apple's command line tools)
```

`shared/` rules, cards, fairness · `server/` tables, clock, bots · `client/src/ui/` 2D and all controls · `client/src/three/` the room · `api/` the one small function on Vercel · `docs/` the GitHub page, which leads to the game · `tools/app/` the Mac app · `data/` saved tables, deleted after a week without use, and `log.txt`.

The people at the table are made by the scripts in `tools/models/`: skin, hair, beards and clothes from scratch, heads and bodies from two free sources, ICT-FaceKit (MIT) and MakeHuman (CC0). The licences are in `tools/models/source/LICENCES.md`.

If the app does not start, `tools/Start Satte Bazz.command` does the same in a window. On another Mac, copy the folder without `node_modules`, run `npm install` and build the app there.
