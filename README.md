# SSK Manvi Volleyball Player Auction

A mobile-first React/PWA auction room. The host phone owns the temporary auction data and validates every bid. Captains and viewers connect directly to the host with PeerJS/WebRTC; there is no application database and no GitHub token in the app.

## What is included

- Host-created, six-character room code restored from the host phone's local storage after a refresh.
- The 22 player names supplied for this auction are preloaded as editable, ready roster entries; the host can add or remove players.
- Three editable team names and colours, private captain PIN hashes, and an exactly-three-captain setup before the auction can start.
- Host-validated captain bids, budget and squad limits, reserve-base-price checks, bid increment tiers, timer extension, pause, sale confirmation, unsold second round and sale undo.
- An Admin screen with separate published-site live-join and registration QR codes, each with its room-specific link and Copy/Share actions; pending host review, duplicate-mobile checks, and an offline registration queue with automatic retry, manual retry and copy.
- Viewer and captain access, live player/team/results views, persisted room chat, host message moderation and chat rate limiting.
- JSON host backup/restore, CSV results export, automatic cleanup of older demo rosters/default team labels, and a host-only clear-data action.
- Installable PWA, responsive portrait/landscape design, and GitHub Actions deployment to GitHub Pages.

## Run on a computer

1. Install Node.js 20 or newer and Git.
2. Open this folder in a terminal.
3. Install the packages and start the local site:

   ```powershell
   npm install
   npm run dev
   ```

4. Open the local URL printed by Vite. Use **Host a new auction** on the phone/computer that will stay with the auction admin. Join from other devices with the displayed room code.
5. To verify a release build locally, run:

   ```powershell
   npm run build
   npm run preview
   ```

The host and participants need internet access for PeerJS signalling and WebRTC negotiation. Keep the host browser open and online for the full event. Host auction data is local to that phone; clearing browser storage, changing browser profiles, or losing the phone loses the live room unless a JSON backup was exported.

## Publish from one GitHub repository

The included workflow deploys the repository to GitHub Pages. It calculates the Vite base path from the repository name during the Actions build, so the project works at the repository subpath (for example, `/ssk-manvi-volleyball-auction/`). Hash routing keeps deep links such as `/#/register?room=ABC123` working on Pages.

1. Sign in to GitHub in the browser and install/authenticate GitHub CLI (`gh auth login`).
2. From this project folder, initialise and create the single repository:

   ```powershell
   git init -b main
   git add .
   git commit -m "Build SSK Manvi volleyball auction"
   gh repo create ssk-manvi-volleyball-auction --public --source=. --remote=origin --push
   ```

   If Git asks for an author name or email, run `git config --global --edit` and set `user.name` and `user.email` to your own details, then retry the commit.

3. On GitHub, open **Settings → Pages** and select **GitHub Actions** as the build and deployment source.
4. Open the repository's **Actions** tab. The “Deploy to GitHub Pages” workflow builds and publishes the site. Wait for its green check, then open the URL shown in the `github-pages` environment.
5. To publish later changes, use `git add .`, `git commit -m "Describe the change"`, and `git push`. The same workflow updates the Pages site.

Do not add a GitHub token, captain PIN, or other secret to source code or build variables. The workflow uses GitHub's built-in Pages permissions only.

## Auction operation

1. On the host phone, select **Host a new auction**. This creates three teams and preloads the supplied player names; the room code remains the same when the host refreshes.
2. Open **Admin**. Edit the roster, add or remove players, select exactly one captain from the player list for each team, and set a different 4–12 digit PIN for each team. Give each PIN privately to its captain; it is never broadcast in room state. Admin shows separate published-site QRs, links, and Copy/Share actions for **Watch / Captain join** and **Player / Captain registration**.
3. Share the registration QR/link. Applications are pending until the host approves, edits or rejects them. The host can select captain applicants for one of the three teams or convert an unselected captain applicant into a player.
4. Registration and the player pool can be reviewed before the scheduled auction time. The host can edit the IST date and time in **Auction rules**; every connected device receives the updated schedule and countdown. **Start auction** unlocks at that time and still requires three captain assignments and all three PINs.
5. Press **Pick next player** in Admin. The host receives bids in order and accepts only the first valid bid it receives. At timer zero bidding locks until the host confirms a sale or marks the player unsold.
6. After all round-one players are handled, press **Start second round** to return round-one unsold players to the pool.
7. Export a JSON backup from Admin during the event. Export the CSV results when finished. Existing saved rooms and imported backups remove the old demo roster, load the supplied player names once, and reset unchanged demo team labels; registrations and custom team names remain.

