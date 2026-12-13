# Hold'em Club — Multiplayer Texas Hold'em (Firebase + Render)

Private player-to-player Texas Hold'em poker with Google Sign-In, custom starting casino chips, room invite links, automatic street dealing (Flop/Turn/River/Showdown), pot settlement, and an end-room voting leaderboard. No backend server required.

## 5-Minute Setup & Deploy

### 1. Create a Firebase Project
1. Go to [Firebase Console](https://console.firebase.google.com/) and create a project.
2. **Enable Google Sign-In**:
   - Go to **Authentication → Sign-in method → Google** and enable it.
   - Under **Authentication → Settings → Authorized domains**, add your Render domain (e.g. `holdem-club.onrender.com`) and `localhost` for local testing.
3. **Create a Firestore Database**:
   - Go to **Firestore Database → Create database** (Production mode).
4. **Add a Web App & Copy Config**:
   - Go to **Project Settings → Your apps → Web (`</>`)**.
   - Paste your `firebaseConfig` object into [`firebase-config.js`](./firebase-config.js).

### 2. Deploy Firestore Security Rules
From inside the `poker-club` folder, run:
```bash
npx -y firebase-tools@latest login
npx -y firebase-tools@latest use --add
npx -y firebase-tools@latest deploy --only firestore:rules
```
(Or copy-paste [`firestore.rules`](./firestore.rules) into **Firebase Console → Firestore Database → Rules** and click **Publish**.)

### 3. Host on Render (Static Site)
1. Push the `poker-club` folder to a GitHub/GitLab repository.
2. In [Render](https://render.com/), click **New → Static Site** (or **New → Blueprint** to auto-detect [`render.yaml`](./render.yaml)).
   - **Build Command**: *(leave empty)*
   - **Publish Directory**: `.`
3. Copy your live Render URL (e.g. `https://holdem-club.onrender.com`) and make sure its hostname is added to **Firebase Console → Authentication → Settings → Authorized domains**.

## Security Architecture
- **Strict Card Privacy (`privateHands/{uid}`)**: Enforced by [`firestore.rules`](./firestore.rules) — only `request.auth.uid == uid` can read their own 2 hole cards. No other player can read them from Firestore until Showdown.
- **No Room Scraping**: Listing `/rooms` is disabled (`allow list: if false`); players can only join a room with its 6-character code or invite link.
- **Tamper-Resistant Economy**: Non-host players can only write to their own `actions/{uid}`, `joinRequests/{uid}`, and `votes/{uid}` documents; they can never directly modify pots, chip stacks, turns, or other players' state.
- **No-Backend Tradeoff Note**: Because this runs with zero backend servers, the **room host's browser** acts as the dealer (shuffles the deck and settles pots). While other players cannot cheat or view hidden cards, a trusted host is assumed for friendly private games. If you ever want zero-trust against even a host inspecting browser DevTools, move the dealer functions into a small Render Node.js service or Firebase Cloud Functions.