### Auction values

Defaults are 10,00,00,000 points per team, a 20,00,000-point base price, minimum squad 6, maximum squad 10, and a 30-second timer. Bid increments are +10,00,000 below 1 Cr, +25,00,000 from 1 Cr to below 3 Cr, and +50,00,000 from 3 Cr. The host reserves the base price for every slot still needed to reach the minimum squad. Captains do not count toward team squad size.

The room state, messages and registration list are stored in the host phone's browser local storage, not on a server. If the host is offline, a submitted registration is queued on the applicant's phone and automatically retried while the registration page is open; it is not marked Registered until the host receives it. The applicant can retry manually or copy the details for the host to import. A JSON export is the recovery mechanism; back it up securely because it contains personal registration details. Participants receive public player details only; mobile numbers are stripped from every room update.

## Test checklist (five phones)

### Host/admin phone

- [ ] Create a room; confirm all 22 supplied names appear. Edit a name, add a player, remove a player, refresh, and confirm the changes persist.
- [ ] Open the registration share panel and scan its QR from another phone.
- [ ] Set three distinct team names, select a different roster player as captain for each team, and set three different PINs. Confirm captains are excluded from the auction and Start stays disabled until all assignments and PINs exist.
- [ ] Submit two registrations with the same mobile number; confirm the duplicate is rejected. Approve, edit and reject a pending application; confirm mobile numbers appear only in Admin.
- [ ] Close registration; confirm new registration attempts are rejected. Reopen it.
- [ ] Change the auction date/time in Admin and confirm the connected lobby shows the same IST schedule. Set it in the future and confirm Start is disabled, then set it to now/past and confirm Start unlocks once the captains and PINs are ready.
- [ ] Confirm the timer locks at zero, no bid is accepted after lock, and only the host can confirm Sold/Unsold.
- [ ] Confirm a valid sale subtracts the winning bid, undo restores the budget and player, and round two restores unsold players.
- [ ] Export and import a JSON backup; export the results CSV; use Clear all data only after confirming the warning.

### Captain phones (three devices)

- [ ] Join with the room code, name and the matching private PIN; verify each captain sees only their own bidding controls/team stats.
- [ ] Enter an incorrect PIN and confirm access is denied.
- [ ] Bid from two phones close together; verify the host's first received valid bid is leading.
- [ ] Verify a captain cannot bid again while leading, is enabled again after being outbid, and cannot exceed team budget or minimum-squad reserve.
- [ ] Verify bids are unavailable before both the scheduled start and host Start, during pause, and after timer expiry.
- [ ] Send a chat message and emoji; verify it appears on all connected phones. Refresh or briefly disconnect a captain and confirm reconnection.

### Viewer phone

- [ ] Join with a room code and viewer name; confirm live player, bid, team and result updates appear, with no Bid button.
- [ ] Send chat and an emoji; confirm the host can remove a message and rapid messages are rate-limited.
- [ ] Open the registration QR/link, submit a player application with consent, then verify the host must approve it before it enters the auction pool.
- [ ] Submit a registration while the host is offline; verify it is marked not registered, remains saved after refresh, offers Retry/Copy, and is automatically sent when the host returns. Confirm Registered appears only after host receipt.
- [ ] Check the app at 360 px and 430 px widths in portrait and in landscape. Confirm chat does not cover captain bidding controls.

## Project structure

```text
.
├── .github/workflows/deploy.yml  # Build and deploy to GitHub Pages
├── public/volleyball.svg         # App icon
├── src/
│   ├── App.tsx                   # Screens, WebRTC room, host controls and workflows
│   ├── main.tsx                  # React entry point and hash router
│   ├── model.ts                  # Auction types, migration, validation helpers and storage
│   ├── vite-env.d.ts             # Vite client types
│   └── styles.css                # Dark, responsive sports UI
├── index.html
├── .gitignore
├── package.json
├── package-lock.json
├── postcss.config.js
├── tailwind.config.js
├── tsconfig.json
└── vite.config.ts                # Dynamic Pages base and PWA manifest
```
